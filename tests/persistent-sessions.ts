import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PostgresSessions } from "../src/api/infrastructure/db/postgres-sessions";

export function persistentSessions() {
  const directory = mkdtempSync(join(tmpdir(), "casl-playground-"));
  const open = (session: string) => PGlite.create(join(directory, session));
  let sessions = new PostgresSessions(open);
  return {
    get sessions() { return sessions; },
    async reload() {
      await sessions.close();
      sessions = new PostgresSessions(open);
      return sessions;
    },
    async [Symbol.asyncDispose]() { await this.close(); },
    async close() {
      await sessions.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
