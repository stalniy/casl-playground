# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- Developers learning CASL want to try authorization rules, switch between simulated identities, and understand why an action was allowed or denied.
- CTOs looking to understand CASL want to explore it hands-on and see how a policy takes effect across the application, API, and database.

## Product Purpose

CASL Authorization Playground teaches authorization through a small project manager that runs entirely in the browser. A successful session lets someone change an identity, relationship, or rule, observe the resulting behavior, and use the request trace to explain the outcome.

## Positioning

One CASL ability definition drives checks in the interface and the API and feeds the database query filter. The playground shows the relationship between those layers through actual HTTP requests handled by a Service Worker and parameterized predicates executed in PGlite PostgreSQL. The trace shows the identity lookup, CASL checks, SQL and bindings, and HTTP response for the same request.

## Operating Context

- The playground runs as a standalone web app with links to individual scenarios. It can also be embedded in documentation through a web component or an iframe.
- The project manager uses seeded workspaces, projects, and simulated identities. Users can inspect the ability, act as a different identity, interact with the app, and compose or replay requests from the inspector.
- The app runs on localhost or static HTTPS hosting. A web component embed can register a same-origin Service Worker or use an integration with the host's existing worker.

## Capabilities and Constraints

- The Claims, Actions, RBAC, ABAC, and ReBAC scenarios preserve the grants in the CASL homepage examples. Each includes identities that exercise granted and denied actions.
- ReBAC uses SQL relationships. A user can change a membership and observe the resulting access checks.
- The ability editor accepts the TypeScript subset used by the examples. It validates policy changes for every simulated identity before saving. Restore default resets only the selected scenario’s ability and keeps shared data. Reset session restores the default schema, seed data, and all scenario policies.
- Each session has one shared database persisted locally in IndexedDB. Schema and record changes apply across scenarios; edited policies are stored by scenario ID. Schema application preserves and validates every saved policy. The inspector and PostgreSQL download expose demo data and traces. Use the playground with demo data.

## Brand Commitments

The standalone app and README use the name **CASL Authorization Playground**. The app header uses **CASL Playground**.

## Evidence on Hand

- [README.md](README.md) contains walkthroughs for tenant isolation, a denied update, changing ReBAC memberships, and editing an ability.
- [Scenario definitions](src/scenarios/index.ts), [seed data](src/scenarios/seed.ts), and [abilities](src/auth/abilities.ts) ground the examples in runnable code.
- [Authorization tests](tests/authorization.test.ts) exercise CASL authorization grants and rule precedence. [Browser tests](tests/e2e/) exercise the Service Worker, request traces, and embedded usage.

## Product Principles

1. Make learning hands-on. Let users change one input and observe how the decision changes.
2. Make authorization decisions explainable. Connect the visible action to the policy check, database query, and HTTP outcome.
3. Keep examples faithful to CASL. Preserve the homepage grants and make differences between authorization models observable.
4. Make experiments repeatable. Keep session data isolated, share it across scenarios for policy comparisons, and make it easy to restore a known starting point.
