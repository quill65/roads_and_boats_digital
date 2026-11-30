/**
 * Browser-Local IndexedDB Backup Vault (+ localStorage fallback)
 * Mirrors active Roads & Boats matches, solo scenarios, bookmarks, and private map notes
 * so code updates or container restarts never wipe in-progress games on this browser.
 */

import { GameState, MapNote } from '../game/types';

const DB_NAME = 'roads_and_boats_vault';
const DB_VERSION = 1;
const STORE_MATCHES = 'matches';
const STORE_NOTES = 'notes';
const FALLBACK_MATCHES_KEY = 'rb_vault_matches_v1';
const FALLBACK_NOTES_KEY = 'rb_vault_notes_v1';
const MAX_LOCAL_BACKUPS = 25;

export interface LocalMatchBackup {
  id: string;
  game: GameState;
  playerId?: string;
  savedAt: number;
}

interface LocalNotesBackup {
  key: string; // `${gameId}::${ownerKey}`
  gameId: string;
  ownerKey: string;
  notes: MapNote[];
  savedAt: number;
}

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_MATCHES)) {
          db.createObjectStore(STORE_MATCHES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_NOTES)) {
          db.createObjectStore(STORE_NOTES, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFallbackMatches(): Record<string, LocalMatchBackup> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FALLBACK_MATCHES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalMatchBackup>) : {};
  } catch {
    return {};
  }
}

function writeFallbackMatches(map: Record<string, LocalMatchBackup>): void {
  if (typeof window === 'undefined') return;
  try {
    const sorted = Object.values(map)
      .sort((a, b) => b.savedAt - a.savedAt)
      .slice(0, MAX_LOCAL_BACKUPS);
    const trimmed: Record<string, LocalMatchBackup> = {};
    sorted.forEach(item => {
      trimmed[item.id] = item;
    });
    window.localStorage.setItem(FALLBACK_MATCHES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore localStorage quota failures; IndexedDB is primary local vault
  }
}

function readFallbackNotes(): Record<string, LocalNotesBackup> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FALLBACK_NOTES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalNotesBackup>) : {};
  } catch {
    return {};
  }
}

function writeFallbackNotes(map: Record<string, LocalNotesBackup>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_NOTES_KEY, JSON.stringify(map));
  } catch {
    // Ignore localStorage quota failures
  }
}

function compactGameForVault(game: GameState): GameState {
  // Keep full bookmark snapshots, keep active state, trim old undo snapshots to avoid bloat
  return {
    ...game,
    history: (game.history || []).slice(-10),
    redoStack: [],
    bookmarks: game.bookmarks ? game.bookmarks.map(bm => ({ ...bm })) : undefined,
  };
}

export async function saveLocalMatchBackup(
  game: GameState,
  playerId?: string
): Promise<void> {
  if (!game?.id) return;
  const record: LocalMatchBackup = {
    id: game.id.toUpperCase(),
    game: compactGameForVault(game),
    playerId,
    savedAt: Date.now(),
  };

  const db = await openVaultDb();
  if (!db) {
    const map = readFallbackMatches();
    map[record.id] = record;
    writeFallbackMatches(map);
    return;
  }

  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_MATCHES, 'readwrite');
      const store = tx.objectStore(STORE_MATCHES);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadAllLocalMatchBackups(): Promise<LocalMatchBackup[]> {
  const db = await openVaultDb();
  if (!db) {
    return Object.values(readFallbackMatches()).sort((a, b) => b.savedAt - a.savedAt);
  }

  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_MATCHES, 'readonly');
      const store = tx.objectStore(STORE_MATCHES);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        const items = (req.result || []) as LocalMatchBackup[];
        items.sort((a, b) => b.savedAt - a.savedAt);
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        resolve(Object.values(readFallbackMatches()));
      };
    } catch {
      db.close();
      resolve(Object.values(readFallbackMatches()));
    }
  });
}

export async function getLocalMatchBackup(gameId: string): Promise<LocalMatchBackup | null> {
  const id = (gameId || '').trim().toUpperCase();
  if (!id) return null;
  const db = await openVaultDb();
  if (!db) {
    return readFallbackMatches()[id] || null;
  }

  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_MATCHES, 'readonly');
      const req = tx.objectStore(STORE_MATCHES).get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as LocalMatchBackup) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(readFallbackMatches()[id] || null);
      };
    } catch {
      db.close();
      resolve(readFallbackMatches()[id] || null);
    }
  });
}

export async function deleteLocalMatchBackup(gameId: string): Promise<void> {
  const id = (gameId || '').trim().toUpperCase();
  if (!id) return;

  const fallback = readFallbackMatches();
  if (id in fallback) {
    delete fallback[id];
    writeFallbackMatches(fallback);
  }

  const db = await openVaultDb();
  if (!db) return;

  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_MATCHES, 'readwrite');
      tx.objectStore(STORE_MATCHES).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function saveLocalPrivateNotes(
  gameId: string,
  ownerKey: string,
  notes: MapNote[]
): Promise<void> {
  if (!gameId || !ownerKey) return;
  const id = gameId.trim().toUpperCase();
  const key = `${id}::${ownerKey}`;
  const entry: LocalNotesBackup = {
    key,
    gameId: id,
    ownerKey,
    notes: notes.map(n => ({ ...n })),
    savedAt: Date.now(),
  };

  const db = await openVaultDb();
  if (!db) {
    const map = readFallbackNotes();
    map[key] = entry;
    writeFallbackNotes(map);
    return;
  }

  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readwrite');
      tx.objectStore(STORE_NOTES).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadLocalPrivateNotes(
  gameId: string,
  ownerKey: string
): Promise<MapNote[]> {
  if (!gameId || !ownerKey) return [];
  const id = gameId.trim().toUpperCase();
  const key = `${id}::${ownerKey}`;

  const db = await openVaultDb();
  if (!db) {
    return readFallbackNotes()[key]?.notes || [];
  }

  return new Promise(resolve => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readonly');
      const req = tx.objectStore(STORE_NOTES).get(key);
      req.onsuccess = () => {
        db.close();
        const res = req.result as LocalNotesBackup | undefined;
        resolve(res?.notes || []);
      };
      req.onerror = () => {
        db.close();
        resolve(readFallbackNotes()[key]?.notes || []);
      };
    } catch {
      db.close();
      resolve(readFallbackNotes()[key]?.notes || []);
    }
  });
}

export async function deleteLocalPrivateNotes(gameId: string): Promise<void> {
  const id = (gameId || '').trim().toUpperCase();
  if (!id) return;

  const fallback = readFallbackNotes();
  let changed = false;
  Object.keys(fallback).forEach(k => {
    if (k.startsWith(`${id}::`)) {
      delete fallback[k];
      changed = true;
    }
  });
  if (changed) writeFallbackNotes(fallback);

  const db = await openVaultDb();
  if (!db) return;

  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readwrite');
      const store = tx.objectStore(STORE_NOTES);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        const keys = (req.result || []) as string[];
        keys.forEach(k => {
          if (typeof k === 'string' && k.startsWith(`${id}::`)) {
            store.delete(k);
          }
        });
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
