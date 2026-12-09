export interface Snapshots {
  read(key: string): Promise<Uint8Array | undefined>;
  write(key: string, value: Uint8Array): Promise<void>;
  clear(prefix: string): Promise<void>;
}

export type SnapshotCatalog = Snapshots & {
  keys(prefix: string): Promise<string[]>;
  writeMany?(entries: readonly (readonly [string, Uint8Array])[]): Promise<void>;
};

export function indexedDbSnapshots(): SnapshotCatalog {
  let opening: Promise<IDBDatabase> | undefined;
  function open() {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('casl-playground', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('snapshots');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    }).catch(error => { opening = undefined; throw error; });
    return opening;
  }

  async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('snapshots', mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      const request = operation(tx.objectStore('snapshots'));
      tx.oncomplete = () => resolve(request.result);
    });
  }

  const range = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  return {
    keys: prefix => transaction('readonly', store => store.getAllKeys(range(prefix))).then(keys => keys.map(String)),
    read: key => transaction<Uint8Array | undefined>('readonly', store => store.get(key)),
    async write(key, value) { await transaction('readwrite', store => store.put(value, key)); },
    async writeMany(entries) {
      const db = await open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('snapshots', 'readwrite', { durability: 'strict' });
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        const store = tx.objectStore('snapshots');
        for (const [key, value] of entries) store.put(value, key);
      });
    },
    async clear(prefix) {
      await transaction('readwrite', store => store.delete(range(prefix)));
    },
  };
}
