import { defineComponent, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Alert } from 'frappe-ui';
import { useDb } from '../domain/store';
import type { TradeTerms } from '../domain/types';
import { docTaxable, today, type LineInput } from '../domain/core';
import { lotAtp } from '../domain/services/inventory';
import { approveSo, cancelOrCloseSo, customerExposure, defaultSoTerms, rejectSo, reserveManual, reserveSoFifo, reviseSo, saveSo, soDisplayStatus, soLineStats, submitSo } from '../domain/services/sales';
import { createDispatch, postDispatch, setDispatchStatus } from '../domain/services/dispatch';
import { createSalesInvoice } from '../domain/services/finance';
import {
  Button, Block,
  CreateMenu,
  DataTable,
  DateField,
  Facts,
  LineEditor,
  Page,
  PartySelect,
  StatusLabel,
  blankLine,
  inr,
  kg,
  termsFacts,
  TradeTermsFields,
  useAction,
  useCan,
  useItemGrade,
  usePartyName,
  useReasonDialog,
  TextField,
  SelectField,
  NumberField,
  EmptyState,
} from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';
import { DocConnections } from './connections';

const entered = (l: { qty: number; unit: string; bagKg?: number }) => `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''}`;

export const SoList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Sales Orders" actions={useCan('so.create') && <Button label="New sales order" tooltip={ACTION_HELP['New sales order']} variant="solid" route="/sales/new" />}>
      <DataTable
        columns={['SO', 'Customer', 'Order date', 'Requested', 'Value (taxable)', 'Status']}
        hasSearch
        empty="No sales orders yet"
        emptyHint="Create one with New sales order; it starts as a draft."
        rows={[...db.sos].reverse().map((so) => ({
          key: so.id,
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/sales/${so.id}`}>
              {so.number}
            </a>,
            party(so.customerId),
            so.orderDate,
            so.requestedDate,
            inr(docTaxable(so.lines)),
            <StatusLabel status={soDisplayStatus(db, so)} />,
          ],
        }))}
      />
    </Page>
  );
});

export const SoForm = defineComponent(() => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const so = id ? db.sos.find((s) => s.id === id) : undefined;
  const router = useRouter();
  const { run, alert } = useAction();
  const customerId = shallowRef(so?.customerId ?? '');
  const orderDate = shallowRef(so?.orderDate ?? today());
  const requestedDate = shallowRef(so?.requestedDate ?? today());
  const remarks = shallowRef(so?.remarks ?? '');
  const lines = shallowRef<LineInput[]>(so?.lines.map((l) => ({ ...l })) ?? [blankLine()]);
  const terms = shallowRef<TradeTerms>(so?.terms ?? defaultSoTerms(db, '', today()));
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const so = id ? db.sos.find((s) => s.id === id) : undefined;
    const customer = db.parties.find((p) => p.id === customerId.value);
    // Picking a customer fills ship-to, named place and payment terms, but never overwrites what was typed.
    const pickCustomer = (cid: string) => {
      customerId.value = cid;
      const d = defaultSoTerms(db, cid, orderDate.value);
      terms.value = { ...terms.value, shipTo: terms.value.shipTo || d.shipTo, fob: terms.value.fob || d.fob, terms: terms.value.terms || d.terms };
    };
    const save = () => {
      const saved = run((d, role) =>
        saveSo(d, role, { customerId: customerId.value, orderDate: orderDate.value, requestedDate: requestedDate.value, remarks: remarks.value, lines: lines.value, terms: terms.value }, id),
      );
      if (saved) router.push(`/sales/${saved.id}`);
    };
    return (
      <Page
        title={so ? `Edit ${so.number}` : 'New sales order'}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} variant="ghost" />
            <Button label="Save draft" tooltip={ACTION_HELP['Save draft']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Block title="Customer">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <PartySelect kind="customer" value={customerId.value} onChange={pickCustomer} />
            <TextField label="Remarks" isOptional value={remarks.value} onChange={(v) => (remarks.value = v)} />
          </div>
          {customer && (
            <>
              <Facts
                items={[
                  ['GSTIN', customer.gstin || '—'],
                  ['Address', [customer.address, customer.city, customer.state, customer.pincode].filter(Boolean).join(', ')],
                  ['Contact', [customer.contactName, customer.phone, customer.email].filter(Boolean).join(' · ') || '—'],
                  ['Credit terms', `${customer.termsDays} days`],
                ]}
              />
              <span class="text-ink-gray-6">
                Credit limit {inr(customer.creditLimit)} · current exposure {inr(customerExposure(db, customer.id, id))}
              </span>
            </>
          )}
        </Block>
        <TradeTermsFields
          value={terms.value}
          onChange={(v) => (terms.value = v)}
          dates={
            <>
              <DateField label="Order date" value={orderDate.value} onChange={(v) => (orderDate.value = v)} />
              <DateField label="Requested delivery" labelTooltip={FIELD_HELP['Requested delivery']} value={requestedDate.value} onChange={(v) => (requestedDate.value = v)} />
            </>
          }
        />
        <Block
          title="Lines"
          actions={
            <a class="text-ink-blue-link hover:underline" href="#/inventory">
              Check availability
            </a>
          }>
          <LineEditor lines={lines.value} onChange={(v) => (lines.value = v)} priceKind="selling" partyId={customerId.value} />
        </Block>
      </Page>
    );
  };
});

const ManualReserve = defineComponent((props: { soId: string }) => {
  const db = useDb();
  const so = db.sos.find((s) => s.id === props.soId)!;
  const { run, alert } = useAction();
  const soLineId = shallowRef(so.lines[0]?.id ?? '');
  const lotId = shallowRef('');
  const qty = shallowRef(0);
  const reason = shallowRef('');
  return () => {
    const { soId } = props;
    const db = useDb();
    const ig = useItemGrade();
    const so = db.sos.find((s) => s.id === soId)!;
    const line = so.lines.find((l) => l.id === soLineId.value);
    const lots = db.lots.filter((l) => line && l.itemId === line.itemId && l.gradeId === line.gradeId && lotAtp(db, l.id) > 0);
    return (
      <section class="rounded-6 border border-outline-gray-2 bg-surface-base p-5">
        <div class="flex flex-col gap-4">
          <h3 class="text-base font-semibold text-ink-gray-9">Manual batch selection</h3>
          {alert()}
          <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <SelectField
              label="SO line"
              value={soLineId.value || undefined}
              onChange={(v) => {
                soLineId.value = v ?? '';
                lotId.value = '';
              }}
              options={so.lines.map((l) => ({ value: l.id, label: ig(l.itemId, l.gradeId), description: `${kg(soLineStats(db, l).toReserveKg)} to reserve` }))}
            />
            <SelectField
              label="Lot"
              value={lotId.value || undefined}
              onChange={(v) => (lotId.value = v ?? '')}
              placeholder={lots.length ? undefined : 'No lot with stock to promise'}
              options={lots.map((l) => ({ value: l.id, label: l.code, description: `Received ${l.receivedDate} · ATP ${kg(lotAtp(db, l.id))}` }))}
            />
            <NumberField label="Quantity" labelTooltip={FIELD_HELP['Quantity']} units="kg" min={0} step={0.001} value={qty.value} onChange={(v) => (qty.value = v)} />
            <TextField label="Reason" description="Required when picking a batch by hand" value={reason.value} onChange={(v) => (reason.value = v)} />
          </div>
          <div class="flex items-center justify-end">
            <Button label="Reserve" tooltip={ACTION_HELP['Reserve']} onClick={() => run((d, r) => reserveManual(d, r, soId, soLineId.value, lotId.value, qty.value, reason.value))} />
          </div>
        </div>
      </section>
    );
  };
});

export const SoDetail = defineComponent(() => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const party = usePartyName();
    const ig = useItemGrade();
    const canCreate = useCan('so.create');
    const canApprove = useCan('so.approve');
    const canReserve = useCan('so.reserve');
    const canDispatch = useCan('dispatch.create');
    const so = db.sos.find((s) => s.id === id);
    if (!so) return <EmptyState title="SO not found" />;
    const status = soDisplayStatus(db, so);
    const reservations = db.reservations.filter((r) => r.soId === so.id);
    const dispatches = db.dispatches.filter((d) => d.soId === so.id);
    const open = so.status === 'Confirmed' && status !== 'Dispatched';
    return (
      <Page
        title={so.number}
        status={status}
        subtitle={party(so.customerId)}
        actions={
          <>
            {so.status === 'Draft' && canCreate && (
              <>
                <Button label="Edit" tooltip={ACTION_HELP['Edit']} route={`/sales/${so.id}/edit`} />
                <Button label="Submit" tooltip={ACTION_HELP['Submit']} onClick={() => run((d, r) => submitSo(d, r, so.id))} variant="solid" />
              </>
            )}
            {so.status === 'Rejected' && canCreate && <Button label="Revise" tooltip={ACTION_HELP['Revise']} onClick={() => run((d, r) => reviseSo(d, r, so.id))} variant="solid" />}
            {so.status === 'Submitted' && canApprove && (
              <>
                <Button label="Reject" tooltip={ACTION_HELP['Reject']} onClick={() => reason.ask('Reject this SO', (why) => run((d, r) => rejectSo(d, r, so.id, why)))} theme="red" />
                <Button label="Approve" tooltip={ACTION_HELP['Approve']} onClick={() => run((d, r) => approveSo(d, r, so.id))} variant="solid" />
              </>
            )}
            {open && canReserve && <Button label="Reserve stock (FIFO)" tooltip={ACTION_HELP['Reserve stock (FIFO)']} onClick={() => run((d, r) => reserveSoFifo(d, r, so.id))} />}
            {(['Draft', 'Submitted'].includes(so.status) || open) && canApprove && (
              <Button
                label={status === 'Partially Dispatched' ? 'Close balance' : 'Cancel SO'}
                onClick={() => reason.ask(status === 'Partially Dispatched' ? 'Close the undispatched balance' : 'Cancel this SO', (why) => run((d, r) => cancelOrCloseSo(d, r, so.id, why)))}
                variant="ghost"
              />
            )}
            <CreateMenu options={open && canDispatch && reservations.some((r) => r.status === 'active') ? [{ label: 'Dispatch', route: `/dispatch/new?so=${so.id}` }] : []} />
          </>
        }>
        {alert()}
        {reason.element()}
        {so.status === 'Submitted' && so.approvalReasons.length > 0 && <Alert theme="amber" title="Waiting for approval" description={so.approvalReasons.join('. ')} />}
        <Facts
          items={[
            ['Order date', so.orderDate],
            ['Requested', so.requestedDate],
            ['Value (taxable)', inr(docTaxable(so.lines))],
            ['Remarks', so.remarks || '—'],
            ...(so.terms ? termsFacts(so.terms) : []),
          ]}
        />
        <Block title="Lines">
          <DataTable
            columns={['Item / grade', 'Entered', 'Ordered', 'Reserved', 'Dispatched', 'Still to reserve', 'Rate ₹/kg', 'Disc %']}
            rows={so.lines.map((l) => {
              const s = soLineStats(db, l);
              return { key: l.id, cells: [ig(l.itemId, l.gradeId), entered(l), kg(s.orderedKg), kg(s.reservedKg), kg(s.dispatchedKg), kg(s.toReserveKg), inr(l.rate), l.discountPct] };
            })}
          />
        </Block>
        {open && canReserve && <ManualReserve soId={so.id} />}
        <Block title="Reservations">
          <DataTable
            columns={['Lot', 'Item / grade', 'Reserved', 'Status', 'Picked by']}
            empty="No stock reserved yet"
            rows={reservations.map((r) => {
              const lot = db.lots.find((l) => l.id === r.lotId)!;
              return {
                key: r.id,
                cells: [
                  <a class="text-ink-blue-link hover:underline" href={`#/reports/trace/${lot.id}`}>
                    {lot.code}
                  </a>,
                  ig(lot.itemId, lot.gradeId),
                  kg(r.kg),
                  <StatusLabel status={r.status} />,
                  r.reason ? `Manual: ${r.reason}` : 'FIFO',
                ],
              };
            })}
          />
        </Block>
        <Block title="Dispatches">
          <DataTable
            columns={['Dispatch', 'Date', 'kg', 'Status']}
            empty="Nothing dispatched yet"
            rows={dispatches.map((d) => ({
              key: d.id,
              cells: [
                <a class="text-ink-blue-link hover:underline" href={`#/dispatch/${d.id}`}>
                  {d.number}
                </a>,
                d.date,
                kg(d.lines.reduce((a, l) => a + l.kg, 0)),
                <StatusLabel status={d.status} />,
              ],
            }))}
          />
        </Block>
        <DocConnections soId={so.id} self={so.id} />
      </Page>
    );
  };
});

