import { resultValue } from "../result-value";
import { defaultSeeds } from "../../src/api/infrastructure/seeds/default-data";
import { postgresDefaultSql } from "../../src/api/infrastructure/db/postgres-schema";
import { IdbFs } from "@electric-sql/pglite";
import { describe, expect, it, vi } from "vitest";
import { PostgresSessions } from "../../src/api/infrastructure/db/postgres-sessions";
import { createApi } from "../../src/api/createApi";
import { persistenceHeader } from "../../src/app/protocol";

const name = (sessions: PostgresSessions, session: string) => sessions.run(session, async tx =>
  (await tx.query<{ name: string }>("SELECT name FROM projects WHERE id = 'atlas'")).rows[0].name);

describe("PGlite IndexedDB sessions", () => {
  it("persists changes across reopen and isolates session IDs", async () => {
    const session = crypto.randomUUID();
    const otherSession = crypto.randomUUID();
    const open = () => new PostgresSessions();
    let sessions = open();
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      const dataDir = await sessions.run(session, async db => db.dataDir);
      expect(dataDir).toBe(`idb://casl-playground-${session}`);
      await sessions.run(session, tx => tx.query("UPDATE projects SET name = 'Native edit' WHERE id = 'atlas'"));
      await sessions.close();
      sessions = open();
      expect(await name(sessions, session)).toBe("Native edit");
      expect(await name(sessions, otherSession)).toBe("Atlas API");
      const applied = resultValue(await sessions.apply(session, postgresDefaultSql, {
        ...defaultSeeds,
        projects: defaultSeeds.projects.map(row => ({ ...row, name: "Applied seed" })),
      }));
      expect(applied.sessionId).not.toBe(session);
      const reset = await sessions.resetAll();
      expect(reset.sessionId).not.toBe(applied.sessionId);
      await sessions.close();
      sessions = open();
      expect(await name(sessions, session)).toBe("Native edit");
      expect(await name(sessions, applied.sessionId)).toBe("Applied seed");
      expect(await name(sessions, reset.sessionId)).toBe("Atlas API");
    }
    finally {
      await sessions.close();
    }
  });

  it("keeps committed data in memory and reports persistence failures until storage recovers", async () => {
    const session = crypto.randomUUID();
    const open = () => new PostgresSessions();
    let sessions = open();
    const sync = vi.spyOn(IdbFs.prototype, "syncToFs");
    const request = () => createApi("/api", sessions).fetch(new Request(`${location.origin}/api/model`, {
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
      await sessions.run(session, tx => tx.query("UPDATE projects SET name = 'Unsaved' WHERE id = 'atlas'"));
      expect(await name(sessions, session)).toBe("Unsaved");
      const response = await request();
      expect(response.status).toBe(200);
      expect(response.headers.get(persistenceHeader)).toBe("failed");
      await sessions.run(session, tx => tx.query("UPDATE projects SET name = 'Still working' WHERE id = 'atlas'"));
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

  it("reports persistence failure for a newly created session", async () => {
    const session = crypto.randomUUID();
    const sessions = new PostgresSessions();
    const sync = vi.spyOn(IdbFs.prototype, "initialSyncFs");
    try {
      await sessions.warmup(session);
      expect(sessions.persistenceFailed(session)).toBe(false);
      sync.mockRejectedValueOnce(new Error("Storage unavailable"));
      const response = await createApi("/api", sessions).fetch(new Request(`${location.origin}/api/reset-all`, {
        method: "POST",
        headers: {
          "x-playground-session": session,
          "x-playground-scenario": "abac",
          "x-playground-identity": "alice",
        },
      }), { trace: { sql: [], steps: [], authorization: [] } });
      expect(response.status).toBe(200);
      expect(response.headers.get(persistenceHeader)).toBe("failed");
      const { sessionId } = await response.json();
      expect(sessionId).not.toBe(session);
      expect(await name(sessions, sessionId)).toBe("Atlas API");
      expect(sessions.persistenceFailed(session)).toBe(false);
    }
    finally {
      sync.mockRestore();
      await sessions.close();
    }
  });

  it("starts an in-memory session when IndexedDB cannot be opened", async () => {
    const session = crypto.randomUUID();
    const sessions = new PostgresSessions();
    const sync = vi.spyOn(IdbFs.prototype, "initialSyncFs").mockRejectedValueOnce(new Error("Storage unavailable"));
    try {
      expect(await name(sessions, session)).toBe("Atlas API");
      expect(sessions.persistenceFailed(session)).toBe(true);
      await sessions.run(session, tx => tx.query("UPDATE projects SET name = 'In memory' WHERE id = 'atlas'"));
      expect(await name(sessions, session)).toBe("In memory");
      expect(sessions.persistenceFailed(session)).toBe(true);
    }
    finally {
      sync.mockRestore();
      await sessions.close();
    }
  });
});
