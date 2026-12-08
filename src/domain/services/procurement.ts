import type { Db, PurchaseOrder, Role } from '../types';
import { assertCan } from '../permissions';
import { audit, notify, buildLines, check, docTaxable, find, nextNumber, r3, sum, uid, type LineInput } from '../core';

export interface PoInput {
  supplierId: string;
  orderDate: string;
  expectedDate: string;
  remarks: string;
  lines: LineInput[];
}

export function savePo(db: Db, role: Role, input: PoInput, id?: string): PurchaseOrder {
  assertCan(role, 'po.create');
  const supplier = find(db.parties, input.supplierId, 'Supplier');
  check(supplier.kind === 'supplier' && supplier.active, 'Choose an active supplier');
  check(input.expectedDate >= input.orderDate, 'Expected date cannot be before the order date');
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
  };
  db.pos.push(po);
  audit(db, role, 'po', po.id, 'create', undefined, po);
  return po;
}

/** Goes straight to Approved unless the value is above the approval limit. */
export function submitPo(db: Db, role: Role, id: string) {
  assertCan(role, 'po.create');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Draft', 'Only a Draft PO can be submitted');
  const value = docTaxable(po.lines);
  po.approvalReasons =
    value > db.settings.poApprovalLimit
      ? [`Value ₹${value.toLocaleString('en-IN')} is above the ₹${db.settings.poApprovalLimit.toLocaleString('en-IN')} approval limit`]
      : [];
  po.status = po.approvalReasons.length ? 'Submitted' : 'Approved';
  audit(db, role, 'po', id, 'submit', 'Draft', po.status);
  if (po.status === 'Submitted') notify(db, role, ['purchase_mgr'], `Approve ${po.number}: ${po.approvalReasons.join('; ')}`, `/purchase/${id}`);
  else notify(db, role, ['purchase_exec', 'purchase_mgr'], `${po.number} is approved. Send it to the supplier`, `/purchase/${id}`);
}

export function approvePo(db: Db, role: Role, id: string) {
  assertCan(role, 'po.approve');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Submitted', 'Only a Submitted PO can be approved');
  po.status = 'Approved';
  audit(db, role, 'po', id, 'approve', 'Submitted', 'Approved');
  notify(db, role, ['purchase_exec', 'purchase_mgr'], `${po.number} is approved. Send it to the supplier`, `/purchase/${id}`);
}

export function rejectPo(db: Db, role: Role, id: string, reason: string) {
  assertCan(role, 'po.approve');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Submitted', 'Only a Submitted PO can be rejected');
  check(reason.trim(), 'A reason is required');
  po.status = 'Rejected';
  audit(db, role, 'po', id, 'reject', 'Submitted', 'Rejected', reason);
  notify(db, role, ['purchase_exec'], `${po.number} was rejected: ${reason}`, `/purchase/${id}`);
}

export function sendPo(db: Db, role: Role, id: string) {
  assertCan(role, 'po.send');
  const po = find(db.pos, id, 'PO');
  check(po.status === 'Approved', 'Only an Approved PO can be sent to the supplier');
  po.status = 'Sent';
  audit(db, role, 'po', id, 'send', 'Approved', 'Sent');
  notify(db, role, ['warehouse'], `${po.number} was sent to the supplier. Create a GRN when the goods arrive`, `/purchase/${id}`);
}

/** Cancel before anything is received; close a partially received PO to drop the rest. */
export function cancelOrClosePo(db: Db, role: Role, id: string, reason: string) {
  assertCan(role, 'po.approve');
  const po = find(db.pos, id, 'PO');
  check(reason.trim(), 'A reason is required');
  const received = sum(po.lines.map((l) => poLineReceivedKg(db, l.id))) > 0;
  check(['Draft', 'Submitted', 'Approved', 'Sent'].includes(po.status), `A ${po.status} PO cannot be cancelled or closed`);
  const before = po.status;
  po.status = received ? 'Closed' : 'Cancelled';
  audit(db, role, 'po', id, po.status === 'Closed' ? 'close' : 'cancel', before, po.status, reason);
}

export const poLineReceivedKg = (db: Db, poLineId: string) =>
  r3(sum(db.grns.flatMap((g) => g.lines).filter((l) => l.poLineId === poLineId).map((l) => l.netKg)));

/** Received status is derived from GRNs; a PO is never marked received by hand. */
export function poDisplayStatus(db: Db, po: PurchaseOrder): string {
  if (po.status !== 'Approved' && po.status !== 'Sent') return po.status;
  const received = po.lines.map((l) => poLineReceivedKg(db, l.id));
  if (sum(received) === 0) return po.status;
  return po.lines.every((l, i) => received[i] >= l.baseKg) ? 'Received' : 'Partially Received';
}
