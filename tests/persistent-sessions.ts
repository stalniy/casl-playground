import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createDbAdapter } from "../src/api/infra/db/createDbAdapter.ts";
import { SessionService } from "../src/api/app/services/SessionService.ts";
import { openTestDatabase } from "./postgres-db.ts";

export function persistentSessions() {
  const directory = mkdtempSync(join(tmpdir(), "casl-playground-"));
  const open = async (session: string) =>
    createDbAdapter(await PGlite.create(join(directory, session)), undefined, openTestDatabase);
  let sessions = new SessionService(open);
  return {
    get sessions() {
      return sessions;
    },
    async reload() {
      await sessions.close();
      sessions = new SessionService(open);
      return sessions;
    },
    async [Symbol.asyncDispose]() {
      await this.close();
    },
    async close() {
      await sessions.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
