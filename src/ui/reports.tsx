import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { List } from '@astryxdesign/core/List';
import { Item } from '@astryxdesign/core/Item';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { CodeBlock } from '@astryxdesign/core/CodeBlock';
import { useDb } from '../domain/store';
import { decideHold } from '../domain/services/inventory';
import { AGE_BUCKETS, ageing, availabilityByGrade, marginLines, openPoLines, openSoLines, stockOnHand, traceLot } from '../domain/services/reports';
import { roleLabel } from '../domain/permissions';
import { findCode } from '../domain/codes';
import { Block, DataTable, Facts, OnCard, Page, StatusLabel, inr, kg, useAction, useCan, useReasonDialog } from './shared';
import { ACTION_HELP } from './help';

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
          return { key: e.id, cells: [when(e.at), <Link href={`#/reports/trace/${lot.id}`}>{lot.code}</Link>, e.bucket, findCode(db, 'movements', e.movement)?.name ?? e.movement, e.sourceNo, e.inKg ? kg(e.inKg) : '', e.outKg ? kg(e.outKg) : ''] };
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
      <OnCard padding="p-2">
        <List hasDividers>
          {REPORTS.map(([href, label, description]) => <Item key={href} label={label} description={description} href={href} />)}
        </List>
      </OnCard>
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
              rows={t.ledger.map((e) => ({ key: e.id, cells: [when(e.at), e.bucket, findCode(db, 'movements', e.movement)?.name ?? e.movement, e.sourceNo, e.inKg ? kg(e.inKg) : '', e.outKg ? kg(e.outKg) : ''] }))}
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
            when(a.at), roleLabel(db, a.role), a.entity, a.action, a.reason ?? '',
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

