import type { Db, Dispatch, Role } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { audit, notify, check, find, nextNumber, r3, sum, uid } from '../core';
import { lotBalance } from './inventory';

export interface DispatchInput {
  soId: string;
  date: string;
  vehicle: string;
  transporter: string;
  ewayNo: string;
  lines: { soLineId: string; lotId: string; kg: number; packages: number }[];
}

export function createDispatch(db: Db, role: Role, input: DispatchInput): Dispatch {
  assertCan(db, role, 'dispatch.create');
  const so = find(db.sos, input.soId, 'SO');
  check(so.status === 'Confirmed', 'Only a Confirmed SO can be dispatched');
  check(input.vehicle.trim(), 'Vehicle number is required');
  const lines = input.lines.filter((l) => l.kg > 0);
  check(lines.length, 'Enter a quantity for at least one line');
  lines.forEach((l) => find(so.lines, l.soLineId, 'SO line'));
  checkAgainstReservations(db, so.id, lines);
  const d: Dispatch = {
    id: uid(),
    number: nextNumber(db, 'DSP', input.date),
    soId: so.id,
    date: input.date,
    vehicle: input.vehicle.trim(),
    transporter: input.transporter.trim(),
    ewayNo: input.ewayNo.trim(),
    status: 'Draft',
    lines: lines.map((l) => ({ ...l, id: uid(), kg: r3(l.kg) })),
  };
  db.dispatches.push(d);
  audit(db, role, 'dispatch', d.id, 'create', undefined, d);
  return d;
}

/** A dispatch may only take what is reserved for that SO line from that lot, and what is physically in the lot. */
function checkAgainstReservations(db: Db, soId: string, lines: { soLineId: string; lotId: string; kg: number }[]) {
  const keys = new Set(lines.map((l) => `${l.soLineId}|${l.lotId}`));
  keys.forEach((key) => {
    const [soLineId, lotId] = key.split('|');
    const want = r3(sum(lines.filter((l) => l.soLineId === soLineId && l.lotId === lotId).map((l) => l.kg)));
    const reserved = r3(sum(db.reservations.filter((r) => r.soId === soId && r.soLineId === soLineId && r.lotId === lotId && r.status === 'active').map((r) => r.kg)));
    const lot = find(db.lots, lotId, 'Lot');
    check(want <= reserved, `${lot.code}: ${want} kg exceeds the ${reserved} kg reserved for this order`);
    check(want <= lotBalance(db, lotId).available, `${lot.code}: only ${lotBalance(db, lotId).available} kg in stock`);
  });
}

export function postDispatch(db: Db, role: Role, id: string) {
  assertCan(db, role, 'dispatch.post');
  const d = find(db.dispatches, id, 'Dispatch');
  check(d.status === 'Draft', 'Only a Draft dispatch can be posted');
  checkAgainstReservations(db, d.soId, d.lines);
  const at = new Date().toISOString();
  for (const l of d.lines) {
    db.ledger.push({ id: uid(), at, lotId: l.lotId, bucket: 'available', inKg: 0, outKg: l.kg, movement: 'DISPATCH', sourceNo: d.number });
    let left = l.kg;
    for (const r of db.reservations.filter((r) => r.soLineId === l.soLineId && r.lotId === l.lotId && r.status === 'active')) {
      const take = Math.min(left, r.kg);
      r.kg = r3(r.kg - take);
      left = r3(left - take);
      if (r.kg === 0) r.status = 'consumed';
    }
  }
  d.status = 'Dispatched';
  audit(db, role, 'dispatch', id, 'post', 'Draft', 'Dispatched');
  notify(db, role, rolesWith(db, 'invoice.sales'), `${d.number} has left the warehouse. Raise the sales invoice`, `/dispatch/${id}`);
}

export function setDispatchStatus(db: Db, role: Role, id: string, to: 'Delivered' | 'Cancelled') {
  assertCan(db, role, 'dispatch.post');
  const d = find(db.dispatches, id, 'Dispatch');
  check(to === 'Delivered' ? d.status === 'Dispatched' : d.status === 'Draft', to === 'Delivered' ? 'Only a Dispatched dispatch can be marked delivered' : 'Only a Draft dispatch can be cancelled');
  const before = d.status;
  d.status = to;
  audit(db, role, 'dispatch', id, to.toLowerCase(), before, to);
}
