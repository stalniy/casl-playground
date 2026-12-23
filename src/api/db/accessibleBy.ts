import type { AnyAbility } from "@casl/ability";
import { rulesToAST } from "@casl/ability/extra";
import type { RelationMetadata } from "@ucast/sql";
import { allInterpreters, createSqlInterpreter, pg } from "@ucast/sql";
import type { Action, ResourceType, ScenarioId, Value } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";
import { EntitySchema } from "../domain/entity-schema";
import { quote } from "./postgres-schema";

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
  options: { alias?: string; offset?: number } = {},
) {
  const entity = entitySchema.getEntityType(type);
  if (!entity) throw new Error(`Unknown entity type "${type}".`);

  const target = ruleTarget(scenario, action, type);
  const ast = rulesToAST(ability, target.action, target.type);
  if (!ast) return { sql: "0 = 1", params: [], ast };
  if (ast.operator === "and" && Array.isArray(ast.value) && ast.value.length === 0) {
    return { sql: "1 = 1", params: [], ast };
  }
  const [sql, params] = toSQLWhere(ast, {
    ...pg,
    alias: options.alias ?? entity.table,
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
  return { sql, params: params as Value[], ast };
}

function relationsFor(entitySchema: EntitySchema, type: string): Record<string, RelationMetadata> {
  const entityType = entitySchema.getEntityType(type);
  if (!entityType) throw new Error(`Unknown entity type "${type}".`);

  const relations: Record<string, RelationMetadata> = {};
  for (const child of entitySchema.getEntityTypes())
    for (const fk of child.foreignKeys) {
      if (fk.target !== entityType.table) continue;
      const relation: RelationMetadata = {
        relatedTable: child.table,
        ownField: fk.targetColumns,
        relatedField: fk.columns,
        metadata: { resolveRelation: name => relationsFor(entitySchema, child.name)[name] },
      };
      relations[child.table] = relation;
      const short = child.table.startsWith(`${entityType.table.replace(/s$/, "")}_`)
        ? child.table.slice(entityType.table.replace(/s$/, "").length + 1)
        : "";
      if (short) relations[short] = relation;
    }
  return relations;
}
