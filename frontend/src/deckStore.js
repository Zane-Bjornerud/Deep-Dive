const DB_NAME = "diagram_explorer_db";
const DB_VERSION = 1;
const STORE_NAME = "saved_decks";
const LEGACY_LS_KEY = "diagram_explorer_saved_v1";
const FALLBACK_LS_KEY = "diagram_explorer_saved_v2";

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadSavedDecks() {
  try {
    const db = await openDb();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    if (items.length > 0) {
      return items.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    }
  } catch {
    // Fall back to localStorage below
  }

  try {
    const rawV2 = localStorage.getItem(FALLBACK_LS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) return parsed;
    }
    const rawV1 = localStorage.getItem(LEGACY_LS_KEY);
    if (rawV1) {
      const parsed = JSON.parse(rawV1);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => ({
          ...item,
          id: item.id || item.key,
        }));
      }
    }
  } catch {
    // Ignore malformed storage
  }
  return [];
}

export async function saveDeckEntry(entry) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      const existing = await loadSavedDecks();
      const next = [entry, ...existing.filter((e) => e.id !== entry.id)];
      localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
}

export async function deleteDeckEntry(id) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fall back to localStorage cleanup below
  }
  try {
    for (const lsKey of [FALLBACK_LS_KEY, LEGACY_LS_KEY]) {
      const raw = localStorage.getItem(lsKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        localStorage.setItem(
          lsKey,
          JSON.stringify(parsed.filter((e) => (e.id || e.key) !== id))
        );
      }
    }
  } catch {
    // Ignore storage errors
  }
}