export const DispatchList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Dispatches" subtitle="Dispatch from a sales order that has stock reserved.">
      <DataTable
        columns={['Dispatch', 'SO', 'Customer', 'Date', 'kg', 'Vehicle', 'Status']}
        hasSearch
        empty="No dispatches yet"
        emptyHint="Reserve stock on a confirmed sales order, then create the dispatch from it."
        rows={[...db.dispatches].reverse().map((d) => {
          const so = db.sos.find((s) => s.id === d.soId)!;
          return {
            key: d.id,
            cells: [
              <a class="text-ink-blue-link hover:underline" href={`#/dispatch/${d.id}`}>
                {d.number}
              </a>,
              <a class="text-ink-blue-link hover:underline" href={`#/sales/${so.id}`}>
                {so.number}
              </a>,
              party(so.customerId),
              d.date,
              kg(d.lines.reduce((a, l) => a + l.kg, 0)),
              d.vehicle,
              <StatusLabel status={d.status} />,
            ],
          };
        })}
      />
    </Page>
  );
});

export const DispatchNew = defineComponent(() => {
  const route = useRoute();
  const db = useDb();
  const so = db.sos.find((s) => s.id === route.query.so);
  const active = db.reservations.filter((r) => r.soId === so?.id && r.status === 'active');
    const router = useRouter();
  const { run, alert } = useAction();
  const rows = shallowRef(active.map((r) => ({ soLineId: r.soLineId, lotId: r.lotId, kg: r.kg, packages: 0 })));
  const date = shallowRef(today());
  const vehicle = shallowRef('');
  const transporter = shallowRef('');
  const ewayNo = shallowRef('');
  return () => {
    const db = useDb();
    const ig = useItemGrade();
    const so = db.sos.find((s) => s.id === route.query.so);
    const active = db.reservations.filter((r) => r.soId === so?.id && r.status === 'active');
    if (!so) return <EmptyState title="Choose a sales order" description='Open a sales order and choose "Create dispatch".' />;
    const set = (i: number, patch: Partial<(typeof rows.value)[number]>) => (rows.value = rows.value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const save = () => {
      const d = run((db2, role) => createDispatch(db2, role, { soId: so.id, date: date.value, vehicle: vehicle.value, transporter: transporter.value, ewayNo: ewayNo.value, lines: rows.value }));
      if (d) router.push(`/dispatch/${d.id}`);
    };
    return (
      <Page
        title="New dispatch"
        subtitle={`For ${so.number}`}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} variant="ghost" />
            <Button label="Create draft dispatch" tooltip={ACTION_HELP['Create draft dispatch']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <DateField label="Date" value={date.value} onChange={(v) => (date.value = v)} />
          <TextField label="Vehicle number" labelTooltip={FIELD_HELP['Vehicle number']} isRequired value={vehicle.value} onChange={(v) => (vehicle.value = v)} />
          <TextField label="Transporter" isOptional value={transporter.value} onChange={(v) => (transporter.value = v)} />
          <TextField label="E-way bill no." labelTooltip={FIELD_HELP['E-way bill no.']} isOptional value={ewayNo.value} onChange={(v) => (ewayNo.value = v)} />
        </div>
        <Block title="Packed quantities">
          <DataTable
            columns={['Item / grade', 'Lot', 'Reserved', 'Dispatch kg', 'Packages']}
            rows={active.map((r, i) => {
              const lot = db.lots.find((l) => l.id === r.lotId)!;
              return {
                key: r.id,
                cells: [
                  ig(lot.itemId, lot.gradeId),
                  lot.code,
                  kg(r.kg),
                  <NumberField label="Dispatch kg" isLabelHidden width={120} min={0} step={0.001} value={rows.value[i].kg} onChange={(v) => set(i, { kg: v })} />,
                  <NumberField label="Packages" isLabelHidden width={90} min={0} isIntegerOnly value={rows.value[i].packages} onChange={(v) => set(i, { packages: v })} />,
                ],
              };
            })}
          />
        </Block>
      </Page>
    );
  };
});

export const DispatchDetail = defineComponent(() => {
  const router = useRouter();
  const { run, alert } = useAction();
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const ig = useItemGrade();
    const party = usePartyName();
    const canPost = useCan('dispatch.post');
    const canInvoice = useCan('invoice.sales');
    const d = db.dispatches.find((x) => x.id === id);
    if (!d) return <EmptyState title="Dispatch not found" />;
    const so = db.sos.find((s) => s.id === d.soId)!;
    const invoice = db.invoices.find((i) => i.kind === 'sales' && i.sourceId === d.id);
    const invoiceNow = () => {
      const inv = run((db2, role) => createSalesInvoice(db2, role, d.id, today()));
      if (inv) router.push(`/invoices/${inv.id}`);
    };
    return (
      <Page
        title={d.number}
        status={d.status}
        subtitle={party(so.customerId)}
        actions={
          <>
            {d.status === 'Draft' && canPost && (
              <>
                <Button label="Cancel dispatch" tooltip={ACTION_HELP['Cancel dispatch']} onClick={() => run((x, r) => setDispatchStatus(x, r, d.id, 'Cancelled'))} variant="ghost" />
                <Button label="Post dispatch" tooltip={ACTION_HELP['Post dispatch']} onClick={() => run((x, r) => postDispatch(x, r, d.id))} variant="solid" />
              </>
            )}
            {d.status === 'Dispatched' && canPost && (
              <Button label="Mark delivered" tooltip={ACTION_HELP['Mark delivered']} onClick={() => run((x, r) => setDispatchStatus(x, r, d.id, 'Delivered'))} />
            )}
            <CreateMenu options={(d.status === 'Dispatched' || d.status === 'Delivered') && !invoice && canInvoice ? [{ label: 'Sales invoice', onClick: invoiceNow }] : []} />
          </>
        }>
        {alert()}
        <Facts
          items={[
            [
              'SO',
              <a class="text-ink-blue-link hover:underline" href={`#/sales/${so.id}`}>
                {so.number}
              </a>,
            ],
            ['Date', d.date],
            ['Vehicle / transporter', `${d.vehicle} / ${d.transporter || '—'}`],
            ['E-way bill', d.ewayNo || '—'],
            [
              'Invoice',
              invoice ? (
                <a class="text-ink-blue-link hover:underline" href={`#/invoices/${invoice.id}`}>
                  {invoice.number}
                </a>
              ) : (
                '—'
              ),
            ],
          ]}
        />
        <Block title="Lines">
          <DataTable
            columns={['Item / grade', 'Lot', 'kg', 'Packages']}
            rows={d.lines.map((l) => {
              const lot = db.lots.find((x) => x.id === l.lotId)!;
              return {
                key: l.id,
                cells: [
                  ig(lot.itemId, lot.gradeId),
                  <a class="text-ink-blue-link hover:underline" href={`#/reports/trace/${lot.id}`}>
                    {lot.code}
                  </a>,
                  kg(l.kg),
                  l.packages,
                ],
              };
            })}
          />
        </Block>
        <DocConnections soId={so.id} self={d.id} />
      </Page>
    );
  };
});
