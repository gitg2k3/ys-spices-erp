import { canView, type Action } from '../domain/permissions';
import type { Db, Role } from '../domain/types';

// The optional action hides the page from roles that can't do it (master pages are only for those who maintain them).
type NavEntry = [path: string, label: string, icon: string, needs?: Action[]];

export const NAV: [section: string, entries: NavEntry[]][] = [
  ['Overview', [['/', 'Dashboard', 'lucide-layout-dashboard']]],
  ['Buying', [['/rfq', 'Supplier Enquiries', 'lucide-messages-square'], ['/purchase', 'Purchase Orders', 'lucide-shopping-cart'], ['/grn', 'Goods Receipts', 'lucide-package-check']]],
  ['Stock', [['/inventory', 'Inventory', 'lucide-warehouse']]],
  ['Selling', [['/quotations', 'Quotations', 'lucide-file-pen-line'], ['/sales', 'Sales Orders', 'lucide-clipboard-list'], ['/dispatch', 'Dispatches', 'lucide-truck']]],
  ['Money', [['/invoices', 'Invoices', 'lucide-file-text'], ['/returns', 'Returns', 'lucide-undo-2'], ['/payments', 'Receipts & Payments', 'lucide-wallet']]],
  ['People', [['/attendance', 'Attendance', 'lucide-clock'], ['/team', 'Team attendance', 'lucide-users-round', ['hr.manage']], ['/requests', 'Leave requests', 'lucide-inbox', ['hr.manage']], ['/visits', 'Field visits', 'lucide-map-pin', ['hr.manage']], ['/employees', 'Employees', 'lucide-id-card', ['hr.manage']]]],
  ['Insight', [['/reports', 'Reports', 'lucide-chart-column'], ['/audit', 'Audit Log', 'lucide-history']]],
  ['Masters', [['/suppliers', 'Suppliers', 'lucide-building-2', ['master.edit', 'party.approve']], ['/customers', 'Customers', 'lucide-users', ['master.edit', 'party.approve']], ['/items', 'Products', 'lucide-package', ['master.edit']], ['/prices', 'Price lists', 'lucide-tags', ['master.edit']], ['/masters', 'All masters', 'lucide-library', ['master.edit']], ['/settings', 'Settings', 'lucide-settings', ['settings.edit']]]],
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
