import { Ability, AbilityBuilder, createMongoAbility, type AnyAbility, type MongoAbility } from '@casl/ability';
import { tsPlugin } from '@sveltejs/acorn-typescript';
import { Parser, type BinaryExpression, type Expression, type Statement } from 'acorn';
import type { Identity, RelationshipMode, ScenarioId } from '../app/domain';

const abilityParser = Parser.extend(tsPlugin());

function typeOnlyStatement(node: unknown): boolean {
  if (!node || typeof node !== 'object' || !('type' in node)) return false;
  if (node.type === 'TSTypeAliasDeclaration' || node.type === 'TSInterfaceDeclaration' ||
      node.type === 'TSDeclareFunction' || ('declare' in node && node.declare === true)) return true;
  if (node.type === 'ExportNamedDeclaration' && 'exportKind' in node && node.exportKind === 'type') return true;
  if (node.type === 'ImportDeclaration' && 'importKind' in node) {
    if (node.importKind === 'type') return true;
    if ('specifiers' in node && Array.isArray(node.specifiers) && node.specifiers.length) {
      return node.specifiers.every(specifier => specifier.importKind === 'type');
    }
  }
  return false;
}

function eraseTypes(node: unknown): unknown {
  if (Array.isArray(node)) return node.filter(item => !typeOnlyStatement(item)).map(eraseTypes);
  if (!node || typeof node !== 'object') return node;
  if ('type' in node && (
    node.type === 'TSAsExpression' || node.type === 'TSTypeAssertion' ||
    node.type === 'TSNonNullExpression' || node.type === 'TSSatisfiesExpression'
  ) && 'expression' in node) return eraseTypes(node.expression);
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, eraseTypes(value)]));
}

function parseAbility(source: string) {
  const program = abilityParser.parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
  return eraseTypes(program) as typeof program;
}

export const maxAbilitySourceLength = 12_000;
type Value = string | boolean | number | null | Value[] | { [key: string]: Value };
type Values = Map<string, Value>;
type Builder =
  | { kind: 'claims'; ability: AbilityBuilder<Ability<string>> }
  | { kind: 'subjects'; ability: AbilityBuilder<MongoAbility> };
type Step = (values: Values, builder: Builder) => void;
type PolicyTarget = ScenarioId | 'use-cases';
export type EditedAbility = (identity: Identity, mode: RelationshipMode) => AnyAbility;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: Value): value is Record<string, Value> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function expression(node: Expression): (values: Values) => Value {
  if (node.type === 'Literal' && (node.value === null || ['string', 'boolean', 'number'].includes(typeof node.value))) {
    const value = node.value as string | boolean | number | null;
    return () => value;
  }
  if (node.type === 'Identifier') return values => values.has(node.name) ? values.get(node.name)! : fail(`Unknown name “${node.name}”.`);
  if (node.type === 'UnaryExpression' && node.operator === '-' &&
      node.argument.type === 'Literal' && typeof node.argument.value === 'number') {
    const value = -node.argument.value;
    return () => value;
  }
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

function ruleArgument(value: Value | undefined, allowed: string[], label: string): string | string[] {
  const validate = (item: Value | undefined) => {
    if (typeof item !== 'string' || !allowed.includes(item)) {
      fail(`Use a supported ${label} for this scenario.`);
    }
    return item;
  };
  return Array.isArray(value) ? value.map(validate) : validate(value);
}

function rule(step: 'can' | 'cannot', args: Value[], builder: Builder, target: PolicyTarget, reason?: string) {
  const [rawAction, rawSubject, condition] = args;
  if (builder.kind === 'claims') {
    const action = ruleArgument(rawAction,
      ['read:project', 'create:project', 'update:project', 'delete:project', 'manage:workspace'], 'action');
    if (condition !== undefined) fail('Claims are unconditional. Use another scenario for resource conditions.');
    // Older policies could explicitly pass the all subject.
    if (rawSubject !== undefined) {
      const subject = ruleArgument(rawSubject, ['all'], 'subject');
      if (subject.length === 0) return;
    }
    const grant = builder.ability[step](action);
    if (reason !== undefined) grant.because(reason);
    return;
  }

  if (target === 'use-cases' && rawSubject === undefined && typeof rawAction === 'string') {
    // Normalize action-only claims into the equivalent action and model for SQL filtering.
    const separator = rawAction.indexOf(':');
    if (separator <= 0 || separator === rawAction.length - 1) fail('Use a claim in the form action:Model.');
    return rule(step, [rawAction.slice(0, separator), rawAction.slice(separator + 1)], builder, target, reason);
  }
  const action = ruleArgument(rawAction, ['read', 'create', 'update', 'delete', 'manage'], 'action');
  const modelNames = [rawSubject].flat();
  if (target === 'use-cases' && (!modelNames.length || modelNames.some(name => typeof name !== 'string' || !name))) {
    fail('Use a model name or an array of model names as the subject.');
  }
  const subject = target === 'use-cases' ? rawSubject as string | string[]
    : ruleArgument(rawSubject, ['Project', 'Workspace', 'all'], 'subject');
  if (condition !== undefined && target !== 'use-cases') {
    const fields = ['id', 'name', 'tenantId'];
    if (Array.isArray(subject) ? subject.includes('Project') : subject === 'Project') {
      fields.push('status', 'workspaceId', 'memberships', 'projectAdminIds', 'workspaceMemberIds');
    }
    validateCondition(condition, fields);
  }
  if (condition !== undefined && !isRecord(condition)) fail('Use a condition object or omit it.');
  const grant = builder.ability[step](action, subject, condition);
  if (reason !== undefined) grant.because(reason);
}

function compileStatement(node: Statement, scenario: PolicyTarget, bindings: string[]): Step {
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
    let call = node.expression;
    let reason: string | undefined;
    if (call.callee.type === 'MemberExpression' && !call.callee.computed && !call.callee.optional &&
        call.callee.property.type === 'Identifier' && call.callee.property.name === 'because' &&
        call.callee.object.type === 'CallExpression' && !call.callee.object.optional) {
      const [argument] = call.arguments;
      if (call.arguments.length !== 1 || argument?.type !== 'Literal' || typeof argument.value !== 'string') {
        fail('Use a string literal with because().');
      }
      reason = argument.value;
      call = call.callee.object;
    }
    const { callee, arguments: args } = call;
    const minArguments = scenario === 'claims' || scenario === 'use-cases' ? 1 : 2;
    if (callee.type === 'Identifier' && (callee.name === 'can' || callee.name === 'cannot') &&
        args.length >= minArguments && args.length <= 3) {
      const name = callee.name;
      if (!bindings.includes(name)) fail(`Add ${name} to the builder bindings.`);
      const getters = args.map(arg => arg.type === 'SpreadElement' ? fail('Use explicit rule arguments.') : expression(arg));
      return (values, builder) => rule(name, getters.map(get => get(values)), builder, scenario, reason);
    }
  }
  return fail(`Unsupported statement (${node.type}). Use can, cannot, const, or if/else.`);
}

