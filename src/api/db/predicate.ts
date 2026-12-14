import type { AnyAbility } from "@casl/ability";
import { rulesToAST } from "@casl/ability/extra";
import type { RelationMetadata } from "@ucast/sql";
import { allInterpreters, createSqlInterpreter, pg } from "@ucast/sql";
import { quote, type Value, type DataModel } from "./model";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";

const toSQLWhere = createSqlInterpreter({
  ...allInterpreters,
  elemMatch: allInterpreters.some,
});

export function accessibleBy(
  ability: AnyAbility,
  scenario: ScenarioId,
  action: Action,
  type: ResourceType,
  model: DataModel,
  options: { alias?: string; offset?: number } = {},
) {
  const entity = model.entities.find(item => item.name === type);
  if (!entity) throw new Error(`Unknown entity ${type}.`);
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
      resolveRelation: name =>
        relationsFor(model, type)[name]
        ?? (() => {
          throw new Error(`Unsupported relation predicate ${name} on ${type}.`);
        })(),
    },
  });
  return { sql, params: params as Value[], ast };
}

function relationsFor(model: DataModel, type: string): Record<string, RelationMetadata> {
  const entity = model.entities.find(item => item.name === type);
  if (!entity) throw new Error(`Unknown entity ${type}.`);
  const relations: Record<string, RelationMetadata> = {};
  for (const child of model.entities)
    for (const fk of child.foreignKeys) {
      if (fk.target !== entity.table) continue;
      const relation: RelationMetadata = {
        relatedTable: child.table,
        ownField: fk.targetColumns,
        relatedField: fk.columns,
        metadata: { resolveRelation: name => relationsFor(model, child.name)[name] },
      };
      relations[child.table] = relation;
      const short = child.table.startsWith(`${entity.table.replace(/s$/, "")}_`)
        ? child.table.slice(entity.table.replace(/s$/, "").length + 1)
        : "";
      if (short) relations[short] = relation;
    }
  return relations;
}
