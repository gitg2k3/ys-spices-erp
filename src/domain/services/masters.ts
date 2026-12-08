import type { Db, Grade, Item, Party, Role, Settings } from '../types';
import { assertCan } from '../permissions';
import { audit, check, find, uid } from '../core';

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

export function saveParty(db: Db, role: Role, input: Omit<Party, 'id'>, id?: string): Party {
  assertCan(role, 'master.edit');
  check(input.name.trim(), 'Name is required');
  check(input.state.trim(), 'State is required (it decides CGST/SGST vs IGST)');
  check(!input.gstin || GSTIN.test(input.gstin), 'GSTIN must be 15 characters, e.g. 36AAACY1234B1Z7');
  check(input.creditLimit >= 0 && input.termsDays >= 0, 'Credit limit and terms cannot be negative');
  return upsert(db, role, db.parties, 'party', { ...input, name: input.name.trim() }, id);
}

export function saveItem(db: Db, role: Role, input: Omit<Item, 'id'>, id?: string): Item {
  assertCan(role, 'master.edit');
  check(input.name.trim() && input.sku.trim(), 'SKU and name are required');
  check(!db.items.some((i) => i.sku === input.sku && i.id !== id), `SKU ${input.sku} already exists`);
  check(input.gstPct >= 0 && input.gstPct <= 28, 'GST % must be 0–28');
  check(input.bagSizesKg.every((b) => b > 0), 'Bag sizes must be more than 0 kg');
  return upsert(db, role, db.items, 'item', input, id);
}

export function saveGrade(db: Db, role: Role, input: Omit<Grade, 'id'>, id?: string): Grade {
  assertCan(role, 'master.edit');
  find(db.items, input.itemId, 'Item');
  check(input.code.trim() && input.name.trim(), 'Grade code and name are required');
  return upsert(db, role, db.grades, 'grade', input, id);
}

export function saveSettings(db: Db, role: Role, s: Settings) {
  assertCan(role, 'settings.edit');
  check(s.poApprovalLimit >= 0 && s.soDiscountLimitPct >= 0 && s.overReceiptTolerancePct >= 0, 'Settings cannot be negative');
  audit(db, role, 'settings', 'settings', 'update', db.settings, s);
  db.settings = s;
}

function upsert<T extends { id: string }>(db: Db, role: Role, list: T[], entity: string, input: Omit<T, 'id'>, id?: string): T {
  if (id) {
    const existing = find(list, id, entity);
    const before = { ...existing };
    Object.assign(existing, input);
    audit(db, role, entity, id, 'update', before, existing);
    return existing;
  }
  const created = { ...input, id: uid() } as T;
  list.push(created);
  audit(db, role, entity, created.id, 'create', undefined, created);
  return created;
}
