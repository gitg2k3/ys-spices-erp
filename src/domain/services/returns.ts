import type { Db, Invoice, InvoiceLine, ReturnLine, ReturnNote, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { audit, check, find, gstSplit, lineTaxable, nextNumber, notify, now, r2, r3, sum, uid } from '../core';
import { lineReturnedKg } from './finance';
import { lotAtp, lotBalance } from './inventory';

export interface ReturnInput {
  invoiceId: string;
  date: string;
  reason: string;
  lines: { invoiceLine: number; kg: number }[];
}

/**
 * Held kg the supplier has billed. An invoice usually covers accepted kg only, so held kg beyond it was never charged:
 * it is rejected from Inventory, not returned for a refund.
 */
function billedHold(db: Db, line: InvoiceLine) {
  const received = sum(db.ledger.filter((e) => e.lotId === line.lotId && e.movement === 'GRN').map((e) => e.inKg));
  const billed = sum(db.invoices.filter((i) => i.kind === 'purchase').flatMap((i) => i.lines).filter((l) => l.lotId === line.lotId).map((l) => l.kg));
  return Math.max(0, r3(lotBalance(db, line.lotId!).hold - Math.max(0, received - billed)));
}

/** Most that can still be returned on an invoice line; goods going to a supplier must also be in the lot and not reserved. */
export function returnableKg(db: Db, inv: Invoice, i: number) {
  const line = inv.lines[i];
  const left = r3(line.kg - lineReturnedKg(db, inv.id, i));
  if (!line.lotId) return 0;
  return inv.kind === 'sales' ? left : Math.min(left, r3(billedHold(db, line) + lotAtp(db, line.lotId)));
}

/**
 * Goods back against an invoice. From a customer: a credit note, with the kg going back to the same lot on QC hold.
 * To a supplier: a debit note, with the kg leaving the lot (billed stock on hold first, then saleable).
 */
export function createReturn(db: Db, role: Role, input: ReturnInput): ReturnNote {
  assertCan(db, role, 'return.create');
  const inv = find(db.invoices, input.invoiceId, 'Invoice');
  check(input.date >= inv.date, 'A return cannot be dated before its invoice');
  check(input.reason.trim(), 'A reason is required');
  const wanted = input.lines.filter((l) => l.kg !== 0);
  check(wanted.length, 'Enter a quantity for at least one line');
  check(new Set(wanted.map((l) => l.invoiceLine)).size === wanted.length, 'Each invoice line can appear once on a return');
  const number = nextNumber(db, inv.kind === 'sales' ? 'CN' : 'DN', input.date);
  const at = now();
  const intra = inv.igst === 0; // same GST split as the invoice, even if the party's state changed since
  const taxes: ReturnType<typeof gstSplit>[] = [];
  const lines = wanted.map(({ invoiceLine, kg: entered }): ReturnLine => {
    const kg = r3(entered);
    const l = inv.lines[invoiceLine];
    check(l, 'Invoice line not found');
    const name = `${l.itemName} ${l.gradeName}`;
    check(kg > 0, `${name}: quantity must be more than 0`);
    const max = returnableKg(db, inv, invoiceLine);
    check(kg <= max, `${name}: only ${max} kg can be returned`);
    // Amounts are the difference between what is returned after and before this note, so part returns add up to the invoice exactly.
    const before = lineReturnedKg(db, inv.id, invoiceLine);
    const [was, is] = [before, r3(before + kg)].map((k) => lineTaxable(k, l.rate, l.discountPct));
    const [taxWas, taxIs] = [was, is].map((t) => gstSplit(t, l.gstPct, intra));
    taxes.push({ cgst: taxIs.cgst - taxWas.cgst, sgst: taxIs.sgst - taxWas.sgst, igst: taxIs.igst - taxWas.igst });
    const move = (bucket: 'available' | 'hold', inKg: number, outKg: number) =>
      db.ledger.push({ id: uid(), at, lotId: l.lotId!, bucket, inKg, outKg, movement: inv.kind === 'sales' ? 'SALES_RETURN' : 'PURCHASE_RETURN', sourceNo: number });
    if (inv.kind === 'sales') move('hold', kg, 0);
    else {
      const fromHold = Math.min(kg, billedHold(db, l));
      if (fromHold > 0) move('hold', 0, fromHold);
      if (kg > fromHold) move('available', 0, r3(kg - fromHold));
    }
    return { ...l, invoiceLine, kg, taxable: r2(is - was) };
  });
  const taxable = r2(sum(lines.map((l) => l.taxable)));
  const [cgst, sgst, igst] = (['cgst', 'sgst', 'igst'] as const).map((k) => r2(sum(taxes.map((t) => t[k]))));
  const note: ReturnNote = {
    id: uid(), number, kind: inv.kind, partyId: inv.partyId, invoiceId: inv.id, invoiceNo: inv.number,
    date: input.date, reason: input.reason.trim(), lines, taxable, cgst, sgst, igst, total: r2(taxable + cgst + sgst + igst),
  };
  db.returns.push(note);
  audit(db, role, 'return', note.id, 'post', undefined, note, note.reason);
  if (note.kind === 'sales') notify(db, role, rolesWith(db, 'qc.record'), `Goods returned on ${number} are on QC hold. Release or reject them`, '/inventory');
  return note;
}
