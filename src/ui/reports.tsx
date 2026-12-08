import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { List } from '@astryxdesign/core/List';
import { Item } from '@astryxdesign/core/Item';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { useDb } from '../domain/store';
import { decideHold } from '../domain/services/inventory';
import { AGE_BUCKETS, ageing, availabilityByGrade, dashboard, marginLines, openPoLines, openSoLines, stockOnHand, traceLot } from '../domain/services/reports';
import { invoiceOutstanding, invoiceStatus } from '../domain/services/finance';
import { ROLE_LABELS } from '../domain/permissions';
import { Block, DataTable, Facts, Page, StatusLabel, inr, kg, useAction, useCan, usePartyName, useReasonDialog } from './shared';
import { ACTION_HELP, STAT_HELP } from './help';
import { InfoTip } from '@astryxdesign/core/InfoTip';

function Stat({ label, value, href, note }: { label: string; value: string; href: string; note?: string }) {
  return (
    <Card>
      <VStack gap={1}>
        <HStack gap={1} vAlign="center">
          <Text color="secondary">{label}</Text>
          {STAT_HELP[label] && <InfoTip content={STAT_HELP[label]} label={`About ${label}`} size="xsm" />}
        </HStack>
        <Link href={href} color="primary" weight="semibold" size="2xl">{value}</Link>
        {note && <Text color="secondary">{note}</Text>}
      </VStack>
    </Card>
  );
}

export function Dashboard() {
  const db = useDb();
  const k = dashboard(db);
  const party = usePartyName();
  const overdue = db.invoices.filter((i) => invoiceStatus(db, i) === 'Overdue');
  return (
    <Page title="Dashboard" subtitle={`${db.company.name} · ${db.company.warehouse}`}>
      <Block title="Needs action">
        <Grid columns={{ minWidth: 200 }} gap={3}>
          <Stat label="POs awaiting approval" value={String(k.posAwaitingApproval)} href="#/purchase" />
          <Stat label="GRNs pending QC / to post" value={`${k.grnsPendingQc} / ${k.grnsToPost}`} href="#/grn" />
          <Stat label="SOs awaiting approval" value={String(k.sosAwaitingApproval)} href="#/sales" />
          <Stat label="Draft dispatches" value={String(k.draftDispatches)} href="#/dispatch" />
        </Grid>
      </Block>
      <Block title="Stock and orders">
        <Grid columns={{ minWidth: 200 }} gap={3}>
          <Stat label="Saleable stock" value={kg(k.stockKg)} href="#/inventory" note={`${kg(k.holdKg)} on QC hold`} />
          <Stat label="Stock value (landed)" value={inr(k.stockValue)} href="#/inventory" />
          <Stat label="Open POs" value={String(k.openPos)} href="#/reports/open-pos" />
          <Stat label="Open SOs" value={String(k.openSos)} href="#/reports/open-sos" />
        </Grid>
      </Block>
      <Block title="Money">
        <Grid columns={{ minWidth: 200 }} gap={3}>
          <Stat label="Receivable" value={inr(k.receivable)} href="#/reports/ageing" note={`${inr(k.overdueReceivable)} overdue`} />
          <Stat label="Payable" value={inr(k.payable)} href="#/reports/ageing" />
          <Stat label="Invoiced revenue" value={inr(k.revenue)} href="#/reports/margin" />
          <Stat label="Gross margin" value={inr(k.grossMargin)} href="#/reports/margin" />
        </Grid>
      </Block>
      <Block title="Overdue invoices">
        <DataTable
          columns={['Invoice', 'Party', 'Due', 'Outstanding']}
          empty="Nothing overdue"
          rows={overdue.map((i) => ({ key: i.id, cells: [<Link href={`#/invoices/${i.id}`}>{i.number}</Link>, party(i.partyId), i.dueDate, inr(invoiceOutstanding(db, i))] }))}
        />
      </Block>
    </Page>
  );
}

