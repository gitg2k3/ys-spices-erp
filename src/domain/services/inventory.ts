import type { Db, Role } from '../types';
import { assertCan } from '../permissions';
import { audit, check, find, now, r3, sum, uid } from '../core';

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

/** QC decision on held stock: release it to saleable, or reject it out of stock. */
export function decideHold(db: Db, role: Role, lotId: string, kg: number, decision: 'release' | 'reject', reason: string) {
  assertCan(db, role, 'qc.record');
  const lot = find(db.lots, lotId, 'Lot');
  check(kg > 0, 'Quantity must be more than 0');
  check(reason.trim(), 'A reason is required');
  check(kg <= lotBalance(db, lotId).hold, `Only ${lotBalance(db, lotId).hold} kg is on hold in ${lot.code}`);
  const at = now();
  db.ledger.push({ id: uid(), at, lotId, bucket: 'hold', inKg: 0, outKg: kg, movement: decision === 'release' ? 'QC_RELEASE' : 'QC_REJECT', sourceNo: lot.code });
  if (decision === 'release') {
    db.ledger.push({ id: uid(), at, lotId, bucket: 'available', inKg: kg, outKg: 0, movement: 'QC_RELEASE', sourceNo: lot.code });
  }
  audit(db, role, 'lot', lotId, `hold.${decision}`, undefined, { kg }, reason);
}
