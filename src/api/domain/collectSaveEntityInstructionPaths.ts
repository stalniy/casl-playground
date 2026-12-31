import type { SaveEntityInstruction } from "../../app/domain.ts";

export function collectSaveEntityInstructionPaths(draft: SaveEntityInstruction) {
  const paths = new Set<string>();
  function collect(record: SaveEntityInstruction, prefix = "") {
    for (const field of Object.keys(record.data ?? {})) paths.add(`${prefix}${field}`);
    for (const child of record.children ?? []) {
      const embeddedRecordPath = `${prefix}${child.field}`;
      for (const operation of child.operations) {
        if (operation.action !== "update") paths.add(embeddedRecordPath);
        if (operation.action !== "delete") collect(operation, `${embeddedRecordPath}.`);
      }
    }
  }
  collect(draft);
  return [...paths];
}
