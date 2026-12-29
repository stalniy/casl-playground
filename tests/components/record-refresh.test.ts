import { html } from "lit";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-lit/pure";
import { Client } from "../../src/ui/services/client";
import type { AbilityDefinition, EntityTypeMetadata } from "../../src/app/domain";
import { CaslPlayground } from "../../src/ui/playground/casl-playground";
import type { DynamicApp } from "../../src/ui/pm-app/dynamic-app";

vi.mock("../../src/ui/serviceWorker/register", () => ({ connectRuntime: async () => {} }));

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe(CaslPlayground.name + " record refresh", () => {
  it("loads a broken policy at startup and resumes record loading after restoring it", async () => {
    const project: EntityTypeMetadata = {
      name: "Project",
      table: "projects",
      key: ["id"],
      foreignKeys: [],
      columns: [{
        name: "id",
        type: "text",
        notNull: true,
        primaryKey: 1,
        defaultValue: null,
        enumValues: null,
      }],
    };
    const source = "export function defineAbility() { throw new Error('Evaluation failed'); }";
    const defaultSource = "export function defineAbility() {}";
    let policy: AbilityDefinition = { source, isDefault: false, rules: [], rulesEvaluationError: "Evaluation failed" };
    const requests: string[] = [];
    const fetch = vi.spyOn(Client.prototype, "fetch").mockImplementation(async (_, draft) => {
      requests.push(`${draft.method} ${draft.path}`);
      if (draft.method === "DELETE" && draft.path === "/ability") {
        policy = { source: defaultSource, isDefault: true, rules: [{ action: "manage", subject: "Project" }] };
        return new Response(null, { status: 204 });
      }
      switch (draft.path) {
        case "/users": return Response.json({
          users: [{ id: "alice", name: "Alice", role: "admin", tenantId: "tenant-1" }],
          tenants: ["tenant-1"],
        });
        case "/entity-schema": return Response.json({
          entities: [project],
          rootEntityTypes: [project],
          sql: "",
          readonlySql: "",
          seeds: "{}",
        });
        case "/ability": return Response.json(policy);
        case "/entities/projects": return Response.json([{ id: "atlas" }]);
        default: throw new Error(`Unexpected request to ${draft.path}`);
      }
    });
    const screen = render(html`<casl-playground></casl-playground>`);
    try {
      const playground = screen.container.querySelector<CaslPlayground>("casl-playground")!;
      await playground.updateComplete;
      const root = playground.shadowRoot!;
      const authorization = root.querySelector("casl-authorization")!;
      const application = root.querySelector("casl-dynamic-application")!;
      await application.updateComplete;
      const app = application.shadowRoot!.querySelector<DynamicApp>("casl-dynamic-app")!;
      await app.updateComplete;
      await expect.poll(() => authorization.view?.ready).toBe(true);
      expect(authorization.source).toBe(source);
      expect(authorization.shadowRoot!.querySelector("casl-permission-source")!
        .shadowRoot!.querySelector("casl-ability-editor")?.value).toBe(source);
      const notifications = root.querySelector("casl-playground-layout")!
        .shadowRoot!.querySelector("casl-playground-notifications")!.shadowRoot!;
      expect(notifications.querySelector("[role=alert]")?.textContent).toContain("Evaluation failed");
      expect(app.view?.ability.rules).toEqual([]);
      expect(app.view?.records).toEqual({});
      expect(requests).not.toContain("GET /entities/projects");

      const restoreButton = authorization.shadowRoot!.querySelector("casl-permission-source")!
        .shadowRoot!.querySelector<HTMLButtonElement>("button[aria-haspopup=dialog]")!;
      expect(restoreButton.disabled).toBe(false);
      restoreButton.click();
      const confirmation = authorization.shadowRoot!.querySelector("casl-confirmation-dialog")!;
      await expect.poll(() => confirmation.shadowRoot!.querySelector("dialog")?.open).toBe(true);
      confirmation.shadowRoot!.querySelector<HTMLButtonElement>("dialog button.danger")!.click();

      await expect.poll(() => app.shadowRoot!.querySelector("casl-records-table")?.shadowRoot?.querySelector("tbody tr")?.textContent).toContain("atlas");
      expect(authorization.source).toBe(defaultSource);
      expect(notifications.querySelector("[role=alert]")).toBeNull();
      expect(app.view?.ability.can("read", "Project")).toBe(true);
      expect(requests).toContain("DELETE /ability");
      expect(requests.filter(request => request === "GET /entities/projects")).toHaveLength(1);
    }
    finally {
      screen.unmount();
      fetch.mockRestore();
    }
  });

  it("keeps the table during a save and loads fresh rows and tenant details for a new actor", async () => {
    const project: EntityTypeMetadata = {
      name: "Project",
      table: "projects",
      key: ["id"],
      foreignKeys: [],
      columns: ["id", "name"].map(name => ({
        name,
        type: "text",
        notNull: true,
        primaryKey: name === "id" ? 1 : 0,
        defaultValue: null,
        enumValues: null,
      })),
    };
    const users = [
      { id: "alice", name: "Alice", role: "admin", tenantId: "tenant-1" },
      { id: "eli", name: "Eli", role: "admin", tenantId: "tenant-2" },
    ];
    const savedRecords = deferredResponse();
    const abortedRecords = deferredResponse();
    const nextActorRecords = deferredResponse();
    let projectReads = 0;
    const requests: string[] = [];
    const fetch = vi.spyOn(Client.prototype, "fetch").mockImplementation(async (selection, draft) => {
      requests.push(draft.path);
      if (draft.method === "PUT") return Response.json({});
      switch (draft.path) {
        case "/users": return Response.json({ users, tenants: users.map(user => user.tenantId) });
        case "/entity-schema": return Response.json({
          entities: [project],
          rootEntityTypes: [project],
          sql: "",
          readonlySql: "",
          seeds: "{}",
        });
        case "/ability": return Response.json({
          source: "",
          isDefault: true,
          rules: [{ action: "manage", subject: "Project" }],
        });
        case "/entities/projects":
          if (selection.identity === "eli") return nextActorRecords.promise;
          switch (++projectReads) {
            case 1: return Response.json([{ id: "atlas", name: "Atlas API" }]);
            case 2: return savedRecords.promise;
            default: return abortedRecords.promise;
          }
        default: throw new Error(`Unexpected request to ${draft.path}`);
      }
    });
    const screen = render(html`<casl-playground></casl-playground>`);
    try {
      const playground = screen.container.querySelector<CaslPlayground>("casl-playground")!;
      expect(playground).toBeInstanceOf(CaslPlayground);
      await playground.updateComplete;
      const application = playground.shadowRoot!.querySelector("casl-dynamic-application")!;
      await application.updateComplete;
      const app = application.shadowRoot!.querySelector<DynamicApp>("casl-dynamic-app")!;
      await app.updateComplete;
      const root = app.shadowRoot!.querySelector("casl-records-table")!.shadowRoot!;
      const identity = app.shadowRoot!.querySelector("casl-identity-selector")!.shadowRoot!;
      const row = () => root.querySelector("tbody tr");
      await expect.poll(() => row()?.textContent).toContain("Atlas API");
      const initialRow = row();
      const table = root.querySelector("table");

      await app.view!.request({ method: "PUT", path: "/entities/projects" }, "save-Project");
      await expect.poll(() => root.querySelector("[role=status]")?.textContent)
        .toBe("Refreshing records…");
      expect(row()).toBe(initialRow);
      expect(root.querySelector<HTMLButtonElement>("[aria-label='Edit Project']")?.disabled).toBe(true);

      savedRecords.resolve(Response.json([{ id: "atlas", name: "Atlas revised" }]));
      await expect.poll(() => row()?.textContent).toContain("Atlas revised");
      expect(row()).toBe(initialRow);

      await app.view!.request({ method: "PUT", path: "/entities/projects" }, "save-Project");
      await expect.poll(() => projectReads).toBe(3);
      const switchStart = requests.length;
      const picker = identity.querySelector<HTMLSelectElement>("[aria-label='Current user']")!;
      picker.value = "eli";
      picker.dispatchEvent(new Event("change"));
      await expect.poll(() => identity.querySelector("#actor-tenant code")?.textContent).toBe("tenant-2");
      expect(root.querySelector("table")).toBe(table);
      expect(root.querySelector("tbody")?.textContent).not.toContain("Atlas revised");
      expect(root.querySelectorAll(".record-placeholder")).toHaveLength(1);

      nextActorRecords.resolve(Response.json([{ id: "other", name: "Eli's project" }]));
      await expect.poll(() => row()?.textContent).toContain("Eli's project");
      abortedRecords.resolve(Response.json([{ id: "atlas", name: "Late response" }]));
      await abortedRecords.promise;
      await app.updateComplete;
      expect(row()?.textContent).toContain("Eli's project");
      expect(requests.slice(switchStart)).toEqual(["/ability", "/entities/projects"]);
    }
    finally {
      screen.unmount();
      fetch.mockRestore();
    }
  });
});
