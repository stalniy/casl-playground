import {
  Ability,
  AbilityBuilder,
  createMongoAbility,
  type AnyAbility,
  type MongoAbility,
} from "@casl/ability";
import { tsPlugin } from "@sveltejs/acorn-typescript";
import { Parser, type Expression, type Statement } from "acorn";
import * as ts from "typescript";
import type { Identity, ScenarioId } from "../app/domain";

const abilityParser = Parser.extend(tsPlugin());

export const maxAbilitySourceLength = 12_000;
type Value = string | number | boolean | null | Value[] | { [key: string]: Value };
type Values = Map<string, Value>;
type Builder =
  | { kind: "claims"; ability: AbilityBuilder<Ability<string>> }
  | { kind: "subjects"; ability: AbilityBuilder<MongoAbility> };
type Step = (values: Values, builder: Builder) => void;
export type EditedAbility = (identity: Identity) => AnyAbility;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: Value): value is Record<string, Value> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function expression(node: Expression): (values: Values) => Value {
  if (
    node.type === "Literal"
    && (typeof node.value === "string"
      || typeof node.value === "number"
      || typeof node.value === "boolean"
      || node.value === null)
  ) {
    const value = node.value;
    return () => value;
  }
  if (node.type === "Identifier")
    return values => values.get(node.name) ?? fail(`Unknown name “${node.name}”.`);
  if (
    node.type === "MemberExpression"
    && !node.computed
    && !node.optional
    && node.object.type === "Identifier"
    && node.object.name === "user"
    && node.property.type === "Identifier"
  ) {
    const key = node.property.name;
    return (values) => {
      const user = values.get("user")!;
      if (!isRecord(user) || !Object.hasOwn(user, key))
        fail(`Unknown simulated user field “${key}”.`);
      return user[key];
    };
  }
  if (node.type === "ArrayExpression") {
    const items = node.elements.map(item =>
      item && item.type !== "SpreadElement"
        ? expression(item)
        : fail("Use explicit values in arrays."));
    return values => items.map(item => item(values));
  }
  if (node.type === "ObjectExpression") {
    const properties = node.properties.map((property) => {
      if (property.type === "SpreadElement") {
        const get = expression(property.argument);
        return (values: Values) => {
          const value = get(values);
          return isRecord(value)
            ? Object.entries(value)
            : fail("Object spread expects a rule condition object.");
        };
      }
      const key
        = property.key.type === "Identifier"
          ? property.key.name
          : property.key.type === "Literal"
            ? property.key.value
            : undefined;
      if (
        typeof key !== "string"
        || property.computed
        || property.kind !== "init"
        || property.method
        || key === "__proto__"
      ) {
        fail("Use plain named properties in conditions.");
      }
      const get = expression(property.value);
      return (values: Values): [string, Value][] => [[key, get(values)]];
    });
    return values => Object.fromEntries(properties.flatMap(property => property(values)));
  }
  if (
    node.type === "BinaryExpression"
    && (node.operator === "===" || node.operator === "!==")
    && node.left.type !== "PrivateIdentifier"
  ) {
    const left = expression(node.left);
    const right = expression(node.right);
    return values =>
      node.operator === "===" ? left(values) === right(values) : left(values) !== right(values);
  }
  if (node.type === "LogicalExpression" && (node.operator === "&&" || node.operator === "||")) {
    const left = expression(node.left);
    const right = expression(node.right);
    return values =>
      node.operator === "&&" ? left(values) && right(values) : left(values) || right(values);
  }
  if (node.type === "UnaryExpression" && node.operator === "!") {
    const argument = expression(node.argument);
    return values => !argument(values);
  }
  return fail(
    `Unsupported expression (${node.type}). Use literals, user fields, or simple comparisons.`,
  );
}

