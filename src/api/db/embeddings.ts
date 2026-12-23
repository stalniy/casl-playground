import { EntityType } from "../../app/domain";

import { declarationMarkers, IDENTIFIER_PATTERN, parseIdentifier } from "./table-comments";
const EMBEDDING_ENTRY_PATTERN = new RegExp(`^\\s*(${IDENTIFIER_PATTERN})\\s+as\\s+(${IDENTIFIER_PATTERN})\\s*`, "i");
const FORBIDDEN_FIELD_NAMES = new Set(["__proto__", "prototype", "constructor"]);

export function parseEmbeddings(entities: EntityType[]) {
  for (const parent of entities) {
    parent.embeddings = [];
    if (!parent.comment) continue;

    const markers = declarationMarkers(parent.comment, "embed");
    const marker = markers[0];
    if (!marker) continue;

    const invalid = (message: string) => new Error(`Invalid @embed on ${parent.table}: ${message}`);

    let rest = parent.comment.slice(marker.index! + 6).trimStart();
    if (!rest.startsWith("(")) {
      throw invalid(`Invalid embedding declaration: expects "(" but found ${rest[0]}`);
    }
    rest = rest.slice(1);

    const children = new Set<string>();
    const aliases = new Set<string>();
    while (true) {
      const match = rest.match(EMBEDDING_ENTRY_PATTERN);
      if (!match) {
        throw invalid(`Invalid embedding "${rest}"`);
      }

      const childName = parseIdentifier(match[1]);
      const field = parseIdentifier(match[2]);
      const childEntity = entities.find(entity => entity.table === childName);

      if (!childEntity) {
        throw invalid(`Unknown "${childName}" entity referenced in embeddings of table ${parent.table}`);
      }
      if (children.has(childName)) {
        throw invalid(`Embeddings can embed the same table only once: ${childName}`);
      }
      if (FORBIDDEN_FIELD_NAMES.has(field) || field.startsWith("$")) {
        throw invalid(`Embedded table "${childName}" referenced field cannot start with "$" or be named as ${[...FORBIDDEN_FIELD_NAMES].join(", ")}`);
      }

      if (aliases.has(field)) {
        throw invalid(`Embedded table "${childName}" referenced as "${field}" conflicts with another embedded reference.`);
      }

      const hasConflictWithExistingColumnName = parent.columns.some(
        column => column.name === field,
      );
      if (hasConflictWithExistingColumnName) {
        throw invalid(`Embedded table "${childName}" referenced as "${field}" conflicts with table column of the same name.`);
      }

      const foreignKeys = childEntity.foreignKeys
        .filter(fk => fk.target === parent.table)
        .map(fk => fk.id);
      if (!foreignKeys.length) {
        throw invalid(`Embedded table "${childName}" doesn't have foreign keys on "${parent.table}".`);
      }

      parent.embeddings.push({
        field,
        entityTypeName: childEntity.name,
        table: childName,
        foreignKeys,
      });

      children.add(childName);
      aliases.add(field);

      rest = rest.slice(match[0].length).trimStart();
      if (rest.startsWith(")")) {
        if (markers.length > 1) {
          throw invalid("Specify embedded tables via comma: @embed(table1 as referenceField, table2 as referenceField2)");
        }
        break;
      }

      if (!rest.startsWith(",")) {
        throw invalid(`Invalid embedding for "${parent.table}": expected "," or ")" found ${rest[0]}`);
      }

      rest = rest.slice(1);
    }
  }
}
