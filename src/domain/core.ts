import type { Db, DocLine, Item, Role, TradeTerms, Unit } from './types';

// shortcut: JS numbers rounded to 2 dp (money) / 3 dp (kg); switch to decimal strings with the real API.
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
/** The business runs in India: a day is the IST day, whatever the device's zone (UTC lags IST until 05:30). */
export const localDate = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const today = () => localDate(now());
/** By date, oldest or latest first. Latest is the exact reverse, so entries of one day keep their sequence and a running balance still reads right. */
export function byDate<T>(rows: T[], dateOf: (row: T) => string, isLatestFirst: boolean): T[] {
  const sorted = [...rows].sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
  return isLatestFirst ? sorted.reverse() : sorted;
}
export function addDays(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86400000);

export class BizError extends Error {}
export function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new BizError(msg);
}

/** Rules shared by PO and SO terms: shipment between order and delivery, no negative packing. */
export function checkTerms(t: TradeTerms | undefined, orderDate: string, deliveryDate: string) {
  if (!t) return;
  check(!t.shipmentDate || (t.shipmentDate >= orderDate && t.shipmentDate <= deliveryDate), 'Shipment date must be between the order date and the delivery date');
  const p = t.packing;
  check([p.lengthCm, p.widthCm, p.heightCm, p.kgPerPackage].every((n) => n >= 0), 'Packing dimensions and weight cannot be negative');
}

export function find<T extends { id: string }>(list: T[], id: string, what: string): T {
  const x = list.find((e) => e.id === id);
  check(x, `${what} not found`);
  return x;
}

export const UNIT_KG: Record<Exclude<Unit, 'bag'>, number> = { kg: 1, quintal: 100, tonne: 1000 };

/** Bags convert only through a bag size defined on the item; there is no global bag weight. */
export function toKg(qty: number, unit: Unit, item: Item, bagKg?: number): number {
  if (unit === 'bag') {
    check(bagKg && item.bagSizesKg.includes(bagKg), `${item.name}: choose one of its bag sizes (${item.bagSizesKg.join(', ')} kg)`);
    return r3(qty * bagKg);
  }
  return r3(qty * UNIT_KG[unit]);
}

/** Indian fiscal year Apr–Mar, e.g. 2026-12-07 → "26-27". */
export function fiscalYear(date: string) {
  const y = Number(date.slice(2, 4));
  const m = Number(date.slice(5, 7));
  const start = m >= 4 ? y : y - 1;
  return `${String(start).padStart(2, '0')}-${String(start + 1).padStart(2, '0')}`;
}

export function nextNumber(db: Db, prefix: string, date: string) {
  const key = `${prefix}-${fiscalYear(date)}`;
  db.seq[key] = (db.seq[key] ?? 0) + 1;
  return `${key}-${db.company.branchCode}-${String(db.seq[key]).padStart(5, '0')}`;
}

export function audit(
  db: Db,
  role: Role,
  entity: string,
  entityId: string,
  action: string,
  before?: unknown,
  after?: unknown,
  reason?: string,
) {
  // An edit keeps only the fields that changed, so the log does not hold two full copies of every saved document.
  if (isRecord(before) && isRecord(after)) {
    const [b, a] = [before, after];
    const changed = Object.keys({ ...b, ...a }).filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
    before = Object.fromEntries(changed.map((k) => [k, b[k]]));
    after = Object.fromEntries(changed.map((k) => [k, a[k]]));
  }
  db.audit.push({ id: uid(), at: now(), role, entity, entityId, action, before, after, reason });
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Sends a hand-off notification to the roles that act next. */
export function notify(db: Db, from: Role, to: Role[], message: string, link: string) {
  db.notifications.push({ id: uid(), at: now(), fromRole: from, toRoles: to, message, link, readBy: [] });
}

/** A message for one employee; nobody else sees it. */
export function notifyPerson(db: Db, from: Role, toEmployeeId: string, message: string, link: string) {
  db.notifications.push({ id: uid(), at: now(), fromRole: from, toRoles: [], toEmployeeId, message, link, readBy: [] });
}

export function gstSplit(taxable: number, gstPct: number, intraState: boolean) {
  const tax = r2((taxable * gstPct) / 100);
  return intraState
    ? { cgst: r2(tax / 2), sgst: r2(tax - r2(tax / 2)), igst: 0 }
    : { cgst: 0, sgst: 0, igst: tax };
}

export const lineTaxable = (kg: number, rate: number, discountPct: number) => r2(kg * rate * (1 - discountPct / 100));

export const docTaxable = (lines: DocLine[]) => r2(sum(lines.map((l) => lineTaxable(l.baseKg, l.rate, l.discountPct))));

export interface LineInput {
  itemId: string;
  gradeId: string;
  qty: number;
  unit: Unit;
  bagKg?: number;
  rate: number;
  discountPct: number;
}

/** Validates entered PO/SO lines and converts them to base kg, keeping the entered unit as well. */
export function buildLines(db: Db, inputs: LineInput[], existing: DocLine[] = []): DocLine[] {
  check(inputs.length > 0, 'Add at least one line');
  return inputs.map((l, i) => {
    const item = find(db.items, l.itemId, 'Item');
    const grade = find(db.grades, l.gradeId, 'Grade');
    check(grade.itemId === item.id, `Line ${i + 1}: grade ${grade.code} is not a grade of ${item.name}`);
    check(l.qty > 0, `Line ${i + 1}: quantity must be more than 0`);
    check(l.rate >= 0, `Line ${i + 1}: rate cannot be negative`);
    check(l.discountPct >= 0 && l.discountPct < 100, `Line ${i + 1}: discount must be 0–99%`);
    return {
      id: existing[i]?.id ?? uid(),
      itemId: item.id,
      gradeId: grade.id,
      qty: l.qty,
      unit: l.unit,
      bagKg: l.unit === 'bag' ? l.bagKg : undefined,
      baseKg: toKg(l.qty, l.unit, item, l.bagKg),
      rate: r2(l.rate),
      discountPct: l.discountPct,
    };
  });
}

export const isIntraState = (db: Db, partyState: string) => partyState === db.company.state;
