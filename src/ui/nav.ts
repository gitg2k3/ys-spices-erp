import {
  Building2, ChartColumn, Clock, IdCard, Library, MapPin, ClipboardList, FileText, History, LayoutDashboard, Package, PackageCheck,
  Settings, ShoppingCart, Truck, Users, Wallet, Warehouse,
} from 'lucide-react';

import { canView, type Action } from '../domain/permissions';
import type { Db, Role } from '../domain/types';

// The optional action hides the page from roles that can't do it (master pages are only for those who maintain them).
type NavEntry = [path: string, label: string, icon: typeof Package, needs?: Action[]];

export const NAV: [section: string, entries: NavEntry[]][] = [
  ['Overview', [['/', 'Dashboard', LayoutDashboard]]],
  ['Buying', [['/purchase', 'Purchase Orders', ShoppingCart], ['/grn', 'Goods Receipts', PackageCheck]]],
  ['Stock', [['/inventory', 'Inventory', Warehouse]]],
  ['Selling', [['/sales', 'Sales Orders', ClipboardList], ['/dispatch', 'Dispatches', Truck]]],
  ['Money', [['/invoices', 'Invoices', FileText], ['/payments', 'Receipts & Payments', Wallet]]],
  ['People', [['/attendance', 'Attendance', Clock], ['/visits', 'Field visits', MapPin, ['hr.manage']], ['/employees', 'Employees', IdCard, ['hr.manage']]]],
  ['Insight', [['/reports', 'Reports', ChartColumn], ['/audit', 'Audit Log', History]]],
  ['Masters', [['/suppliers', 'Suppliers', Building2, ['master.edit', 'party.approve']], ['/customers', 'Customers', Users, ['master.edit', 'party.approve']], ['/items', 'Products', Package, ['master.edit']], ['/masters', 'All masters', Library, ['master.edit']], ['/settings', 'Settings', Settings, ['settings.edit']]]],
];

/** The sidebar sections and pages this role may see; empty sections are dropped. */
export const visibleNav = (db: Db, role: Role) =>
  NAV.map(([section, entries]) => [section, entries.filter(([, , , needs]) => !needs || canView(db, role, ...needs))] as const).filter(([, entries]) => entries.length);

/** The sidebar module a path belongs to, e.g. /purchase/abc → ['/purchase', 'Purchase Orders']; undefined for a module's own page. */
export function parentModule(pathname: string): [path: string, label: string] | undefined {
  const entries = NAV.flatMap(([, e]) => e).filter(([path]) => path !== '/');
  const hit = entries.filter(([path]) => pathname.startsWith(path + '/')).sort((x, y) => y[0].length - x[0].length)[0];
  return hit && [hit[0], hit[1]];
}