function validateCondition(condition: Value) {
  if (!isRecord(condition) || !Object.keys(condition).length)
    fail("Use a nonempty condition object, or omit it.");
  for (const [field, value] of Object.entries(condition)) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field)) fail(`Invalid condition field “${field}”.`);
    if (isRecord(value) && Object.hasOwn(value, "$elemMatch")) {
      if (
        !isRecord(value)
        || Object.keys(value).length !== 1
        || !Object.hasOwn(value, "$elemMatch")
      ) {
        fail("Use one $elemMatch predicate for a relationship.");
      }
      validateCondition(value.$elemMatch);
    }
    else {
      if (
        typeof value === "string"
        || typeof value === "number"
        || value === null
        || typeof value === "boolean"
      )
        continue;
      if (!isRecord(value) || !Object.keys(value).length)
        fail(`Use a supported condition for “${field}”.`);
      for (const [operator, operand] of Object.entries(value)) {
        const allowed = ["$eq", "$ne", "$in", "$nin"];
        if (!allowed.includes(operator))
          fail(`Operator “${operator}” is unavailable on “${field}”.`);
        if (operator === "$in" || operator === "$nin") {
          if (
            !Array.isArray(operand)
            || operand.length === 0
            || !operand.every(item => typeof item === "string" || typeof item === "number")
          ) {
            fail(`“${operator}” expects a nonempty array of values.`);
          }
        }
        else if (!["string", "number", "boolean"].includes(typeof operand) && operand !== null)
          fail(`“${operator}” expects a scalar.`);
      }
    }
  }
}

function ruleArgument(
  value: Value | undefined,
  allowed: string[] | RegExp,
  label: string,
): string | string[] {
  const validate = (item: Value | undefined) => {
    if (
      typeof item !== "string"
      || !(Array.isArray(allowed) ? allowed.includes(item) : allowed.test(item))
    ) {
      fail(`Use a supported ${label} for this scenario.`);
    }
    return item;
  };
  return Array.isArray(value) ? value.map(validate) : validate(value);
}

function rule(step: "can" | "cannot", args: Value[], builder: Builder) {
  const [rawAction, rawSubject, condition] = args;
  if (builder.kind === "claims") {
    const action = ruleArgument(
      rawAction,
      /^(read|create|update|delete|manage):[a-z][a-z0-9_]*$/,
      "action",
    );
    if (condition !== undefined)
      fail("Claims are unconditional. Use another scenario for resource conditions.");

    if (rawSubject !== undefined) {
      const subject = ruleArgument(rawSubject, ["all"], "subject");
      if (subject.length === 0) return;
    }
    builder.ability[step](action);
    return;
  }

  const action = ruleArgument(
    rawAction,
    ["read", "create", "update", "delete", "manage"],
    "action",
  );
  const subject = ruleArgument(rawSubject, /^[A-Za-z][A-Za-z0-9_]*$/, "subject");
  if (condition === undefined) {
    builder.ability[step](action, subject);
  }
  else {
    validateCondition(condition);
    builder.ability[step](action, subject, condition as Record<string, unknown>);
  }
}

function compileStatement(node: Statement, scenario: ScenarioId, bindings: string[]): Step {
  if (node.type === "EmptyStatement") return () => {};
  if (node.type === "BlockStatement") {
    const steps = node.body.map(statement => compileStatement(statement, scenario, bindings));
    return (values, builder) => {
      const local = new Map(values);
      steps.forEach(step => step(local, builder));
    };
  }
  if (node.type === "IfStatement") {
    const test = expression(node.test);
    const then = compileStatement(node.consequent, scenario, bindings);
    const otherwise = node.alternate && compileStatement(node.alternate, scenario, bindings);
    return (values, builder) =>
      test(values) ? then(values, builder) : otherwise?.(values, builder);
  }
  if (node.type === "VariableDeclaration" && node.kind === "const") {
    const declarations = node.declarations.map(({ id, init }) => {
      if (
        id.type !== "Identifier"
        || !init
        || ["user", "can", "cannot", "build"].includes(id.name)
      ) {
        fail("Use named const values for reusable conditions.");
      }
      return { name: id.name, get: expression(init) };
    });
    return values => declarations.forEach(({ name, get }) => values.set(name, get(values)));
  }
  if (
    node.type === "ExpressionStatement"
    && node.expression.type === "CallExpression"
    && !node.expression.optional
  ) {
    const { callee, arguments: args } = node.expression;
    const minArguments = scenario === "claims" ? 1 : 2;
    if (
      callee.type === "Identifier"
      && (callee.name === "can" || callee.name === "cannot")
      && args.length >= minArguments
      && args.length <= 3
    ) {
      const name = callee.name;
      if (!bindings.includes(name)) fail(`Add ${name} to the builder bindings.`);
      const getters = args.map(arg =>
        arg.type === "SpreadElement" ? fail("Use explicit rule arguments.") : expression(arg));
      return (values, builder) =>
        rule(
          name,
          getters.map(get => get(values)),
          builder,
        );
    }
  }
  return fail(`Unsupported statement (${node.type}). Use can, cannot, const, or if/else.`);
}

