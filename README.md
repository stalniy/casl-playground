# CASL Playground

An interactive, browser-local authorization playground. The application, API, and request inspector share a CASL ability and a PGlite PostgreSQL database. Data stays in IndexedDB in one database per session ID on the origin, shared across scenarios and tabs. Saved authorization policies are scoped to each scenario. The new persistence format starts with the default schema and seeds.

## Run

```sh
npm install
npm run dev
```

Open the local Vite URL. Use `npm run build`, `npm test`, `npm run typecheck`, and `npm run lint` to check a change. Browser tests use `npm run test:e2e`. Set `CASL_E2E_PORT` if port 4173 is occupied.

Ability code is transpiled from TypeScript and executed with `new Function`, with named imports from the bundled CASL and UCAST packages. Browser APIs that can send requests or access the page are replaced with throwing stubs, including global aliases such as `window` and `globalThis`. These stubs are not a security sandbox: JavaScript constructor escapes remain possible, and unrestricted loops can block execution. The CSP restricts connections to the same origin and permits evaluation. Vite development and preview servers send the policy as a response header; built HTML also includes it as a meta tag. For production, use the generated `dist/_headers` on a compatible host, or configure the equivalent `Content-Security-Policy` header for every response, including service worker scripts. Hosts embedding the component must apply this policy to their pages and worker scripts as well.

## Deployment

When Release Please creates a release on `main`, the release workflow builds the tagged source and deploys `dist` to the Cloudflare Pages project `casl-playground`. It does not publish to npm.

Create the Pages project with `main` as its production branch. In the GitHub `cloudflare-pages` environment, set the `CLOUDFLARE_API_TOKEN` secret with Cloudflare Pages Edit permission and the `CLOUDFLARE_ACCOUNT_ID` variable. The deployment uploads the built assets, including the generated `_headers` file.

## Use the playground

- **Application** shows the top-level entities derived from the active PostgreSQL schema. Choose an acting User, inspect records with the eye button, and create, edit, or delete records where the ability permits it. Embedded membership tables are managed in their enclosing record forms.
- **Settings → Authorization** edits the CASL policy for the selected scenario. Saving validates the policy against current users and tables. The policy controls the UI, API, and SQL list filters.
- **Settings → Schema / Seeds** shows the read-only built-in `users` statement, editable SQL for other tables, and editable JSON seed collections. Generate sample seeds from draft SQL, or provide your own. Apply validates both drafts, asks for confirmation, then creates a new session with the supplied schema and records and copies every saved policy. Restore default in the ability editor resets only the selected scenario’s policy. Reset session creates a new session with the default schema, seeds, and policies. Previous sessions remain accessible by their original IDs. The standalone playground remembers the active session across reloads. Embedded playgrounds expose the active ID through the `session` property and emit `casl-session-change` when it changes.
- **Request inspector** shows the actual API request, authorization decisions, and SQL statements. Compose and replay requests to compare acting identities and policies.

The default model includes Project, Workspace, User, and WorkspaceMembership as top-level entities, with ProjectMembership embedded in Project. The built-in User table has `id`, `name`, `role`, and `tenantId`. The built-in table starts with text columns for `role` and `tenantId`. The default editable SQL defines `role` and `tenant` enums and uses `ALTER TABLE users` to restrict these columns to their labels. You can change or remove these statements to choose your own constraints. Each table needs a primary key. A table with a single `id` primary key must declare a text UUID-generating default, for example `id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text`. Composite primary keys are supplied by the author. Seeds may use explicit IDs.

Foreign-key columns show links to readable related records. Restricted targets show “Restricted record.” Record forms offer selects for readable foreign-key targets. Declare embedded child collections on a parent table with a PostgreSQL comment, for example:

```sql
COMMENT ON TABLE projects IS '@embed(project_memberships as members)';
COMMENT ON TABLE users IS '@embed(project_memberships as memberships)';
```

