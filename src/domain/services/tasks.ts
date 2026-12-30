import type { Db, Role } from '../types';
import { rolesWith, type Action } from '../permissions';
import { lotBalance } from './inventory';
import { soLineStats } from './sales';
import { invoiceStatus } from './finance';

/** A piece of work waiting on some roles, filed under the sidebar module (nav path) where it is done. */
export interface Task {
  module: string;
  roles: Role[];
  label: string;
  link: string;
}

/**
 * Work waiting in the business, worked out from the documents (not from notifications),
 * so a task stays until the work is actually done.
 * The Owner can do everything but is never listed: their dots are for owner-only work, of which there is none yet.
 */
export function pendingTasks(db: Db): Task[] {
  const tasks: Task[] = [];
  // Each task goes to the roles allowed to do it, so it follows the permission matrix.
  const add = (module: string, actions: Action[], label: string, link: string) => tasks.push({ module, roles: rolesWith(db, ...actions), label, link });

  for (const p of db.parties) {
    if (p.approval === 'Pending approval') add(`/${p.kind}s`, ['party.approve'], `Approve ${p.kind} ${p.name}`, `/${p.kind}s`);
  }
  for (const po of db.pos) {
    const link = `/purchase/${po.id}`;
    if (po.status === 'Draft') add('/purchase', ['po.create'], `Submit ${po.number}`, link);
    if (po.status === 'Submitted') add('/purchase', ['po.approve'], `Approve ${po.number}`, link);
    if (po.status === 'Approved') add('/purchase', ['po.send'], `Send ${po.number} to the supplier`, link);
  }

  for (const grn of db.grns) {
    const link = `/grn/${grn.id}`;
    if (grn.status === 'Inspection Pending') add('/grn', ['qc.record'], `Record QC for ${grn.number}`, link);
    if (grn.status === 'Inspected') add('/grn', ['grn.post'], `Post ${grn.number} to stock`, link);
    if (grn.status === 'Posted' && !db.invoices.some((i) => i.kind === 'purchase' && i.sourceId === grn.id)) {
      add('/invoices', ['invoice.purchase'], `Enter the supplier invoice for ${grn.number}`, link);
    }
  }

  for (const lot of db.lots) {
    if (lotBalance(db, lot.id).hold > 0) add('/inventory', ['qc.record'], `Release or reject the QC hold on ${lot.code}`, '/inventory');
  }

  for (const so of db.sos) {
    const link = `/sales/${so.id}`;
    if (so.status === 'Draft') add('/sales', ['so.create'], `Submit ${so.number}`, link);
    if (so.status === 'Submitted') add('/sales', ['so.approve'], `Approve ${so.number}`, link);
    if (so.status === 'Confirmed') {
      const stats = so.lines.map((l) => soLineStats(db, l));
      if (stats.some((s) => s.toReserveKg > 0)) add('/sales', ['so.reserve'], `Reserve stock for ${so.number}`, link);
      if (stats.some((s) => s.reservedKg > 0)) add('/dispatch', ['dispatch.create'], `Dispatch the reserved stock of ${so.number}`, link);
    }
  }

  for (const d of db.dispatches) {
    const link = `/dispatch/${d.id}`;
    if (d.status === 'Draft') add('/dispatch', ['dispatch.post'], `Post ${d.number}`, link);
    if ((d.status === 'Dispatched' || d.status === 'Delivered') && !db.invoices.some((i) => i.kind === 'sales' && i.sourceId === d.id)) {
      add('/invoices', ['invoice.sales'], `Raise the sales invoice for ${d.number}`, link);
    }
  }

  for (const inv of db.invoices) {
    if (inv.kind === 'sales' && invoiceStatus(db, inv) === 'Overdue') add('/invoices', ['payment.record', 'so.create'], `Follow up the overdue ${inv.number}`, `/invoices/${inv.id}`);
  }

  return tasks;
}

export const tasksFor = (db: Db, role: Role) => pendingTasks(db).filter((t) => t.roles.includes(role));
