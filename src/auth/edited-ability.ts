import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';
import { parse, type Expression, type Statement } from 'acorn';
import type { Identity, RelationshipMode, ScenarioId } from '../app/domain';

export const maxAbilitySourceLength = 12_000;
type Value = string | boolean | Value[] | { [key: string]: Value };
type Values = Map<string, Value>;
type Builder = AbilityBuilder<MongoAbility>;
type Step = (values: Values, builder: Builder) => void;
export type EditedAbility = (identity: Identity, mode: RelationshipMode) => MongoAbility;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: Value): value is Record<string, Value> {
  return typeof value === 'object' && !Array.isArray(value);
}

function expression(node: Expression): (values: Values) => Value {
  if (node.type === 'Literal' && (typeof node.value === 'string' || typeof node.value === 'boolean')) {
    const value = node.value;
    return () => value;
  }
  if (node.type === 'Identifier') return values => values.get(node.name) ?? fail(`Unknown name “${node.name}”.`);
  if (node.type === 'MemberExpression' && !node.computed && !node.optional &&
      node.object.type === 'Identifier' && node.object.name === 'user' && node.property.type === 'Identifier') {
    const key = node.property.name;
    return values => {
      const user = values.get('user')!;
      if (!isRecord(user) || !Object.hasOwn(user, key)) fail(`Unknown simulated user field “${key}”.`);
      return user[key];
    };
  }
  if (node.type === 'ArrayExpression') {
    const items = node.elements.map(item => item && item.type !== 'SpreadElement'
      ? expression(item) : fail('Use explicit values in arrays.'));
    return values => items.map(item => item(values));
  }
  if (node.type === 'ObjectExpression') {
    const properties = node.properties.map(property => {
      if (property.type === 'SpreadElement') {
        const get = expression(property.argument);
        return (values: Values) => {
          const value = get(values);
          return isRecord(value) ? Object.entries(value) : fail('Object spread expects a rule condition object.');
        };
      }
      const key = property.key.type === 'Identifier' ? property.key.name :
        property.key.type === 'Literal' ? property.key.value : undefined;
      if (typeof key !== 'string' || property.computed || property.kind !== 'init' || property.method || key === '__proto__') {
        fail('Use plain named properties in conditions.');
      }
      const get = expression(property.value);
      return (values: Values): [string, Value][] => [[key, get(values)]];
    });
    return values => Object.fromEntries(properties.flatMap(property => property(values)));
  }
  if (node.type === 'BinaryExpression' && (node.operator === '===' || node.operator === '!==') && node.left.type !== 'PrivateIdentifier') {
    const left = expression(node.left);
    const right = expression(node.right);
    return values => node.operator === '===' ? left(values) === right(values) : left(values) !== right(values);
  }
  if (node.type === 'LogicalExpression' && (node.operator === '&&' || node.operator === '||')) {
    const left = expression(node.left);
    const right = expression(node.right);
    return values => node.operator === '&&' ? left(values) && right(values) : left(values) || right(values);
  }
  if (node.type === 'UnaryExpression' && node.operator === '!') {
    const argument = expression(node.argument);
    return values => !argument(values);
  }
  return fail(`Unsupported expression (${node.type}). Use literals, user fields, or simple comparisons.`);
}

function validateCondition(condition: Value, fields: string[]) {
  if (!isRecord(condition) || !Object.keys(condition).length) fail('Use a nonempty condition object, or omit it.');
  for (const [field, value] of Object.entries(condition)) {
    if (!fields.includes(field)) fail(`“${field}” is unavailable on this subject.`);
    if (field === 'memberships') {
      if (!isRecord(value) || Object.keys(value).length !== 1 || !Object.hasOwn(value, '$elemMatch')) {
        fail('Use $elemMatch with userId or role to check normalized memberships.');
      }
      validateCondition(value.$elemMatch, ['userId', 'role']);
    } else {
      const arrayField = field === 'projectAdminIds' || field === 'workspaceMemberIds';
      if (typeof value === 'string' && !arrayField) continue;
      if (!isRecord(value) || !Object.keys(value).length) fail(`Use a supported condition for “${field}”.`);
      for (const [operator, operand] of Object.entries(value)) {
        const allowed = arrayField ? ['$in'] : ['$eq', '$ne', '$in', '$nin'];
        if (!allowed.includes(operator)) fail(`Operator “${operator}” is unavailable on “${field}”.`);
        if (operator === '$in' || operator === '$nin') {
          if (!Array.isArray(operand) || operand.length === 0 || !operand.every(item => typeof item === 'string')) {
            fail(`“${operator}” expects a nonempty array of strings.`);
          }
        } else if (typeof operand !== 'string') fail(`“${operator}” expects a string.`);
      }
    }
  }
}

