import { defineComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDb } from '../domain/store';
import { decideHold } from '../domain/services/inventory';
import { AGE_BUCKETS, ageing, availabilityByGrade, marginLines, openPoLines, openSoLines, stockOnHand, traceLot } from '../domain/services/reports';
import { actorText } from '../domain/permissions';
import { findCode } from '../domain/codes';
import { Button, Block, DataTable, Facts, OnCard, Page, StatusLabel, inr, kg, useAction, useCan, useReasonDialog, ItemList, ItemRow, SelectField } from './shared';
import { ACTION_HELP } from './help';

export const InventoryPage = defineComponent(() => {
  const { run, alert } = useAction();
  const dialog = useReasonDialog();
  return () => {
    const db = useDb();
    const canQc = useCan('qc.record');
    const rows = stockOnHand(db);
    const decide = (lotId: string, code: string, max: number, decision: 'release' | 'reject') =>
      dialog.ask(`${decision === 'release' ? 'Release' : 'Reject'} held stock in ${code}`, (reason, qty) => run((d, role) => decideHold(d, role, lotId, qty, decision, reason)), max);
    return (
      <Page title="Inventory" actions={<Button label="Stock movement ledger" tooltip={ACTION_HELP['Stock movement ledger']} route="/inventory/ledger" />}>
        {alert()}
        {dialog.element()}
        <Block title="Available to promise by grade">
          <DataTable
            columns={['Item', 'Grade', 'Saleable on hand', 'Reserved', 'ATP', 'On hold']}
            empty="No stock"
            rows={availabilityByGrade(db).map((r) => ({
              key: r.item + r.grade,
              cells: [r.item, r.grade, kg(r.available), kg(r.reserved), <span class="font-semibold">{kg(r.atp)}</span>, kg(r.hold)],
            }))}
          />
        </Block>
        <Block title="Lots">
          <DataTable
            columns={['Lot', 'Item / grade', 'Supplier (lot)', 'Received', 'Age', 'Saleable', 'Reserved', 'ATP', 'Hold', 'Landed ₹/kg', 'Value', '']}
            dateColumn="Received"
            empty="No stock"
            rows={rows.map((r) => ({
              key: r.lot.id,
              cells: [
                <a class="text-ink-blue-link hover:underline" href={`#/reports/trace/${r.lot.id}`}>
                  {r.lot.code}
                </a>,
                `${r.item} / ${r.grade}`,
                `${r.supplier} (${r.lot.supplierLot || '—'})`,
                r.lot.receivedDate,
                `${r.ageDays} d`,
                kg(r.available),
                kg(r.reserved),
                kg(r.atp),
                kg(r.hold),
                inr(r.lot.costPerKg),
                inr(r.value),
                canQc && r.hold > 0 ? (
                  <div class="flex items-center gap-2">
                    <Button label="Release" tooltip={ACTION_HELP['Release']} onClick={() => decide(r.lot.id, r.lot.code, r.hold, 'release')} />
                    <Button label="Reject" tooltip={ACTION_HELP['Reject hold']} onClick={() => decide(r.lot.id, r.lot.code, r.hold, 'reject')} variant="ghost" theme="red" />
                  </div>
                ) : null,
              ],
            }))}
          />
        </Block>
      </Page>
    );
  };
});

const when = (at: string) => at.slice(0, 16).replace('T', ' ');

export const LedgerPage = defineComponent(() => () => {
  const db = useDb();
  return (
    <Page title="Stock movement ledger" subtitle="Append-only. The balances on the Inventory page are worked out from these entries.">
      <DataTable
        columns={['When', 'Lot', 'Bucket', 'Movement', 'Source', 'In', 'Out']}
        dateColumn="When"
        rows={db.ledger.map((e) => {
          const lot = db.lots.find((l) => l.id === e.lotId)!;
          return {
            key: e.id,
            cells: [
              when(e.at),
              <a class="text-ink-blue-link hover:underline" href={`#/reports/trace/${lot.id}`}>
                {lot.code}
              </a>,
              e.bucket,
              findCode(db, 'movements', e.movement)?.name ?? e.movement,
              e.sourceNo,
              e.inKg ? kg(e.inKg) : '',
              e.outKg ? kg(e.outKg) : '',
            ],
          };
        })}
      />
    </Page>
  );
});

