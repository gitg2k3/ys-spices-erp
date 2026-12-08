import { useState } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Icon } from '@astryxdesign/core/Icon';
import { SideNav, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { useImperativeAlertDialog } from '@astryxdesign/core/AlertDialog';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { VStack } from '@astryxdesign/core/VStack';
import {
  Building2, ChartColumn, ClipboardList, FileText, History, LayoutDashboard, Package, PackageCheck,
  Moon, Settings, ShoppingCart, Sun, Truck, Users, Wallet, Warehouse,
} from 'lucide-react';
import type { Role } from '../domain/types';
import { resetDemo } from '../domain/store';
import { RoleCtx } from './shared';
import { NotificationsMenu, NotificationsPage } from './notifications';
import { TopNav } from '@astryxdesign/core/TopNav';
import { HStack } from '@astryxdesign/core/HStack';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes';
import { ProfileMenu } from './profile';
import { Link } from '@astryxdesign/core/Link';
import logo from '../assets/ys-spices-logo.webp';
import logoWhite from '../assets/ys-spices-logo-white.webp';
import { ItemsPage, PartiesPage, SettingsPage } from './masters';
import { GrnDetail, GrnList, GrnNew, PoDetail, PoForm, PoList, PurchaseInvoiceNew } from './purchase';
import { DispatchDetail, DispatchList, DispatchNew, SoDetail, SoForm, SoList } from './sales';
import { InvoiceDetail, InvoiceList, PaymentDetail, PaymentList, PaymentNew } from './finance';
import { AgeingReport, AuditPage, Dashboard, InventoryPage, LedgerPage, MarginReport, OpenPosReport, OpenSosReport, ReportsIndex, TraceReport } from './reports';
import { ACTION_HELP, NAV_HELP } from './help';
import { Tooltip } from '@astryxdesign/core/Tooltip';

type NavEntry = [path: string, label: string, icon: typeof Package];

const NAV: [section: string, entries: NavEntry[]][] = [
  ['Overview', [['/', 'Dashboard', LayoutDashboard]]],
  ['Buying', [['/purchase', 'Purchase Orders', ShoppingCart], ['/grn', 'Goods Receipts', PackageCheck]]],
  ['Stock', [['/inventory', 'Inventory', Warehouse]]],
  ['Selling', [['/sales', 'Sales Orders', ClipboardList], ['/dispatch', 'Dispatches', Truck]]],
  ['Money', [['/invoices', 'Invoices', FileText], ['/payments', 'Receipts & Payments', Wallet]]],
  ['Insight', [['/reports', 'Reports', ChartColumn], ['/audit', 'Audit Log', History]]],
  ['Masters', [['/suppliers', 'Suppliers', Building2], ['/customers', 'Customers', Users], ['/items', 'Items & Grades', Package], ['/settings', 'Settings', Settings]]],
];

/** A nav entry is current when the path is it or below it (Dashboard only matches exactly). */
const isCurrent = (path: string, current: string) => (path === '/' ? current === '/' : current === path || current.startsWith(path + '/'));

function Shell({ role, setRole, isDark, setDark }: { role: Role; setRole: (r: Role) => void; isDark: boolean; setDark: (d: boolean) => void }) {
  const { pathname } = useLocation();
  const confirm = useImperativeAlertDialog();
  const askReset = () =>
    confirm.show({
      title: 'Reset demo data?',
      description: 'Every document you entered is replaced with fresh demo data. This cannot be undone.',
      actionLabel: 'Reset',
      onAction: () => {
        resetDemo();
        confirm.hide();
      },
    });
  return (
    <AppShell
      topNav={
        <TopNav
          heading={
            <Link href="#/" tooltip="Dashboard">
              <img src={isDark ? logoWhite : logo} alt="YS Spices" width={104} height={40} />
            </Link>
          }
          endContent={
            <HStack gap={3} vAlign="center">
              <NotificationsMenu />
              <Button
                label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                tooltip={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                variant="ghost"
                size="sm"
                isIconOnly
                icon={<Icon icon={isDark ? Sun : Moon} size="sm" />}
                onClick={() => setDark(!isDark)}
              />
              <ProfileMenu role={role} setRole={setRole} />
            </HStack>
          }
        />
      }
      sideNav={
        <SideNav
          collapsible
          resizable={{ defaultWidth: 260, minWidth: 220, maxWidth: 360 }}
          footer={
            <VStack gap={2}>
              <Divider />
              <Button label="Reset demo data" tooltip={ACTION_HELP['Reset demo data']} variant="ghost" size="sm" onClick={askReset} />
            </VStack>
          }>
          {NAV.map(([section, entries]) => (
            <SideNavSection key={section} title={section}>
              {entries.map(([path, label, icon]) => (
                <Tooltip key={path} content={NAV_HELP[path]} placement="end" hasHoverIndication={false}>
                  <SideNavItem label={label} icon={icon} href={`#${path}`} isSelected={isCurrent(path, pathname)} />
                </Tooltip>
              ))}
            </SideNavSection>
          ))}
        </SideNav>
      }>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/purchase" element={<PoList />} />
        <Route path="/purchase/new" element={<PoForm />} />
        <Route path="/purchase/:id" element={<PoDetail />} />
        <Route path="/purchase/:id/edit" element={<PoForm />} />
        <Route path="/grn" element={<GrnList />} />
        <Route path="/grn/new" element={<GrnNew />} />
        <Route path="/grn/:id" element={<GrnDetail />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/inventory/ledger" element={<LedgerPage />} />
        <Route path="/sales" element={<SoList />} />
        <Route path="/sales/new" element={<SoForm />} />
        <Route path="/sales/:id" element={<SoDetail />} />
        <Route path="/sales/:id/edit" element={<SoForm />} />
        <Route path="/dispatch" element={<DispatchList />} />
        <Route path="/dispatch/new" element={<DispatchNew />} />
        <Route path="/dispatch/:id" element={<DispatchDetail />} />
        <Route path="/invoices" element={<InvoiceList />} />
        <Route path="/invoices/purchase/new" element={<PurchaseInvoiceNew />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/payments" element={<PaymentList />} />
        <Route path="/payments/new/:direction" element={<PaymentNew />} />
        <Route path="/payments/:id" element={<PaymentDetail />} />
        <Route path="/reports" element={<ReportsIndex />} />
        <Route path="/reports/open-pos" element={<OpenPosReport />} />
        <Route path="/reports/open-sos" element={<OpenSosReport />} />
        <Route path="/reports/ageing" element={<AgeingReport />} />
        <Route path="/reports/trace" element={<TraceReport />} />
        <Route path="/reports/trace/:lotId" element={<TraceReport />} />
        <Route path="/reports/margin" element={<MarginReport />} />
        <Route path="/suppliers" element={<PartiesPage key="supplier" kind="supplier" />} />
        <Route path="/customers" element={<PartiesPage key="customer" kind="customer" />} />
        <Route path="/items" element={<ItemsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="*" element={<EmptyState title="Page not found" description="Pick a page from the menu." />} />
      </Routes>
      {confirm.element}
    </AppShell>
  );
}

export function App() {
  const [role, setRole] = useState<Role>(() => (localStorage.getItem('ys-role') as Role) || 'owner');
  const changeRole = (r: Role) => {
    localStorage.setItem('ys-role', r);
    setRole(r);
  };
  // First visit follows the OS setting; after that the user's choice is remembered.
  const [isDark, setIsDark] = useState(() => (localStorage.getItem('ys-mode') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark');
  const setDark = (d: boolean) => {
    localStorage.setItem('ys-mode', d ? 'dark' : 'light');
    setIsDark(d);
  };
  return (
    <Theme theme={themes[defaultThemeSlug]} mode={isDark ? 'dark' : 'light'}>
      <RoleCtx.Provider value={{ role, setRole: changeRole }}>
        <HashRouter>
          <Shell role={role} setRole={changeRole} isDark={isDark} setDark={setDark} />
        </HashRouter>
      </RoleCtx.Provider>
    </Theme>
  );
}