export function compileEditedAbility(source: string, scenario: ScenarioId): EditedAbility {
  if (source.length > maxAbilitySourceLength)
    fail("The ability definition exceeds the editor limit.");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
    },
    reportDiagnostics: true,
  });
  const error = transpiled.diagnostics?.find(
    diagnostic => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (error) fail(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  const program = abilityParser.parse(transpiled.outputText, {
    ecmaVersion: "latest",
    sourceType: "module",
    locations: true,
  });
  const [first, second] = program.body;
  const imported = first?.type === "ImportDeclaration";
  if (
    imported
    && (first.source.value !== "@casl/ability"
      || first.specifiers.some(
        specifier =>
          specifier.type !== "ImportSpecifier"
          || specifier.imported.type !== "Identifier"
          || specifier.local.name !== specifier.imported.name,
      ))
  ) {
    fail("Only named imports from @casl/ability are supported.");
  }
  const statement = imported ? second : first;
  const exported = statement?.type === "ExportNamedDeclaration";
  const method = exported ? statement.declaration : statement;
  if (
    program.body.length !== (imported ? 2 : 1)
    || method?.type !== "FunctionDeclaration"
    || method.async
    || method.generator
    || (method.id?.name !== scenario && !(exported && method.id?.name === "rulesFor"))
  ) {
    fail("Keep the single exported function named rulesFor.");
  }

  const names = method.params.map(param => (param.type === "Identifier" ? param.name : ""));
  if (names.length !== 1 || names[0] !== "user") {
    fail("Keep the original user parameter name.");
  }
  const [setup, ...statements] = method.body.body;
  const declaration
    = setup?.type === "VariableDeclaration"
      && setup.kind === "const"
      && setup.declarations.length === 1
      ? setup.declarations[0]
      : undefined;
  const init = declaration?.init;
  const factory = init?.type === "NewExpression" ? init.arguments[0] : undefined;
  if (
    declaration?.id.type !== "ObjectPattern"
    || init?.type !== "NewExpression"
    || init.callee.type !== "Identifier"
    || init.callee.name !== "AbilityBuilder"
    || init.arguments.length !== 1
    || factory?.type !== "Identifier"
    || (factory.name !== "createMongoAbility" && factory.name !== "Ability")
  ) {
    const builder
      = scenario === "claims"
        ? "AbilityBuilder<Ability<string>>(Ability)"
        : "AbilityBuilder(createMongoAbility)";
    fail(`Start with const { can, build } = new ${builder}.`);
  }
  const bindings = declaration.id.properties.map((binding) => {
    if (binding.type !== "Property" || !binding.shorthand || binding.key.type !== "Identifier")
      fail("Use shorthand builder bindings.");
    return binding.key.name;
  });
  if (
    !bindings.includes("can")
    || !bindings.includes("build")
    || bindings.some(name => !["can", "cannot", "build"].includes(name))
  ) {
    fail("Destructure can and build from AbilityBuilder. Add cannot if you need it.");
  }
  const end = statements.pop();
  if (
    end?.type !== "ReturnStatement"
    || end.argument?.type !== "CallExpression"
    || end.argument.optional
    || end.argument.arguments.length
    || end.argument.callee.type !== "Identifier"
    || end.argument.callee.name !== "build"
  ) {
    fail("End the method with return build().");
  }
  const steps = statements.map(statement => compileStatement(statement, scenario, bindings));
  return (identity) => {
    const values: Values = new Map([["user", { ...identity }]]);
    const builder: Builder
      = scenario === "claims"
        ? { kind: "claims", ability: new AbilityBuilder<Ability<string>>(Ability) }
        : { kind: "subjects", ability: new AbilityBuilder(createMongoAbility) };
    steps.forEach(step => step(values, builder));
    return builder.ability.build();
  };
}