export function renamePolicyIdentityComparisons(source: string, aliases: ReadonlyMap<string, string>) {
  const isUserId = (node: BinaryExpression['left']) =>
    node.type === 'MemberExpression' && !node.computed &&
    node.object.type === 'Identifier' && node.object.name === 'user' &&
    node.property.type === 'Identifier' && node.property.name === 'id';
  const replacements: { start: number; end: number; value: string }[] = [];
  function visit(node: unknown) {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== 'object' || !('type' in node)) return;
    if (node.type === 'BinaryExpression') {
      const { operator, left, right } = node as BinaryExpression;
      if (operator === '===' || operator === '!==') {
        const literal = isUserId(left) ? right : isUserId(right) ? left : undefined;
        if (literal?.type === 'Literal' && typeof literal.value === 'string') {
          const value = aliases.get(literal.value);
          if (value) replacements.push({ start: literal.start, end: literal.end, value });
        }
      }
    }
    Object.values(node).forEach(visit);
  }
  visit(parseAbility(source));
  return replacements.sort((a, b) => b.start - a.start).reduce((code, { start, end, value }) =>
    code.slice(0, start) + JSON.stringify(value) + code.slice(end), source);
}

export function compileEditedAbility(source: string, scenario: ScenarioId): EditedAbility {
  return compileAbility(source, scenario);
}

export function compileUseCaseAbility(source: string): (identity: Identity, mode?: RelationshipMode) => MongoAbility {
  const build = compileAbility(source, 'use-cases');
  return (identity, mode = 'denormalized') => build(identity, mode) as MongoAbility;
}

function compileAbility(source: string, scenario: PolicyTarget): EditedAbility {
  if (scenario !== 'use-cases' && source.length > maxAbilitySourceLength) fail('The ability definition exceeds the editor limit.');
  const program = parseAbility(source);
  program.body = program.body.filter(statement => statement.type !== 'EmptyStatement');
  const [statement] = program.body;
  const exported = statement?.type === 'ExportNamedDeclaration';
  const method = exported ? statement.declaration : statement;
  if (program.body.length !== 1 || method?.type !== 'FunctionDeclaration' || method.async || method.generator ||
      (method.id?.name !== scenario && !(exported && method.id?.name === 'rulesFor'))) {
    fail('Keep the single exported function named rulesFor.');
  }

  const names = method.params.map(param => param.type === 'Identifier' ? param.name : '');
  if (names[0] !== 'user' || (scenario === 'rebac' ? names.length !== 2 || names[1] !== 'mode'
    : scenario === 'use-cases' ? !(names.length === 1 || names.length === 2 && names[1] === 'mode') : names.length !== 1)) {
    fail('Keep the original user and relationship mode parameter names.');
  }
  const [setup, ...statements] = method.body.body;
  const declaration = setup?.type === 'VariableDeclaration' && setup.kind === 'const' && setup.declarations.length === 1
    ? setup.declarations[0] : undefined;
  const init = declaration?.init;
  const factory = init?.type === 'NewExpression' ? init.arguments[0] : undefined;
  if (declaration?.id.type !== 'ObjectPattern' || init?.type !== 'NewExpression' ||
      init.callee.type !== 'Identifier' || init.callee.name !== 'AbilityBuilder' || init.arguments.length !== 1 ||
      factory?.type !== 'Identifier' || (factory.name !== 'createMongoAbility' && factory.name !== 'Ability')) {
    const builder = scenario === 'claims' ? 'AbilityBuilder<Ability<string>>(Ability)' : 'AbilityBuilder(createMongoAbility)';
    fail(`Start with const { can, build } = new ${builder}.`);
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
    if (scenario === 'rebac' || scenario === 'use-cases' && names.length === 2) values.set('mode', mode);
    const builder: Builder = scenario === 'claims'
      ? { kind: 'claims', ability: new AbilityBuilder<Ability<string>>(Ability) }
      : { kind: 'subjects', ability: new AbilityBuilder(createMongoAbility) };
    steps.forEach(step => step(values, builder));
    return builder.ability.build();
  };
}
