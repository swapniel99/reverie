// IndexedDB thumbnail blob store.
// Full implementation in M5 when CLIP image encoding is wired up.
// Screenshots (M3) store their data URL directly in items.metadata_json instead.
// The store is keyed by thumbnail_blob_id (a UUID stored in items.thumbnail_blob_id).

const DB_NAME = 'reverie-thumbnails'
const STORE_NAME = 'blobs'
const DB_VERSION = 1

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export class ThumbnailStore {
  async put(_blobId: string, _blob: Blob): Promise<void> {
    // Stub — no-op until M5.
  }

  async get(_blobId: string): Promise<Blob | null> {
    // Stub — returns null until M5.
    return null
  }

  async delete(_blobId: string): Promise<void> {
    // Stub — no-op until M5.
  }
}

// Export the openDb helper so M5 can reuse it when implementing the full store.
export { openDb, STORE_NAME }
