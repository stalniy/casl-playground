# Architecture

The playground runs entirely in the browser. The Lit application uses the active entity schema to generate navigation, tables, and record forms. Monaco edits policy source, schema SQL, and seeds. The UI sends requests to a same-origin Hono API handled by the Service Worker; no backend server is required.

## Authorization and request flow

1. A request selects a session, scenario, and acting identity. For entity operations, the API resolves the acting User and loads the saved policy for that scenario, or its default if none was saved.
2. The worker initializes SES before loading the API. Sucrase transpiles the TypeScript policy, then an SES compartment evaluates it with access to the bundled CASL and UCAST packages. Saving validates the source and its `defineAbility` export; authorized requests invoke that function with the current identity to obtain a CASL ability. A source can save successfully but fail when evaluated for a particular identity.
3. Authorization turns CASL rules into PostgreSQL record and field predicates. For a save, the entity service coordinates validation, root writes, explicit child operations, and a readback in a single transaction. Child writes are scoped by the foreign key named in the embedding, and their field permissions come from the root policy. The HTTP response projects readable fields and returns permission metadata used by the UI.
4. The Service Worker posts a trace back to the originating page. The Request inspector uses it to show the request and response, authorization decisions, and SQL with its parameters.

See the [API schema](./api.md) for the wire contract.

## Session storage

The Service Worker owns one PGlite database per session ID. Use distinct session IDs if separate Service Worker registrations on the same origin need independent databases. Tabs controlled by the same worker can share a session. PGlite serializes request transactions and persists its filesystem to IndexedDB. If persistence fails, the playground continues in memory and shows a warning.

Public PostgreSQL tables and constraints provide the entity metadata, while `@bind` and `@embed` add playground behavior through table comments. Draft validation and seed generation use a temporary in-memory database. Applying a draft replaces the session's schema and records in one transaction. Playground metadata and policies live in a separate PostgreSQL schema in the same database; applying a draft preserves policies without re-evaluating them, while resetting the session clears the overrides.

## Hosting

Vite serves the Content Security Policy (CSP) in development and preview; the build includes it in the HTML and generates `dist/_headers` for compatible static hosts. On other hosts, serve this policy as a response header on the playground pages and Service Worker scripts. Hosts embedding the component should apply it to their pages and worker scripts as well.

```http
Content-Security-Policy: connect-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'
```

The policy restricts connections to the same origin and allows the evaluation needed by the policy editor.

The [release workflow](../.github/workflows/release.yml) builds the tagged source when Release Please creates a release on `main`. To configure deployment, create the Cloudflare Pages project `casl-playground` with `main` as its production branch. In the GitHub `cloudflare-pages` environment, set `CLOUDFLARE_API_TOKEN` as a secret with Cloudflare Pages Edit permission and `CLOUDFLARE_ACCOUNT_ID` as a variable.
