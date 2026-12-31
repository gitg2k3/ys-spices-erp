import type { Db, GoodsReceipt, Lot, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { audit, notify, check, find, nextNumber, now, r2, r3, sum, uid } from '../core';
import { activeReservedKg } from './inventory';
import { poDisplayStatus, poLineReceivedKg } from './procurement';

export interface GrnInput {
  poId: string;
  receivedAt: string;
  freight: number;
  lines: { poLineId: string; grossKg: number; tareKg: number; packages: number; supplierLot: string }[];
}

export function createGrn(db: Db, role: Role, input: GrnInput): GoodsReceipt {
  assertCan(db, role, 'grn.create');
  const po = find(db.pos, input.poId, 'PO');
  check(['Approved', 'Sent', 'Partially Received'].includes(poDisplayStatus(db, po)), 'Goods can only be received against an Approved/Sent PO with an open balance');
  check(input.freight >= 0, 'Freight cannot be negative');
  const lines = input.lines.filter((l) => l.grossKg > 0);
  check(lines.length, 'Enter the weight for at least one line');
  const tol = db.settings.overReceiptTolerancePct / 100;
  const grnLines = lines.map((l) => {
    const pol = find(po.lines, l.poLineId, 'PO line');
    const netKg = r3(l.grossKg - l.tareKg);
    check(l.tareKg >= 0 && netKg > 0, 'Net weight (gross − tare) must be more than 0');
    const after = r3(poLineReceivedKg(db, pol.id) + netKg);
    check(after <= r3(pol.baseKg * (1 + tol)), `Over-receipt: ${after} kg would exceed ordered ${pol.baseKg} kg + ${db.settings.overReceiptTolerancePct}% tolerance`);
    return { id: uid(), poLineId: pol.id, itemId: pol.itemId, gradeId: pol.gradeId, grossKg: l.grossKg, tareKg: l.tareKg, netKg, packages: l.packages, supplierLot: l.supplierLot.trim() };
  });
  const grn: GoodsReceipt = {
    id: uid(),
    number: nextNumber(db, 'GRN', input.receivedAt.slice(0, 10)),
    poId: po.id,
    receivedAt: input.receivedAt,
    freight: r2(input.freight),
    status: 'Inspection Pending',
    lines: grnLines,
  };
  db.grns.push(grn);
  audit(db, role, 'grn', grn.id, 'create', undefined, grn);
  notify(db, role, rolesWith(db, 'qc.record'), `${grn.number} is weighed in. Record the QC result`, `/grn/${grn.id}`);
  return grn;
}

export interface QcInput {
  results: Record<string, number>;
  acceptedKg: number;
  rejectedKg: number;
  heldKg: number;
  remarks: string;
}

export function recordQc(db: Db, role: Role, grnId: string, lineId: string, qc: QcInput) {
  assertCan(db, role, 'qc.record');
  const grn = find(db.grns, grnId, 'GRN');
  check(grn.status !== 'Posted' && grn.status !== 'Cancelled', `QC cannot change after the GRN is ${grn.status.toLowerCase()}`);
  const line = find(grn.lines, lineId, 'GRN line');
  check([qc.acceptedKg, qc.rejectedKg, qc.heldKg].every((n) => n >= 0), 'Quantities cannot be negative');
  check(r3(qc.acceptedKg + qc.rejectedKg + qc.heldKg) === line.netKg, `Accepted + rejected + held must equal net ${line.netKg} kg`);
  const before = line.qc;
  line.qc = { ...qc, at: now() };
  if (grn.lines.every((l) => l.qc)) grn.status = 'Inspected';
  audit(db, role, 'grn', grnId, 'qc', before, line.qc);
  if (grn.status === 'Inspected' && before === undefined) notify(db, role, rolesWith(db, 'grn.post'), `${grn.number} passed QC. Post it to stock`, `/grn/${grnId}`);
}

/** Undoes a receipt entered wrongly, so the goods can be received again. Once posted, only while its stock is untouched and not invoiced. */
export function cancelGrn(db: Db, role: Role, grnId: string, reason: string) {
  assertCan(db, role, 'grn.post');
  const grn = find(db.grns, grnId, 'GRN');
  check(grn.status !== 'Cancelled', 'This GRN is already cancelled');
  check(reason.trim(), 'A reason is required');
  check(!db.invoices.some((i) => i.kind === 'purchase' && i.sourceId === grnId), `${grn.number} is already invoiced. Record a return to the supplier instead`);
  for (const lot of db.lots.filter((l) => l.grnId === grnId)) {
    const entries = db.ledger.filter((e) => e.lotId === lot.id);
    check(entries.every((e) => e.movement === 'GRN'), `Stock of ${lot.code} has already been released, rejected or dispatched, so its receipt can't be cancelled`);
    check(activeReservedKg(db, lot.id) === 0, `Stock of ${lot.code} is reserved for a sales order, so its receipt can't be cancelled`);
    for (const e of entries) db.ledger.push({ id: uid(), at: now(), lotId: lot.id, bucket: e.bucket, inKg: 0, outKg: e.inKg, movement: 'GRN_CANCEL', sourceNo: grn.number });
  }
  const before = grn.status;
  grn.status = 'Cancelled';
  audit(db, role, 'grn', grnId, 'cancel', before, 'Cancelled', reason.trim());
}

/** Creates one lot per line, puts accepted kg into saleable stock and held kg on hold, and allocates freight by kg. */
export function postGrn(db: Db, role: Role, grnId: string) {
  assertCan(db, role, 'grn.post');
  const grn = find(db.grns, grnId, 'GRN');
  check(grn.status === 'Inspected', 'Every line needs a QC result before posting');
  const po = find(db.pos, grn.poId, 'PO');
  const keptKg = sum(grn.lines.map((l) => l.qc!.acceptedKg + l.qc!.heldKg));
  const freightPerKg = keptKg > 0 ? grn.freight / keptKg : 0;
  const at = now();
  grn.lines.forEach((l, i) => {
    const qc = l.qc!;
    if (qc.acceptedKg + qc.heldKg === 0) return;
    const pol = find(po.lines, l.poLineId, 'PO line');
    const lot: Lot = {
      id: uid(),
      code: `${grn.number.replace('GRN', 'LOT')}-${i + 1}`,
      itemId: l.itemId,
      gradeId: l.gradeId,
      supplierId: po.supplierId,
      grnId: grn.id,
      grnLineId: l.id,
      supplierLot: l.supplierLot,
      receivedDate: grn.receivedAt.slice(0, 10),
      costPerKg: r2(pol.rate * (1 - pol.discountPct / 100) + freightPerKg),
      qcResults: qc.results,
    };
    db.lots.push(lot);
    l.lotId = lot.id;
    if (qc.acceptedKg > 0) db.ledger.push({ id: uid(), at, lotId: lot.id, bucket: 'available', inKg: qc.acceptedKg, outKg: 0, movement: 'GRN', sourceNo: grn.number });
    if (qc.heldKg > 0) db.ledger.push({ id: uid(), at, lotId: lot.id, bucket: 'hold', inKg: qc.heldKg, outKg: 0, movement: 'GRN', sourceNo: grn.number });
  });
  grn.status = 'Posted';
  audit(db, role, 'grn', grnId, 'post', 'Inspected', 'Posted');
  notify(db, role, rolesWith(db, 'invoice.purchase'), `${grn.number} is in stock. Enter the supplier's invoice`, `/grn/${grnId}`);
  const heldKg = sum(grn.lines.map((l) => l.qc!.heldKg));
  if (heldKg > 0) notify(db, role, rolesWith(db, 'qc.record'), `${heldKg} kg from ${grn.number} is on QC hold. Release or reject it`, '/inventory');
}