const REPORTS: [string, string, string][] = [
  ['/inventory', 'Stock on hand & availability', 'By lot and by grade, with reservations and QC hold'],
  ['/inventory/ledger', 'Stock movement ledger', 'Every stock in and out, with its source document'],
  ['/reports/open-pos', 'Open purchase orders', 'Ordered, received and balance by line'],
  ['/reports/open-sos', 'Open sales orders', 'Ordered, reserved, dispatched and balance by line'],
  ['/reports/ageing', 'Receivables & payables ageing', 'Outstanding by days past due'],
  ['/reports/trace', 'Lot traceability', 'Supplier → GRN → lot → dispatch → customer'],
  ['/reports/ledger', 'Party ledger', 'One supplier or customer: invoices, returns, payments and balance'],
  ['/reports/margin', 'Sales margin', 'Revenue against lot landed cost, less returns'],
];

export const ReportsIndex = defineComponent(() => () => (
  <Page title="Reports" width={640}>
    <OnCard padding="px-3 py-1">
      <ItemList>
        {REPORTS.map(([route, label, description]) => (
          <ItemRow key={route} label={label} description={description} route={route} />
        ))}
      </ItemList>
    </OnCard>
  </Page>
));

export const OpenPosReport = defineComponent(() => () => {
  const db = useDb();
  return (
    <Page title="Open purchase orders">
      <DataTable
        columns={['PO', 'Supplier', 'Expected', 'Item / grade', 'Ordered', 'Received', 'Balance', 'Status']}
        dateColumn="Expected"
        empty="No open purchase orders"
        rows={openPoLines(db).map((r, i) => ({
          key: String(i),
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/purchase/${r.po.id}`}>
              {r.po.number}
            </a>,
            r.supplier,
            r.po.expectedDate,
            `${r.item} / ${r.grade}`,
            kg(r.ordered),
            kg(r.received),
            kg(r.balance),
            <StatusLabel status={r.status} />,
          ],
        }))}
      />
    </Page>
  );
});

export const OpenSosReport = defineComponent(() => () => {
  const db = useDb();
  return (
    <Page title="Open sales orders">
      <DataTable
        columns={['SO', 'Customer', 'Requested', 'Item / grade', 'Ordered', 'Reserved', 'Dispatched', 'Balance', 'Status']}
        dateColumn="Requested"
        empty="No open sales orders"
        rows={openSoLines(db).map((r, i) => ({
          key: String(i),
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/sales/${r.so.id}`}>
              {r.so.number}
            </a>,
            r.customer,
            r.so.requestedDate,
            `${r.item} / ${r.grade}`,
            kg(r.orderedKg),
            kg(r.reservedKg),
            kg(r.dispatchedKg),
            kg(r.balance),
            <StatusLabel status={r.status} />,
          ],
        }))}
      />
    </Page>
  );
});

const AgeingTable = defineComponent((props: { kind: 'sales' | 'purchase' }) => () => {
  const { kind } = props;
  const db = useDb();
  return (
    <DataTable
      columns={[kind === 'sales' ? 'Customer' : 'Supplier', ...AGE_BUCKETS.map((b) => (b === 'Not due' ? b : `${b} days`)), 'Total']}
      empty="Nothing outstanding"
      rows={ageing(db, kind).map((r) => ({ key: r.party, cells: [r.party, ...r.buckets.map((b) => (b ? inr(b) : '')), <span class="font-semibold">{inr(r.total)}</span>] }))}
    />
  );
});

export const AgeingReport = defineComponent(() => () => (
  <Page title="Ageing" subtitle="Outstanding amounts by days past their due date.">
    <Block title="Receivables">
      <AgeingTable kind="sales" />
    </Block>
    <Block title="Payables">
      <AgeingTable kind="purchase" />
    </Block>
  </Page>
));

