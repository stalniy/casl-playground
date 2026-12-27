import type { Column, EntitySchema, ScenarioId } from "../../app/domain";

export function abilityTypes(
  { entities, rootEntityTypes }: EntitySchema,
  scenario: ScenarioId,
): string {
  const definitions = entities.map((entity) => {
    const fields = new Map(entity.columns.map(column => [column.name, columnType(column)]));
    for (const embedding of entity.embeddings ?? []) {
      fields.set(embedding.field, `RecordTypes[${JSON.stringify(embedding.entityTypeName)}][]`);
    }
    for (const child of entities) {
      if (!child.foreignKeys.some(fk => fk.target === entity.table))
        continue;
      if (entity.embeddings?.some(embedding => embedding.table === child.table))
        continue;
      const related = `RecordTypes[${JSON.stringify(child.name)}][]`;
      if (!fields.has(child.table)) fields.set(child.table, related);
      const prefix = `${entity.table.replace(/s$/, "")}_`;
      if (child.table.startsWith(prefix)) {
        const short = child.table.slice(prefix.length);
        if (!fields.has(short)) fields.set(short, related);
      }
    }
    return `  ${JSON.stringify(entity.name)}: {\n${[...fields].map(([name, type]) =>
      `    ${JSON.stringify(name)}: ${type};`).join("\n")}\n  };`;
  }).join("\n");
  const aliases = entities.filter(entity =>
    !["RecordTypes", "EntityTypes", "AppAbility", "AppAction", "AppSubject"].includes(entity.name))
    .map(entity => `export type ${entity.name} = RecordTypes[${JSON.stringify(entity.name)}];`)
    .join("\n");
  const ability = scenario === "claims"
    ? "import('@casl/ability').Ability<`${AppAction}:${Lowercase<keyof EntityTypes & string>}`>"
    : "import('@casl/ability').MongoAbility<[AppAction, AppSubject | 'all']>";
  const subjects = rootEntityTypes.map(entity => JSON.stringify(entity.name)).join(" | ") || "never";
  return `interface RecordTypes {\n${definitions}\n}
export type EntityTypes = Pick<RecordTypes, ${subjects}>;
${aliases}
export type AppAction = 'read' | 'create' | 'update' | 'delete' | 'manage';
export type AppSubject = {
  [K in keyof EntityTypes]: EntityTypes[K] & import('@casl/ability').ForcedSubject<K>
}[keyof EntityTypes];
export type AppAbility = ${ability};
`;
}

function columnType(column: Column): string {
  const type = column.type.toLowerCase();

  let value: string;
  if (column.enumValues) {
    value = column.enumValues.map(item => JSON.stringify(item)).join(" | ");
  }
  else if (type.endsWith("[]")) {
    value = `(${columnType({ ...column, type: type.slice(0, -2), notNull: true })})[]`;
  }
  else if (/^(smallint|integer|bigint|numeric|decimal|real|double precision|float)/.test(type)) {
    value = "number";
  }
  else if (type === "boolean") {
    value = "boolean";
  }
  else if (/^jsonb?$/.test(type)) {
    value = "unknown";
  }
  else {
    value = "string";
  }

  return column.notNull ? value : `${value} | null`;
}
