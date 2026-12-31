import type { CodeEntry, CodeListKey, Company, Db, Grade, Item, Party, Role, RoleInfo, Settings } from '../types';
import { ACTIONS, assertCan, ROLES, rolesWith } from '../permissions';
import { codeList, findCode } from '../codes';
import { addDays, audit, check, find, notify, today, uid } from '../core';
import { isYearly } from './attendance';

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

/** Parties are never deleted, so the next number is never one used before. */
export function nextPartyCode(db: Db, kind: Party['kind']) {
  const n = Math.max(0, ...db.parties.filter((p) => p.kind === kind).map((p) => Number(p.code?.slice(4)) || 0));
  return `${kind === 'supplier' ? 'SUP' : 'CUS'}-${String(n + 1).padStart(3, '0')}`;
}

export function saveParty(db: Db, role: Role, input: Omit<Party, 'id' | 'code'>, id?: string): Party {
  assertCan(db, role, 'master.edit');
  const code = id ? find(db.parties, id, 'Party').code : nextPartyCode(db, input.kind);
  check(input.name.trim(), 'Name is required');
  check(input.state.trim(), 'State is required (it decides CGST/SGST vs IGST)');
  check(!input.gstin || GSTIN.test(input.gstin), 'GSTIN must be 15 characters, e.g. 36AAACY1234B1Z7');
  check(input.creditLimit > 0, input.kind === 'supplier' ? 'Enter the credit limit: the most we may owe this supplier' : 'Enter the credit limit: the most this customer may owe us');
  check(input.termsDays >= 0, 'Terms cannot be negative');
  check(!input.pincode || /^[0-9]{6}$/.test(input.pincode), 'Pincode must be 6 digits');
  const term = input.paymentTerm ? findCode(db, 'paymentTerms', input.paymentTerm) : undefined;
  check(!input.paymentTerm || term, `Payment term ${input.paymentTerm} is not in the Payment terms master`);
  // The credit days follow the picked payment term, so due dates and the master agree.
  const termsDays = term ? Number(term.days) : input.termsDays;
  // Every save, new or edit, goes back for approval before the party can be used on orders.
  const p = upsert(db, role, db.parties, 'party', { ...input, code, termsDays, name: input.name.trim(), approval: 'Pending approval', rejectReason: undefined }, id);
  notify(db, role, rolesWith(db, 'party.approve'), `Approve ${p.kind} ${p.name} (credit limit ₹${p.creditLimit.toLocaleString('en-IN')})`, `/${p.kind}s`);
  return p;
}

export function approveParty(db: Db, role: Role, id: string) {
  assertCan(db, role, 'party.approve');
  const p = find(db.parties, id, 'Party');
  check(p.approval === 'Pending approval', `Only a ${p.kind} waiting for approval can be approved`);
  p.approval = 'Approved';
  audit(db, role, 'party', id, 'approve', 'Pending approval', 'Approved');
  notify(db, role, rolesWith(db, 'master.edit'), `${p.name} is approved and can be used on orders`, `/${p.kind}s`);
}

export function rejectParty(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'party.approve');
  const p = find(db.parties, id, 'Party');
  check(p.approval === 'Pending approval', `Only a ${p.kind} waiting for approval can be rejected`);
  check(reason.trim(), 'A reason is required');
  p.approval = 'Rejected';
  p.rejectReason = reason.trim();
  audit(db, role, 'party', id, 'reject', 'Pending approval', 'Rejected', reason);
  notify(db, role, rolesWith(db, 'master.edit'), `${p.name} was rejected: ${reason}`, `/${p.kind}s`);
}

/** A party can go on a new order only once it is approved and active. */
export function checkUsableParty(p: Party, kind: Party['kind']) {
  check(p.kind === kind && p.active, `Choose an active ${kind}`);
  check(p.approval === 'Approved', p.approval === 'Rejected' ? `${p.name} was rejected: ${p.rejectReason ?? ''}` : `${p.name} is waiting for approval`);
}

export function saveItem(db: Db, role: Role, input: Omit<Item, 'id'>, id?: string): Item {
  assertCan(db, role, 'master.edit');
  check(input.name.trim() && input.sku.trim(), 'SKU and name are required');
  check(!db.items.some((i) => i.sku === input.sku && i.id !== id), `SKU ${input.sku} already exists`);
  const gst = input.gstCode ? findCode(db, 'gst', input.gstCode) : undefined;
  check(!input.gstCode || gst, `GST code ${input.gstCode} is not in the GST codes master`);
  if (gst) input = { ...input, gstPct: Number(gst.rate) };
  check(input.gstPct >= 0 && input.gstPct <= 28, 'GST % must be 0–28');
  check(input.bagSizesKg.every((b) => b > 0), 'Bag sizes must be more than 0 kg');
  return upsert(db, role, db.items, 'item', input, id);
}

export function saveGrade(db: Db, role: Role, input: Omit<Grade, 'id'>, id?: string): Grade {
  assertCan(db, role, 'master.edit');
  find(db.items, input.itemId, 'Item');
  check(input.code.trim() && input.name.trim(), 'Grade code and name are required');
  return upsert(db, role, db.grades, 'grade', input, id);
}

export function saveSettings(db: Db, role: Role, s: Settings) {
  assertCan(db, role, 'settings.edit');
  check(s.poApprovalLimit >= 0 && s.soDiscountLimitPct >= 0 && s.overReceiptTolerancePct >= 0, 'Settings cannot be negative');
  audit(db, role, 'settings', 'settings', 'update', db.settings, s);
  db.settings = s;
}

/** Contact details printed on documents. Name, GSTIN, state and branch stay fixed: GST and numbering depend on them. */
export type CompanyContact = Pick<Company, 'address' | 'city' | 'pincode' | 'phone' | 'email' | 'warehouseAddress'>;

