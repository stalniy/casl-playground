# API schema

The Service Worker serves this API under `/api/casl-playground` by default. Call it from a page controlled by the worker, or use the Request inspector to compose requests with the headers filled in.

## Request headers

| Header | Value |
| --- | --- |
| `x-playground-session` | Session ID identifying the database |
| `x-playground-scenario` | `claims`, `actions`, `rbac`, `abac`, or `rebac` |
| `x-playground-identity` | Acting User's ID |

Send all three headers except for `GET /health`. Session and identity IDs use 1–80 letters, digits, underscores, or hyphens. These are simulation inputs, not authentication credentials.

Entity operations and `GET /ability` look up the acting User and evaluate the selected scenario's policy. Session-management routes, including `POST /reset-all` and `GET /database`, still require the headers but do not look up the acting User. You can use those routes even if the previously selected User no longer exists.

## Endpoints

| Method | Path | JSON request body | Success response |
| --- | --- | --- | --- |
| GET | `/health` | — | Service name and protocol version |
| GET | `/entity-schema` | — | Entity metadata, editable `sql`, `readonlySql`, and `seeds` as a JSON-encoded string |
| POST | `/entity-schema/validate` | `{ sql, seeds }` | Metadata for the validated draft; no data replaced |
| PUT | `/entity-schema` | `{ sql, seeds }` | Applied entity metadata |
| POST | `/entity-schema/generate-seeds` | `{ sql }` | Generated seeds keyed by table name |
| GET | `/entities/:entity` | — | Array of readable records |
| GET | `/entities/:entity/:key` | — | Readable record |
| PUT | `/entities/:entity` | [Save instruction](#save-instruction) | Saved record, projected to readable fields |
| DELETE | `/entities/:entity/:key` | — | `204 No Content` |
| GET | `/users` | — | `{ users, tenants }` for choosing an acting identity |
| GET | `/ability` | — | `{ source, isDefault, rules, rulesEvaluationError? }` for the scenario and acting identity |
| PUT | `/ability` | `{ source }` with TypeScript source (up to 12,000 characters) or `null` | `{ source }` when saved, or `204 No Content` when restored to default |
| POST | `/reset-all` | — | `204 No Content`; restores the session's schema, seeds, and policies |
| GET | `/database` | — | Downloadable PostgreSQL dump (`application/sql`) |

Errors are JSON with an `error` message. Domain errors also include `kind`: `invalid` (400), `denied` (403), or `not-found` (404). Session-scoped responses include `x-playground-persistence: ok` or `failed` after session headers are validated.

## Schema and records

Schema draft requests take `sql` (1–100,000 characters, with no `DROP` keyword) and, for validation or apply, a `seeds` object mapping table names to arrays of records. Unlike `GET /entity-schema`, these requests take seeds as an object, not a string.

Entity schema metadata exposes `entities` and `rootEntityTypes`. Column types are normalized objects, such as `{ "kind": "integer", "bits": 32 }` or `{ "kind": "enum", "values": ["active", "archived"] }`. Foreign key metadata includes the constraint's `name`, `id`, `columns`, `target`, `targetSchema`, and `targetColumns`. An embedding's `foreignKeys` array contains exactly one ID: the foreign key selected by its `via` clause. See the [shared TypeScript types](../src/app/domain.ts).

Entity routes accept a root entity type name (such as `Project`) or its table name (`projects`). A record key is a URL-encoded JSON object, such as `%7B%22id%22%3A%22atlas%22%7D`. For composite keys, include all primary-key fields. List requests accept `filters.<column>` query parameters with comma-separated or repeated values. Use `filters.key` as a shortcut for a single-column primary key.

Record responses include readable fields and `$permissions` metadata. The permission entries for `read`, `create`, and `update` contain `allowed`, `defaultFieldAllowed`, and a `fields` map of boolean overrides. The `delete` entry is a boolean.

## Save instruction

A root save has `action: "create"` or `action: "update"`. An update requires a `key`. Both accept optional `data` for column values and `children` for explicit embedded operations. Each child section gives the declared `field`, a numeric `foreignKey` ID from entity metadata, and a list of operations. Child creates and updates can nest further operations; child deletes only take an action and key.

For example, to add a member to the Atlas project, use `PUT /entities/Project` with the following body, replacing `0` with the foreign key ID advertised for `members`:

```json
{
  "action": "update",
  "key": { "id": "atlas" },
  "children": [
    {
      "field": "members",
      "foreignKey": 0,
      "operations": [
        {
          "action": "create",
          "data": { "userId": "maya", "role": "projectAdmin" }
        }
      ]
    }
  ]
}
```

The parent and child operations commit together. Omitted children are preserved. An update checks that the existing root is readable and that the ability permits the write; the saved root must also be readable for the save to succeed. Creates fill bound values and use database defaults. The selected foreign key scopes child updates and deletes to the enclosing record. See the [entity route validators](../src/api/http/routes/entities.ts) and [schema route validators](../src/api/http/routes/entity-schema.ts) for the exact input schemas.
