import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

function abilitySource(id: string) {
  const lines = readFileSync("src/auth/abilities.ts", "utf8").split("\n");
  const start = lines.findIndex(line => line.startsWith(`  ${id}(`));
  const end = lines.findIndex((line, index) => index > start && line === "  },");
  const method = lines.slice(start, end + 1).map(line => line.slice(2)).join("\n");
  return `import { AbilityBuilder, Ability, createMongoAbility } from "@casl/ability";\nexport function ${method.slice(0, -1).replace(id + "(", "rulesFor(")}`;
}
import { scenarios } from "../../src/scenarios";

const base = "/api/casl-playground";
const policy = (body: string) => `import { AbilityBuilder, createMongoAbility } from '@casl/ability';
  export function rulesFor(user: User) {
    const { can, cannot, build } = new AbilityBuilder(createMongoAbility);
    ${body}
    return build();
  }`;

async function open(page: Page, path = "/") {
  await page.goto(path);
  await expect(page.getByText("Atlas API", { exact: true }).first()).toBeVisible();
}

async function request(page: Page, path: string, method = "GET", body?: unknown, identity = "alice", scenario = "abac", apiBase = base) {
  return page.evaluate(async (args) => {
    const response = await fetch(`${args.apiBase}${args.path}`, {
      method: args.method,
      headers: {
        "content-type": "application/json",
        "x-playground-session": "worker-verification",
        "x-playground-scenario": args.scenario,
        "x-playground-identity": args.identity,
      },
      body: args.body === undefined ? undefined : JSON.stringify(args.body),
    });
    return {
      status: response.status,
      body: response.status === 204 ? null : await response.json(),
    };
  }, { path, method, body, identity, scenario, apiBase });
}

async function run(
  page: Page,
  source: string,
  scenario = "abac",
  user = scenarios[3].seed.identities[0],
  apiBase = base,
) {
  type Result = { rules?: unknown[]; error?: string; code?: string };
  return page.evaluate(async args => new Promise<Result>((resolve) => {
    const worker = new Worker(`${args.apiBase}/runtime/ability-worker.js`);
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish({ code: "test_timeout" }), 3000);
    function finish(result: { rules?: unknown[]; error?: string; code?: string }) {
      clearTimeout(timer);
      worker.terminate();
      channel.port1.close();
      channel.port2.close();
      resolve(result);
    }
    channel.port1.onmessage = event => finish(event.data);
    worker.onerror = event => finish({ error: event.message });
    worker.postMessage(args, [channel.port2]);
  }), { source, scenario, user, apiBase });
}

test("production execution matches every starter for every identity", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  for (const scenario of scenarios) {
    for (const user of scenario.seed.identities) {
      const result = await run(
        page,
        abilitySource(scenario.id),
        scenario.id,
        user,
      );
      expect(result, `${scenario.id}/${user.id}`).toEqual({ rules: scenario.ability(user).rules });
    }
  }
});

test("production execution supports only bundled CASL and UCAST named imports", async ({ page }) => {
  await open(page);
  const source = `import { createMongoAbility } from '@casl/ability';
    import { FieldCondition } from '@ucast/core';
    import { interpret } from '@ucast/js';
    import { MongoQueryParser, allParsingInstructions } from '@ucast/mongo';
    import { guard as matches } from '@ucast/mongo2js';
    export function rulesFor(user: User) {
      const query = { tenantId: user.tenantId };
      const condition = new MongoQueryParser(allParsingInstructions).parse(query);
      if (!(condition instanceof FieldCondition) || !interpret(condition, user) || !matches(query)(user))
        throw new Error('UCAST imports failed');
      return createMongoAbility([{ action: 'read', subject: 'Project', conditions: query }]);
    }`;
  const user = scenarios.find(scenario => scenario.id === "abac")!.seed.identities[0];
  expect(await run(
    page,
    source,
    "abac",
    user,
  )).toEqual({
    rules: [{ action: "read", subject: "Project", conditions: { tenantId: user.tenantId } }],
  });
  expect(await run(
    page,
    source.replace("@ucast/mongo2js", "@ucast/sql"),
    "abac",
    user,
  ))
    .toMatchObject({ code: "invalid_source", error: expect.stringContaining("Only named imports") });
});

