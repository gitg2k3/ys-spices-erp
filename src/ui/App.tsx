import { defineComponent, onMounted, onUnmounted, watch, watchEffect, type Component, type VNode } from 'vue';
import { RouterView, createRouter, createWebHashHistory, useRoute, type RouteRecordRaw } from 'vue-router';
import { DesktopShell, FrappeUIProvider, shellScrollContainer, useColorScheme } from 'frappe-ui';
import type { Action } from '../domain/permissions';
import { transact, useDb } from '../domain/store';
import { alertMissedLogouts } from '../domain/services/attendance';
import { overdueLogouts } from '../domain/services/hr';
import { AppSidebar } from './sidebar';
import { EmptyState, Page, RequireView, useMe } from './shared';
import { ErpSignIn } from './signIn';
import { NotificationsPage } from './notifications';
import { InvoicePrint } from './invoicePrint';
import { PaymentPrint } from './paymentPrint';
import { PoPrint } from './poPrint';
import { ItemsPage, PartiesPage, SettingsPage } from './masters';
import { CodeListPage, MastersHub, RolesPage } from './codes';
import { EmployeesPage } from './hr';
import { AttendancePage, RequestsPage, TeamPage } from './attendance';
import { EmployeeDetail, LetterPrint } from './employee';
import { TravelPage } from './travel';
import { FieldScreen, VisitsPage } from './field';
import { GrnDetail, GrnList, GrnNew, PoDetail, PoForm, PoList, PurchaseInvoiceNew } from './purchase';
import { DispatchDetail, DispatchList, DispatchNew, SoDetail, SoForm, SoList } from './sales';
import { InvoiceDetail, InvoiceList, PaymentDetail, PaymentList, PaymentNew, RefundNew } from './finance';
import { QuotationDetail, QuotationForm, QuotationList, RfqDetail, RfqForm, RfqList } from './quotes';
import { ReturnDetail, ReturnList, ReturnNew } from './returns';
import { PricesPage } from './prices';
import { LedgerReport, StatementPrint } from './ledger';
import { Dashboard } from './dashboard';
import { AgeingReport, AuditPage, InventoryPage, LedgerPage, MarginReport, OpenPosReport, OpenSosReport, ReportsIndex, TraceReport } from './reports';

const NotFound = defineComponent(() => () => (
  <Page title="Page not found">
    <EmptyState title="There is nothing at this address" description="Pick a page from the menu." />
  </Page>
));
/** The page, shown only to roles that may do one of the actions. */
const guarded = (action: Action | Action[], page: () => VNode) => defineComponent(() => () => <RequireView action={action}>{page()}</RequireView>);

const pages: [path: string, page: Component][] = [
  ['/', Dashboard],
  ['/rfq', RfqList],
  ['/rfq/new', RfqForm],
  ['/rfq/:id', RfqDetail],
  ['/rfq/:id/edit', RfqForm],
  ['/purchase', PoList],
  ['/purchase/new', PoForm],
  ['/purchase/:id', PoDetail],
  ['/purchase/:id/edit', PoForm],
  ['/grn', GrnList],
  ['/grn/new', GrnNew],
  ['/grn/:id', GrnDetail],
  ['/inventory', InventoryPage],
  ['/inventory/ledger', LedgerPage],
  ['/quotations', QuotationList],
  ['/quotations/new', QuotationForm],
  ['/quotations/:id', QuotationDetail],
  ['/quotations/:id/edit', QuotationForm],
  ['/sales', SoList],
  ['/sales/new', SoForm],
  ['/sales/:id', SoDetail],
  ['/sales/:id/edit', SoForm],
  ['/dispatch', DispatchList],
  ['/dispatch/new', DispatchNew],
  ['/dispatch/:id', DispatchDetail],
  ['/invoices', InvoiceList],
  ['/invoices/purchase/new', PurchaseInvoiceNew],
  ['/invoices/:id', InvoiceDetail],
  ['/returns', ReturnList],
  ['/returns/new', ReturnNew],
  ['/returns/:id', ReturnDetail],
  ['/payments', PaymentList],
  ['/payments/new/:direction', PaymentNew],
  ['/payments/refund', RefundNew],
  ['/payments/:id', PaymentDetail],
  ['/reports', ReportsIndex],
  ['/reports/open-pos', OpenPosReport],
  ['/reports/open-sos', OpenSosReport],
  ['/reports/ageing', AgeingReport],
  ['/reports/trace/:lotId?', TraceReport],
  ['/reports/margin', MarginReport],
  ['/reports/ledger/:partyId?', LedgerReport],
  ['/suppliers', guarded(['master.edit', 'party.approve'], () => <PartiesPage kind="supplier" />)],
  ['/customers', guarded(['master.edit', 'party.approve'], () => <PartiesPage kind="customer" />)],
  ['/items', guarded('master.edit', () => <ItemsPage />)],
  ['/prices', guarded('master.edit', () => <PricesPage />)],
  ['/settings', guarded('settings.edit', () => <SettingsPage />)],
  ['/attendance', AttendancePage],
  ['/team', guarded('hr.manage', () => <TeamPage />)],
  ['/requests', guarded('hr.manage', () => <RequestsPage />)],
  ['/visits/travel', guarded('hr.manage', () => <TravelPage />)],
  ['/visits', guarded('hr.manage', () => <VisitsPage />)],
  ['/employees', guarded('hr.manage', () => <EmployeesPage />)],
  ['/employees/:id', guarded('hr.manage', () => <EmployeeDetail />)],
  ['/masters', guarded('master.edit', () => <MastersHub />)],
  ['/masters/roles', guarded('settings.edit', () => <RolesPage />)],
  ['/masters/:list', guarded('master.edit', () => <CodeListPage />)],
  ['/audit', AuditPage],
  ['/notifications', NotificationsPage],
  ['/:rest(.*)*', NotFound],
];

