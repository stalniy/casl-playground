# CASL Playground

Experiment with [CASL](https://casl.js.org) authorization in your browser. The playground uses TypeScript, Lit, and Monaco Editor for the UI, Hono for the API in a Service Worker, and PGlite for PostgreSQL storage. Vite serves and builds the app.

## Development

Use Node.js 24 and the pnpm version pinned in [package.json](./package.json).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL Vite prints. No separate API server or PostgreSQL installation is needed.

Run `pnpm test`, `pnpm typecheck`, and `pnpm lint` to check a change. Lint runs ESLint and Knip; run `pnpm knip` to check for unused files, exports, and dependencies on its own. See the [browser test guide](./tests/e2e/README.md) for Playwright setup.

## Build

```sh
pnpm build
pnpm preview
```

The build produces the static site, Service Worker, and TypeScript declarations in `dist/`. Serve the build over HTTPS in production and configure the [Content Security Policy](./docs/architecture.md#hosting). The release workflow deploys tagged builds from `main` to Cloudflare Pages; it does not publish to npm.

## Domain

The default application models projects and workspaces across tenants. Each project belongs to a workspace, and project memberships assign roles to users on that project. The built-in User supplies the acting identity's `id`, `name`, `role`, and `tenantId`. See [GLOSSARY.md](./GLOSSARY.md) for domain terms.

1. Choose a scenario (Claims, Actions / Subjects, RBAC, ABAC, or ReBAC) and an acting user. In **Application**, browse and manage records as that user. The active schema determines the available entity types and forms; the policy determines which records, fields, and actions are available.
2. In **Settings → Authorization**, edit and save the scenario's TypeScript policy. Switch users to see how the same policy produces different CASL abilities.
3. In the **Request inspector**, examine requests, responses, authorization decisions, and SQL. Compose a request in the selected scenario or replay a captured request in its original scenario. Change the acting user to compare outcomes.
4. In **Settings → Schema & Seeds**, edit the PostgreSQL DDL, then choose **Review seeds** to edit the JSON records or **Generate sample seeds**. **Apply schema and seeds** validates both drafts, lists any tables without seed records in the confirmation, and replaces the shared schema and records when confirmed. Saved policies are preserved.

There is **one PGlite database per session ID on the browser origin**. Scenarios and tabs using that session share the same schema and records, persisted in IndexedDB. Each scenario has its own policy. **Restore default** resets only the selected scenario's policy. In the **Playground** menu, **Download SQL** exports the database and **Reset session** restores the default schema, seeds, and policies.

### Table comment directives

The playground reads custom directives from PostgreSQL table comments. The default Project declaration uses both:

```sql
COMMENT ON TABLE projects IS '@embed(project_memberships via "project_memberships_projectId_tenantId_fkey" as members) @bind("tenantId" = actor.tenantId)';
```

- **`@bind(column = actor.field)`** fills a column on create from `actor.id`, `actor.name`, `actor.role`, or `actor.tenantId`. Bound columns are hidden in forms and immutable after creation. An explicit API value must match the binding on create or the stored value on update. Seeds supply their own values.
- **`@embed(child_table via foreign_key_constraint as alias)`** exposes related child records under a field on the parent. The named constraint must be a foreign key on the child pointing to the parent; composite keys use all column pairs. In the example, `Project.members` is managed through the Project form, not a standalone screen or CASL subject. The root's permissions, including field rules for paths such as `members.role`, govern access. **Save** commits parent and child changes together; **Cancel** discards the draft.

Use one comma-separated declaration per directive per table. You can embed the same child table through different constraints with a distinct alias for each. Quote mixed-case constraint names and aliases as SQL identifiers. An older `@embed(child_table as alias)` must be updated to name its foreign key explicitly, even if only one matches. If it previously covered multiple foreign keys, choose one for the existing alias or use separate aliases and update any policies that reference them.

The built-in `users` definition is read-only, but editable SQL can constrain its roles and tenants with enums. Seed at least one usable User. Each entity table needs a primary key. For key fields without a database default, provide a value when creating a record. Schema drafts must not contain `DROP`: applying the draft replaces the old schema automatically.

## Architecture

- [Architecture guide](./docs/architecture.md): request flow, policy evaluation, database lifecycle, and hosting.
- [API schema](./docs/api.md): endpoints, headers, and request and response shapes.
