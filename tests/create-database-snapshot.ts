import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    blankDatabaseSnapshot: string;
  }
}

export default async function setup(project: TestProject) {
  const db = await PGlite.create();
  let snapshot: Blob;
  try {
    snapshot = await db.dumpDataDir("none");
  }
  finally {
    await db.close();
  }

  const directory = await mkdtemp(join(tmpdir(), "casl-playground-db-"));
  const cleanup = () => rm(directory, { recursive: true, force: true });
  const snapshotPath = join(directory, "blank.tar");
  try {
    await writeFile(snapshotPath, new Uint8Array(await snapshot.arrayBuffer()));
    project.provide("blankDatabaseSnapshot", snapshotPath);
  }
  catch (error) {
    await cleanup();
    throw error;
  }
  return cleanup;
}
