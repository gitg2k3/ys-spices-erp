import type { Db, GoodsReceipt, GrnLine, Invoice, InvoiceLine, Payment, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { heldOutcome } from './inventory';
import { addDays, audit, notify, check, find, gstSplit, isIntraState, lineTaxable, nextNumber, r2, r3, sum, today, uid } from '../core';

function totals(db: Db, partyState: string, lines: InvoiceLine[]) {
  const intra = isIntraState(db, partyState);
  const taxes = lines.map((l) => gstSplit(l.taxable, l.gstPct, intra));
  const taxable = r2(sum(lines.map((l) => l.taxable)));
  const cgst = r2(sum(taxes.map((t) => t.cgst)));
  const sgst = r2(sum(taxes.map((t) => t.sgst)));
  const igst = r2(sum(taxes.map((t) => t.igst)));
  return { taxable, cgst, sgst, igst, total: r2(taxable + cgst + sgst + igst) };
}

export interface PurchaseInvoiceInput {
  grnId: string;
  supplierInvoiceNo: string;
  date: string;
  lines: { grnLineId: string; kg: number; rate: number }[];
}

/**
 * Kg of a receipt line the supplier can still bill: accepted, plus what QC has released from hold since.
 * The first invoice settles the accepted kg even when it bills fewer, so a short bill does not stay open for ever.
 */
export function billableKg(db: Db, grn: GoodsReceipt, line: GrnLine) {
  if (grn.status !== 'Posted' || !line.qc) return 0;
  const { acceptedKg } = line.qc;
  const invoices = db.invoices.filter((i) => i.kind === 'purchase' && i.sourceId === grn.id);
  const billed = sum(invoices.flatMap((i) => i.lines).filter((l) => l.lotId === line.lotId).map((l) => l.kg));
  return r3(Math.max(0, acceptedKg + heldOutcome(db, line).released - (invoices.length ? Math.max(acceptedKg, billed) : 0)));
}

/** A number for a supplier's bill, made from the supplier's code: SUP-004-001, then SUP-004-002. */
export const autoBillNo = (db: Db, supplierId: string) =>
  `${find(db.parties, supplierId, 'Supplier').code}-${String(db.invoices.filter((i) => i.kind === 'purchase' && i.partyId === supplierId).length + 1).padStart(3, '0')}`;

/** Supplier invoice against a posted GRN, three-way matched against PO rate and the kg to bill. A second one covers kg released from hold later. */
export function createPurchaseInvoice(db: Db, role: Role, input: PurchaseInvoiceInput): Invoice {
  assertCan(db, role, 'invoice.purchase');
  const grn = find(db.grns, input.grnId, 'GRN');
  check(grn.status === 'Posted', 'Only a posted GRN can be invoiced');
  const isFirst = !db.invoices.some((i) => i.kind === 'purchase' && i.sourceId === grn.id);
  check(isFirst || grn.lines.some((l) => billableKg(db, grn, l) > 0), `${grn.number} is already invoiced`);
  check(input.lines.some((l) => l.kg > 0), 'Enter the kg invoiced for at least one line');
  const po = find(db.pos, grn.poId, 'PO');
  const supplier = find(db.parties, po.supplierId, 'Supplier');
  const issues: string[] = [];
  const lines: InvoiceLine[] = input.lines.filter((il) => il.kg !== 0 || billableKg(db, grn, find(grn.lines, il.grnLineId, 'GRN line')) > 0).map((il) => {
    const gl = find(grn.lines, il.grnLineId, 'GRN line');
    const pol = find(po.lines, gl.poLineId, 'PO line');
    const item = find(db.items, gl.itemId, 'Item');
    const grade = find(db.grades, gl.gradeId, 'Grade');
    check(il.kg >= 0 && il.rate >= 0, 'Quantity and rate cannot be negative');
    const due = billableKg(db, grn, gl);
    if (r3(il.kg) !== due) issues.push(`${item.name} ${grade.code}: invoiced ${il.kg} kg vs accepted ${due} kg`);
    if (r2(il.rate) !== pol.rate) issues.push(`${item.name} ${grade.code}: invoice rate ₹${il.rate} vs PO rate ₹${pol.rate}`);
    return { itemName: item.name, gradeName: grade.name, hsn: item.hsn, kg: r3(il.kg), rate: r2(il.rate), discountPct: pol.discountPct, taxable: lineTaxable(il.kg, il.rate, pol.discountPct), gstPct: item.gstPct, lotId: gl.lotId };
  });
  const inv: Invoice = {
    id: uid(),
    number: nextNumber(db, 'PI', input.date),
    kind: 'purchase',
    partyId: supplier.id,
    sourceId: grn.id,
    sourceNo: grn.number,
    supplierInvoiceNo: input.supplierInvoiceNo.trim() || autoBillNo(db, supplier.id),
    date: input.date,
    dueDate: addDays(input.date, supplier.termsDays),
    lines,
    ...totals(db, supplier.state, lines),
    matchIssues: issues,
  };
  db.invoices.push(inv);
  audit(db, role, 'invoice', inv.id, 'post', undefined, inv);
  if (inv.matchIssues.length) notify(db, role, rolesWith(db, 'po.approve'), `${inv.number} does not match its PO/GRN. Check with the supplier`, `/invoices/${inv.id}`);
  return inv;
}

/** Customer invoice for a posted dispatch. Rates come from the SO; item, tax and lot cost are snapshotted. */
export function createSalesInvoice(db: Db, role: Role, dispatchId: string, date: string): Invoice {
  assertCan(db, role, 'invoice.sales');
  const d = find(db.dispatches, dispatchId, 'Dispatch');
  check(d.status === 'Dispatched' || d.status === 'Delivered', 'Only a posted dispatch can be invoiced');
  check(!db.invoices.some((i) => i.kind === 'sales' && i.sourceId === d.id), `${d.number} is already invoiced`);
  const so = find(db.sos, d.soId, 'SO');
  const customer = find(db.parties, so.customerId, 'Customer');
  const lines: InvoiceLine[] = d.lines.map((dl) => {
    const sol = find(so.lines, dl.soLineId, 'SO line');
    const item = find(db.items, sol.itemId, 'Item');
    const grade = find(db.grades, sol.gradeId, 'Grade');
    const lot = find(db.lots, dl.lotId, 'Lot');
    return { itemName: item.name, gradeName: grade.name, hsn: item.hsn, kg: dl.kg, rate: sol.rate, discountPct: sol.discountPct, taxable: lineTaxable(dl.kg, sol.rate, sol.discountPct), gstPct: item.gstPct, lotId: lot.id, costPerKg: lot.costPerKg };
  });
  const inv: Invoice = {
    id: uid(),
    number: nextNumber(db, 'SI', date),
    kind: 'sales',
    partyId: customer.id,
    sourceId: d.id,
    sourceNo: d.number,
    supplierInvoiceNo: '',
    date,
    dueDate: addDays(date, customer.termsDays),
    lines,
    ...totals(db, customer.state, lines),
    matchIssues: [],
  };
  db.invoices.push(inv);
  audit(db, role, 'invoice', inv.id, 'post', undefined, inv);
  notify(db, role, rolesWith(db, 'payment.record', 'so.create'), `${inv.number} is raised, due ${inv.dueDate}. Follow up for payment`, `/invoices/${inv.id}`);
  return inv;
}

export const invoicePaid = (db: Db, inv: Invoice) =>
  r2(sum(db.payments.flatMap((p) => p.allocations).filter((a) => a.invoiceId === inv.id).map((a) => a.amount)));

/** Credit or debit notes against the invoice. */
export const invoiceReturned = (db: Db, inv: Invoice) => r2(sum(db.returns.filter((n) => n.invoiceId === inv.id).map((n) => n.total)));

export const lineReturnedKg = (db: Db, invoiceId: string, line: number) =>
  r3(sum(db.returns.filter((n) => n.invoiceId === invoiceId).flatMap((n) => n.lines).filter((l) => l.invoiceLine === line).map((l) => l.kg)));

/** Goes below 0 when goods come back after the invoice was paid: that credit belongs to the party. */
export const invoiceOutstanding = (db: Db, inv: Invoice) => r2(inv.total - invoicePaid(db, inv) - invoiceReturned(db, inv));

export function invoiceStatus(db: Db, inv: Invoice, asOf = today()) {
  const out = invoiceOutstanding(db, inv);
  const paid = invoicePaid(db, inv);
  if (out <= 0) return paid === 0 && invoiceReturned(db, inv) > 0 ? 'Returned' : 'Paid';
  if (inv.dueDate < asOf) return 'Overdue';
  return paid > 0 ? 'Partially Paid' : 'Posted';
}

/** What a returned, already paid invoice owes back to the customer. */
export const refundable = (db: Db, inv: Invoice) => (inv.kind === 'sales' ? Math.max(0, r2(-invoiceOutstanding(db, inv))) : 0);

export const paymentType = (p: Payment) => (p.isRefund ? 'Refund' : p.direction === 'in' ? 'Receipt' : 'Payment');
export const paymentUnallocated = (p: Payment) => (p.isRefund ? 0 : r2(p.amount - sum(p.allocations.map((a) => a.amount))));

export interface PaymentInput {
  direction: 'in' | 'out';
  partyId: string;
  date: string;
  amount: number;
  method: Payment['method'];
  reference: string;
  allocations: { invoiceId: string; amount: number }[];
}

function checkMethod(db: Db, name: string, reference: string) {
  const method = (db.codes?.methods ?? []).find((m) => m.name === name);
  check(!method?.needsReference || reference.trim(), `${name} needs a reference number`);
}

export function recordPayment(db: Db, role: Role, input: PaymentInput): Payment {
  assertCan(db, role, 'payment.record');
  const party = find(db.parties, input.partyId, 'Party');
  check(party.kind === (input.direction === 'in' ? 'customer' : 'supplier'), input.direction === 'in' ? 'Receipts come from customers' : 'Payments go to suppliers');
  check(input.amount > 0, 'Amount must be more than 0');
  checkMethod(db, input.method, input.reference);
  const p: Payment = {
    id: uid(),
    number: nextNumber(db, input.direction === 'in' ? 'RCPT' : 'PAY', input.date),
    direction: input.direction,
    partyId: party.id,
    date: input.date,
    amount: r2(input.amount),
    method: input.method,
    reference: input.reference.trim(),
    allocations: [],
  };
  db.payments.push(p);
  audit(db, role, 'payment', p.id, 'post', undefined, { ...p });
  input.allocations.filter((a) => a.amount > 0).forEach((a) => allocatePayment(db, role, p.id, a.invoiceId, a.amount));
  return p;
}

/** Pays a customer back the credit a return left on an invoice they had already paid. */
export function recordRefund(db: Db, role: Role, input: Omit<PaymentInput, 'direction' | 'partyId' | 'allocations'> & { invoiceId: string }): Payment {
  assertCan(db, role, 'payment.record');
  const inv = find(db.invoices, input.invoiceId, 'Invoice');
  const credit = refundable(db, inv);
  const amount = r2(input.amount);
  check(credit > 0, `${inv.number} has no credit to refund`);
  check(amount > 0, 'Amount must be more than 0');
  check(amount <= credit, `${inv.number} has only ₹${credit} to refund`);
  check(db.returns.every((n) => n.invoiceId !== inv.id || input.date >= n.date), 'A refund cannot be dated before the return');
  checkMethod(db, input.method, input.reference);
  const p: Payment = {
    id: uid(), number: nextNumber(db, 'RFD', input.date), direction: 'out', isRefund: true, partyId: inv.partyId, date: input.date, amount,
    method: input.method, reference: input.reference.trim(), allocations: [{ invoiceId: inv.id, amount: -amount }],
  };
  db.payments.push(p);
  audit(db, role, 'payment', p.id, 'post', undefined, { ...p });
  return p;
}

export function allocatePayment(db: Db, role: Role, paymentId: string, invoiceId: string, amount: number) {
  assertCan(db, role, 'payment.record');
  const p = find(db.payments, paymentId, 'Payment');
  const inv = find(db.invoices, invoiceId, 'Invoice');
  check(inv.partyId === p.partyId, 'Invoice belongs to a different party');
  check(inv.kind === (p.direction === 'in' ? 'sales' : 'purchase'), 'Invoice type does not match the payment direction');
  check(amount > 0, 'Allocation must be more than 0');
  check(r2(amount) <= invoiceOutstanding(db, inv), `${inv.number} has only ₹${invoiceOutstanding(db, inv)} outstanding`);
  check(r2(amount) <= paymentUnallocated(p), `${p.number} has only ₹${paymentUnallocated(p)} unallocated`);
  const existing = p.allocations.find((a) => a.invoiceId === invoiceId);
  if (existing) existing.amount = r2(existing.amount + amount);
  else p.allocations.push({ invoiceId, amount: r2(amount) });
  audit(db, role, 'payment', paymentId, 'allocate', undefined, { invoice: inv.number, amount });
}