function rule(step: 'can' | 'cannot', args: Value[], builder: Builder, scenario: ScenarioId) {
  const [rawAction, rawSubject, condition] = args;
  const allowedActions = scenario === 'claims'
    ? ['read:project', 'create:project', 'update:project', 'delete:project', 'manage:workspace']
    : ['read', 'create', 'update', 'delete', 'manage'];
  const allowedSubjects = scenario === 'claims' ? ['all'] : ['Project', 'Workspace', 'all'];
  const rawRuleActions = Array.isArray(rawAction) ? rawAction : [rawAction];
  const rawRuleSubjects = Array.isArray(rawSubject) ? rawSubject : [rawSubject];

  const ruleActions = rawRuleActions.filter((action): action is string => {
    if (typeof action !== 'string' || !allowedActions.includes(action)) {
      fail('Use a supported action for this scenario.');
    }
    return true;
  });
  const ruleSubjects = rawRuleSubjects.filter((subject): subject is string => {
    if (typeof subject !== 'string' || !allowedSubjects.includes(subject)) {
      fail('Use a supported subject for this scenario.');
    }
    return true;
  });
  if (condition === undefined) {
    builder[step](ruleActions, ruleSubjects);
  } else {
    if (scenario === 'claims') fail('Claims are unconditional. Use another scenario for resource conditions.');
    const fields = ['id', 'name', 'tenantId'];
    if (ruleSubjects.includes('Project')) fields.push('status', 'workspaceId', 'memberships', 'projectAdminIds', 'workspaceMemberIds');
    validateCondition(condition, fields);
    builder[step](ruleActions, ruleSubjects, condition as Record<string, unknown>);
  }
}

function compileStatement(node: Statement, scenario: ScenarioId, bindings: string[]): Step {
  if (node.type === 'EmptyStatement') return () => {};
  if (node.type === 'BlockStatement') {
    const steps = node.body.map(statement => compileStatement(statement, scenario, bindings));
    return (values, builder) => {
      const local = new Map(values);
      steps.forEach(step => step(local, builder));
    };
  }
  if (node.type === 'IfStatement') {
    const test = expression(node.test);
    const then = compileStatement(node.consequent, scenario, bindings);
    const otherwise = node.alternate && compileStatement(node.alternate, scenario, bindings);
    return (values, builder) => test(values) ? then(values, builder) : otherwise?.(values, builder);
  }
  if (node.type === 'VariableDeclaration' && node.kind === 'const') {
    const declarations = node.declarations.map(({ id, init }) => {
      if (id.type !== 'Identifier' || !init || ['user', 'mode', 'can', 'cannot', 'build'].includes(id.name)) {
        fail('Use named const values for reusable conditions.');
      }
      return { name: id.name, get: expression(init) };
    });
    return values => declarations.forEach(({ name, get }) => values.set(name, get(values)));
  }
  if (node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression' && !node.expression.optional) {
    const { callee, arguments: args } = node.expression;
    if (callee.type === 'Identifier' && (callee.name === 'can' || callee.name === 'cannot') && args.length >= 2 && args.length <= 3) {
      const name = callee.name;
      if (!bindings.includes(name)) fail(`Add ${name} to the builder bindings.`);
      const getters = args.map(arg => arg.type === 'SpreadElement' ? fail('Use explicit rule arguments.') : expression(arg));
      return (values, builder) => rule(name, getters.map(get => get(values)), builder, scenario);
    }
  }
  return fail(`Unsupported statement (${node.type}). Use can, cannot, const, or if/else.`);
}

export function compileEditedAbility(source: string, scenario: ScenarioId): EditedAbility {
  if (source.length > maxAbilitySourceLength) fail('The ability definition exceeds the editor limit.');
  const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const [method] = program.body;
  if (program.body.length !== 1 || method.type !== 'FunctionDeclaration' || method.id?.name !== scenario ||
      method.async || method.generator) {
    fail(`Keep the single function named ${scenario}.`);
  }
  const names = method.params.map(param => param.type === 'Identifier' ? param.name : '');
  if (names[0] !== 'user' || (scenario === 'rebac' ? names.length !== 2 || names[1] !== 'mode' : names.length !== 1)) {
    fail('Keep the original user and relationship mode parameter names.');
  }
  const [setup, ...statements] = method.body.body;
  const declaration = setup?.type === 'VariableDeclaration' && setup.kind === 'const' && setup.declarations.length === 1
    ? setup.declarations[0] : undefined;
  const init = declaration?.init;
  if (declaration?.id.type !== 'ObjectPattern' || init?.type !== 'NewExpression' ||
      init.callee.type !== 'Identifier' || init.callee.name !== 'AbilityBuilder' || init.arguments.length !== 1 ||
      init.arguments[0].type !== 'Identifier' || init.arguments[0].name !== 'createMongoAbility') {
    fail('Start with const { can, cannot, build } = new AbilityBuilder(createMongoAbility).');
  }
  const bindings = declaration.id.properties.map(binding => {
    if (binding.type !== 'Property' || !binding.shorthand || binding.key.type !== 'Identifier') fail('Use shorthand builder bindings.');
    return binding.key.name;
  });
  if (!bindings.includes('can') || !bindings.includes('build') || bindings.some(name => !['can', 'cannot', 'build'].includes(name))) {
    fail('Destructure can and build from AbilityBuilder. Add cannot if you need it.');
  }
  const end = statements.pop();
  if (end?.type !== 'ReturnStatement' || end.argument?.type !== 'CallExpression' ||
      end.argument.optional || end.argument.arguments.length || end.argument.callee.type !== 'Identifier' || end.argument.callee.name !== 'build') {
    fail('End the method with return build().');
  }
  const steps = statements.map(statement => compileStatement(statement, scenario, bindings));
  return (identity, mode) => {
    const values: Values = new Map([['user', { ...identity }]]);
    if (scenario === 'rebac') values.set('mode', mode);
    const builder = new AbilityBuilder(createMongoAbility);
    steps.forEach(step => step(values, builder));
    return builder.build();
  };
}
