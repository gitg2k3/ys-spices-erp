import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audit, today } from './core';
import { emptyDb } from './seed';
import type { Db } from './types';

const KEY = 'ys-spices-erp-db-v1';
let mem: Map<string, string>;
let onStorage: ((e: { key: string }) => void) | undefined;

// The store runs in the browser: give it a fake localStorage and window, then load a fresh copy per test.
beforeEach(() => {
  mem = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  });
  vi.stubGlobal('window', { addEventListener: (_: string, fn: typeof onStorage) => (onStorage = fn) });
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const loadStore = () => import('./store');

describe('store', () => {
  it("does not write over another tab's save", async () => {
    const { transact } = await loadStore();
    // Another tab saves a change after this tab loaded.
    const other = JSON.parse(mem.get(KEY)!) as Db;
    other.company.phone = 'from other tab';
    mem.set(KEY, JSON.stringify(other));
    transact((d) => void (d.company.email = 'from this tab'));
    const saved = JSON.parse(mem.get(KEY)!) as Db;
    expect(saved.company.phone).toBe('from other tab');
    expect(saved.company.email).toBe('from this tab');
  });

  it("shows another tab's save when the storage event arrives", async () => {
    const { transact } = await loadStore();
    const other = JSON.parse(mem.get(KEY)!) as Db;
    other.company.phone = 'from other tab';
    mem.set(KEY, JSON.stringify(other));
    onStorage!({ key: KEY });
    expect(transact((d) => d.company.phone)).toBe('from other tab');
  });

  it('keeps unreadable saved data under a backup key instead of losing it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mem.set(KEY, '{broken');
    await loadStore();
    const backup = [...mem.keys()].find((k) => k.startsWith(`${KEY}-broken-`));
    expect(backup && mem.get(backup)).toBe('{broken');
  });
});

describe('storage growth', () => {
  it('keeps only the newest 300 notifications', async () => {
    const { transact } = await loadStore();
    const n = transact((d) => {
      for (let i = 0; i < 350; i++) d.notifications.push({ id: `n${i}`, at: '', fromRole: 'owner', toRoles: [], message: '', link: '', readBy: [] });
      return d.notifications.length;
    });
    const saved = JSON.parse(mem.get(KEY)!) as Db;
    expect(n).toBeGreaterThanOrEqual(350);
    expect(saved.notifications).toHaveLength(300);
    expect(saved.notifications.at(-1)!.id).toBe('n349');
  });

  it('an edit is audited with only the fields that changed', () => {
    const db = emptyDb();
    audit(db, 'owner', 'po', 'p1', 'update', { remarks: 'a', lines: [1, 2], number: 'PO-1' }, { remarks: 'b', lines: [1, 2], number: 'PO-1' });
    expect([db.audit[0].before, db.audit[0].after]).toEqual([{ remarks: 'a' }, { remarks: 'b' }]);
    audit(db, 'owner', 'po', 'p1', 'approve', 'Submitted', 'Approved');
    expect(db.audit[1]).toMatchObject({ before: 'Submitted', after: 'Approved' });
  });
});

describe('today', () => {
  it('is the IST date, which is a day ahead of UTC before 05:30 IST', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-03-31T20:00:00Z')); // 01:30 IST on 1 April
    expect(today()).toBe('2027-04-01');
  });
});
