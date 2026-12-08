# CASL Authorization Playground

**This playground is for internal CASL use only.**

The playground generates a browser-local application from a SQLite schema. A Service Worker handles HTTP requests and applies CASL rules to records and queries. The request inspector shows the decisions, SQL, and bound parameters.

## Run locally

Use Node 22.17+, 24, or 26+.

```sh
npm ci
npm run dev
```

Open the URL Vite prints.

## Build a use case

The playground opens a seeded Workspace and Project use case with **Policy** selected. Choose an **ACL type** to apply Claims, Actions / Subjects, RBAC, ABAC, or ReBAC to the current data. Use the contextual CASL links beside the selector and editor. The **Request inspector** sits below the application and settings.

Switch between Alice Morgan, Noah Kim, Maya Patel, and Eli Brooks to compare decisions. Open a row with **View** for record details. Relationship cells show a readable related record's name, title, summary, or description, falling back to its identifier; select the label to open its details. Unreadable records remain identifiers. Create and edit forms let you choose related records that the acting user can read. Choose **New use case** to start with a different schema.

- **Schema source** is JavaScript with native schema builders for the selected ORM. Export each model with the name you want to use as a CASL subject, using declarations such as `export const Workspace = …` or an export list such as `export { Workspace, Project }`. Export a SQLite string named `migration` to provide the DDL explicitly, for example to add triggers or virtual tables. Objection.js uses a migration to create its mapped tables. The Service Worker runs schema source when you apply it, so use code you trust.
- **Policy** uses `export function rulesFor(user: User)`. The built-in `User` type describes the acting user's `id`, `name`, `role`, and `tenantId`. Type annotations, type aliases, interfaces, and type assertions are erased; runtime TypeScript features such as enums are not supported. The remaining code must still use the policy subset: `can` and `cannot` calls, constants, and `if`/`else` with supported expressions. The schema and policy editors use Monaco’s TypeScript language service for suggestions, signature help, and diagnostics. Suggestions include the selected ORM’s APIs, local code, and the active policy’s subjects and fields. Press Option+Esc on macOS or Ctrl+Space on other platforms to open suggestions. Saved JSON policies open as equivalent code.
- **Seed JSON** uses one array per subject, such as `{ "Workspace": [{ "id": 1, "name": "Planning" }] }`. Use the exposed model field names. SQLite enforces the schema constraints when the staged database is built. Applying a replacement rebuilds that use case from its chosen seeds after confirmation.
- **Save and apply** stores the active schema, policy, seed settings, and rows in IndexedDB. Changes made through the app are saved with the current use case. **Export SQLite** packages the same configuration with the SQLite records. **Import SQLite** opens the file as a separate use case without running its saved JavaScript.
- **Compose request** starts with the selected model’s collection route. To address a single record, append its URL-encoded key object, such as `%7B%22id%22%3A1%7D`. For composite keys use every mapped key field. Use the same path for GET, PATCH, and DELETE. Replay uses that use case’s current database and policy.

## Build and deploy

```sh
npm run build
npm run preview
```

Publish the entire `dist/` directory on a static HTTPS host. The app also runs on localhost. A deployment under a subdirectory such as `/playground/` should serve `/playground/index.html` at that directory URL and keep the generated directory structure intact. Serve `.js` as JavaScript and `.wasm` as `application/wasm`. The browser routes playground API traffic through the worker, so the static host needs only the built files.

The same build includes the reusable `casl-playground.js` entry, `worker-integration.js`, `casl-worker.js`, the shared bundles and WASM under `assets/`, and TypeScript declarations. `embed.html` is a plain HTML example.

## Embed the Web Component

### Same-origin worker

Copy the built files to the embed origin and import the component as an ES module. The worker must be same-origin with the embedding page, and its scope must cover that page. By default, browsers limit the scope to the worker script's directory. To serve the script from a deeper directory, set the `Service-Worker-Allowed` response header on the worker script to the requested parent scope.

