import type { Db, Invoice } from '../types';
import { daysBetween, find, lineTaxable, r2, r3, sum, today } from '../core';
import { activeReservedKg, lotBalance } from './inventory';
import { poDisplayStatus, poLineReceivedKg } from './procurement';
import { soDisplayStatus, soLineStats } from './sales';
import { invoiceOutstanding, invoiceStatus, lineReturnedKg, paymentType } from './finance';

const names = (db: Db, itemId: string, gradeId: string) => ({
  item: find(db.items, itemId, 'Item').name,
  grade: find(db.grades, gradeId, 'Grade').code,
});

export function stockOnHand(db: Db) {
  return db.lots
    .map((lot) => {
      const b = lotBalance(db, lot.id);
      const reserved = activeReservedKg(db, lot.id);
      return {
        lot,
        ...names(db, lot.itemId, lot.gradeId),
        supplier: find(db.parties, lot.supplierId, 'Supplier').name,
        available: b.available,
        hold: b.hold,
        reserved,
        atp: r3(b.available - reserved),
        value: r2((b.available + b.hold) * lot.costPerKg),
        ageDays: daysBetween(lot.receivedDate, today()),
      };
    })
    .filter((r) => r.available + r.hold > 0);
}

export function availabilityByGrade(db: Db) {
  const rows = new Map<string, { item: string; grade: string; available: number; hold: number; reserved: number; atp: number }>();
  for (const r of stockOnHand(db)) {
    const key = r.lot.gradeId;
    const row = rows.get(key) ?? { item: r.item, grade: r.grade, available: 0, hold: 0, reserved: 0, atp: 0 };
    row.available = r3(row.available + r.available);
    row.hold = r3(row.hold + r.hold);
    row.reserved = r3(row.reserved + r.reserved);
    row.atp = r3(row.atp + r.atp);
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function openPoLines(db: Db) {
  return db.pos
    .filter((po) => ['Submitted', 'Approved', 'Sent', 'Partially Received'].includes(poDisplayStatus(db, po)))
    .flatMap((po) =>
      po.lines.map((l) => {
        const received = poLineReceivedKg(db, l.id);
        return { po, status: poDisplayStatus(db, po), supplier: find(db.parties, po.supplierId, 'Supplier').name, ...names(db, l.itemId, l.gradeId), ordered: l.baseKg, received, balance: r3(Math.max(0, l.baseKg - received)) };
      }),
    );
}

export function openSoLines(db: Db) {
  return db.sos
    .filter((so) => so.status === 'Submitted' || (so.status === 'Confirmed' && soDisplayStatus(db, so) !== 'Dispatched'))
    .flatMap((so) =>
      so.lines.map((l) => {
        const s = soLineStats(db, l);
        return { so, status: soDisplayStatus(db, so), customer: find(db.parties, so.customerId, 'Customer').name, ...names(db, l.itemId, l.gradeId), ...s, balance: r3(s.orderedKg - s.dispatchedKg) };
      }),
    );
}

export const AGE_BUCKETS = ['Not due', '1-30', '31-60', '61-90', '90+'] as const;

export function ageing(db: Db, kind: Invoice['kind'], asOf = today()) {
  const rows = new Map<string, { party: string; buckets: number[]; total: number }>();
  for (const inv of db.invoices.filter((i) => i.kind === kind)) {
    const out = invoiceOutstanding(db, inv);
    if (out <= 0) continue;
    const late = daysBetween(inv.dueDate, asOf);
    const idx = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
    const row = rows.get(inv.partyId) ?? { party: find(db.parties, inv.partyId, 'Party').name, buckets: [0, 0, 0, 0, 0], total: 0 };
    row.buckets[idx] = r2(row.buckets[idx] + out);
    row.total = r2(row.total + out);
    rows.set(inv.partyId, row);
  }
  return [...rows.values()];
}

/** Supplier → PO → GRN → lot → ledger moves → dispatches → customers → invoices. */
export function traceLot(db: Db, lotId: string) {
  const lot = find(db.lots, lotId, 'Lot');
  const grn = find(db.grns, lot.grnId, 'GRN');
  const po = find(db.pos, grn.poId, 'PO');
  const dispatches = db.dispatches
    .filter((d) => d.status !== 'Draft' && d.status !== 'Cancelled' && d.lines.some((l) => l.lotId === lotId))
    .map((d) => {
      const so = find(db.sos, d.soId, 'SO');
      return {
        dispatch: d,
        kg: r3(sum(d.lines.filter((l) => l.lotId === lotId).map((l) => l.kg))),
        so,
        customer: find(db.parties, so.customerId, 'Customer').name,
        invoice: db.invoices.find((i) => i.kind === 'sales' && i.sourceId === d.id),
      };
    });
  return {
    lot,
    ...names(db, lot.itemId, lot.gradeId),
    supplier: find(db.parties, lot.supplierId, 'Supplier').name,
    po,
    grn,
    grnLine: find(grn.lines, lot.grnLineId, 'GRN line'),
    ledger: db.ledger.filter((e) => e.lotId === lotId),
    dispatches,
  };
}

/**
 * Margin per sales invoice line, on lot landed cost (PO net rate + allocated freight), less what the customer returned.
 * shortcut: returned kg that QC later writes off is not charged here; add a stock-loss line when write-offs are valued.
 */
export function marginLines(db: Db) {
  return db.invoices
    .filter((i) => i.kind === 'sales')
    .flatMap((inv) =>
      inv.lines.map((sold, i) => {
        const kg = r3(sold.kg - lineReturnedKg(db, inv.id, i));
        const l = { ...sold, kg, taxable: lineTaxable(kg, sold.rate, sold.discountPct) };
        const cost = r2(l.kg * (l.costPerKg ?? 0));
        const margin = r2(l.taxable - cost);
        return { inv, customer: find(db.parties, inv.partyId, 'Customer').name, line: l, revenue: l.taxable, cost, margin, marginPct: l.taxable ? r2((margin / l.taxable) * 100) : 0 };
      }),
    );
}

export interface PartyLedgerRow {
  key: string;
  date: string;
  type: string;
  number: string;
  route: string;
  debit: number;
  credit: number;
  balance: number;
}

/**
 * A party's account between two dates, worked out from its invoices, notes and payments.
 * The balance is what a customer owes us, or what we owe a supplier; below 0 it is the other way round.
 */
export function partyLedger(db: Db, partyId: string, from: string, to: string) {
  const isCustomer = find(db.parties, partyId, 'Party').kind === 'customer';
  // `up` raises the balance: an invoice, or a refund. It is a debit in a customer's account and a credit in a supplier's.
  const entry = (id: string, date: string, type: string, number: string, route: string, amount: number, up: boolean) => ({
    key: id, date, type, number, route, change: up ? amount : -amount,
    debit: up === isCustomer ? amount : 0, credit: up === isCustomer ? 0 : amount,
  });
  const all = [
    ...db.invoices.filter((i) => i.partyId === partyId).map((i) => entry(i.id, i.date, 'Invoice', i.number, `/invoices/${i.id}`, i.total, true)),
    ...db.returns.filter((n) => n.partyId === partyId).map((n) => entry(n.id, n.date, n.kind === 'sales' ? 'Credit note' : 'Debit note', n.number, `/returns/${n.id}`, n.total, false)),
    ...db.payments.filter((p) => p.partyId === partyId).map((p) => entry(p.id, p.date, paymentType(p), p.number, `/payments/${p.id}`, p.amount, !!p.isRefund)),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const opening = r2(sum(all.filter((e) => e.date < from).map((e) => e.change)));
  let balance = opening;
  const rows: PartyLedgerRow[] = all
    .filter((e) => e.date >= from && e.date <= to)
    .map(({ change, ...e }) => ({ ...e, balance: (balance = r2(balance + change)) }));
  return { opening, rows, debit: r2(sum(rows.map((r) => r.debit))), credit: r2(sum(rows.map((r) => r.credit))), closing: balance };
}

export function dashboard(db: Db) {
  const stock = stockOnHand(db);
  const outstanding = (kind: Invoice['kind']) => r2(sum(db.invoices.filter((i) => i.kind === kind).map((i) => invoiceOutstanding(db, i))));
  const margins = marginLines(db);
  return {
    posAwaitingApproval: db.pos.filter((p) => p.status === 'Submitted').length,
    openPos: new Set(openPoLines(db).map((r) => r.po.id)).size,
    grnsPendingQc: db.grns.filter((g) => g.status === 'Inspection Pending').length,
    grnsToPost: db.grns.filter((g) => g.status === 'Inspected').length,
    stockKg: r3(sum(stock.map((s) => s.available))),
    holdKg: r3(sum(stock.map((s) => s.hold))),
    stockValue: r2(sum(stock.map((s) => s.value))),
    sosAwaitingApproval: db.sos.filter((s) => s.status === 'Submitted').length,
    openSos: new Set(openSoLines(db).map((r) => r.so.id)).size,
    draftDispatches: db.dispatches.filter((d) => d.status === 'Draft').length,
    receivable: outstanding('sales'),
    payable: outstanding('purchase'),
    overdueReceivable: r2(sum(db.invoices.filter((i) => i.kind === 'sales' && invoiceStatus(db, i) === 'Overdue').map((i) => invoiceOutstanding(db, i)))),
    grossMargin: r2(sum(margins.map((m) => m.margin))),
    revenue: r2(sum(margins.map((m) => m.revenue))),
  };
}
