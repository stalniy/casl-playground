import type { SaveEntityInstruction } from "../../app/domain";

export function collectDraftFieldPaths(draft: SaveEntityInstruction) {
  const paths = new Set<string>();
  function collect(record: SaveEntityInstruction, prefix = "") {
    for (const field of Object.keys(record.data ?? {})) paths.add(`${prefix}${field}`);
    for (const child of record.children ?? []) {
      for (const operation of child.operations) {
        if (operation.action !== "delete") collect(operation, `${prefix}${child.field}.`);
      }
    }
  }
  collect(draft);
  return [...paths];
}