```html
<script type="module" src="/playground/casl-playground.js"></script>

<casl-playground
  scenario="abac"
  theme="auto"
  mode="compact"
  session="documentation-abac"
  worker-url="/docs/casl-worker.js"
  worker-scope="/docs/"
  api-base="/docs/api/casl-playground">
</casl-playground>
```

In this example, also serve the built worker, `worker-integration.js`, and the contents of `assets/` under `/docs/` with their relative paths preserved. The component verifies that the page is controlled before issuing API requests. Automatic registration refuses to replace an existing worker.

### Host-managed worker

If the host already controls the page with a Service Worker, leave `worker-url` unset and compose the playground handler into the host worker. The handler returns `true` after taking responsibility for a matching request.

```js
import { createPlaygroundFetchHandler } from '/playground/worker-integration.js';

const playground = createPlaygroundFetchHandler(self, {
  apiBase: '/docs/api/casl-playground',
  // Set wasmUrl only when hosting the WASM asset at a different URL.
});

self.addEventListener('fetch', event => {
  if (playground(event)) return;
  // Continue with the host's own fetch handling.
});
```

Use the same `api-base` on the element. The host retains ownership of install, activation, and scope. If it already has a fetch handler, call the playground handler before the host's handler decides whether to call `respondWith`. [Hono Service Worker integration](https://hono.dev/docs/getting-started/service-worker)

### Cross-origin iframe

Host the standalone build on its own origin and link to it from the documentation:

```html
<iframe
  title="CASL Authorization Playground"
  src="https://playground.example/?scenario=abac"
  style="width: 100%; min-height: 48rem; border: 0;">
</iframe>
```

The iframe runs its own worker. Browser restrictions on third-party storage and Service Workers also apply inside an iframe.

### Properties, themes, and events

| HTML attribute | JavaScript property | Default |
| --- | --- | --- |
| `scenario` | `scenario` | `actions`. Initial ACL preset for a fresh session. |
| `identity` | `identity` | `alice` |
| `mode` | `mode` | `full`. Use `compact` for a stacked embed. |
| `theme` | `theme` | `auto`. Also accepts `light` and `dark`. |
| `session` | `session` | A new ID for each mounted element. Set a stable ID to restore saved data on reload. |
| `api-base` | `apiBase` | `/api/casl-playground` |
| `worker-url` | `workerUrl` | Host-managed worker |
| `worker-scope` | `workerScope` | Directory containing the worker script |

The standalone app uses the session ID `standalone`. Each saved use case has its own data.

The layout responds to the element's width using container queries. Theme the Shadow DOM through `--casl-background`, `--casl-surface`, `--casl-raised`, `--casl-inset`, `--casl-border`, `--casl-text`, `--casl-muted`, `--casl-accent`, `--casl-accent-background`, `--casl-danger`, `--casl-danger-background`, `--casl-focus`, `--casl-font`, and `--casl-mono`.

The playground emits these events.

| Event | Other detail fields |
| --- | --- |
| `casl-ready` | `session`, `scenario` |
| `casl-identity-change` | Acting `identity` with ID, name, role, and tenant |
| `casl-request` | `trace`, with request and response data and ordered execution steps |
| `casl-inspector` | `interaction` and context such as `requestId`, `layer`, or `area` |

### Usage analytics

`casl-observe` reports Service Worker readiness or failure. In TypeScript, import `CaslObserveDetail` from `@casl/playground`.

## Architecture

- `src/components/` contains the `<casl-playground>` element, its view components, and browser request handling. The request inspector shows requests, responses, CASL decisions, and executed SQL.
- `src/api/use-cases/` serves the generated routes, builds schemas through the selected ORM, validates policies, and manages SQLite snapshots. Record mutations check CASL rules and use bound SQLite predicates. Replay uses the source use case's current policy and data.
- `src/app/use-case/` contains the use-case types, starter configurations, and policy helpers shared by the playground and API.
- `src/runtime/` registers the Service Worker and forwards matching requests to the API.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
```
