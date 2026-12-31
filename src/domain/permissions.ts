import type { Actor, Db, Role, RoleInfo } from './types';
import { BizError } from './core';

export type Action =
  | 'master.edit'
  | 'settings.edit'
  | 'party.approve'
  | 'hr.manage'
  | 'staff.self'
  | 'rfq.create'
  | 'quote.create'
  | 'return.create'
  | 'po.create'
  | 'po.approve'
  | 'po.cancel'
  | 'po.send'
  | 'grn.create'
  | 'qc.record'
  | 'grn.post'
  | 'so.create'
  | 'so.approve'
  | 'so.cancel'
  | 'so.reserve'
  | 'dispatch.create'
  | 'dispatch.post'
  | 'invoice.purchase'
  | 'invoice.sales'
  | 'payment.record';

/** Every action, grouped by module, as the permission matrix shows it. */
export const ACTIONS: [module: string, action: Action, label: string][] = [
  ['Purchase', 'rfq.create', 'Create enquiries and record supplier quotes'],
  ['Purchase', 'po.create', 'Create, edit and submit POs'],
  ['Purchase', 'po.approve', 'Approve or reject POs'],
  ['Purchase', 'po.cancel', 'Cancel or close POs'],
  ['Purchase', 'po.send', 'Send POs to suppliers'],
  ['Receiving', 'grn.create', 'Create goods receipts'],
  ['Receiving', 'qc.record', 'Record QC and decide QC holds'],
  ['Receiving', 'grn.post', 'Post goods receipts to stock'],
  ['Sales', 'quote.create', 'Create and send quotations'],
  ['Sales', 'so.create', 'Create, edit and submit SOs'],
  ['Sales', 'so.approve', 'Approve or reject SOs'],
  ['Sales', 'so.cancel', 'Cancel or close SOs'],
  ['Sales', 'so.reserve', 'Reserve stock for SOs'],
  ['Dispatch', 'dispatch.create', 'Create dispatches'],
  ['Dispatch', 'dispatch.post', 'Post, deliver or cancel dispatches'],
  ['Finance', 'invoice.purchase', 'Enter purchase invoices'],
  ['Finance', 'invoice.sales', 'Raise sales invoices'],
  ['Finance', 'return.create', 'Record returns with credit and debit notes'],
  ['Finance', 'payment.record', 'Record receipts and payments'],
  ['Staff', 'staff.self', 'Log their own day and ask for leave'],
  ['Admin', 'master.edit', 'Edit masters'],
  ['Admin', 'party.approve', 'Approve suppliers & customers'],
  ['Admin', 'hr.manage', 'Manage employees, attendance & leave'],
  ['Admin', 'settings.edit', 'Edit settings, roles and permissions'],
];

export const ROLES: Role[] = ['owner', 'purchase_mgr', 'purchase_exec', 'qc', 'warehouse', 'sales_mgr', 'sales_exec', 'accounts', 'hr', 'auditor'];

/** Starting role names; the Roles & permissions master can rename them. */
export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner / Director',
  purchase_mgr: 'Purchase Manager',
  purchase_exec: 'Purchase Executive',
  qc: 'Quality Controller',
  warehouse: 'Warehouse Manager',
  sales_mgr: 'Sales Manager',
  sales_exec: 'Sales Executive',
  accounts: 'Accounts Executive',
  hr: 'HR Manager',
  auditor: 'Auditor (read-only)',
};

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Can do everything, including settings and all approvals.',
  purchase_mgr: 'Creates, approves and sends POs; edits masters.',
  purchase_exec: 'Sends enquiries, creates and sends POs; approval goes to a manager.',
  qc: 'Records quality inspection results on goods receipts.',
  warehouse: 'Receives and posts GRNs, reserves stock, creates and posts dispatches.',
  sales_mgr: 'Creates and approves SOs, reserves stock; edits masters.',
  sales_exec: 'Creates quotations and sales orders; approval goes to a manager.',
  accounts: 'Posts purchase/sales invoices, returns, payments and receipts.',
  hr: 'Looks after employees: records, attendance, leave, documents and field visits.',
  auditor: 'Can view everything but change nothing.',
};

export const defaultRoles = (): Record<Role, RoleInfo> =>
  Object.fromEntries(ROLES.map((r) => [r, { label: ROLE_LABELS[r], description: ROLE_DESCRIPTIONS[r] }])) as Record<Role, RoleInfo>;

/** Starting grants; the Owner's list is ignored because the Owner can always do everything. */
export const defaultPermissions = (): Record<Role, string[]> => ({
  owner: ACTIONS.map(([, a]) => a),
  purchase_mgr: ['master.edit', 'rfq.create', 'po.create', 'po.approve', 'po.cancel', 'po.send', 'staff.self'],
  purchase_exec: ['rfq.create', 'po.create', 'po.send', 'staff.self'],
  qc: ['qc.record', 'staff.self'],
  warehouse: ['grn.create', 'grn.post', 'so.reserve', 'dispatch.create', 'dispatch.post', 'staff.self'],
  sales_mgr: ['master.edit', 'quote.create', 'so.create', 'so.approve', 'so.cancel', 'so.reserve', 'staff.self'],
  sales_exec: ['quote.create', 'so.create', 'staff.self'],
  accounts: ['invoice.purchase', 'invoice.sales', 'return.create', 'payment.record', 'party.approve', 'staff.self'],
  hr: ['hr.manage', 'staff.self'],
  auditor: [],
});

export const can = (db: Db, role: Role, action: Action) => role === 'owner' || (db.permissions[role] ?? []).includes(action);

/** Who sees a page: anyone allowed to do its action, and the Auditor, who sees everything read-only. */
export const canView = (db: Db, role: Role, ...actions: Action[]) => role === 'auditor' || actions.some((a) => can(db, role, a));

export const roleLabel = (db: Db, role: Role) => db.roles?.[role]?.label || ROLE_LABELS[role];

/** Roles other than the Owner that may do any of the actions: who a task or hand-off goes to. */
export const rolesWith = (db: Db, ...actions: Action[]) => ROLES.filter((r) => r !== 'owner' && actions.some((a) => can(db, r, a)));

export function assertCan(db: Db, role: Role, action: Action) {
  if (!can(db, role, action)) throw new BizError(`${roleLabel(db, role)} is not allowed to do "${ACTIONS.find(([, a]) => a === action)?.[2] ?? action}"`);
}

/**
 * Staff act for themselves; only a manager acts for someone else.
 * shortcut: `me` comes from the demo sign-in on the device; take it from a real one once there is a server.
 */
export function assertFor(db: Db, role: Role, me: string, employeeId: string) {
  if (me === employeeId) return assertCan(db, role, 'staff.self');
  if (!can(db, role, 'hr.manage')) throw new BizError(`You can only do this for yourself.${me ? '' : ' Sign in with your mobile number first.'}`);
}

/** Decisions carry a name, and nobody decides about themselves. The Owner may act without a name. */
export function assertDecider(role: Role, me: string, employeeId: string) {
  if (!me && role !== 'owner') throw new BizError('Sign in with your mobile number first, so it is recorded who did this.');
  if (me === employeeId) throw new BizError("You can't decide about yourself. Another manager has to do this.");
}

export const actor = (role: Role, me: string): Actor => ({ role, ...(me ? { employeeId: me } : {}) });
export const actorText = (db: Db, a: Actor) => {
  const name = db.employees.find((e) => e.id === a.employeeId)?.name;
  return name ? `${name} (${roleLabel(db, a.role)})` : roleLabel(db, a.role);
};
