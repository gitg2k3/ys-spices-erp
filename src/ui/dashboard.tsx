import { defineComponent, shallowRef } from 'vue';
import { Alert, Tooltip } from 'frappe-ui';
import { useDb } from '../domain/store';
import type { AuditEntry, Db } from '../domain/types';
import { canView, roleLabel } from '../domain/permissions';
import { dashboard, openPoLines, openSoLines, stockOnHand } from '../domain/services/reports';
import { invoiceOutstanding, invoiceStatus } from '../domain/services/finance';
import { pendingTasks, tasksFor } from '../domain/services/tasks';
import { Block, DataTable, Page, inr, kg, roleNames, usePartyName, useRole } from './shared';
import { NAV } from './nav';
import { STAT_HELP } from './help';

type Tone = 'blue' | 'green' | 'purple' | 'orange' | 'red';
// Whole class names, so Tailwind finds them.
const TILE: Record<Tone, string> = {
  blue: 'bg-surface-blue-2 text-ink-blue-7',
  green: 'bg-surface-green-2 text-ink-green-7',
  purple: 'bg-surface-purple-2 text-ink-purple-7',
  orange: 'bg-surface-orange-2 text-ink-orange-7',
  red: 'bg-surface-red-2 text-ink-red-7',
};
const BAR = { info: 'bg-surface-blue-6', success: 'bg-surface-green-6', warning: 'bg-surface-amber-6', error: 'bg-surface-red-6' };

const MODULES = new Map(NAV.flatMap(([, entries]) => entries).map(([path, label, icon]) => [path, { label, icon }]));

const Tile = defineComponent((props: { icon: string; tone: Tone }) => () => {
  const { icon, tone } = props;
  return (
    <span class={`grid size-8 shrink-0 place-content-center rounded-4 ${TILE[tone]}`}>
      <span class={`${icon} size-4`} aria-hidden="true" />
    </span>
  );
});

