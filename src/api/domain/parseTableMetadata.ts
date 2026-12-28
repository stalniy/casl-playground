import type { Embedding, EntityTypeMetadata, FieldBinding, Identity } from "../../app/domain";
import { failure, success, type DomainError, type Result } from "./result";

const IDENTIFIER_PATTERN = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_\u0080-\uFFFF][\w$\u0080-\uFFFF]*)`;
const BINDING_ENTRY_PATTERN = new RegExp(
  `^\\s*(${IDENTIFIER_PATTERN})\\s*=\\s*actor\\.([A-Za-z_][\\w]*)\\s*`,
);
const USER_FIELDS: readonly (keyof Identity)[] = ["id", "name", "role", "tenantId"];

const EMBEDDING_ENTRY_PATTERN = new RegExp(`^\\s*(${IDENTIFIER_PATTERN})\\s+as\\s+(${IDENTIFIER_PATTERN})\\s*`, "i");
const FORBIDDEN_FIELD_NAMES = new Set(["__proto__", "prototype", "constructor"]);

export function parseTableMetadata(entities: EntityTypeMetadata[]): Result<void, DomainError> {
  for (const entity of entities) {
    const bindings = parseBindings(entity);
    if (!bindings.ok) return bindings;
    const embeddings = parseEmbeddings(entity, entities);
    if (!embeddings.ok) return embeddings;
    entity.bindings = bindings.value;
    entity.embeddings = embeddings.value;
  }
  return success(undefined);
}

function parseBindings(entity: EntityTypeMetadata): Result<FieldBinding[], DomainError> {
  const bindings: FieldBinding[] = [];
  if (!entity.comment) return success(bindings);

  const markers = declarationMarkers(entity.comment, "bind");
  const marker = markers[0];
  if (!marker) return success(bindings);
  const invalid = (message: string) => failure("invalid", `Invalid @bind on ${entity.table}: ${message}`);
  if (markers.length > 1) return invalid("Use one comma-separated declaration.");

  let rest = entity.comment.slice(marker.index! + 5).trimStart();
  if (!rest.startsWith("(")) return invalid("Expected '('.");
  rest = rest.slice(1);

  while (true) {
    const match = rest.match(BINDING_ENTRY_PATTERN);
    if (!match) return invalid(`Invalid binding "${rest}".`);
    const column = parseIdentifier(match[1]);
    const userField = USER_FIELDS.find(field => field === match[2]);
    if (!userField) return invalid(`Unknown identity field actor.${match[2]}.`);
    if (!entity.columns.some(field => field.name === column)) {
      return invalid(`Unknown column "${column}".`);
    }
    if (bindings.some(binding => binding.column === column)) {
      return invalid(`Duplicate binding for "${column}".`);
    }
    bindings.push({ column, userField });
    rest = rest.slice(match[0].length).trimStart();
    if (rest.startsWith(")")) break;
    if (!rest.startsWith(",")) return invalid("Expected ',' or ')'.");
    rest = rest.slice(1);
  }
  return success(bindings);
}

function parseEmbeddings(
  parent: EntityTypeMetadata,
  entities: EntityTypeMetadata[],
): Result<Embedding[], DomainError> {
  const embeddings: Embedding[] = [];
  if (!parent.comment) return success(embeddings);

  const markers = declarationMarkers(parent.comment, "embed");
  const marker = markers[0];
  if (!marker) return success(embeddings);

  const invalid = (message: string) => failure("invalid", `Invalid @embed on ${parent.table}: ${message}`);

  let rest = parent.comment.slice(marker.index! + 6).trimStart();
  if (!rest.startsWith("(")) {
    return invalid(`Invalid embedding declaration: expects "(" but found ${rest[0]}`);
  }
  rest = rest.slice(1);

  const children = new Set<string>();
  const aliases = new Set<string>();
  while (true) {
    const match = rest.match(EMBEDDING_ENTRY_PATTERN);
    if (!match) {
      return invalid(`Invalid embedding "${rest}"`);
    }

    const childName = parseIdentifier(match[1]);
    const field = parseIdentifier(match[2]);
    const childEntity = entities.find(entity => entity.table === childName);

    if (!childEntity) {
      return invalid(`Unknown "${childName}" entity referenced in embeddings of table ${parent.table}`);
    }
    if (children.has(childName)) {
      return invalid(`Embeddings can embed the same table only once: ${childName}`);
    }
    if (FORBIDDEN_FIELD_NAMES.has(field) || field.startsWith("$")) {
      return invalid(`Embedded table "${childName}" referenced field cannot start with "$" or be named as ${[...FORBIDDEN_FIELD_NAMES].join(", ")}`);
    }

    if (aliases.has(field)) {
      return invalid(`Embedded table "${childName}" referenced as "${field}" conflicts with another embedded reference.`);
    }

    const hasConflictWithExistingColumnName = parent.columns.some(
      column => column.name === field,
    );
    if (hasConflictWithExistingColumnName) {
      return invalid(`Embedded table "${childName}" referenced as "${field}" conflicts with table column of the same name.`);
    }

    const foreignKeys = childEntity.foreignKeys
      .filter(fk => fk.target === parent.table)
      .map(fk => fk.id);
    if (!foreignKeys.length) {
      return invalid(`Embedded table "${childName}" doesn't have foreign keys on "${parent.table}".`);
    }

    embeddings.push({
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
        return invalid("Specify embedded tables via comma: @embed(table1 as referenceField, table2 as referenceField2)");
      }
      break;
    }

    if (!rest.startsWith(",")) {
      return invalid(`Invalid embedding for "${parent.table}": expected "," or ")" found ${rest[0]}`);
    }

    rest = rest.slice(1);
  }
  return success(embeddings);
}

function parseIdentifier(value: string) {
  return value.startsWith("\"")
    ? value.slice(1, -1).replaceAll("\"\"", "\"")
    : value.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

function declarationMarkers(comment: string, marker: string) {
  const pattern = new RegExp(`"(?:[^"]|"")*"|@${marker}\\b`, "g");
  return [...comment.matchAll(pattern)].filter(match => match[0] === `@${marker}`);
}