/** The menu beside the page. A new path starts a fresh page, so a form never keeps another document's entries. */
const Shell = defineComponent(() => {
  const route = useRoute();
  // The scroll area outlives the page, so a new page would open halfway down.
  watch(() => route.path, () => shellScrollContainer.value?.scrollTo(0, 0), { flush: 'post' });
  return () => (
    <DesktopShell class="h-dvh">
      {{ sidebar: () => <AppSidebar />, default: () => <RouterView key={route.path} /> }}
    </DesktopShell>
  );
});

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    // Printed documents and the staff phone screen stand alone, without the menu.
    { path: '/purchase/:id/print', component: PoPrint },
    { path: '/invoices/:id/print', component: InvoicePrint },
    { path: '/payments/:id/print', component: PaymentPrint },
    { path: '/reports/ledger/:partyId/print', component: StatementPrint },
    { path: '/employees/:id/letter/:kind/print', component: LetterPrint },
    { path: '/field/:tab?', component: FieldScreen, meta: { hasOwnSignIn: true } },
    { path: '/', component: Shell, children: pages.map(([path, component]): RouteRecordRaw => ({ path, component })) },
  ],
});

/** Every address needs an office employee signed in, print pages too; only the phone screen signs people in itself. */
const Gate = defineComponent(() => {
  const route = useRoute();
  return () => {
    const me = useMe();
    if (!route.matched.length) return null; // the first address is still being read
    // The key gives the next person fresh pages, without the last one's entries.
    return route.meta.hasOwnSignIn || (me && !me.isField) ? <RouterView key={me?.id} /> : <ErpSignIn />;
  };
});

/** shortcut: runs only while the app is open somewhere; move it to a scheduled job once there is a server. */
function checkLogouts() {
  if (overdueLogouts(useDb()).some((a) => !a.logoutAlertAt)) transact((d) => alertMissedLogouts(d));
}

export const App = defineComponent(() => {
  let timer = 0;
  onMounted(() => {
    timer = window.setInterval(checkLogouts, 60_000);
    checkLogouts();
  });
  onUnmounted(() => clearInterval(timer));
  // First visit follows the device; after that the user's choice is remembered. 'ys-mode' is the choice saved by the older app.
  const earlier = !localStorage.getItem('theme') && localStorage.getItem('ys-mode');
  const { colorScheme, setColorScheme } = useColorScheme();
  if (earlier === 'light' || earlier === 'dark') setColorScheme(earlier);
  // Printed documents are always light, whatever the app is set to.
  const route = useRoute();
  watchEffect(() => {
    void colorScheme.value;
    const isPrint = route.path.endsWith('/print');
    // Switches on the desktop design system in main.css; the phone screen and printed documents keep their own look.
    document.documentElement.toggleAttribute('data-desktop', !isPrint && !route.meta.hasOwnSignIn);
    if (isPrint) document.documentElement.setAttribute('data-theme', 'light');
    else setColorScheme(colorScheme.value);
  });
  return () => (
    <FrappeUIProvider>
      <Gate />
    </FrappeUIProvider>
  );
});
