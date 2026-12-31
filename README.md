# CASL Playground

An interactive, browser-local authorization playground. The application, API, and request inspector share a CASL ability and a PGlite PostgreSQL database. Data stays in IndexedDB in one database per session ID on the origin, shared across scenarios and tabs. Saved authorization policies are scoped to each scenario. The new persistence format starts with the default schema and seeds.

## Run

```sh
npm install
npm run dev
```

Open the local Vite URL. Use `npm run build`, `npm test`, `npm run typecheck`, and `npm run lint` to check a change. Lint runs ESLint and Knip; use `npm run knip` to check for unused files, exports, and dependencies on its own. Browser tests use `npm run test:e2e`. Set `CASL_E2E_PORT` if port 4173 is occupied.

Ability code is transpiled from TypeScript and executed with `new Function`, with named imports from the bundled CASL and UCAST packages. Browser APIs that can send requests or access the page are replaced with throwing stubs, including global aliases such as `window` and `globalThis`. These stubs are not a security sandbox: JavaScript constructor escapes remain possible, and unrestricted loops can block execution. The CSP restricts connections to the same origin and permits evaluation. Vite development and preview servers send the policy as a response header; built HTML also includes it as a meta tag. For production, use the generated `dist/_headers` on a compatible host, or configure the equivalent `Content-Security-Policy` header for every response, including service worker scripts. Hosts embedding the component must apply this policy to their pages and worker scripts as well.

## Deployment

When Release Please creates a release on `main`, the release workflow builds the tagged source and deploys `dist` to the Cloudflare Pages project `casl-playground`. It does not publish to npm.

Create the Pages project with `main` as its production branch. In the GitHub `cloudflare-pages` environment, set the `CLOUDFLARE_API_TOKEN` secret with Cloudflare Pages Edit permission and the `CLOUDFLARE_ACCOUNT_ID` variable. The deployment uploads the built assets, including the generated `_headers` file.

## Use the playground

- **Application** shows the top-level entities derived from the active PostgreSQL schema. Choose an acting User, inspect records with the eye button, and create, edit, or delete records where the ability permits it. Embedded membership tables are managed in their enclosing record forms.
- **Settings → Authorization** edits the CASL policy for the selected scenario. Saving validates the policy against current users and tables. The policy controls the UI, API, and SQL list filters.
- **Settings → Schema / Seeds** shows the read-only built-in `users` statement, editable SQL for other tables, and editable JSON seed collections. Generate sample seeds from draft SQL, or provide your own. Apply validates both drafts, asks for confirmation, then replaces the shared schema and records for all scenarios in the session. It preserves and validates every saved policy. Restore default in the ability editor resets only the selected scenario’s policy; Reset session restores the default schema, seeds, and all policies.
- **Request inspector** shows the actual API request, authorization decisions, and SQL statements. Compose and replay requests to compare acting identities and policies.

The default entity schema includes Project, Workspace, User, and WorkspaceMembership as top-level entities, with ProjectMembership embedded in Project. The built-in User table has `id`, `name`, `role`, and `tenantId`. The built-in table starts with text columns for `role` and `tenantId`. The default editable SQL defines `role` and `tenant` enums and uses `ALTER TABLE users` to restrict these columns to their labels. You can change or remove these statements to choose your own constraints. Each table needs a primary key. A table with a single `id` primary key must declare a text UUID-generating default, for example `id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text`. Composite primary keys are supplied by the author. Seeds may use explicit IDs.

Foreign-key columns show links to readable related records. Restricted targets show “Restricted record.” Record forms offer selects for readable foreign-key targets. Declare embedded child collections on a parent table with a PostgreSQL comment, for example:

```sql
COMMENT ON TABLE projects IS '@embed(project_memberships via "project_memberships_projectId_tenantId_fkey" as members)';
COMMENT ON TABLE users IS '@embed(project_memberships via "project_memberships_userId_fkey" as memberships)';
```

Each entry uses `child_table via foreign_key_constraint as alias`. The named PostgreSQL constraint must be a foreign key on the child that references the parent. A composite constraint uses all of its column pairs. Quote mixed-case constraint names and aliases as SQL identifiers. Use one comma-separated declaration to embed the same child through different constraints:

```sql
CREATE TABLE notes (
  code text PRIMARY KEY,
  "sourceProjectId" text CONSTRAINT notes_source_fk REFERENCES projects(id),
  "targetProjectId" text CONSTRAINT notes_target_fk REFERENCES projects(id)
);
COMMENT ON TABLE projects IS '@embed(project_memberships via "project_memberships_projectId_tenantId_fkey" as members, notes via notes_source_fk as "sourceNotes", notes via notes_target_fk as "targetNotes") @bind("tenantId" = actor.tenantId)';
```

