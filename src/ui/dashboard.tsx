import { useState } from 'react';
import {
  CheckCircle2, ClipboardCheck, Package, PenLine, Send, TrendingUp, Wallet, Warehouse, XCircle, type LucideIcon,
} from 'lucide-react';
import { Banner } from '@astryxdesign/core/Banner';
import { InfoTip } from '@astryxdesign/core/InfoTip';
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
  blue: 'bg-ys-tile-blue text-ys-icon-blue',
  green: 'bg-ys-tile-green text-ys-icon-green',
  purple: 'bg-ys-tile-purple text-ys-icon-purple',
  orange: 'bg-ys-tile-orange text-ys-icon-orange',
  red: 'bg-ys-tile-red text-ys-icon-red',
};
const BAR = { info: 'bg-ys-bar-info', success: 'bg-ys-bar-success', warning: 'bg-ys-bar-warning', error: 'bg-ys-bar-error' };

const MODULES = new Map(NAV.flatMap(([, entries]) => entries).map(([path, label, icon]) => [path, { label, icon }]));

function Tile({ icon: Icon, tone }: { icon: LucideIcon; tone: Tone }) {
  return (
    <span className={`grid size-9 shrink-0 place-content-center rounded-ys-el ${TILE[tone]}`}>
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

function StatCard({ label, value, href, icon, tone, note, isNoteAlert }: { label: string; value: string; href: string; icon: LucideIcon; tone: Tone; note?: string; isNoteAlert?: boolean }) {
  return (
    <section className="rounded-ys border border-ys-border bg-ys-surface p-6 shadow-ys transition-shadow hover:shadow-ys-hover">
      <span className="mb-4 flex items-center justify-between">
        <Tile icon={icon} tone={tone} />
        {STAT_HELP[label] && <InfoTip content={STAT_HELP[label]} label={`About ${label}`} size="xsm" />}
      </span>
      <h3 className="mb-1 font-medium text-ys-text-2">{label}</h3>
      <a href={href} className="text-2xl font-bold text-ys-text hover:underline">{value}</a>
      {note && <p className={`mt-1 text-sm ${isNoteAlert ? 'text-ys-error' : 'text-ys-success'}`}>{note}</p>}
    </section>
  );
}

/** One clickable row: tile, title and detail, and a right-hand note. */
function Row({ href, icon, tone, title, detail, meta }: { href?: string; icon: LucideIcon; tone: Tone; title: string; detail: string; meta?: string }) {
  const body = (
    <>
      <Tile icon={icon} tone={tone} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ys-text">{title}</span>
        <span className="block truncate text-xs text-ys-text-2">{detail}</span>
      </span>
      {meta && <span className="shrink-0 text-xs text-ys-text-2">{meta}</span>}
    </>
  );
  return href ? (
    <a href={href} className="flex items-center gap-4 rounded-ys-el p-3 transition-colors hover:bg-ys-hover">{body}</a>
  ) : (
    <span className="flex items-center gap-4 p-3">{body}</span>
  );
}

function Progress({ label, done, total, tone, href }: { label: string; done: number; total: number; tone: keyof typeof BAR; href: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <a href={href} className="-mx-2 flex flex-col gap-2 rounded-ys-el p-2 transition-colors hover:bg-ys-hover">
      <span className="flex items-center justify-between">
        <span className="text-sm text-ys-text-2">{label}</span>
        <span className="text-sm font-medium text-ys-text">{pct}%</span>
      </span>
      <span className="h-2 w-full rounded-full bg-ys-muted" aria-hidden>
        <span className={`block h-2 rounded-full ${BAR[tone]}`} style={{ width: `${pct}%` }} />
      </span>
    </a>
  );
}

const ACTION_LOOK: Record<string, [verb: string, icon: LucideIcon, tone: Tone]> = {
  create: ['Created', PenLine, 'purple'],
  update: ['Updated', PenLine, 'purple'],
  submit: ['Submitted', Send, 'blue'],
  send: ['Sent', Send, 'blue'],
  approve: ['Approved', CheckCircle2, 'green'],
  post: ['Posted', CheckCircle2, 'green'],
  allocate: ['Allocated', Wallet, 'green'],
  qc: ['Recorded QC on', ClipboardCheck, 'orange'],
  reject: ['Rejected', XCircle, 'red'],
};

/** Document number and page for an audit entry, e.g. ['PO-26-27-HYD-00003', '#/purchase/…']. */
function auditDoc(db: Db, a: AuditEntry): [name: string, href?: string] {
  const docs: Record<string, [{ id: string; number: string }[], string]> = {
    po: [db.pos, 'purchase'], grn: [db.grns, 'grn'], so: [db.sos, 'sales'], dispatch: [db.dispatches, 'dispatch'], invoice: [db.invoices, 'invoices'], payment: [db.payments, 'payments'],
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

/** First visit only: there is no login, so say how to move between roles. Dismissal is remembered. */
function WelcomeBanner() {
  const [isDismissed, setDismissed] = useState(() => localStorage.getItem('ys-welcome') === 'dismissed');
  if (isDismissed) return null;
  return (
    <Banner
      status="info"
      title="Welcome to the YS Spices ERP demo"
      description="There is no login. Pick who you are acting as from the avatar menu at the top right, then take a document through its steps. A red count in the menu marks where work is waiting."
      isDismissable
      dismissLabel="Dismiss the welcome note"
      onDismiss={() => {
        localStorage.setItem('ys-welcome', 'dismissed');
        setDismissed(true);
      }}
    />
  );
}

export function Dashboard() {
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

      <section aria-label="Key figures" className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Saleable stock" value={kg(k.stockKg)} href="#/inventory" icon={Warehouse} tone="blue" note={`${kg(k.holdKg)} on QC hold`} isNoteAlert={k.holdKg > 0} />
        <StatCard label="Stock value (landed)" value={inr(k.stockValue)} href="#/inventory" icon={Package} tone="purple" note={`${k.openPos} open POs · ${k.openSos} open SOs`} />
        <StatCard label="Receivable" value={inr(k.receivable)} href="#/reports/ageing" icon={Wallet} tone="green" note={k.overdueReceivable > 0 ? `${inr(k.overdueReceivable)} overdue` : 'Nothing overdue'} isNoteAlert={k.overdueReceivable > 0} />
        <StatCard label="Gross margin" value={inr(k.grossMargin)} href="#/reports/margin" icon={TrendingUp} tone="orange" note={k.revenue > 0 ? `${Math.round((k.grossMargin / k.revenue) * 100)}% of ${inr(k.revenue)} revenue` : undefined} />
      </section>

      <section className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="flex flex-col gap-6 xl:col-span-2">
          <Block title={isOwner ? 'Open work across the team' : 'Waiting for you'} actions={tasks.length > 0 && <span className="text-sm text-ys-text-2">{tasks.length} open</span>}>
            {tasks.length === 0 ? (
              <p className="text-sm text-ys-text-2">Nothing waiting for you. When a step before yours is done, it shows up here and in the bell.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {tasks.slice(0, 6).map((t, i) => {
                  const m = MODULES.get(t.module);
                  return (
                    <li key={i}>
                      <Row href={`#${t.link}`} icon={m?.icon ?? Package} tone="red" title={t.label} detail={isOwner ? roleNames(db, t.roles) : (m?.label ?? '')} meta={isOwner ? m?.label : undefined} />
                    </li>
                  );
                })}
              </ul>
            )}
            {tasks.length > 6 && <p className="mt-2 px-3 text-sm text-ys-text-2">and {tasks.length - 6} more; the red counts in the menu show where.</p>}
          </Block>

          <Block title="Recent activity" actions={<a href="#/audit" className="text-sm font-medium text-ys-accent-text hover:underline">View all</a>}>
            {recent.length === 0 ? (
              <p className="text-sm text-ys-text-2">No activity yet.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {recent.map((a) => {
                  const [verb, icon, tone] = ACTION_LOOK[a.action] ?? ['Changed', PenLine, 'purple'];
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

        <section className="flex flex-col gap-6">
          <Block title="Pipeline">
            <section className="flex flex-col gap-2">
              <Progress label="Open POs received" done={sum(poLines.map((r) => r.received))} total={sum(poLines.map((r) => r.ordered))} tone="info" href="#/reports/open-pos" />
              <Progress label="Open SOs dispatched" done={sum(soLines.map((r) => r.dispatchedKg))} total={sum(soLines.map((r) => r.orderedKg))} tone="success" href="#/reports/open-sos" />
              <Progress label="Stock on QC hold" done={k.holdKg} total={k.stockKg + k.holdKg} tone="warning" href="#/inventory" />
              <Progress label="Receivable overdue" done={k.overdueReceivable} total={k.receivable} tone="error" href="#/reports/ageing" />
            </section>
            <ul className="mt-4 flex flex-col border-t border-ys-border pt-2">
              {([
                ['POs awaiting approval', k.posAwaitingApproval, '#/purchase'],
                ['GRNs pending QC / to post', `${k.grnsPendingQc} / ${k.grnsToPost}`, '#/grn'],
                ['SOs awaiting approval', k.sosAwaitingApproval, '#/sales'],
                ['Draft dispatches', k.draftDispatches, '#/dispatch'],
              ] as const).map(([label, value, href]) => (
                <li key={label}>
                  <a href={href} className="-mx-2 flex items-center justify-between rounded-ys-el p-2 text-sm transition-colors hover:bg-ys-hover">
                    <span className="text-ys-text-2">{label}</span>
                    <span className="font-medium text-ys-text">{value}</span>
                  </a>
                </li>
              ))}
            </ul>
          </Block>

          <Block title="Top items by stock value">
            {topItems.length === 0 ? (
              <p className="text-sm text-ys-text-2">No stock yet.</p>
            ) : (
              <ul className="flex flex-col">
                {topItems.map(([item, v]) => (
                  <li key={item} className="flex items-center justify-between gap-4 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-ys-text">{item}</span>
                      <span className="block text-xs text-ys-text-2">{kg(v.kg)}</span>
                    </span>
                    <span className="text-sm font-medium text-ys-text">{inr(v.value)}</span>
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
          rows={overdue.map((i) => ({ key: i.id, cells: [<a href={`#/invoices/${i.id}`} className="font-medium text-ys-accent-text hover:underline">{i.number}</a>, party(i.partyId), i.dueDate, inr(invoiceOutstanding(db, i))] }))}
        />
      </Block>
    </Page>
  );
}
