import type { Db, DocLine, Role, SalesOrder, TradeTerms } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { paymentTermText } from '../codes';
import { checkUsableParty } from './masters';
import { audit, checkTerms, notify, buildLines, check, docTaxable, find, lineTaxable, nextNumber, r2, r3, sum, uid, type LineInput } from '../core';
import { lotAtp } from './inventory';
import { invoiceOutstanding } from './finance';

export interface SoInput {
  customerId: string;
  orderDate: string;
  requestedDate: string;
  remarks: string;
  lines: LineInput[];
  terms?: TradeTerms;
}

/** Blank terms for a new SO: we ship from our godown to the customer's city, DAP, insured by us. */
export function defaultSoTerms(db: Db, customerId: string, orderDate: string): TradeTerms {
  const c = db.parties.find((p) => p.id === customerId);
  return {
    shipVia: '', fob: c?.city ?? '',
    terms: c ? paymentTermText(db, c) : '',
    incoterm: 'DAP', currency: 'INR', shipmentDate: orderDate,
    shipFrom: `${db.company.name} – ${db.company.warehouse}`,
    shipTo: c ? `${c.city}, ${c.state}` : '',
    shippingMarks: '', insuranceBy: 'Seller',
    packing: { type: 'Bag', lengthCm: 0, widthCm: 0, heightCm: 0, kgPerPackage: 0 },
  };
}

export function saveSo(db: Db, role: Role, input: SoInput, id?: string): SalesOrder {
  assertCan(db, role, 'so.create');
  const customer = find(db.parties, input.customerId, 'Customer');
  checkUsableParty(customer, 'customer');
  checkTerms(input.terms, input.orderDate, input.requestedDate);
  if (id) {
    const so = find(db.sos, id, 'SO');
    check(so.status === 'Draft', 'Only a Draft SO can be edited');
    const before = structuredClone(so);
    Object.assign(so, { ...input, lines: buildLines(db, input.lines, so.lines) });
    audit(db, role, 'so', so.id, 'update', before, so);
    return so;
  }
  const so: SalesOrder = {
    id: uid(),
    number: nextNumber(db, 'SO', input.orderDate),
    customerId: customer.id,
    orderDate: input.orderDate,
    requestedDate: input.requestedDate,
    remarks: input.remarks,
    status: 'Draft',
    approvalReasons: [],
    lines: buildLines(db, input.lines),
    terms: input.terms,
  };
  db.sos.push(so);
  audit(db, role, 'so', so.id, 'create', undefined, so);
  return so;
}

export function soLineStats(db: Db, line: DocLine) {
  const dispatchedKg = r3(
    sum(db.dispatches.filter((d) => d.status === 'Dispatched' || d.status === 'Delivered').flatMap((d) => d.lines).filter((l) => l.soLineId === line.id).map((l) => l.kg)),
  );
  const reservedKg = r3(sum(db.reservations.filter((r) => r.soLineId === line.id && r.status === 'active').map((r) => r.kg)));
  return { orderedKg: line.baseKg, reservedKg, dispatchedKg, toReserveKg: r3(Math.max(0, line.baseKg - dispatchedKg - reservedKg)) };
}

/** Outstanding receivables + undispatched value of other confirmed SOs. */
export function customerExposure(db: Db, customerId: string, excludeSoId?: string) {
  const ar = sum(db.invoices.filter((i) => i.kind === 'sales' && i.partyId === customerId).map((i) => invoiceOutstanding(db, i)));
  // shortcut: open-order value ignores dispatched-but-not-invoiced qty and tax.
  const open = sum(
    db.sos
      .filter((s) => s.customerId === customerId && s.status === 'Confirmed' && s.id !== excludeSoId)
      .flatMap((s) => s.lines)
      .map((l) => lineTaxable(l.baseKg - soLineStats(db, l).dispatchedKg, l.rate, l.discountPct)),
  );
  return r2(ar + open);
}

/** Confirms straight away unless a credit or discount check needs a manager's approval. */
export function submitSo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'so.create');
  const so = find(db.sos, id, 'SO');
  check(so.status === 'Draft', 'Only a Draft SO can be submitted');
  const customer = find(db.parties, so.customerId, 'Customer');
  checkUsableParty(customer, 'customer');
  const reasons: string[] = [];
  const exposure = r2(customerExposure(db, customer.id, so.id) + docTaxable(so.lines));
  if (exposure > customer.creditLimit)
    reasons.push(`Credit exposure ₹${exposure.toLocaleString('en-IN')} exceeds limit ₹${customer.creditLimit.toLocaleString('en-IN')}`);
  so.lines.forEach((l, i) => {
    if (l.discountPct > db.settings.soDiscountLimitPct) reasons.push(`Line ${i + 1}: discount ${l.discountPct}% is above ${db.settings.soDiscountLimitPct}%`);
  });
  so.approvalReasons = reasons;
  so.status = reasons.length ? 'Submitted' : 'Confirmed';
  audit(db, role, 'so', id, 'submit', 'Draft', so.status);
  if (so.status === 'Submitted') notify(db, role, rolesWith(db, 'so.approve'), `Approve ${so.number}: ${reasons.join('; ')}`, `/sales/${id}`);
  else notify(db, role, rolesWith(db, 'so.reserve'), `${so.number} is confirmed. Reserve stock and dispatch`, `/sales/${id}`);
}

export function approveSo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'so.approve');
  const so = find(db.sos, id, 'SO');
  check(so.status === 'Submitted', 'Only a Submitted SO can be approved');
  so.status = 'Confirmed';
  audit(db, role, 'so', id, 'approve', 'Submitted', 'Confirmed');
  notify(db, role, rolesWith(db, 'so.reserve', 'so.create'), `${so.number} is approved. Reserve stock and dispatch`, `/sales/${id}`);
}

