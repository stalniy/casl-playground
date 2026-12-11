import type { Entity } from "./model";

export function resolveEmbeddings(entities: Entity[]) {
  const identifier = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*)`;
  const entryPattern = new RegExp(`^\\s*(${identifier})\\s+as\\s+(${identifier})\\s*`, "i");
  const decode = (value: string) => value.startsWith("\"")
    ? value.slice(1, -1).replaceAll("\"\"", "\"")
    : value.replace(/[A-Z]/g, letter => letter.toLowerCase());
  for (const parent of entities) {
    parent.embeddings = [];
    const comment = parent.comment ?? "";
    const marker = comment.match(/@embed\b/);
    const fail = (entry: string): never => {
      throw new Error(`Invalid @embed on ${parent.table}: ${entry}.`);
    };
    if (!marker) continue;
    let rest = comment.slice(marker.index! + 6).trimStart();
    if (!rest.startsWith("(")) fail(rest);
    rest = rest.slice(1);
    const children = new Set<string>();
    const aliases = new Set<string>();
    while (true) {
      const match = rest.match(entryPattern);
      if (!match) fail(rest);
      const childName = decode(match![1]);
      const field = decode(match![2]);
      const child = entities.find(entity => entity.table === childName);
      if (!child || children.has(childName)) fail(match![0]);
      if (aliases.has(field) || field.startsWith("$")
        || ["__proto__", "prototype", "constructor"].includes(field)
        || parent.columns.some(column => column.name === field)) fail(match![0]);
      const foreignKeys = child!.foreignKeys
        .filter(fk => fk.target === parent.table).map(fk => fk.id);
      if (!foreignKeys.length) fail(match![0]);
      parent.embeddings.push({ field, table: childName, foreignKeys });
      children.add(childName);
      aliases.add(field);
      rest = rest.slice(match![0].length).trimStart();
      if (rest.startsWith(")")) {
        if (/@embed\b/.test(rest.slice(1))) fail("only one declaration is allowed");
        break;
      }
      if (!rest.startsWith(",")) fail(rest);
      rest = rest.slice(1);
    }
  }
}
