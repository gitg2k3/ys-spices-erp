import { useState } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from '@astryxdesign/core/AppShell';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { useImperativeAlertDialog } from '@astryxdesign/core/AlertDialog';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Moon, Sun } from 'lucide-react';
import { AppSidebar } from './sidebar';
import type { Role } from '../domain/types';
import { resetDemo, useDb } from '../domain/store';
import { tasksFor } from '../domain/services/tasks';
import { RequireView, RoleCtx } from './shared';
import { NotificationsMenu, NotificationsPage } from './notifications';
import { TopNav } from '@astryxdesign/core/TopNav';
import { Layout } from '@astryxdesign/core/Layout';
import { HStack } from '@astryxdesign/core/HStack';
import { Theme } from '@astryxdesign/core/theme';
import { themes, defaultThemeSlug } from '../astryx-themes';
import { ProfileMenu } from './profile';
import { InvoicePrint } from './invoicePrint';
import { PoPrint } from './poPrint';
import { ItemsPage, PartiesPage, SettingsPage } from './masters';
import { CodeListPage, MastersHub, RolesPage } from './codes';
import { AttendancePage, EmployeesPage } from './hr';
import { FieldScreen, VisitsPage } from './field';
import { GrnDetail, GrnList, GrnNew, PoDetail, PoForm, PoList, PurchaseInvoiceNew } from './purchase';
import { DispatchDetail, DispatchList, DispatchNew, SoDetail, SoForm, SoList } from './sales';
import { InvoiceDetail, InvoiceList, PaymentDetail, PaymentList, PaymentNew } from './finance';
import { Dashboard } from './dashboard';
import { AgeingReport, AuditPage, InventoryPage, LedgerPage, MarginReport, OpenPosReport, OpenSosReport, ReportsIndex, TraceReport } from './reports';

function Shell({ role, setRole, isDark, setDark }: { role: Role; setRole: (r: Role) => void; isDark: boolean; setDark: (d: boolean) => void }) {
  const db = useDb();
  const tasks = tasksFor(db, role);
  const waiting = (path: string) => tasks.filter((t) => t.module === path).length;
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
    // The sidebar sits beside the content rather than in AppShell's sideNav slot, which hides it on phones;
    // on phones it shrinks to its icon rail instead of a drawer.
    <AppShell mobileNav={false}>
      <div className="flex h-full min-h-0">
      <AppSidebar waiting={waiting} isDark={isDark} warehouse={db.company.warehouse} onReset={askReset} />
      <div className="flex h-full min-w-0 flex-1 flex-col">
      {/* Top bar sits over the content only, so the sidebar runs to the top of the window. */}
      <Layout
        header={
        <TopNav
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
        content={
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
        <Route path="/suppliers" element={<RequireView action={['master.edit', 'party.approve']}><PartiesPage key="supplier" kind="supplier" /></RequireView>} />
        <Route path="/customers" element={<RequireView action={['master.edit', 'party.approve']}><PartiesPage key="customer" kind="customer" /></RequireView>} />
        <Route path="/items" element={<RequireView action="master.edit"><ItemsPage /></RequireView>} />
        <Route path="/settings" element={<RequireView action="settings.edit"><SettingsPage /></RequireView>} />
        <Route path="/attendance" element={<AttendancePage />} />
        <Route path="/visits" element={<RequireView action="hr.manage"><VisitsPage /></RequireView>} />
        <Route path="/employees" element={<RequireView action="hr.manage"><EmployeesPage /></RequireView>} />
        <Route path="/masters" element={<RequireView action="master.edit"><MastersHub /></RequireView>} />
        <Route path="/masters/roles" element={<RequireView action="settings.edit"><RolesPage /></RequireView>} />
        <Route path="/masters/:list" element={<RequireView action="master.edit"><CodeListPage /></RequireView>} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="*" element={<EmptyState title="Page not found" description="Pick a page from the menu." />} />
      </Routes>
        }
      />
      </div>
      </div>
      {confirm.element}
    </AppShell>
  );
}

export function App() {
  return (
    <HashRouter>
      <Root />
    </HashRouter>
  );
}

function Root() {
  const isPrint = useLocation().pathname.endsWith('/print');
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
    // Printable documents (PO, sales invoice) print on its own page, always light, without the app's navigation.
    <Theme theme={themes[defaultThemeSlug]} mode={isDark && !isPrint ? 'dark' : 'light'}>
      <RoleCtx.Provider value={{ role, setRole: changeRole }}>
        <Routes>
          <Route path="/purchase/:id/print" element={<PoPrint />} />
          <Route path="/invoices/:id/print" element={<InvoicePrint />} />
          <Route path="/field" element={<FieldScreen />} />
          <Route path="/*" element={<Shell role={role} setRole={changeRole} isDark={isDark} setDark={setDark} />} />
        </Routes>
      </RoleCtx.Provider>
    </Theme>
  );
}
