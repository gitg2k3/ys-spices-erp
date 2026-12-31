import type { Db, PoShipping, PurchaseOrder, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { paymentTermText } from '../codes';
import { checkUsableParty } from './masters';
import { invoiceOutstanding } from './finance';
import { heldOutcome } from './inventory';
import { audit, checkTerms, notify, buildLines, check, docTaxable, find, gstSplit, isIntraState, lineTaxable, nextNumber, r2, r3, sum, uid, type LineInput } from '../core';

export interface PoInput {
  supplierId: string;
  orderDate: string;
  expectedDate: string;
  remarks: string;
  lines: LineInput[];
  shipping?: PoShipping;
}

export function savePo(db: Db, role: Role, input: PoInput, id?: string): PurchaseOrder {
  assertCan(db, role, 'po.create');
  const supplier = find(db.parties, input.supplierId, 'Supplier');
  checkUsableParty(supplier, 'supplier');
  check(input.expectedDate >= input.orderDate, 'Expected date cannot be before the order date');
  check(!input.shipping || (input.shipping.charges >= 0 && input.shipping.otherCharges >= 0), 'S&H and other charges cannot be negative');
  checkTerms(input.shipping, input.orderDate, input.expectedDate);
  if (id) {
    const po = find(db.pos, id, 'PO');
    check(po.status === 'Draft', 'Only a Draft PO can be edited');
    const before = structuredClone(po);
    Object.assign(po, { ...input, lines: buildLines(db, input.lines, po.lines) });
    audit(db, role, 'po', po.id, 'update', before, po);
    return po;
  }
  const po: PurchaseOrder = {
    id: uid(),
    number: nextNumber(db, 'PO', input.orderDate),
    supplierId: supplier.id,
    orderDate: input.orderDate,
    expectedDate: input.expectedDate,
    remarks: input.remarks,
    status: 'Draft',
    approvalReasons: [],
    lines: buildLines(db, input.lines),
    shipping: input.shipping,
  };
  db.pos.push(po);
  audit(db, role, 'po', po.id, 'create', undefined, po);
  return po;
}

/** Goes straight to Approved unless the value is above the approval limit. */
export function submitPo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'po.create');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Draft', 'Only a Draft PO can be submitted');
  const supplier = find(db.parties, po.supplierId, 'Supplier');
  checkUsableParty(supplier, 'supplier');
  const value = docTaxable(po.lines);
  po.approvalReasons = [];
  if (value > db.settings.poApprovalLimit)
    po.approvalReasons.push(`Value ₹${value.toLocaleString('en-IN')} is above the ₹${db.settings.poApprovalLimit.toLocaleString('en-IN')} approval limit`);
  const exposure = r2(supplierExposure(db, supplier.id, po.id) + value);
  // A limit of 0 means none was set (suppliers saved before onboarding approval existed).
  if (supplier.creditLimit > 0 && exposure > supplier.creditLimit)
    po.approvalReasons.push(`We would owe ₹${exposure.toLocaleString('en-IN')}, above the supplier's ₹${supplier.creditLimit.toLocaleString('en-IN')} credit limit`);
  po.status = po.approvalReasons.length ? 'Submitted' : 'Approved';
  audit(db, role, 'po', id, 'submit', 'Draft', po.status);
  if (po.status === 'Submitted') notify(db, role, rolesWith(db, 'po.approve'), `Approve ${po.number}: ${po.approvalReasons.join('; ')}`, `/purchase/${id}`);
  else notify(db, role, rolesWith(db, 'po.send'), `${po.number} is approved. Send it to the supplier`, `/purchase/${id}`);
}

export function approvePo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'po.approve');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Submitted', 'Only a Submitted PO can be approved');
  po.status = 'Approved';
  audit(db, role, 'po', id, 'approve', 'Submitted', 'Approved');
  notify(db, role, rolesWith(db, 'po.send'), `${po.number} is approved. Send it to the supplier`, `/purchase/${id}`);
}

export function rejectPo(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'po.approve');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Submitted', 'Only a Submitted PO can be rejected');
  check(reason.trim(), 'A reason is required');
  po.status = 'Rejected';
  audit(db, role, 'po', id, 'reject', 'Submitted', 'Rejected', reason);
  notify(db, role, rolesWith(db, 'po.create'), `${po.number} was rejected: ${reason}`, `/purchase/${id}`);
}

/** Takes a rejected PO back to Draft, to change it and submit it again. */
export function revisePo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'po.create');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Rejected', 'Only a Rejected PO can be revised');
  po.status = 'Draft';
  po.approvalReasons = [];
  audit(db, role, 'po', id, 'revise', 'Rejected', 'Draft');
}

