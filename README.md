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

Foreign-key columns show links to readable related records. Restricted targets show “Restricted record.” Record forms offer selects for readable foreign-key targets and multi-selects for inverse collections. Declare an array field with a comment such as `-- @relation projects.members -> users via project_memberships(projectId, userId)`. The two join columns must be foreign keys to the owner and target keys and have a unique constraint together. For child-foreign-key storage, use `-- @relation teams.tasks -> tasks via tasks(team_id)`. Separate composite foreign-key columns with `+`. Array values contain target key objects; omission preserves assignments and an empty array clears them. Restricted assignments disable that field so saving other changes preserves them.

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
| PATCH | `/entities/:entity/:key/relations/:child/:fk` | Atomically assign inverse children |
| GET | `/users` | Acting identity directory |
| GET, PUT, DELETE | `/ability` | Read, save, or restore a policy |
| POST | `/reset`, `/reset-all` | Reset scenario or session |
| GET | `/database` | Download a PostgreSQL SQL dump |

A record key is a URL-encoded JSON object, such as `%7B%22id%22%3A%22atlas%22%7D`. Composite keys include every primary-key field.

## Architecture

- `src/components/pm-app/` renders generated entity navigation, tables, forms, and resource dialogs.
- `src/components/playground/` owns scenario selection, Settings, Monaco editors, and browser state.
- `src/components/request-inspector/` renders captured requests and trace details.
- `src/api/db/` owns PostgreSQL schema creation, introspection, seed generation, predicates, and snapshots.
- `src/api/services/` owns authorization, policy validation, and generic entity operations.
- `src/runtime/` registers and runs the Service Worker.

The worker serializes writes per session and persists a snapshot after successful mutations. Schema application builds and validates a separate PGlite database, then writes its snapshot only after validation succeeds. Existing development SQLite snapshots are not migrated.
