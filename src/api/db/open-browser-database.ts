import { PGlite } from "@electric-sql/pglite";

export async function openBrowserDatabase(
  session: string,
  reportPersistence: (persisted: boolean) => void,
): Promise<PGlite> {
  const dataDir = `idb://casl-playground-${session}`;
  let db: PGlite;
  try {
    db = await PGlite.create(dataDir);
  }
  catch (error) {
    console.warn("Could not open IndexedDB persistence", error);
    reportPersistence(false);
    return PGlite.create();
  }

  const syncToFs = db.syncToFs.bind(db);
  let persisted = true;
  db.syncToFs = async () => {
    try {
      await syncToFs();
      persisted = true;
      reportPersistence(true);
    }
    catch (error) {
      if (persisted) console.warn("Could not persist the PostgreSQL database to IndexedDB", error);
      persisted = false;
      reportPersistence(false);
    }
  };
  return db;
}
