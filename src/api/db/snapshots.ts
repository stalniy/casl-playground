export interface Snapshots {
  read(key: string): Promise<Uint8Array | undefined>;
  revision(key: string): Promise<string | undefined>;
  write(key: string, value: Uint8Array): Promise<string>;
  clear(prefix: string): Promise<void>;
}

export function indexedDbSnapshots(): Snapshots {
  let opening: Promise<IDBDatabase> | undefined;
  function open() {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("casl-playground", 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots");
        const revisions = db.createObjectStore("revisions");
        const cursor = request.transaction!.objectStore("snapshots").openKeyCursor();
        cursor.onsuccess = () => {
          if (!cursor.result) return;
          revisions.put(crypto.randomUUID(), cursor.result.key);
          cursor.result.continue();
        };
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          opening = undefined;
        };
        resolve(db);
      };
    }).catch((error) => {
      opening = undefined;
      throw error;
    });
    return opening;
  }

  async function transaction<T>(
    mode: IDBTransactionMode,
    operation: (snapshots: IDBObjectStore, revisions: IDBObjectStore) => IDBRequest<T>,
  ) {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(["snapshots", "revisions"], mode, {
        durability: mode === "readwrite" ? "strict" : "default",
      });
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
      const request = operation(tx.objectStore("snapshots"), tx.objectStore("revisions"));
      tx.oncomplete = () => resolve(request.result);
    });
  }

  return {
    read: key => transaction<Uint8Array | undefined>("readonly", store => store.get(key)),
    revision: key => transaction<string | undefined>("readonly", (_, revisions) => revisions.get(key)),
    async write(key, value) {
      const revision = crypto.randomUUID();
      await transaction("readwrite", (store, revisions) => {
        revisions.put(revision, key);
        return store.put(value, key);
      });
      return revision;
    },
    async clear(prefix) {
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      await transaction("readwrite", (store, revisions) => {
        revisions.delete(range);
        return store.delete(range);
      });
    },
  };
}