test("worker route has its own CSP and blocks real network, scripts and child workers", async ({ page }) => {
  await open(page);
  const response = await page.evaluate(async () => {
    const response = await fetch("/api/casl-playground/runtime/ability-worker.js");
    return { status: response.status, csp: response.headers.get("content-security-policy") };
  });
  expect(response).toEqual({ status: 200, csp: "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'; worker-src 'none'" });
  const probes = [
    "fetch('/blocked-probe')",
    "fetch('https://example.com/blocked-probe')",
    "(() => { const x = new XMLHttpRequest(); x.open('GET', '/blocked-probe'); x.send(); })()",
    "new WebSocket(location.origin.replace(/^http/, 'ws') + '/blocked-probe')",
    "new WebSocket('wss://example.com/blocked-probe')",
    "new EventSource('/blocked-probe')",
    "new EventSource('https://example.com/blocked-probe')",
    "(() => { const x = new XMLHttpRequest(); x.open('GET', 'https://example.com/blocked-probe'); x.send(); })()",
    "importScripts('/blocked-probe')",
    "importScripts('https://example.com/blocked-probe')",
    "importScripts('data:text/javascript,self.postMessage({unexpected:true})')",
    "importScripts(URL.createObjectURL(new Blob(['self.postMessage({unexpected:true})'], {type:'text/javascript'})))",
    "new Worker('/blocked-probe')",
    "new Worker('https://example.com/blocked-probe')",
    "new Worker(URL.createObjectURL(new Blob(['postMessage({unexpected:true})'])))",
    "new Worker('data:text/javascript,postMessage({unexpected:true})')",
    "new Function(\"return import('/blocked-probe')\")()",
    "new Function(\"return import('data:text/javascript,export default 1')\")()",
    "new Function(\"return import('https://example.com/blocked-probe')\")()",
    "new Function('url', 'return import(url)')(URL.createObjectURL(new Blob(['self.postMessage({unexpected:true})'], {type:'text/javascript'})))",
  ];
  for (const probe of probes) {
    const source = policy(`
      self.addEventListener('securitypolicyviolation', event => {
        self.postMessage({ blocked: event.violatedDirective });
      });
      try { const result = ${probe}; if (result?.catch) result.catch(() => self.postMessage({ blocked: true })); } catch { self.postMessage({ blocked: true }); }
      can('read', 'Project');
    `);
    const observed = await page.evaluate(async (source) => {
      const worker = new Worker("/api/casl-playground/runtime/ability-worker.js");
      const channel = new MessageChannel();
      const observations: unknown[] = [];
      worker.onmessage = event => observations.push(event.data);
      await new Promise<void>((resolve) => {
        channel.port1.onmessage = () => resolve();
        worker.postMessage({ source, scenario: "abac", user: {} }, [channel.port2]);
      });
      await new Promise(resolve => setTimeout(resolve, 50));
      worker.terminate();
      channel.port1.close();
      channel.port2.close();
      return observations;
    }, source);
    expect(observed.length, probe).toBeGreaterThan(0);
    expect(observed, probe).not.toContainEqual({ unexpected: true });
  }
  const counts = await (await page.request.get("/probe-count")).json();
  expect(counts.requests).toBe(0);
});

test("API rejects failures, preserves saved policy and enforces lists and mutations", async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  const source = policy("can('read', 'Project', { tenantId: user.tenantId }); cannot('update', 'Project');");
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
  )).status).toBe(200);
  const list = await request(page, "/entities/projects");
  expect(list.status).toBe(200);
  expect(list.body.every((row: { tenantId: string }) => row.tenantId === "tenant-1")).toBe(true);
  const key = encodeURIComponent(JSON.stringify({ id: "atlas" }));
  const denied = await request(
    page,
    `/entities/projects/${key}`,
    "PATCH",
    { name: "Forbidden" },
  );
  expect(denied.status).toBe(403);
  const original = await request(page, `/entities/projects/${key}`);
  expect(original.body.name).toBe("Atlas API");
  for (const [invalid, code] of [
    [policy("").replace("export function rulesFor", "function abac"), "invalid_source"],
    [policy("").replace("export function rulesFor", "export function abac"), "invalid_source"],
    [policy("").replace("export function rulesFor", "function rulesFor"), "invalid_source"],
    [policy("").replace(/^import[^\n]+\n/, ""), "invalid_source"],
    ["export function rulesFor( {", "invalid_source"],
    ["export async function rulesFor() {}", "invalid_source"],
    ["export function rulesFor() { return new Promise(() => {}); }", "invalid_source"],
    ["export function rulesFor() { return []; }", "invalid_source"],
    [policy("can('read', 'Project', { name: { $gt: 1 } });"), "invalid_rules"],
    [policy("for (let i=0; i<1025; i++) can('read', 'Project');"), "invalid_rules"],
    [policy("can('read', 'Project').because('x'.repeat(262144));"), "invalid_rules"],
    [policy("while (true) {}"), "evaluation_timeout"],
  ]) {
    const start = Date.now();
    const failed = await request(
      page,
      "/ability",
      "PUT",
      { source: invalid },
    );
    expect(failed.status, JSON.stringify(failed)).toBe(code === "evaluation_timeout" ? 504 : 400);
    expect(failed.body.code).toBe(code);
    if (code === "evaluation_timeout") expect(Date.now() - start).toBeLessThan(3500);
    expect((await request(page, "/ability")).body.source).toBe(source);
  }
  expect((await request(page, "/entities/projects")).status).toBe(200);
  expect((await request(page, "/ability", "DELETE")).status).toBe(204);
});

