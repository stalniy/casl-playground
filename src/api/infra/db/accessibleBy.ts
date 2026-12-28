import type { AnyAbility } from "@casl/ability";
import { rulesToCondition } from "@casl/ability/extra";
import { buildAnd, buildOr, CompoundCondition, type Condition } from "@ucast/core";
import type { RelationMetadata } from "@ucast/sql";
import { allInterpreters, createSqlInterpreter, pg } from "@ucast/sql";
import type { Action, ResourceType, ScenarioId, Value } from "../../../app/domain";
import { ruleTarget } from "../../../app/inspectAbility";
import type { EntitySchema, EntityType } from "../../domain/EntitySchema";
import { quote } from "./createDbAdapter";

const toSQLWhere = createSqlInterpreter({
  ...allInterpreters,
  elemMatch: allInterpreters.some,
});

export function accessibleBy(
  ability: AnyAbility,
  scenario: ScenarioId,
  action: Action,
  type: ResourceType,
  entitySchema: EntitySchema,
  options: { alias?: string; offset?: number; field?: string; defaultFieldOnly?: boolean } = {},
) {
  const entity = entitySchema.getEntityType(type);
  if (!entity) throw new Error(`Unknown entity type "${type}".`);

  const target = ruleTarget(scenario, action, type);
  const applicableRules = ability.rulesFor(target.action, target.type, options.field);
  const rules = options.defaultFieldOnly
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
    alias: options.alias ?? entity.metadata.table,
    escapeIdentifier: quote,
    paramPlaceholder: index => `$${index + (options.offset ?? 0)}`,
    metadata: {
      resolveRelation(name) {
        const relation = relationsFor(entitySchema, type)[name];
        if (relation) return relation;
        throw new Error(`Unsupported relation predicate "${name}" on "${type}".`);
      },
    },
  });
  return { sql, params: params as Value[], ast, rules };
}

const RELATIONS_PER_TYPE = new WeakMap<EntityType, Record<string, RelationMetadata>>();
function relationsFor(entitySchema: EntitySchema, type: string): Record<string, RelationMetadata> {
  const entityType = entitySchema.getEntityTypeOrThrow(type);
  let relations = RELATIONS_PER_TYPE.get(entityType);
  if (relations) return relations;

  const { table, embeddings } = entityType.metadata;
  relations = {};
  const embeddedRelations: Record<string, RelationMetadata> = {};
  for (const child of entitySchema.listEntityTypeMetadata()) {
    for (const fk of child.foreignKeys) {
      if (fk.target !== table) continue;
      const relation: RelationMetadata = {
        relatedTable: child.table,
        ownField: fk.targetColumns,
        relatedField: fk.columns,
        metadata: { resolveRelation: name => relationsFor(entitySchema, child.name)[name] },
      };
      relations[child.table] = relation;
      const short = child.table.startsWith(`${table.replace(/s$/, "")}_`)
        ? child.table.slice(table.replace(/s$/, "").length + 1)
        : "";
      if (short) relations[short] = relation;
      const embedding = embeddings?.find(item =>
        item.table === child.table && item.foreignKeys.includes(fk.id));
      if (embedding) embeddedRelations[embedding.field] = relation;
    }
  }

  Object.assign(relations, embeddedRelations);
  RELATIONS_PER_TYPE.set(entityType, relations);

  return relations;
}
