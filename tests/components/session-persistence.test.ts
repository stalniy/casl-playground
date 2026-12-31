import "../../src/ui/serviceWorker/lockdown.ts";
import { IdbFs } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../src/api/infra/db/createDbAdapter.ts";
import { SessionService } from "../../src/api/app/services/SessionService.ts";
import { createApi } from "../../src/api/createApi.ts";
import { defaultSeeds } from "../../src/api/infra/seeds/defaultSeeds.ts";
import { DEFAULT_SCHEMA_SQL } from "../../src/api/infra/seeds/defaultEntitySchema.ts";
import { resultValue } from "../result-value.ts";
import { createEntitySchemaService } from "../entity-schema-service.ts";
import { persistenceHeader } from "../../src/app/protocol.ts";
import { success } from "../../src/api/domain/result.ts";

async function name(sessions: SessionService, session: string) {
  const { rows } = resultValue(await sessions.useResult(session, async ({ db }) =>
    success(await db.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'"))));
  return rows[0].name;
}

describe("PGlite IndexedDB sessions", () => {
  it("persists changes across reopen and isolates session IDs", async () => {
    const session = crypto.randomUUID();
    const otherSession = crypto.randomUUID();
    const openDb = vi.fn(openDatabase);
    const open = () => new SessionService(openDb);
    let sessions = open();
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      const dataDir = (await openDb.mock.results[0].value).dataDir;
      expect(dataDir).toBe(`idb://casl-playground-${session}`);
      resultValue(await sessions.useResult(session, async ({ db }) =>
        success(await db.query("UPDATE projects SET name = 'Native edit' WHERE id = 'atlas'"))));
      await sessions.close();
      sessions = open();
      expect(await name(sessions, session)).toBe("Native edit");
      expect(await name(sessions, otherSession)).toBe("Atlas API");
      resultValue(await sessions.useResult(session, ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, defaultSeeds, false)));
      await sessions.close();
      sessions = open();
      expect(await name(sessions, session)).toBe("Atlas API");
    }
    finally {
      await sessions.close();
    }
  });

  it("keeps committed data in memory and reports persistence failures until storage recovers", async () => {
    const session = crypto.randomUUID();
    const open = () => new SessionService();
    let sessions = open();
    const sync = vi.spyOn(IdbFs.prototype, "syncToFs");
    const request = () => createApi("/api", sessions).fetch(new Request(`${location.origin}/api/entity-schema`, {
      headers: {
        "x-playground-session": session,
        "x-playground-scenario": "abac",
        "x-playground-identity": "alice",
      },
    }), { trace: { sql: [], steps: [], authorization: [] } });
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      expect((await request()).headers.get(persistenceHeader)).toBe("ok");
      sync.mockRejectedValue(new Error("Storage quota"));
      resultValue(await sessions.useResult(session, async ({ db }) =>
        success(await db.query("UPDATE projects SET name = 'Unsaved' WHERE id = 'atlas'"))));
      expect(await name(sessions, session)).toBe("Unsaved");
      const response = await request();
      expect(response.status).toBe(200);
      expect(response.headers.get(persistenceHeader)).toBe("failed");
      resultValue(await sessions.useResult(session, async ({ db }) =>
        success(await db.query("UPDATE projects SET name = 'Still working' WHERE id = 'atlas'"))));
      expect(await name(sessions, session)).toBe("Still working");
      sync.mockRestore();
      expect((await request()).headers.get(persistenceHeader)).toBe("ok");
      await sessions.close();
      sessions = open();
      expect(await name(sessions, session)).toBe("Still working");
    }
    finally {
      sync.mockRestore();
      await sessions.close();
    }
  });

  it("persists an applied entity schema after persistence recovers", async () => {
    const session = crypto.randomUUID();
    const openDb = vi.fn(openDatabase);
    let sessions = new SessionService(openDb);
    const sync = vi.spyOn(IdbFs.prototype, "syncToFs");
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      sync.mockRejectedValue(new Error("Storage quota"));
      const seeds = {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied entity schema" })),
      };
      resultValue(await sessions.useResult(session, ({ db, store }) =>
        createEntitySchemaService(db, store).applySchema(DEFAULT_SCHEMA_SQL, seeds)));
      expect(await name(sessions, session)).toBe("Applied entity schema");
      expect(openDb).toHaveBeenCalledTimes(1);
      expect(sessions.persistenceFailed(session)).toBe(true);
      sync.mockRestore();
      expect(await name(sessions, session)).toBe("Applied entity schema");
      expect(sessions.persistenceFailed(session)).toBe(false);
      await sessions.close();
      sessions = new SessionService();
      expect(await name(sessions, session)).toBe("Applied entity schema");
    }
    finally {
      sync.mockRestore();
      await sessions.close();
    }
  });

  it("starts an in-memory session when IndexedDB cannot be opened", async () => {
    const session = crypto.randomUUID();
    const sessions = new SessionService();
    const sync = vi.spyOn(IdbFs.prototype, "initialSyncFs").mockRejectedValueOnce(new Error("Storage unavailable"));
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      expect(sessions.persistenceFailed(session)).toBe(true);
      resultValue(await sessions.useResult(session, async ({ db }) =>
        success(await db.query("UPDATE projects SET name = 'In memory' WHERE id = 'atlas'"))));
      expect(await name(sessions, session)).toBe("In memory");
      expect(sessions.persistenceFailed(session)).toBe(true);
    }
    finally {
      sync.mockRestore();
      await sessions.close();
    }
  });
});