test("nested and host-managed integrations serve and execute isolated policies", async ({ page }) => {
  await open(page, "/nested/");
  const source = policy("can('read', 'Project');");
  expect(await run(
    page,
    source,
    "abac",
    scenarios[3].seed.identities[0],
    "/nested/api/casl-playground",
  ))
    .toEqual({ rules: [{ action: "read", subject: "Project" }] });
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
    "alice",
    "abac",
    "/nested/api/casl-playground",
  )).status).toBe(200);
  expect((await request(
    page,
    "/entities/projects",
    "GET",
    undefined,
    "alice",
    "abac",
    "/nested/api/casl-playground",
  )).status).toBe(200);
  await page.goto("/host/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/host/host-sw.js", { scope: "/host/", type: "module" });
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.addScriptTag({ type: "module", url: "/casl-playground.js" });
  await page.evaluate(async () => {
    await customElements.whenDefined("casl-playground");
    const app = document.createElement("casl-playground");
    app.setAttribute("api-base", "/host/api");
    document.body.append(app);
  });
  await expect(page.getByText("Atlas API", { exact: true }).first()).toBeVisible();
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
    "alice",
    "abac",
    "/host/api",
  )).status).toBe(200);
  expect((await page.evaluate(async () => (await fetch("/host/host-owned")).text()))).toBe("host worker response");
});

test("UI uses worker rules and clears stale permissions when identity changes", async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  await page.evaluate(() => {
    document.querySelector("casl-playground")!.session = "worker-verification";
  });
  const source = policy(`
    if (typeof document !== 'undefined') throw new Error('Executed on the main thread');
    if (globalThis.used) throw new Error('Reused worker');
    globalThis.used = true;
    const start = Date.now(); while (Date.now() - start < 200) {}
    can('read', 'Project', {tenantId: user.tenantId});
    can('update', 'Project', {tenantId: user.tenantId});
  `);
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
  )).status).toBe(200);
  const rules = () => page.locator("casl-authorization").evaluate(element =>
    (element as unknown as { view: { ability: { rules: unknown[] } } }).view.ability.rules);
  await page.evaluate(() => {
    document.querySelector("casl-playground")!.identity = "noah";
  });
  await expect.poll(rules).toEqual([]);
  await page.evaluate(() => {
    document.querySelector("casl-playground")!.identity = "alice";
  });
  await expect.poll(rules).toEqual((await run(page, source)).rules);
  expect(await page.evaluate(() => "used" in globalThis)).toBe(false);
  await page.evaluate(() => {
    document.querySelector("casl-playground")!.identity = "noah";
  });
  await expect.poll(rules).toEqual([]);
  const noah = scenarios[3].seed.identities.find(user => user.id === "noah")!;
  await expect.poll(rules).toEqual((await run(
    page,
    source,
    "abac",
    noah,
  )).rules);
  expect((await request(
    page,
    "/entities/projects",
    "GET",
    undefined,
    "noah",
  )).body
    .every((row: { tenantId: string }) => row.tenantId === noah.tenantId)).toBe(true);
});

test("broken saved policy denies operations and remains readable, replaceable and restorable", async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  const source = policy(`
    if (user.name === 'Broken') throw new Error('Broken saved policy');
    can('manage', 'all');
  `);
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
  )).status).toBe(200);
  const key = encodeURIComponent(JSON.stringify({ id: "alice" }));
  expect((await request(
    page,
    `/entities/users/${key}`,
    "PATCH",
    { name: "Broken" },
  )).status).toBe(200);
  const denied = await request(
    page,
    "/entities/projects",
    "POST",
    { id: "unauthorized", name: "Forbidden" },
  );
  expect(denied.status).toBe(400);
  expect(denied.body.code).toBe("invalid_source");
  expect((await request(page, "/ability")).body.source).toBe(source);
  await page.evaluate(() => {
    document.querySelector("casl-playground")!.session = "worker-verification";
  });
  await expect(page.getByRole("alert").filter({ hasText: "Broken saved policy" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Restore default", exact: true })).toBeEnabled();
  const replacement = policy("can('manage', 'all');");
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source: replacement },
  )).status).toBe(200);
  const list = await request(page, "/entities/projects");
  expect(list.body.some((row: { id: string }) => row.id === "unauthorized")).toBe(false);
  expect((await request(page, "/ability", "DELETE")).status).toBe(204);
});

