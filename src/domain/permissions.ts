import type { Role } from './types';
import { BizError } from './core';

export type Action =
  | 'master.edit'
  | 'settings.edit'
  | 'po.create'
  | 'po.approve'
  | 'po.send'
  | 'grn.create'
  | 'qc.record'
  | 'grn.post'
  | 'so.create'
  | 'so.approve'
  | 'so.reserve'
  | 'dispatch.create'
  | 'dispatch.post'
  | 'invoice.purchase'
  | 'invoice.sales'
  | 'payment.record';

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

const GRANTS: Record<Exclude<Role, 'owner'>, Action[]> = {
  purchase_mgr: ['master.edit', 'po.create', 'po.approve', 'po.send'],
  purchase_exec: ['po.create', 'po.send'],
  qc: ['qc.record'],
  warehouse: ['grn.create', 'grn.post', 'so.reserve', 'dispatch.create', 'dispatch.post'],
  sales_mgr: ['master.edit', 'so.create', 'so.approve', 'so.reserve'],
  sales_exec: ['so.create'],
  accounts: ['invoice.purchase', 'invoice.sales', 'payment.record'],
  auditor: [],
};

export const can = (role: Role, action: Action) => role === 'owner' || GRANTS[role].includes(action);

export function assertCan(role: Role, action: Action) {
  if (!can(role, action)) throw new BizError(`${ROLE_LABELS[role]} is not allowed to do "${action}"`);
}
