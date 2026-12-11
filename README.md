# CASL Playground

An interactive, browser-local authorization playground. The application, API, and request inspector share a CASL ability and a PGlite PostgreSQL database. Data stays in IndexedDB for each session and scenario.

## Run

```sh
npm install
npm run dev
```

Open the local Vite URL. Use `npm run build`, `npm test`, `npm run typecheck`, and `npm run lint` to check a change. Browser tests use `npm run test:e2e`. Set `CASL_E2E_PORT` if port 4173 is occupied.

## Use the playground

- **Application** shows every table derived from the active PostgreSQL schema. Choose an acting User, inspect records with the eye button, and create, edit, or delete records where the ability permits it. Membership tables use the same CRUD interface as other entities.
- **Settings → Authorization** edits the CASL policy for the selected scenario. Saving validates the policy against current users and tables. The policy controls the UI, API, and SQL list filters.
- **Settings → Schema / Seeds** shows the read-only built-in `users` statement, editable SQL for other tables, and editable JSON seed collections. Generate sample seeds from draft SQL, or provide your own. Apply validates both drafts, asks for confirmation, then replaces only that scenario’s database. It keeps the saved policy. Reset scenario restores the default schema, seeds, and policy.
- **Request inspector** shows the actual API request, authorization decisions, and SQL statements. Compose and replay requests to compare acting identities and policies.

The default model includes Project, Workspace, User, ProjectMembership, and WorkspaceMembership. The built-in User table has `id`, `name`, `role`, and `tenantId`. Editable `role` and `tenant` enum types determine the available labels. Each table needs a primary key. A table with a single `id` primary key must declare a text UUID-generating default, for example `id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text`. Composite primary keys are supplied by the author. Seeds may use explicit IDs.

Foreign-key columns show links to readable related records. Restricted targets show “Restricted record.” Record forms offer selects for readable foreign-key targets. Declare embedded child collections on a parent table with a PostgreSQL comment, for example:

```sql
COMMENT ON TABLE projects IS '@embed(project_memberships as members)';
COMMENT ON TABLE users IS '@embed(project_memberships as memberships)';
```

Only declared collections appear as embedded forms. Each child uses its own permissions; readable parents can manage permitted children without parent update access. Additions, edits, and removals are staged until Save and commit atomically. Cancel discards the draft. Existing child keys and the enclosing parent reference are fixed; replace a membership with Remove and Add to change its referenced user or project. Nested declarations expand until an entity repeats on the form path.

## API

The default API base is `/api/casl-playground`. Requests carry `x-playground-session`, `x-playground-scenario`, and `x-playground-identity` headers. The browser Service Worker serves the API; the [request inspector](#use-the-playground) can create requests without setting headers manually.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/model` | Active entity metadata, SQL, and seeds |
| POST | `/model/validate` | Validate a draft without replacing data |
| PUT | `/model` | Apply SQL and seeds |
| POST | `/model/generate-seeds` | Generate deterministic draft seeds |
| GET | `/entities/:entity` | Authorized list with a SQL ability predicate |
| GET, PATCH, DELETE | `/entities/:entity/:key` | Read or mutate one record |
| POST | `/entities/:entity` | Create one record |
| POST | `/entities/:entity/save` | Atomically save a parent and explicit embedded operations |
| PATCH | `/entities/:entity/:key/relations/:child/:fk` | Atomically assign inverse children |
| GET | `/users` | Acting identity directory |
| GET, PUT, DELETE | `/ability` | Read, save, or restore a policy |
| POST | `/reset`, `/reset-all` | Reset scenario or session |
| GET | `/database` | Download a PostgreSQL SQL dump |

A record key is a URL-encoded JSON object, such as `%7B%22id%22%3A%22atlas%22%7D`. Composite keys include every primary-key field.

The atomic save body uses `action` (`create` or `update`), an existing record `key` for updates, optional changed scalar `data`, and optional `children`. Each child section supplies the declared `field` alias, a `foreignKey` ID from model metadata, and explicit `operations` with `action` (`create`, `update`, or `delete`), `key`, `data`, and further `children`. Omitted children are preserved. Authorization uses the database state at the beginning of the save, including effective defaults and bound parent keys.

## Architecture

- `src/components/pm-app/` renders generated entity navigation, tables, forms, and resource dialogs.
- `src/components/playground/` owns scenario selection, Settings, Monaco editors, and browser state.
- `src/components/request-inspector/` renders captured requests and trace details.
- `src/api/db/` owns PostgreSQL schema creation, introspection, seed generation, predicates, and snapshots.
- `src/api/services/` owns authorization, policy validation, and generic entity operations.
- `src/runtime/` registers and runs the Service Worker.

The worker serializes writes per session and persists a snapshot after successful mutations. Schema application builds and validates a separate PGlite database, then writes its snapshot only after validation succeeds. Existing development SQLite snapshots are not migrated.

Edited policies run in a fresh dedicated worker with bundled CASL. TypeScript syntax is erased without type checking; `export function rulesFor(user)` must synchronously return a bundled CASL ability. CASL bindings require explicit named imports from `@casl/ability`, with aliases supported. Unsupported entry point declarations report `invalid_source`; saved source is preserved without automatic normalization. Only validated plain rules cross into the page or Service Worker, where a fresh ability uses the scenario defaults. Rule results are limited to 1,024 rules, 256 KiB of UTF-8 JSON, and 32 nested containers.

The Service Worker serves the self-contained execution script at `<api-base>/runtime/ability-worker.js` with its own CSP blocking network access, script imports, and child workers. `createPlaygroundFetchHandler` also serves this route in host-managed integrations. Each API evaluation is bound to the requesting page through a private message port and unique job ID; the Service Worker supplies the saved source and database identity. Pages connect the execution broker through the playground component. The runtime protocol is version 4.

Each evaluation has a 2,000 ms caller deadline. Workers are terminated after success, failure, cancellation, or timeout. Policy failures return JSON with `error` and a stable `code`: `invalid_source` or `invalid_rules` (400), `evaluation_timeout` (504), or `worker_unavailable` (503). Failed saves preserve the saved policy. Reading, replacing, and restoring policies remain available when a saved policy fails.