export function InventoryPage() {
  const db = useDb();
  const canQc = useCan('qc.record');
  const { run, alert } = useAction();
  const dialog = useReasonDialog();
  const rows = stockOnHand(db);
  const decide = (lotId: string, code: string, max: number, decision: 'release' | 'reject') =>
    dialog.ask(`${decision === 'release' ? 'Release' : 'Reject'} held stock in ${code}`, (reason, qty) => run((d, role) => decideHold(d, role, lotId, qty, decision, reason)), max);
  return (
    <Page title="Inventory" actions={<Button label="Stock movement ledger" tooltip={ACTION_HELP['Stock movement ledger']} href="#/inventory/ledger" />}>
      {alert}
      {dialog.element}
      <Block title="Available to promise by grade">
        <DataTable
          columns={['Item', 'Grade', 'Saleable on hand', 'Reserved', 'ATP', 'On hold']}
          empty="No stock"
          rows={availabilityByGrade(db).map((r) => ({ key: r.item + r.grade, cells: [r.item, r.grade, kg(r.available), kg(r.reserved), <Text weight="semibold">{kg(r.atp)}</Text>, kg(r.hold)] }))}
        />
      </Block>
      <Block title="Lots">
        <DataTable
          columns={['Lot', 'Item / grade', 'Supplier (lot)', 'Received', 'Age', 'Saleable', 'Reserved', 'ATP', 'Hold', 'Landed ₹/kg', 'Value', '']}
          empty="No stock"
          rows={rows.map((r) => ({
            key: r.lot.id,
            cells: [
              <Link href={`#/reports/trace/${r.lot.id}`}>{r.lot.code}</Link>,
              `${r.item} / ${r.grade}`,
              `${r.supplier} (${r.lot.supplierLot || '—'})`,
              r.lot.receivedDate, `${r.ageDays} d`, kg(r.available), kg(r.reserved), kg(r.atp), kg(r.hold), inr(r.lot.costPerKg), inr(r.value),
              canQc && r.hold > 0 ? (
                <HStack gap={1}>
                  <Button label="Release" tooltip={ACTION_HELP['Release']} size="sm" onClick={() => decide(r.lot.id, r.lot.code, r.hold, 'release')} />
                  <Button label="Reject" tooltip={ACTION_HELP['Reject hold']} size="sm" variant="ghost" onClick={() => decide(r.lot.id, r.lot.code, r.hold, 'reject')} />
                </HStack>
              ) : null,
            ],
          }))}
        />
      </Block>
    </Page>
  );
}

const when = (at: string) => at.slice(0, 16).replace('T', ' ');

export function LedgerPage() {
  const db = useDb();
  return (
    <Page title="Stock movement ledger" subtitle="Append-only. The balances on the Inventory page are worked out from these entries.">
      <DataTable
        columns={['When', 'Lot', 'Bucket', 'Movement', 'Source', 'In', 'Out']}
        rows={[...db.ledger].reverse().map((e) => {
          const lot = db.lots.find((l) => l.id === e.lotId)!;
          return { key: e.id, cells: [when(e.at), <Link href={`#/reports/trace/${lot.id}`}>{lot.code}</Link>, e.bucket, e.movement, e.sourceNo, e.inKg ? kg(e.inKg) : '', e.outKg ? kg(e.outKg) : ''] };
        })}
      />
    </Page>
  );
}

const REPORTS: [string, string, string][] = [
  ['#/inventory', 'Stock on hand & availability', 'By lot and by grade, with reservations and QC hold'],
  ['#/inventory/ledger', 'Stock movement ledger', 'Every stock in and out, with its source document'],
  ['#/reports/open-pos', 'Open purchase orders', 'Ordered, received and balance by line'],
  ['#/reports/open-sos', 'Open sales orders', 'Ordered, reserved, dispatched and balance by line'],
  ['#/reports/ageing', 'Receivables & payables ageing', 'Outstanding by days past due'],
  ['#/reports/trace', 'Lot traceability', 'Supplier → GRN → lot → dispatch → customer'],
  ['#/reports/margin', 'Sales margin', 'Revenue against lot landed cost'],
];

export function ReportsIndex() {
  return (
    <Page title="Reports" width={640}>
      <List hasDividers>
        {REPORTS.map(([href, label, description]) => <Item key={href} label={label} description={description} href={href} />)}
      </List>
    </Page>
  );
}

export function OpenPosReport() {
  const db = useDb();
  return (
    <Page title="Open purchase orders">
      <DataTable
        columns={['PO', 'Supplier', 'Expected', 'Item / grade', 'Ordered', 'Received', 'Balance', 'Status']}
        empty="No open purchase orders"
        rows={openPoLines(db).map((r, i) => ({ key: String(i), cells: [<Link href={`#/purchase/${r.po.id}`}>{r.po.number}</Link>, r.supplier, r.po.expectedDate, `${r.item} / ${r.grade}`, kg(r.ordered), kg(r.received), kg(r.balance), <StatusLabel status={r.status} />] }))}
      />
    </Page>
  );
}

export function OpenSosReport() {
  const db = useDb();
  return (
    <Page title="Open sales orders">
      <DataTable
        columns={['SO', 'Customer', 'Requested', 'Item / grade', 'Ordered', 'Reserved', 'Dispatched', 'Balance', 'Status']}
        empty="No open sales orders"
        rows={openSoLines(db).map((r, i) => ({ key: String(i), cells: [<Link href={`#/sales/${r.so.id}`}>{r.so.number}</Link>, r.customer, r.so.requestedDate, `${r.item} / ${r.grade}`, kg(r.orderedKg), kg(r.reservedKg), kg(r.dispatchedKg), kg(r.balance), <StatusLabel status={r.status} />] }))}
      />
    </Page>
  );
}

