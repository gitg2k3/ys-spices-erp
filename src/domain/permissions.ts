import type { Db, Role, RoleInfo } from './types';
import { BizError } from './core';

export type Action =
  | 'master.edit'
  | 'settings.edit'
  | 'party.approve'
  | 'hr.manage'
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
  ['Purchase', 'po.create', 'Create, edit and submit POs'],
  ['Purchase', 'po.approve', 'Approve or reject POs'],
  ['Purchase', 'po.cancel', 'Cancel or close POs'],
  ['Purchase', 'po.send', 'Send POs to suppliers'],
  ['Receiving', 'grn.create', 'Create goods receipts'],
  ['Receiving', 'qc.record', 'Record QC and decide QC holds'],
  ['Receiving', 'grn.post', 'Post goods receipts to stock'],
  ['Sales', 'so.create', 'Create, edit and submit SOs'],
  ['Sales', 'so.approve', 'Approve or reject SOs'],
  ['Sales', 'so.cancel', 'Cancel or close SOs'],
  ['Sales', 'so.reserve', 'Reserve stock for SOs'],
  ['Dispatch', 'dispatch.create', 'Create dispatches'],
  ['Dispatch', 'dispatch.post', 'Post, deliver or cancel dispatches'],
  ['Finance', 'invoice.purchase', 'Enter purchase invoices'],
  ['Finance', 'invoice.sales', 'Raise sales invoices'],
  ['Finance', 'payment.record', 'Record receipts and payments'],
  ['Admin', 'master.edit', 'Edit masters'],
  ['Admin', 'party.approve', 'Approve suppliers & customers'],
  ['Admin', 'hr.manage', 'Manage employees & view attendance'],
  ['Admin', 'settings.edit', 'Edit settings, roles and permissions'],
];

export const ROLES: Role[] = ['owner', 'purchase_mgr', 'purchase_exec', 'qc', 'warehouse', 'sales_mgr', 'sales_exec', 'accounts', 'auditor'];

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
  auditor: 'Auditor (read-only)',
};

const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: 'Can do everything, including settings and all approvals.',
  purchase_mgr: 'Creates, approves and sends POs; edits masters.',
  purchase_exec: 'Creates and sends POs; approval goes to a manager.',
  qc: 'Records quality inspection results on goods receipts.',
  warehouse: 'Receives and posts GRNs, reserves stock, creates and posts dispatches.',
  sales_mgr: 'Creates and approves SOs, reserves stock; edits masters.',
  sales_exec: 'Creates sales orders; approval goes to a manager.',
  accounts: 'Posts purchase/sales invoices and records payments and receipts.',
  auditor: 'Can view everything but change nothing.',
};

export const defaultRoles = (): Record<Role, RoleInfo> =>
  Object.fromEntries(ROLES.map((r) => [r, { label: ROLE_LABELS[r], description: ROLE_DESCRIPTIONS[r] }])) as Record<Role, RoleInfo>;

/** Starting grants; the Owner's list is ignored because the Owner can always do everything. */
export const defaultPermissions = (): Record<Role, string[]> => ({
  owner: ACTIONS.map(([, a]) => a),
  purchase_mgr: ['master.edit', 'po.create', 'po.approve', 'po.cancel', 'po.send', 'hr.manage'],
  purchase_exec: ['po.create', 'po.send'],
  qc: ['qc.record'],
  warehouse: ['grn.create', 'grn.post', 'so.reserve', 'dispatch.create', 'dispatch.post'],
  sales_mgr: ['master.edit', 'so.create', 'so.approve', 'so.cancel', 'so.reserve', 'hr.manage'],
  sales_exec: ['so.create'],
  accounts: ['invoice.purchase', 'invoice.sales', 'payment.record', 'party.approve'],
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
