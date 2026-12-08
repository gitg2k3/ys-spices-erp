import { useSyncExternalStore } from 'react';
import type { Db } from './types';
import { seed } from './seed';

const KEY = 'ys-spices-erp-db-v1';
const listeners = new Set<() => void>();

function load(): Db {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const saved = JSON.parse(raw) as Db;
      saved.notifications ??= []; // data saved before notifications existed
      return saved;
    } catch {
      // corrupt storage: fall back to fresh demo data below
    }
  }
  return seed();
}

let db: Db = load();
localStorage.setItem(KEY, JSON.stringify(db));

function commit(next: Db) {
  db = next;
  localStorage.setItem(KEY, JSON.stringify(db));
  listeners.forEach((l) => l());
}

/** All-or-nothing: fn mutates a copy, which is committed only if fn doesn't throw. */
export function transact<T>(fn: (draft: Db) => T): T {
  const draft = structuredClone(db);
  const result = fn(draft);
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