Only declared collections appear as embedded forms. Embedded records inherit their enclosing parent’s permissions. Reading a parent reveals its embedded records, and creating or updating a parent allows the corresponding embedded changes. Embedded records are excluded from the application’s entity navigation and ability subjects. Additions, edits, and removals are staged until Save and commit atomically. Cancel discards the draft. Existing child keys and the enclosing parent reference are fixed; replace a membership with Remove and Add to change its referenced user or project. Nested declarations expand until an entity repeats on the form path.

Use a table comment to bind columns to the acting user's identity when creating records, including embedded records:

```sql
COMMENT ON TABLE documents IS '@bind("tenantId" = actor.tenantId, "createdBy" = actor.id)';
COMMENT ON TABLE projects IS '@embed(project_memberships as members) @bind("tenantId" = actor.tenantId)';
```

Bindings support `actor.id`, `actor.name`, `actor.role`, and `actor.tenantId`. Use a single comma-separated `@bind` declaration per table. Bound columns are hidden in create and edit forms, populated by the API before create authorization, and immutable after creation. Explicit values must match the binding on create or the stored value on update. Seed records still supply their own values. The default schema binds tenant IDs on all tables and uses a composite foreign key to keep project membership tenants equal to their project tenant. Enclosing parent references are assigned automatically and hidden in embedded forms.

## API

The default API base is `/api/casl-playground`. Requests carry `x-playground-session`, `x-playground-scenario`, and `x-playground-identity` headers. The browser Service Worker serves the API; the [request inspector](#use-the-playground) can create requests without setting headers manually.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/model` | Active entity metadata, SQL, and seeds |
| POST | `/model/validate` | Validate a draft without replacing data |
| PUT | `/model` | Create a session with the supplied SQL and seeds and copied policies |
| POST | `/model/generate-seeds` | Generate deterministic draft seeds |
| GET | `/entities/:entity` | Authorized list with a SQL ability predicate |
| GET, DELETE | `/entities/:entity/:key` | Read or delete one record |
| PUT | `/entities/:entity` | Atomically save a parent and explicit embedded operations |
| PATCH | `/entities/:entity/:key/relations/:child/:fk` | Atomically assign inverse children |
| GET | `/users` | Acting identity directory |
| GET, PUT, DELETE | `/ability` | Read, save, or restore a policy |
| POST | `/reset-all` | Create a session with default schema, seeds, and policies |
| GET | `/database` | Download a PostgreSQL SQL dump |

Both `PUT /model` and `POST /reset-all` return a JSON response with the new `sessionId`. Apply also returns entity metadata. Use the returned ID in `x-playground-session` for subsequent requests.

A record key is a URL-encoded JSON object, such as `%7B%22id%22%3A%22atlas%22%7D`. Composite keys include every primary-key field.

The atomic save body uses `action` (`create` or `update`), an existing record `key` for updates, optional changed scalar `data`, and optional `children`. Each child section supplies the declared `field` alias, a `foreignKey` ID from model metadata, and explicit `operations` with `action` (`create`, `update`, or `delete`), `key`, `data`, and further `children`. Omitted children are preserved. Authorization uses the database state at the beginning of the save, including effective defaults and bound parent keys.

## Architecture

- `src/ui/pm-app/` renders generated entity navigation, tables, forms, and resource dialogs.
- `src/ui/playground/` owns scenario selection, Settings, Monaco editors, and browser state.
- `src/ui/request-inspector/` renders captured requests and trace details.
- `src/api/db/` owns PostgreSQL schema creation, introspection, seed generation, predicates, and session databases.
- `src/api/services/` owns authorization, policy validation, and generic entity operations.
- `src/runtime/` registers and runs the Service Worker.

Each session database has one active Service Worker owner. Use distinct session IDs for separate Service Worker registrations on the same origin. Concurrent requests share the same database instance for each session. Aggregate mutations and new session initialization run in explicit transactions, and committed changes are synchronized to IndexedDB. Requests continue using the session ID they started with. Draft validation uses a temporary in-memory database. If IndexedDB fails, the playground continues in memory and displays a persistence warning.
