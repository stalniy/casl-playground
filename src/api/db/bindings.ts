import type { EntityType, Identity } from "../../app/domain";
import { declarationMarkers, IDENTIFIER_PATTERN, parseIdentifier } from "./table-comments";

const ENTRY_PATTERN = new RegExp(
  `^\\s*(${IDENTIFIER_PATTERN})\\s*=\\s*user\\.([A-Za-z_][\\w]*)\\s*`,
);
const USER_FIELDS: readonly (keyof Identity)[] = ["id", "name", "role", "tenantId"];

export function parseBindings(entities: EntityType[]) {
  for (const entity of entities) {
    entity.bindings = [];
    if (!entity.comment) continue;

    const markers = declarationMarkers(entity.comment, "bind");
    const marker = markers[0];
    if (!marker) continue;
    const invalid = (message: string) => new Error(`Invalid @bind on ${entity.table}: ${message}`);
    if (markers.length > 1) throw invalid("Use one comma-separated declaration.");

    let rest = entity.comment.slice(marker.index! + 5).trimStart();
    if (!rest.startsWith("(")) throw invalid("Expected '('.");
    rest = rest.slice(1);

    while (true) {
      const match = rest.match(ENTRY_PATTERN);
      if (!match) throw invalid(`Invalid binding "${rest}".`);
      const column = parseIdentifier(match[1]);
      const userField = USER_FIELDS.find(field => field === match[2]);
      if (!userField) throw invalid(`Unknown identity field user.${match[2]}.`);
      if (!entity.columns.some(field => field.name === column)) {
        throw invalid(`Unknown column "${column}".`);
      }
      if (entity.bindings.some(binding => binding.column === column)) {
        throw invalid(`Duplicate binding for "${column}".`);
      }
      entity.bindings.push({ column, userField });
      rest = rest.slice(match[0].length).trimStart();
      if (rest.startsWith(")")) break;
      if (!rest.startsWith(",")) throw invalid("Expected ',' or ')'.");
      rest = rest.slice(1);
    }
  }
}