export const TraceReport = defineComponent(() => {
  const router = useRouter();
  return () => {
    const { lotId } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const t = lotId && db.lots.some((l) => l.id === lotId) ? traceLot(db, lotId) : undefined;
    return (
      <Page title="Lot traceability" subtitle="Follow a lot from supplier to customer.">
        <SelectField label="Lot" hasSearch width={320} value={lotId} onChange={(v) => v && router.push(`/reports/trace/${v}`)} options={db.lots.map((l) => ({ value: l.id, label: l.code }))} />
        {t && (
          <>
            <Facts
              items={[
                ['Supplier', `${t.supplier} (lot ${t.lot.supplierLot || '—'})`],
                [
                  'PO',
                  <a class="text-ink-blue-link hover:underline" href={`#/purchase/${t.po.id}`}>
                    {t.po.number}
                  </a>,
                ],
                [
                  'GRN',
                  <a class="text-ink-blue-link hover:underline" href={`#/grn/${t.grn.id}`}>
                    {t.grn.number}
                  </a>,
                ],
                ['Received', t.grn.receivedAt.slice(0, 10)],
                ['Item / grade', `${t.item} / ${t.grade}`],
                ['Landed cost', `${inr(t.lot.costPerKg)}/kg`],
                ['Net / accepted / rejected / held', `${kg(t.grnLine.netKg)} / ${kg(t.grnLine.qc?.acceptedKg ?? 0)} / ${kg(t.grnLine.qc?.rejectedKg ?? 0)} / ${kg(t.grnLine.qc?.heldKg ?? 0)}`],
                [
                  'QC results',
                  Object.entries(t.lot.qcResults)
                    .map(([k, v]) => `${k} ${v}`)
                    .join(', ') || '—',
                ],
              ]}
            />
            <Block title="Dispatched to">
              <DataTable
                columns={['Customer', 'Dispatch', 'Date', 'kg', 'SO', 'Invoice']}
                dateColumn="Date"
                empty="Not dispatched yet"
                rows={t.dispatches.map((d) => ({
                  key: d.dispatch.id,
                  cells: [
                    d.customer,
                    <a class="text-ink-blue-link hover:underline" href={`#/dispatch/${d.dispatch.id}`}>
                      {d.dispatch.number}
                    </a>,
                    d.dispatch.date,
                    kg(d.kg),
                    <a class="text-ink-blue-link hover:underline" href={`#/sales/${d.so.id}`}>
                      {d.so.number}
                    </a>,
                    d.invoice ? (
                      <a class="text-ink-blue-link hover:underline" href={`#/invoices/${d.invoice.id}`}>
                        {d.invoice.number}
                      </a>
                    ) : (
                      '—'
                    ),
                  ],
                }))}
              />
            </Block>
            <Block title="Movements">
              <DataTable
                columns={['When', 'Bucket', 'Movement', 'Source', 'In', 'Out']}
                dateColumn="When"
                rows={t.ledger.map((e) => ({
                  key: e.id,
                  cells: [when(e.at), e.bucket, findCode(db, 'movements', e.movement)?.name ?? e.movement, e.sourceNo, e.inKg ? kg(e.inKg) : '', e.outKg ? kg(e.outKg) : ''],
                }))}
              />
            </Block>
          </>
        )}
      </Page>
    );
  };
});

export const MarginReport = defineComponent(() => () => {
  const db = useDb();
  return (
    <Page title="Sales margin" subtitle="Cost basis: lot landed cost (PO net rate + freight spread by kg at GRN). Taxes excluded.">
      <DataTable
        columns={['Invoice', 'Date', 'Customer', 'Item / grade', 'kg', 'Revenue', 'Cost', 'Margin', 'Margin %']}
        dateColumn="Date"
        empty="No sales invoices yet"
        rows={marginLines(db).map((r, i) => ({
          key: String(i),
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/invoices/${r.inv.id}`}>
              {r.inv.number}
            </a>,
            r.inv.date,
            r.customer,
            `${r.line.itemName} / ${r.line.gradeName}`,
            kg(r.line.kg),
            inr(r.revenue),
            inr(r.cost),
            inr(r.margin),
            `${r.marginPct}%`,
          ],
        }))}
      />
    </Page>
  );
});

export const AuditPage = defineComponent(() => () => {
  const db = useDb();
  return (
    <Page title="Audit log" subtitle="Who did what, with before/after values.">
      <DataTable
        columns={['When', 'Who', 'Entity', 'Action', 'Reason', 'Details']}
        rows={[...db.audit].reverse().map((a) => ({
          key: a.id,
          cells: [
            when(a.at),
            actorText(db, { role: a.role, employeeId: a.by }),
            a.entity,
            a.action,
            a.reason ?? '',
            a.before !== undefined || a.after !== undefined ? (
              <details>
                <summary class="cursor-pointer py-0.5">Before / after</summary>
                <pre class="mt-1 max-w-xl overflow-x-auto rounded-4 bg-surface-gray-3 p-2 text-xs">{JSON.stringify({ before: a.before, after: a.after }, null, 2)}</pre>
              </details>
            ) : null,
          ],
        }))}
      />
    </Page>
  );
});