const StatCard = defineComponent((props: { label: string; value: string; href: string; icon: string; tone: Tone; note?: string; isNoteAlert?: boolean }) => () => {
  const { label, value, href, icon, tone, note, isNoteAlert } = props;
  return (
    <section class="rounded-6 border border-outline-gray-2 bg-surface-base p-4 transition-shadow hover:shadow-sm">
      <span class="mb-3 flex items-center justify-between">
        <Tile icon={icon} tone={tone} />
        {STAT_HELP[label] && (
          <Tooltip text={STAT_HELP[label]}>
            <button type="button" aria-label={`About ${label}: ${STAT_HELP[label]}`} class="grid size-6 cursor-help place-content-center rounded-4 text-ink-gray-5 hover:bg-surface-gray-2">
              <span class="lucide-info size-4" aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </span>
      <h3 class="mb-1 font-medium text-ink-gray-6">{label}</h3>
      <a href={href} class="text-3xl font-semibold text-ink-gray-9 hover:underline">
        {value}
      </a>
      {note && <p class={`mt-1 text-sm ${isNoteAlert ? 'text-ink-red-7' : 'text-ink-green-7'}`}>{note}</p>}
    </section>
  );
});

/** One clickable row: tile, title and detail, and a right-hand note. */
const Row = defineComponent((props: { href?: string; icon: string; tone: Tone; title: string; detail: string; meta?: string }) => () => {
  const { href, icon, tone, title, detail, meta } = props;
  const body = (
    <>
      <Tile icon={icon} tone={tone} />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium text-ink-gray-9">{title}</span>
        <span class="block truncate text-xs text-ink-gray-6">{detail}</span>
      </span>
      {meta && <span class="shrink-0 text-xs text-ink-gray-6">{meta}</span>}
    </>
  );
  return href ? (
    <a href={href} class="flex items-center gap-4 rounded-4 p-3 transition-colors hover:bg-surface-gray-2">
      {body}
    </a>
  ) : (
    <span class="flex items-center gap-4 p-3">{body}</span>
  );
});

const Progress = defineComponent((props: { label: string; done: number; total: number; tone: keyof typeof BAR; href: string }) => () => {
  const { label, done, total, tone, href } = props;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <a href={href} class="-mx-2 flex flex-col gap-2 rounded-4 p-2 transition-colors hover:bg-surface-gray-2">
      <span class="flex items-center justify-between">
        <span class="text-sm text-ink-gray-6">{label}</span>
        <span class="text-sm font-medium text-ink-gray-9">{pct}%</span>
      </span>
      <span class="h-2 w-full rounded-9 bg-surface-gray-2" aria-hidden="true">
        <span class={`block h-2 rounded-9 ${BAR[tone]}`} style={{ width: `${pct}%` }} />
      </span>
    </a>
  );
});

const ACTION_LOOK: Record<string, [verb: string, icon: string, tone: Tone]> = {
  create: ['Created', 'lucide-pen-line', 'purple'],
  update: ['Updated', 'lucide-pen-line', 'purple'],
  submit: ['Submitted', 'lucide-send', 'blue'],
  send: ['Sent', 'lucide-send', 'blue'],
  approve: ['Approved', 'lucide-circle-check', 'green'],
  post: ['Posted', 'lucide-circle-check', 'green'],
  allocate: ['Allocated', 'lucide-wallet', 'green'],
  qc: ['Recorded QC on', 'lucide-clipboard-check', 'orange'],
  reject: ['Rejected', 'lucide-circle-x', 'red'],
};

/** Document number and page for an audit entry, e.g. ['PO-26-27-HYD-00003', '#/purchase/…']. */
function auditDoc(db: Db, a: AuditEntry): [name: string, href?: string] {
  const docs: Record<string, [{ id: string; number: string }[], string]> = {
    po: [db.pos, 'purchase'],
    grn: [db.grns, 'grn'],
    so: [db.sos, 'sales'],
    dispatch: [db.dispatches, 'dispatch'],
    invoice: [db.invoices, 'invoices'],
    payment: [db.payments, 'payments'],
  };
  const hit = docs[a.entity];
  const doc = hit?.[0].find((d) => d.id === a.entityId);
  if (doc) return [doc.number, `#/${hit[1]}/${doc.id}`];
  if (a.entity === 'lot') return [`lot ${db.lots.find((l) => l.id === a.entityId)?.code ?? ''}`.trim(), '#/inventory'];
  return [a.entity === 'company' ? 'company details' : a.entity, '#/settings'];
}

function ago(at: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 60 * 24) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 60 / 24)} d ago`;
}

/** First visit only: says how to try the other roles. Dismissal is remembered. */
const WelcomeBanner = defineComponent(() => {
  const isDismissed = shallowRef(localStorage.getItem('ys-welcome') === 'dismissed');
  return () => {
    if (isDismissed.value) return null;
    return (
      <Alert
        theme="blue"
        title="Welcome to the YS Spices ERP demo"
        description="You see what your role may do. To take a document through its steps, sign out from the menu at the top right and sign in with the next person's number; the Owner finds the numbers in Employees. A red count in the menu marks where work is waiting."
        dismissible
        onDismiss={() => {
          localStorage.setItem('ys-welcome', 'dismissed');
          isDismissed.value = true;
        }}
      />
    );
  };
});

export const Dashboard = defineComponent(() => () => {
  const db = useDb();
  const role = useRole();
  const party = usePartyName();
  const k = dashboard(db);
  const isOwner = role === 'owner';
  const tasks = isOwner ? pendingTasks(db) : tasksFor(db, role);
  const poLines = openPoLines(db);
  const soLines = openSoLines(db);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const overdue = db.invoices.filter((i) => invoiceStatus(db, i) === 'Overdue');
  const byItem = new Map<string, { kg: number; value: number }>();
  for (const s of stockOnHand(db)) {
    const row = byItem.get(s.item) ?? { kg: 0, value: 0 };
    byItem.set(s.item, { kg: row.kg + s.available + s.hold, value: row.value + s.value });
  }
  const topItems = [...byItem].sort((a, b) => b[1].value - a[1].value).slice(0, 5);
  const recent = [...db.audit].reverse().slice(0, 6);
  return (
    <Page title="Dashboard" subtitle={`${db.company.name} · ${db.company.warehouse}`}>
      <WelcomeBanner />

      <section aria-label="Key figures" class="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Saleable stock" value={kg(k.stockKg)} href="#/inventory" icon="lucide-warehouse" tone="blue" note={`${kg(k.holdKg)} on QC hold`} isNoteAlert={k.holdKg > 0} />
        <StatCard label="Stock value (landed)" value={inr(k.stockValue)} href="#/inventory" icon="lucide-package" tone="purple" note={`${k.openPos} open POs · ${k.openSos} open SOs`} />
        <StatCard
          label="Receivable"
          value={inr(k.receivable)}
          href="#/reports/ageing"
          icon="lucide-wallet"
          tone="green"
          note={k.overdueReceivable > 0 ? `${inr(k.overdueReceivable)} overdue` : 'Nothing overdue'}
          isNoteAlert={k.overdueReceivable > 0}
        />
        <StatCard
          label="Gross margin"
          value={inr(k.grossMargin)}
          href="#/reports/margin"
          icon="lucide-trending-up"
          tone="orange"
          note={k.revenue > 0 ? `${Math.round((k.grossMargin / k.revenue) * 100)}% of ${inr(k.revenue)} revenue` : undefined}
        />
      </section>

      <section class="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section class="flex flex-col gap-6 xl:col-span-2">
          <Block title={isOwner ? 'Open work across the team' : 'Waiting for you'} actions={tasks.length > 0 && <span class="text-sm text-ink-gray-6">{tasks.length} open</span>}>
            {tasks.length === 0 ? (
              <p class="text-sm text-ink-gray-6">Nothing waiting for you. When a step before yours is done, it shows up here and in the bell.</p>
            ) : (
              <ul class="flex flex-col gap-1">
                {tasks.slice(0, 6).map((t, i) => {
                  const m = MODULES.get(t.module);
                  return (
                    <li key={i}>
                      <Row
                        href={`#${t.link}`}
                        icon={m?.icon ?? 'lucide-package'}
                        tone="red"
                        title={t.label}
                        detail={isOwner ? roleNames(db, t.roles) : (m?.label ?? '')}
                        meta={isOwner ? m?.label : undefined}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            {tasks.length > 6 && <p class="mt-2 px-3 text-sm text-ink-gray-6">and {tasks.length - 6} more; the red counts in the menu show where.</p>}
          </Block>

          <Block
            title="Recent activity"
            actions={
              <a href="#/audit" class="text-sm font-medium text-ink-blue-link hover:underline">
                View all
              </a>
            }>
            {recent.length === 0 ? (
              <p class="text-sm text-ink-gray-6">No activity yet.</p>
            ) : (
              <ul class="flex flex-col gap-1">
                {recent.map((a) => {
                  const [verb, icon, tone] = ACTION_LOOK[a.action] ?? ['Changed', 'lucide-pen-line', 'purple'];
                  const [name, href] = auditDoc(db, a);
                  // Master changes link to Settings, which only some roles may open.
                  const link = href === '#/settings' && !canView(db, role, 'settings.edit') ? undefined : href;
                  return (
                    <li key={a.id}>
                      <Row href={link} icon={icon} tone={tone} title={`${verb} ${name}`} detail={a.reason ? `${roleLabel(db, a.role)} · ${a.reason}` : roleLabel(db, a.role)} meta={ago(a.at)} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Block>
        </section>

        <section class="flex flex-col gap-6">
          <Block title="Pipeline">
            <section class="flex flex-col gap-2">
              <Progress label="Open POs received" done={sum(poLines.map((r) => r.received))} total={sum(poLines.map((r) => r.ordered))} tone="info" href="#/reports/open-pos" />
              <Progress label="Open SOs dispatched" done={sum(soLines.map((r) => r.dispatchedKg))} total={sum(soLines.map((r) => r.orderedKg))} tone="success" href="#/reports/open-sos" />
              <Progress label="Stock on QC hold" done={k.holdKg} total={k.stockKg + k.holdKg} tone="warning" href="#/inventory" />
              <Progress label="Receivable overdue" done={k.overdueReceivable} total={k.receivable} tone="error" href="#/reports/ageing" />
            </section>
            <ul class="mt-4 flex flex-col border-t border-outline-gray-2 pt-2">
              {(
                [
                  ['POs awaiting approval', k.posAwaitingApproval, '#/purchase'],
                  ['GRNs pending QC / to post', `${k.grnsPendingQc} / ${k.grnsToPost}`, '#/grn'],
                  ['SOs awaiting approval', k.sosAwaitingApproval, '#/sales'],
                  ['Draft dispatches', k.draftDispatches, '#/dispatch'],
                ] as const
              ).map(([label, value, href]) => (
                <li key={label}>
                  <a href={href} class="-mx-2 flex items-center justify-between rounded-4 p-2 text-sm transition-colors hover:bg-surface-gray-2">
                    <span class="text-ink-gray-6">{label}</span>
                    <span class="font-medium text-ink-gray-9">{value}</span>
                  </a>
                </li>
              ))}
            </ul>
          </Block>

          <Block title="Top items by stock value">
            {topItems.length === 0 ? (
              <p class="text-sm text-ink-gray-6">No stock yet.</p>
            ) : (
              <ul class="flex flex-col">
                {topItems.map(([item, v]) => (
                  <li key={item} class="flex items-center justify-between gap-4 py-2">
                    <span class="min-w-0">
                      <span class="block truncate text-sm text-ink-gray-9">{item}</span>
                      <span class="block text-xs text-ink-gray-6">{kg(v.kg)}</span>
                    </span>
                    <span class="text-sm font-medium text-ink-gray-9">{inr(v.value)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Block>
        </section>
      </section>

      <Block title="Overdue invoices">
        <DataTable
          columns={['Invoice', 'Party', 'Due', 'Outstanding']}
          empty="Nothing overdue"
          rows={overdue.map((i) => ({
            key: i.id,
            cells: [
              <a href={`#/invoices/${i.id}`} class="font-medium text-ink-blue-link hover:underline">
                {i.number}
              </a>,
              party(i.partyId),
              i.dueDate,
              inr(invoiceOutstanding(db, i)),
            ],
          }))}
        />
      </Block>
    </Page>
  );
});
