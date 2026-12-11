# End-to-end tests

Run `pnpm test:e2e` to build the production bundle and exercise it in Chromium.
Use `CASL_E2E_PORT=4189 pnpm test:e2e` when the default port is occupied.
After building, `pnpm exec playwright test` runs the suite without rebuilding.
Playwright traces are retained under `test-results/` on failure; Screenplay
activities appear as named Playwright steps through the Serenity/JS reporter.

The suite follows the Serenity/JS recommendations for
[idiomatic Screenplay tests](https://github.com/serenity-js/serenity-js/blob/main/docs/agents/idiomatic-screenplay-tests.md),
[Screenplay components](https://github.com/serenity-js/serenity-js/blob/main/docs/agents/screenplay-pattern.md),
and [web testing](https://github.com/serenity-js/serenity-js/blob/main/docs/agents/web-testing.md).

- Specs use the actor fixture from `screenplay/test.ts`, domain tasks, questions,
  and `Ensure.that` or `Ensure.eventually` assertions.
- Interaction objects hide selectors and compose standard web interactions.
  Tasks wait for their observable outcomes; asynchronous diagnostics use eventual assertions.
- `screenplay/api.ts` observes session headers and save payloads per test.
  Requests run in the browser so they reach the Service Worker and its PGlite database.
- Custom browser interactions cover fault injection, host embedding, and Monaco
  behavior that standard HTML interactions cannot express. Browser scripts stay
  in the support layer, outside the specs.
- Scenarios use the default schema and seeds. Schema editing and enum
  customization supply the specific SQL they exercise. The bidirectional
  membership scenario explicitly declares the User embedding on
  the default tables; the default UI only declares it on Project.

Add new behavior through a view-level task or question, then compose it in a spec.
Keep browser drivers, selectors, and JavaScript evaluation inside `screenplay/`.

Component behavior is covered in `tests/components/` using Vitest Browser Mode
and `vitest-browser-lit`. Run `pnpm test --project components` for those tests,
`pnpm test --project unit` for the Node tests, or `pnpm test` for both.
Install Chromium once with `pnpm exec playwright install chromium`.
Component tests use setup helpers and scoped `using` disposal for cleanup.
Monaco editing, completion, hover, and colors are tested with the real editor;
the E2E suite retains application overflow, production worker loading,
schema activation, saves, persistence, and host embedding coverage.