export function sendPo(db: Db, role: Role, id: string) {
  assertCan(db, role, 'po.send');
  const po = find(db.pos, id, 'PO');
  checkUsableParty(find(db.parties, po.supplierId, 'Supplier'), 'supplier');
  check(po.status === 'Approved', 'Only an Approved PO can be sent to the supplier');
  po.status = 'Sent';
  audit(db, role, 'po', id, 'send', 'Approved', 'Sent');
  notify(db, role, rolesWith(db, 'grn.create'), `${po.number} was sent to the supplier. Create a GRN when the goods arrive`, `/purchase/${id}`);
}

/** Cancel before anything is received; close a partially received PO to drop the rest. */
export function cancelOrClosePo(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'po.cancel');
  const po = find(db.pos, id, 'PO');
  check(reason.trim(), 'A reason is required');
  const received = sum(po.lines.map((l) => poLineReceivedKg(db, l.id))) > 0;
  check(['Draft', 'Submitted', 'Approved', 'Sent'].includes(po.status), `A ${po.status} PO cannot be cancelled or closed`);
  const before = po.status;
  po.status = received ? 'Closed' : 'Cancelled';
  audit(db, role, 'po', id, po.status === 'Closed' ? 'close' : 'cancel', before, po.status, reason);
}

/** Kg kept of what arrived: what QC rejects, on arrival or later from hold, is still to be supplied. Until a receipt is posted all of it counts. */
export const poLineReceivedKg = (db: Db, poLineId: string) =>
  r3(
    sum(
      db.grns
        .filter((g) => g.status !== 'Cancelled')
        .flatMap((g) => g.lines.filter((l) => l.poLineId === poLineId).map((l) => (g.status === 'Posted' ? l.netKg - (l.qc?.rejectedKg ?? 0) - heldOutcome(db, l).rejected : l.netKg))),
    ),
  );

/** Unpaid purchase invoices + unreceived value of other approved or sent POs: what we owe or will owe the supplier. */
export function supplierExposure(db: Db, supplierId: string, excludePoId?: string) {
  const ap = sum(db.invoices.filter((i) => i.kind === 'purchase' && i.partyId === supplierId).map((i) => invoiceOutstanding(db, i)));
  // shortcut: open-order value ignores received-but-not-invoiced qty and tax, like customerExposure.
  const open = sum(
    db.pos
      .filter((p) => p.supplierId === supplierId && (p.status === 'Approved' || p.status === 'Sent') && p.id !== excludePoId)
      .flatMap((p) => p.lines)
      .map((l) => lineTaxable(Math.max(0, l.baseKg - poLineReceivedKg(db, l.id)), l.rate, l.discountPct)),
  );
  return r2(ap + open);
}

/** Received status is derived from GRNs; a PO is never marked received by hand. */
export function poDisplayStatus(db: Db, po: PurchaseOrder): string {
  if (po.status !== 'Approved' && po.status !== 'Sent') return po.status;
  const received = po.lines.map((l) => poLineReceivedKg(db, l.id));
  if (sum(received) === 0) return po.status;
  return po.lines.every((l, i) => received[i] >= l.baseKg) ? 'Received' : 'Partially Received';
}

/** Blank trade terms for a new PO, pre-filled from the supplier (ship-from, payment terms) and our warehouse (ship-to). */
export function defaultShipping(db: Db, supplierId: string, orderDate: string, requisitioner = ''): PoShipping {
  const s = db.parties.find((p) => p.id === supplierId);
  return {
    requisitioner, shipToAttn: '', shipVia: '', fob: '',
    terms: s ? paymentTermText(db, s) : '',
    incoterm: 'DAP', currency: 'INR', shipmentDate: orderDate,
    shipFrom: s ? `${s.city}, ${s.state}` : '',
    shipTo: `${db.company.name} – ${db.company.warehouse}`,
    shippingMarks: '', insuranceBy: 'Seller',
    packing: { type: 'Bag', lengthCm: 0, widthCm: 0, heightCm: 0, kgPerPackage: 0 },
    charges: 0, otherCharges: 0,
  };
}

/** Totals as printed on the PO: taxable subtotal, GST split by supplier state (same rule as invoices), S&H and other charges. */
export function poTotals(db: Db, po: PurchaseOrder) {
  const supplier = find(db.parties, po.supplierId, 'Supplier');
  const intra = isIntraState(db, supplier.state);
  const taxes = po.lines.map((l) => gstSplit(lineTaxable(l.baseKg, l.rate, l.discountPct), find(db.items, l.itemId, 'Item').gstPct, intra));
  const subtotal = docTaxable(po.lines);
  const cgst = r2(sum(taxes.map((t) => t.cgst)));
  const sgst = r2(sum(taxes.map((t) => t.sgst)));
  const igst = r2(sum(taxes.map((t) => t.igst)));
  const shipping = po.shipping?.charges ?? 0;
  const other = po.shipping?.otherCharges ?? 0;
  return { subtotal, cgst, sgst, igst, shipping, other, total: r2(subtotal + cgst + sgst + igst + shipping + other) };
}