function AgeingTable({ kind }: { kind: 'sales' | 'purchase' }) {
  const db = useDb();
  return (
    <DataTable
      columns={[kind === 'sales' ? 'Customer' : 'Supplier', ...AGE_BUCKETS.map((b) => (b === 'Not due' ? b : `${b} days`)), 'Total']}
      empty="Nothing outstanding"
      rows={ageing(db, kind).map((r) => ({ key: r.party, cells: [r.party, ...r.buckets.map((b) => (b ? inr(b) : '')), <Text weight="semibold">{inr(r.total)}</Text>] }))}
    />
  );
}

export function AgeingReport() {
  return (
    <Page title="Ageing" subtitle="Outstanding amounts by days past their due date.">
      <Block title="Receivables"><AgeingTable kind="sales" /></Block>
      <Block title="Payables"><AgeingTable kind="purchase" /></Block>
    </Page>
  );
}

export function TraceReport() {
  const { lotId } = useParams();
  const db = useDb();
  const nav = useNavigate();
  const t = lotId && db.lots.some((l) => l.id === lotId) ? traceLot(db, lotId) : undefined;
  return (
    <Page title="Lot traceability" subtitle="Follow a lot from supplier to customer.">
      <Selector label="Lot" hasSearch width={320} value={lotId} onChange={(v) => v && nav(`/reports/trace/${v}`)} options={db.lots.map((l) => ({ value: l.id, label: l.code }))} />
      {t && (
        <>
          <Facts
            items={[
              ['Supplier', `${t.supplier} (lot ${t.lot.supplierLot || '—'})`],
              ['PO', <Link href={`#/purchase/${t.po.id}`}>{t.po.number}</Link>],
              ['GRN', <Link href={`#/grn/${t.grn.id}`}>{t.grn.number}</Link>],
              ['Received', t.grn.receivedAt.slice(0, 10)],
              ['Item / grade', `${t.item} / ${t.grade}`],
              ['Landed cost', `${inr(t.lot.costPerKg)}/kg`],
              ['Net / accepted / rejected / held', `${kg(t.grnLine.netKg)} / ${kg(t.grnLine.qc?.acceptedKg ?? 0)} / ${kg(t.grnLine.qc?.rejectedKg ?? 0)} / ${kg(t.grnLine.qc?.heldKg ?? 0)}`],
              ['QC results', Object.entries(t.lot.qcResults).map(([k, v]) => `${k} ${v}`).join(', ') || '—'],
            ]}
          />
          <Block title="Dispatched to">
            <DataTable
              columns={['Customer', 'Dispatch', 'Date', 'kg', 'SO', 'Invoice']}
              empty="Not dispatched yet"
              rows={t.dispatches.map((d) => ({
                key: d.dispatch.id,
                cells: [d.customer, <Link href={`#/dispatch/${d.dispatch.id}`}>{d.dispatch.number}</Link>, d.dispatch.date, kg(d.kg), <Link href={`#/sales/${d.so.id}`}>{d.so.number}</Link>, d.invoice ? <Link href={`#/invoices/${d.invoice.id}`}>{d.invoice.number}</Link> : '—'],
              }))}
            />
          </Block>
          <Block title="Movements">
            <DataTable
              columns={['When', 'Bucket', 'Movement', 'Source', 'In', 'Out']}
              rows={t.ledger.map((e) => ({ key: e.id, cells: [when(e.at), e.bucket, e.movement, e.sourceNo, e.inKg ? kg(e.inKg) : '', e.outKg ? kg(e.outKg) : ''] }))}
            />
          </Block>
        </>
      )}
    </Page>
  );
}

export function MarginReport() {
  const db = useDb();
  return (
    <Page title="Sales margin" subtitle="Cost basis: lot landed cost (PO net rate + freight spread by kg at GRN). Taxes excluded.">
      <DataTable
        columns={['Invoice', 'Customer', 'Item / grade', 'kg', 'Revenue', 'Cost', 'Margin', 'Margin %']}
        empty="No sales invoices yet"
        rows={marginLines(db).map((r, i) => ({
          key: String(i),
          cells: [<Link href={`#/invoices/${r.inv.id}`}>{r.inv.number}</Link>, r.customer, `${r.line.itemName} / ${r.line.gradeName}`, kg(r.line.kg), inr(r.revenue), inr(r.cost), inr(r.margin), `${r.marginPct}%`],
        }))}
      />
    </Page>
  );
}

export function AuditPage() {
  const db = useDb();
  return (
    <Page title="Audit log" subtitle="Who did what, with before/after values.">
      <DataTable
        columns={['When', 'Role', 'Entity', 'Action', 'Reason', 'Details']}
        rows={[...db.audit].reverse().map((a) => ({
          key: a.id,
          cells: [
            when(a.at), ROLE_LABELS[a.role], a.entity, a.action, a.reason ?? '',
            a.before !== undefined || a.after !== undefined ? (
              <Collapsible trigger="Before / after">
                <CodeBlock code={JSON.stringify({ before: a.before, after: a.after }, null, 2)} language="json" />
              </Collapsible>
            ) : null,
          ],
        }))}
      />
    </Page>
  );
}

