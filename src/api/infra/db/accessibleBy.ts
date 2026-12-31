import type { AnyAbility } from "@casl/ability";
import { rulesToCondition } from "@casl/ability/extra";
import { buildAnd, buildOr, CompoundCondition, type Condition } from "@ucast/core";
import type { RelationMetadata } from "@ucast/sql";
import { allInterpreters, createSqlInterpreter, pg } from "@ucast/sql";
import type { Action, ScenarioId, Value } from "../../../app/domain.ts";
import { ruleTarget } from "../../../app/inspectAbility.ts";
import type { EntityType } from "../../domain/EntitySchema.ts";
import { quote } from "./quote.ts";

const toSQLWhere = createSqlInterpreter({
  ...allInterpreters,
  elemMatch: allInterpreters.some,
});

export function accessibleBy(
  ability: AnyAbility,
  scenario: ScenarioId,
  action: Action,
  entityType: EntityType,
  options: { alias?: string; offset?: number; field?: string; nonRestrictedFields?: boolean } = {},
) {
  const { name, table } = entityType.metadata;
  const target = ruleTarget(scenario, action, name);
  const applicableRules = ability.rulesFor(target.action, target.type, options.field);
  const rules = options.nonRestrictedFields
    ? applicableRules.filter(rule => !rule.fields)
    : applicableRules;
  const ast = rulesToCondition<AnyAbility, Condition, Condition>(
    rules,
    (rule) => {
      if (!rule.ast) throw new Error(`Ability rule "${JSON.stringify(rule)}" does not have "ast" property. So, cannot be used to generate AST`);
      return rule.inverted ? new CompoundCondition("not", [rule.ast]) : rule.ast;
    },
    { and: buildAnd, or: buildOr, empty: () => buildAnd([]) },
  );
  if (!ast) return { sql: "0 = 1", params: [], ast, rules };
  if (ast.operator === "and" && Array.isArray(ast.value) && ast.value.length === 0) {
    return { sql: "1 = 1", params: [], ast, rules };
  }
  const [sql, params] = toSQLWhere(ast, {
    ...pg,
    alias: options.alias ?? table,
    escapeIdentifier: quote,
    paramPlaceholder: index => `$${index + (options.offset ?? 0)}`,
    metadata: {
      resolveRelation(relationName) {
        const relation = relationMetadata(entityType, relationName);
        if (relation) return relation;
        throw new Error(`Unsupported relation predicate "${relationName}" on "${name}".`);
      },
    },
  });
  return { sql, params: params as Value[], ast, rules };
}

function relationMetadata(entityType: EntityType, name: string): RelationMetadata | undefined {
  const relation = entityType.resolveRelation(name);
  if (!relation) return undefined;
  const { source, foreignKey } = relation;
  return {
    relatedTable: source.metadata.table,
    ownField: foreignKey.targetColumns,
    relatedField: foreignKey.columns,
    metadata: { resolveRelation: name => relationMetadata(source, name) },
  };
}
