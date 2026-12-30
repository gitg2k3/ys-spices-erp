import { useSyncExternalStore } from 'react';
import type { Db } from './types';
import { backfillDummies, backfillMasters, seed } from './seed';

const KEY = 'ys-spices-erp-db-v1';
const listeners = new Set<() => void>();
const MAX_NOTIFICATIONS = 300;

function load(): Db {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const saved = JSON.parse(raw) as Db;
      saved.notifications ??= []; // data saved before notifications existed
      backfillDummies(saved); // data saved before the PO document fields existed
      backfillMasters(saved); // data saved before the code-list and permission masters existed
      return saved;
    } catch (e) {
      // Keep the unreadable data under a backup key before demo data replaces it, so it can be recovered.
      console.error('Saved ERP data could not be loaded; a copy is kept in localStorage', e);
      localStorage.setItem(`${KEY}-broken-${Date.now()}`, raw);
    }
  }
  return seed();
}

let db: Db = load();
let savedRaw = JSON.stringify(db); // what this tab last read or wrote, to notice another tab's saves
localStorage.setItem(KEY, savedRaw);

/** Takes another tab's save, so this tab never writes its older copy over it. */
function syncFromStorage() {
  const raw = localStorage.getItem(KEY);
  if (!raw || raw === savedRaw) return;
  db = JSON.parse(raw) as Db;
  savedRaw = raw;
  listeners.forEach((l) => l());
}
window.addEventListener('storage', (e) => {
  if (e.key === KEY) syncFromStorage();
});

function commit(next: Db) {
  // Save first: if the browser's storage is full, nothing changes and the error reaches the user.
  const raw = JSON.stringify(next);
  try {
    localStorage.setItem(KEY, raw);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new Error("This device's storage is full, so the change was not saved. Ask the office to clear old data.");
    throw e;
  }
  db = next;
  savedRaw = raw;
  listeners.forEach((l) => l());
}

/** All-or-nothing: fn mutates a copy, which is committed only if fn doesn't throw. */
export function transact<T>(fn: (draft: Db) => T): T {
  // The storage event can arrive after a click, so also check storage right before the change.
  syncFromStorage();
  const draft = structuredClone(db);
  const result = fn(draft);
  // Hand-offs are only reminders (pending work is worked out from the documents), so old ones can go.
  draft.notifications = draft.notifications.slice(-MAX_NOTIFICATIONS);
  commit(draft);
  return result;
}

export const resetDemo = () => commit(seed());

export function useDb(): Db {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => db,
  );
}
