import type { Row, SaveEntityInstruction } from "../../app/domain";

export function collectDraftFields(draft: SaveEntityInstruction) {
  const fields: { fieldOwnerEntity: Row; field: string; path: string }[] = [];
  function collect(record: SaveEntityInstruction, prefix = "") {
    const data = record.data;
    if (data) {
      for (const field of Object.keys(data)) fields.push({ fieldOwnerEntity: data, field, path: `${prefix}${field}` });
    }
    for (const child of record.children ?? []) {
      for (const operation of child.operations) {
        if (operation.action !== "delete") collect(operation, `${prefix}${child.field}.`);
      }
    }
  }
  collect(draft);
  return fields;
}