export function rejectSo(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'so.approve');
  const so = find(db.sos, id, 'SO');
  check(so.status === 'Submitted', 'Only a Submitted SO can be rejected');
  check(reason.trim(), 'A reason is required');
  so.status = 'Rejected';
  audit(db, role, 'so', id, 'reject', 'Submitted', 'Rejected', reason);
  notify(db, role, rolesWith(db, 'so.create'), `${so.number} was rejected: ${reason}`, `/sales/${id}`);
}

/** Takes a rejected SO back to Draft, to change it and submit it again. */
export function reviseSo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'so.create');
  const so = find(db.sos, id, 'SO');
  check(so.status === 'Rejected', 'Only a Rejected SO can be revised');
  so.status = 'Draft';
  so.approvalReasons = [];
  audit(db, role, 'so', id, 'revise', 'Rejected', 'Draft');
}

/** Cancels an undispatched SO, or closes a partly dispatched one; either way active reservations are released. */
export function cancelOrCloseSo(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'so.cancel');
  const so = find(db.sos, id, 'SO');
  check(['Draft', 'Submitted', 'Confirmed'].includes(so.status), `A ${so.status} SO cannot be cancelled or closed`);
  check(reason.trim(), 'A reason is required');
  const dispatched = sum(so.lines.map((l) => soLineStats(db, l).dispatchedKg)) > 0;
  check(!db.dispatches.some((d) => d.soId === id && d.status === 'Draft'), 'Cancel the draft dispatch first');
  db.reservations.filter((r) => r.soId === id && r.status === 'active').forEach((r) => (r.status = 'released'));
  const before = so.status;
  so.status = dispatched ? 'Closed' : 'Cancelled';
  audit(db, role, 'so', id, so.status === 'Closed' ? 'close' : 'cancel', before, so.status, reason);
}

function reserve(db: Db, so: SalesOrder, soLineId: string, lotId: string, kg: number, reason?: string) {
  const existing = db.reservations.find((r) => r.soLineId === soLineId && r.lotId === lotId && r.status === 'active');
  if (existing) existing.kg = r3(existing.kg + kg);
  else db.reservations.push({ id: uid(), soId: so.id, soLineId, lotId, kg: r3(kg), status: 'active', reason });
}

/** FIFO by received date across saleable lots of the same item + grade. Reserves only up to ATP. */
export function reserveSoFifo(db: Db, role: Role, soId: string) {
  assertCan(db, role, 'so.reserve');
  const so = find(db.sos, soId, 'SO');
  check(so.status === 'Confirmed', 'Only a Confirmed SO can reserve stock');
  let reservedAny = false;
  for (const line of so.lines) {
    let need = soLineStats(db, line).toReserveKg;
    const lots = db.lots
      .filter((l) => l.itemId === line.itemId && l.gradeId === line.gradeId)
      .sort((a, b) => a.receivedDate.localeCompare(b.receivedDate));
    for (const lot of lots) {
      if (need <= 0) break;
      const take = r3(Math.min(need, lotAtp(db, lot.id)));
      if (take <= 0) continue;
      reserve(db, so, line.id, lot.id, take);
      need = r3(need - take);
      reservedAny = true;
    }
  }
  check(reservedAny, 'No saleable stock available to reserve for this SO');
  audit(db, role, 'so', soId, 'reserve.fifo');
  notify(db, role, rolesWith(db, 'dispatch.create'), `Stock is reserved for ${so.number}. Create the dispatch`, `/sales/${soId}`);
}

export function reserveManual(db: Db, role: Role, soId: string, soLineId: string, lotId: string, kg: number, reason: string) {
  assertCan(db, role, 'so.reserve');
  const so = find(db.sos, soId, 'SO');
  check(so.status === 'Confirmed', 'Only a Confirmed SO can reserve stock');
  const line = find(so.lines, soLineId, 'SO line');
  const lot = find(db.lots, lotId, 'Lot');
  check(lot.itemId === line.itemId && lot.gradeId === line.gradeId, 'Lot item/grade does not match the SO line');
  check(reason.trim(), 'Manual batch selection needs a reason');
  check(kg > 0, 'Quantity must be more than 0');
  check(kg <= soLineStats(db, line).toReserveKg, `Only ${soLineStats(db, line).toReserveKg} kg is left to reserve on this line`);
  check(kg <= lotAtp(db, lotId), `Only ${lotAtp(db, lotId)} kg is available to promise in ${lot.code}`);
  reserve(db, so, soLineId, lotId, kg, reason);
  audit(db, role, 'so', soId, 'reserve.manual', undefined, { lot: lot.code, kg }, reason);
  notify(db, role, rolesWith(db, 'dispatch.create'), `${kg} kg of ${lot.code} is reserved for ${so.number}. Create the dispatch`, `/sales/${soId}`);
}

export function soDisplayStatus(db: Db, so: SalesOrder): string {
  if (so.status !== 'Confirmed') return so.status;
  const stats = so.lines.map((l) => soLineStats(db, l));
  const dispatched = sum(stats.map((s) => s.dispatchedKg));
  if (dispatched > 0) return stats.every((s) => s.dispatchedKg >= s.orderedKg) ? 'Dispatched' : 'Partially Dispatched';
  const reserved = sum(stats.map((s) => s.reservedKg));
  if (reserved === 0) return 'Confirmed';
  return stats.every((s) => s.reservedKg >= s.orderedKg) ? 'Reserved' : 'Partially Reserved';
}