test("concurrent requesting pages keep database-selected identities and sources", async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  const second = await page.context().newPage();
  await open(second);
  const source = policy("can('read', 'Project', {tenantId:user.tenantId});");
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
  )).status).toBe(200);
  const [alice, noah] = await Promise.all([
    request(
      page,
      "/entities/projects",
      "GET",
      undefined,
      "alice",
    ),
    request(
      second,
      "/entities/projects",
      "GET",
      undefined,
      "noah",
    ),
  ]);
  expect(alice.status).toBe(200);
  expect(noah.status).toBe(200);
  expect(alice.body.length).toBeGreaterThan(0);
  expect(noah.body.length).toBeGreaterThan(0);
  expect(alice.body.every((row: { tenantId: string }) => row.tenantId === "tenant-1")).toBe(true);
  expect(noah.body.every((row: { tenantId: string }) => row.tenantId === "tenant-2")).toBe(true);
  const forged = await request(second, "/entities/projects", "POST", {
    id: "forged",
    name: "Forged",
    rules: [{ action: "manage", subject: "all" }],
  });
  expect(forged.status).toBe(400);
  await second.close();
});

test("fresh execution workers terminate after success, timeout and startup failure", async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => {
    const NativeWorker = globalThis.Worker;
    const state = { active: 0, created: 0, unavailable: false };
    Object.assign(globalThis, { executionWorkers: state });
    const tracked = new WeakSet<Worker>();
    globalThis.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (state.unavailable && String(url).includes("/runtime/ability-worker.js"))
          throw new Error("Worker startup unavailable");
        super(url, options);
        if (String(url).includes("/runtime/ability-worker.js")) {
          tracked.add(this);
          state.active++;
          state.created++;
        }
      }

      terminate() {
        if (tracked.has(this)) {
          state.active--;
          tracked.delete(this);
        }
        super.terminate();
      }
    };
  });
  await open(page);
  const state = () => page.evaluate(() =>
    (globalThis as typeof globalThis & { executionWorkers: { active: number; created: number } })
      .executionWorkers);
  const source = policy("can('manage', 'all');");
  expect((await request(
    page,
    "/ability",
    "PUT",
    { source },
  )).status).toBe(200);
  expect((await state()).created).toBe(scenarios[3].seed.identities.length);
  await expect.poll(async () => (await state()).active).toBe(0);
  const timeout = await request(
    page,
    "/ability",
    "PUT",
    { source: policy("while(true) {}") },
  );
  expect(timeout.status).toBe(504);
  await expect.poll(async () => (await state()).active).toBe(0);
  await page.evaluate(() => {
    (globalThis as typeof globalThis & { executionWorkers: { unavailable: boolean } })
      .executionWorkers.unavailable = true;
  });
  const unavailable = await request(page, "/entities/projects");
  expect(unavailable.status).toBe(503);
  expect(unavailable.body.code).toBe("worker_unavailable");
  await page.evaluate(() => {
    (globalThis as typeof globalThis & { executionWorkers: { unavailable: boolean } })
      .executionWorkers.unavailable = false;
  });
  expect((await request(page, "/entities/projects")).status).toBe(200);
  await expect.poll(async () => (await state()).active).toBe(0);
});

test("UI and API apply each saved starter for every scenario and database identity", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  const rules = () => page.locator("casl-authorization").evaluate(element =>
    (element as unknown as { view: { ability: { rules: unknown[] } } }).view.ability.rules);
  for (const scenario of scenarios) {
    const source = abilitySource(scenario.id);
    const saved = await request(
      page,
      "/ability",
      "PUT",
      { source },
      "alice",
      scenario.id,
    );
    expect(saved.status, JSON.stringify(saved)).toBe(200);
    await page.evaluate((id) => {
      const app = document.querySelector("casl-playground")!;
      app.session = "worker-verification";
      app.scenario = id;
      app.identity = "alice";
    }, scenario.id);
    for (const user of scenario.seed.identities) {
      await page.evaluate((id) => {
        document.querySelector("casl-playground")!.identity = id;
      }, user.id);
      await expect.poll(() => page.locator("casl-authorization").evaluate(element =>
        (element as unknown as { view: { edited: boolean } }).view.edited)).toBe(true);
      await expect.poll(rules).toEqual(scenario.ability(user).rules);
      const list = await request(
        page,
        "/entities/projects",
        "GET",
        undefined,
        user.id,
        scenario.id,
      );
      expect(list.status).toBe(200);
      expect(list.body.length).toBeGreaterThan(0);
    }
  }
});
