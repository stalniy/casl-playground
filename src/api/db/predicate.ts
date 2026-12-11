import type { AnyAbility } from "@casl/ability";
import { rulesToAST } from "@casl/ability/extra";
import type { RelationMetadata } from "@ucast/sql";
import { allInterpreters, createSqlInterpreter, pg, sqlite } from "@ucast/sql";
import type { SqlValue } from "sql.js";
import type { Action, ResourceType, ScenarioId } from "../../app/domain";
import { ruleTarget } from "../../auth/enforcement";
import type { DataModel } from "./model";

const legacyModel: DataModel = {
  entities: [
    { name: "Project", table: "projects", columns: [], key: ["id"], rowid: false, foreignKeys: [] },
    {
      name: "Workspace",
      table: "workspaces",
      columns: [],
      key: ["id"],
      rowid: false,
      foreignKeys: [],
    },
    {
      name: "ProjectMembership",
      table: "project_memberships",
      columns: [],
      key: ["projectId", "userId"],
      rowid: false,
      foreignKeys: [
        { id: 0, columns: ["projectId"], target: "projects", targetColumns: ["id"], unique: false },
      ],
    },
  ],
};

function relationsFor(model: DataModel, type: string): Record<string, RelationMetadata> {
  const entity = model.entities.find(item => item.name === type);
  if (!entity) throw new Error(`Unknown entity ${type}.`);
  const relations: Record<string, RelationMetadata> = {};
  for (const child of model.entities)
    for (const fk of child.foreignKeys) {
      if (fk.target !== entity.table || fk.columns.length !== 1 || fk.targetColumns.length !== 1)
        continue;
      const relation = {
        relatedTable: child.table,
        ownField: fk.targetColumns[0],
        relatedField: fk.columns[0],
        metadata: {},
      };
      relations[child.table] = relation;
      const short = child.table.startsWith(`${entity.table.replace(/s$/, "")}_`)
        ? child.table.slice(entity.table.replace(/s$/, "").length + 1)
        : "";
      if (short) relations[short] = relation;
    }
  return relations;
}

const toSQLWhere = createSqlInterpreter({
  ...allInterpreters,

  elemMatch: allInterpreters.some,
});

export function tableFor(type: ResourceType) {
  return legacyModel.entities.find(entity => entity.name === type)?.table ?? type.toLowerCase();
}

export function accessibleBy(
  ability: AnyAbility,
  scenario: ScenarioId,
  action: Action,
  type: ResourceType,
  model: DataModel = legacyModel,
  dialect: "sqlite" | "postgres" = "sqlite",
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
    ...(dialect === "postgres" ? pg : sqlite),
    alias: entity.table,
    metadata: {
      resolveRelation: name =>
        relationsFor(model, type)[name]
        ?? (() => {
          throw new Error(`Unsupported relation predicate ${name} on ${type}.`);
        })(),
    },
  });
  return { sql, params: params as SqlValue[], ast };
}