export function saveCompany(db: Db, role: Role, patch: CompanyContact) {
  assertCan(db, role, 'settings.edit');
  check(!patch.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.email), 'Enter a valid email address');
  check(!patch.pincode || /^[0-9]{6}$/.test(patch.pincode), 'Pincode must be 6 digits');
  const before = { ...db.company };
  Object.assign(db.company, patch);
  audit(db, role, 'company', 'company', 'update', before, db.company);
}

/** Attendance is worked out from these masters each time it is shown, so a change here must not alter days that are over. */
function keepPastDays(db: Db, key: CodeListKey, input: Omit<CodeEntry, 'id'>, old?: CodeEntry): Omit<CodeEntry, 'id'> {
  if (key === 'holidays') {
    if (isYearly(input) && !old) return { ...input, from: today() };
    if (old && (isYearly(old) || isYearly(input))) {
      const isNew = old.from === today();
      check(old.date === input.date || (isNew && isYearly(input)), 'Switch this holiday off and add the new date as another one, so past years stay as they were');
      check(!input.active || old.active || old.until === today(), 'Add it again as a new holiday, so the years it was off stay as they were');
      return { ...input, ...(input.active ? { until: '' } : old.active ? { until: today() } : {}) };
    }
  }
  if (key === 'shifts' && old) {
    const isUsed = db.employees.some((e) => e.shiftCode === old.code || e.pastShifts?.some((p) => p.shiftCode === old.code));
    check(old.code === input.code || !isUsed, `Shift ${old.code} is in use, so its code can't change`);
    // New hours count from today; the days before keep the old ones.
    const until = addDays(today(), -1);
    const isChanged = ['start', 'end', 'graceMin', 'fullDayHours', 'weekOff'].some((f) => old[f] !== input[f]);
    if (isChanged && !db.shiftHistory.some((h) => h.code === old.code && h.until === until)) db.shiftHistory.push({ ...old, until });
  }
  if (key === 'leaveTypes' && old) {
    check((old.code === input.code && old.isPaid === input.isPaid) || !db.requests.some((r) => r.leaveType === old.code), `${old.name} is already used in leave requests, so its code and whether it is paid can't change. Add a new leave type instead`);
  }
  return input;
}

/** Adds or edits one row of a code-list master. Fixed lists (statuses, movements) can only be relabelled. */
export function saveCode(db: Db, role: Role, key: CodeListKey, input: Omit<CodeEntry, 'id'>, id?: string): CodeEntry {
  assertCan(db, role, 'master.edit');
  const list = codeList(key);
  const rows = db.codes[key];
  const code = String(input.code).trim();
  check(code && String(input.name).trim(), 'Code and name are required');
  check(!rows.some((r) => r.code.toLowerCase() === code.toLowerCase() && r.id !== id), `${list.singular[0].toUpperCase() + list.singular.slice(1)} code ${code} already exists`);
  for (const f of list.fields) {
    const v = input[f.key];
    if (f.type === 'number') {
      check(typeof v === 'number' && !Number.isNaN(v), `${f.label} must be a number`);
      check((f.min === undefined || (v as number) >= f.min) && (f.max === undefined || (v as number) <= f.max), `${f.label} must be between ${f.min ?? '–'} and ${f.max ?? '–'}${f.unit ? ' ' + f.unit : ''}`);
    }
    if (f.type === 'select') check(f.options!.includes(String(v)), `Pick a ${f.label.toLowerCase()}`);
    if (f.pattern) check(f.pattern.test(String(v)), `${f.label} must be ${f.hint}`);
    if (f.type === 'code') check(findCode(db, f.list!, String(v)), `Pick a ${f.label.toLowerCase()} from the ${codeList(f.list!).label} master`);
  }
  if (list.isFixed) {
    // The workflow relies on these codes, so only the name, colour and description can change.
    check(id, `${list.label} are fixed: you can rename them but not add new ones`);
    const existing = find(rows, id!, list.singular);
    check(existing.code === code && input.active, `${list.label} are fixed: the code cannot change and they cannot be switched off`);
  }
  const clean = keepPastDays(db, key, { ...input, code, name: String(input.name).trim() }, id ? find(rows, id, list.singular) : undefined);
  return upsert(db, role, rows, `code:${key}`, clean, id);
}

/** Replaces the permission matrix. The Owner keeps everything, so nobody can lock the business out. */
export function savePermissions(db: Db, role: Role, grants: Record<Role, string[]>) {
  assertCan(db, role, 'settings.edit');
  const known = new Set<string>(ACTIONS.map(([, a]) => a));
  const next = Object.fromEntries(ROLES.map((r) => [r, r === 'owner' ? [...known] : (grants[r] ?? []).filter((a) => known.has(a))])) as Record<Role, string[]>;
  audit(db, role, 'permissions', 'permissions', 'update', db.permissions, next);
  db.permissions = next;
}

export function saveRoles(db: Db, role: Role, roles: Record<Role, RoleInfo>) {
  assertCan(db, role, 'settings.edit');
  for (const r of ROLES) check(roles[r]?.label.trim(), 'Every role needs a name');
  const names = ROLES.map((r) => roles[r].label.trim().toLowerCase());
  check(new Set(names).size === names.length, 'Two roles cannot have the same name');
  const next = Object.fromEntries(ROLES.map((r) => [r, { label: roles[r].label.trim(), description: roles[r].description.trim() }])) as Record<Role, RoleInfo>;
  audit(db, role, 'roles', 'roles', 'update', db.roles, next);
  db.roles = next;
}

export function upsert<T extends { id: string }>(db: Db, role: Role, list: T[], entity: string, input: Omit<T, 'id'>, id?: string): T {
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