Aggregate reads, forms, and relationship conditions such as `{ sourceNotes: { $elemMatch: { code: "review" } } }` use the relationship selected by the alias.

**Migrating existing schemas:** The old `@embed(child_table as alias)` syntax is rejected, even when only one foreign key matches. Before upgrading, save your schema SQL and seed data. Find the constraint name in the child table definition or query `pg_constraint` for `conname` and `pg_get_constraintdef(oid)` (filter by `conrelid = 'public.child_table'::regclass AND contype = 'f'`). Add `via constraint_name` to each entry. If the old alias combined multiple foreign keys, choose one for the existing alias or use separate aliases and update the policies that refer to them. Validate the revised SQL before applying it with your seeds.

Only declared collections appear as embedded forms. Embedded records inherit their enclosing parent’s permissions. Reading a parent reveals its embedded records, and creating or updating a parent allows the corresponding embedded changes. Embedded records are excluded from the application’s entity navigation and ability subjects. Additions, edits, and removals are staged until Save and commit atomically. Cancel discards the draft. Existing child keys and the enclosing parent reference are fixed; replace a membership with Remove and Add to change its referenced user or project. Nested declarations expand until an entity repeats on the form path.

Use a table comment to bind columns to the acting user's identity when creating records, including embedded records:

```sql
COMMENT ON TABLE documents IS '@bind("tenantId" = actor.tenantId, "createdBy" = actor.id)';
COMMENT ON TABLE projects IS '@embed(project_memberships via "project_memberships_projectId_tenantId_fkey" as members) @bind("tenantId" = actor.tenantId)';
```

Bindings support `actor.id`, `actor.name`, `actor.role`, and `actor.tenantId`. Use a single comma-separated `@bind` declaration per table. Bound columns are hidden in create and edit forms, populated by the API before create authorization, and immutable after creation. Explicit values must match the binding on create or the stored value on update. Seed records still supply their own values. The default schema binds tenant IDs on all tables and uses a composite foreign key to keep project membership tenants equal to their project tenant. Enclosing parent references are assigned automatically and hidden in embedded forms.

## API

The default API base is `/api/casl-playground`. Requests carry `x-playground-session`, `x-playground-scenario`, and `x-playground-identity` headers. The browser Service Worker serves the API; the [request inspector](#use-the-playground) can create requests without setting headers manually.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/entity-schema` | Active entity metadata, SQL, and seeds |
| POST | `/entity-schema/validate` | Validate a draft without replacing data |
| PUT | `/entity-schema` | Apply SQL and seeds |
| POST | `/entity-schema/generate-seeds` | Generate deterministic draft seeds |
| GET | `/entities/:entity` | Authorized list with a SQL ability predicate |
| GET, DELETE | `/entities/:entity/:key` | Read or delete one record |
| PUT | `/entities/:entity` | Atomically save a parent and explicit embedded operations |
| PATCH | `/entities/:entity/:key/relations/:child/:fk` | Atomically assign inverse children |
| GET | `/users` | Acting identity directory |
| GET, PUT | `/ability` | Read or save a policy; send `{"source": null}` to restore the default |
| POST | `/reset-all` | Reset the session’s shared database and all policies |
| GET | `/database` | Download a PostgreSQL SQL dump |

A record key is a URL-encoded JSON object, such as `%7B%22id%22%3A%22atlas%22%7D`. Composite keys include every primary-key field.

The atomic save body uses `action` (`create` or `update`), an existing record `key` for updates, optional changed scalar `data`, and optional `children`. Each child section supplies the declared `field` alias, a `foreignKey` ID from entity schema metadata, and explicit `operations` with `action` (`create`, `update`, or `delete`), `key`, `data`, and further `children`. Omitted children are preserved. Authorization uses the database state at the beginning of the save, including effective defaults and bound parent keys.

## Architecture

- `src/ui/pm-app/` renders generated entity navigation, tables, forms, and resource dialogs.
- `src/ui/playground/` owns scenario selection, Settings, Monaco editors, and browser state.
- `src/ui/request-inspector/` renders captured requests and trace details.
- `src/api/infrastructure/` owns PostgreSQL database mechanics, repositories, seed generation, and predicates.
- `src/api/application/` owns session lifecycle, entity schema workflows, authorization, policies, and entity operations.
- `src/runtime/` registers and runs the Service Worker.

Each session database has one active Service Worker owner. Use distinct session IDs for separate Service Worker registrations on the same origin. PGlite serializes request transactions and persists its filesystem directly to IndexedDB. Entity schema replacement and session reset rebuild the schema and seed data in a single transaction on the session database. Draft validation uses a temporary in-memory database. If IndexedDB fails, the playground continues in memory and displays a persistence warning.
