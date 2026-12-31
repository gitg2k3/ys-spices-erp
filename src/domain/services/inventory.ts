import type { Db, GrnLine, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { audit, check, find, notify, now, r3, sum, uid } from '../core';

export function lotBalance(db: Db, lotId: string) {
  const entries = db.ledger.filter((e) => e.lotId === lotId);
  const bal = (bucket: 'available' | 'hold') =>
    r3(sum(entries.filter((e) => e.bucket === bucket).map((e) => e.inKg - e.outKg)));
  return { available: bal('available'), hold: bal('hold') };
}

export const activeReservedKg = (db: Db, lotId: string) =>
  r3(sum(db.reservations.filter((r) => r.lotId === lotId && r.status === 'active').map((r) => r.kg)));

/** ATP = saleable on-hand − active reservations. Held stock is in its own bucket, so it is never counted. */
export const lotAtp = (db: Db, lotId: string) => r3(lotBalance(db, lotId).available - activeReservedKg(db, lotId));

/**
 * What became of the kg a receipt put on hold. Goods a customer sends back later join the same hold,
 * so what leaves it counts against the receipt's own kg first.
 */
export function heldOutcome(db: Db, line: GrnLine) {
  const out = { released: 0, rejected: 0 };
  let left = line.qc?.heldKg ?? 0;
  for (const e of db.ledger) {
    if (left <= 0) break;
    if (e.lotId !== line.lotId || e.bucket !== 'hold' || !e.outKg) continue;
    const kg = Math.min(left, e.outKg);
    left = r3(left - kg);
    if (e.movement === 'QC_RELEASE') out.released = r3(out.released + kg);
    if (e.movement === 'QC_REJECT') out.rejected = r3(out.rejected + kg);
  }
  return out;
}

/** QC decision on held stock: release it to saleable, or reject it out of stock. */
export function decideHold(db: Db, role: Role, lotId: string, kg: number, decision: 'release' | 'reject', reason: string) {
  assertCan(db, role, 'qc.record');
  const lot = find(db.lots, lotId, 'Lot');
  check(kg > 0, 'Quantity must be more than 0');
  check(reason.trim(), 'A reason is required');
  check(kg <= lotBalance(db, lotId).hold, `Only ${lotBalance(db, lotId).hold} kg is on hold in ${lot.code}`);
  const grn = find(db.grns, lot.grnId, 'GRN');
  const grnLine = find(grn.lines, lot.grnLineId, 'GRN line');
  const before = heldOutcome(db, grnLine).released;
  const at = now();
  db.ledger.push({ id: uid(), at, lotId, bucket: 'hold', inKg: 0, outKg: kg, movement: decision === 'release' ? 'QC_RELEASE' : 'QC_REJECT', sourceNo: lot.code });
  if (decision === 'release') {
    db.ledger.push({ id: uid(), at, lotId, bucket: 'available', inKg: kg, outKg: 0, movement: 'QC_RELEASE', sourceNo: lot.code });
  }
  audit(db, role, 'lot', lotId, `hold.${decision}`, undefined, { kg }, reason);
  // Accounts already entered the invoice for the accepted kg, so they need to know there is more to bill.
  const toBill = r3(heldOutcome(db, grnLine).released - before);
  if (toBill > 0 && db.invoices.some((i) => i.kind === 'purchase' && i.sourceId === grn.id)) {
    notify(db, role, rolesWith(db, 'invoice.purchase'), `${toBill} kg of ${lot.code} is released from hold. Enter the supplier's invoice for it`, `/grn/${grn.id}`);
  }
}
