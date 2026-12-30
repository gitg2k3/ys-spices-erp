import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import type { TradeTerms } from '../domain/types';
import { docTaxable, today, type LineInput } from '../domain/core';
import { lotAtp } from '../domain/services/inventory';
import { approveSo, cancelOrCloseSo, customerExposure, defaultSoTerms, rejectSo, reserveManual, reserveSoFifo, saveSo, soDisplayStatus, soLineStats, submitSo } from '../domain/services/sales';
import { createDispatch, postDispatch, setDispatchStatus } from '../domain/services/dispatch';
import { createSalesInvoice } from '../domain/services/finance';
import { Block, DataTable, DateField, Facts, LineEditor, Page, PartySelect, StatusLabel, blankLine, inr, kg, termsFacts, TradeTermsFields, useAction, useCan, useItemGrade, usePartyName, useReasonDialog } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

const entered = (l: { qty: number; unit: string; bagKg?: number }) => `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''}`;

export function SoList() {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Sales Orders" actions={useCan('so.create') && <Button label="New sales order" tooltip={ACTION_HELP['New sales order']} variant="primary" href="#/sales/new" />}>
      <DataTable
        columns={['SO', 'Customer', 'Order date', 'Requested', 'Value (taxable)', 'Status']}
        empty="No sales orders yet"
        emptyHint="Create one with New sales order; it starts as a draft."
        rows={[...db.sos].reverse().map((so) => ({
          key: so.id,
          cells: [<Link href={`#/sales/${so.id}`}>{so.number}</Link>, party(so.customerId), so.orderDate, so.requestedDate, inr(docTaxable(so.lines)), <StatusLabel status={soDisplayStatus(db, so)} />],
        }))}
      />
    </Page>
  );
}

export function SoForm() {
  const { id } = useParams();
  const db = useDb();
  const nav = useNavigate();
  const { run, alert } = useAction();
  const so = id ? db.sos.find((s) => s.id === id) : undefined;
  const [customerId, setCustomer] = useState(so?.customerId ?? '');
  const [orderDate, setOrderDate] = useState(so?.orderDate ?? today());
  const [requestedDate, setRequested] = useState(so?.requestedDate ?? today());
  const [remarks, setRemarks] = useState(so?.remarks ?? '');
  const [lines, setLines] = useState<LineInput[]>(so?.lines.map((l) => ({ ...l })) ?? [blankLine()]);
  const [terms, setTerms] = useState<TradeTerms>(so?.terms ?? defaultSoTerms(db, '', today()));
  const customer = db.parties.find((p) => p.id === customerId);
  // Picking a customer fills ship-to, named place and payment terms, but never overwrites what was typed.
  const pickCustomer = (cid: string) => {
    setCustomer(cid);
    const d = defaultSoTerms(db, cid, orderDate);
    setTerms((t) => ({ ...t, shipTo: t.shipTo || d.shipTo, fob: t.fob || d.fob, terms: t.terms || d.terms }));
  };
  const save = () => {
    const saved = run((d, role) => saveSo(d, role, { customerId, orderDate, requestedDate, remarks, lines, terms }, id));
    if (saved) nav(`/sales/${saved.id}`);
  };
  return (
    <Page title={so ? `Edit ${so.number}` : 'New sales order'} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Save draft" tooltip={ACTION_HELP['Save draft']} variant="primary" onClick={save} /></>}>
      {alert}
      <Block title="Customer">
        <Grid columns={{ minWidth: 220, max: 4 }} gap={4}>
          <PartySelect kind="customer" value={customerId} onChange={pickCustomer} />
          <TextInput label="Remarks" isOptional value={remarks} onChange={setRemarks} />
        </Grid>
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
            <Text color="secondary">Credit limit {inr(customer.creditLimit)} · current exposure {inr(customerExposure(db, customer.id, id))}</Text>
          </>
        )}
      </Block>
      <TradeTermsFields
        value={terms}
        onChange={setTerms}
        dates={
          <>
            <DateField label="Order date" value={orderDate} onChange={setOrderDate} />
            <DateField label="Requested delivery" labelTooltip={FIELD_HELP['Requested delivery']} value={requestedDate} onChange={setRequested} />
          </>
        }
      />
      <Block title="Lines" actions={<Link href="#/inventory">Check availability</Link>}>
        <LineEditor lines={lines} onChange={setLines} />
      </Block>
    </Page>
  );
}

function ManualReserve({ soId }: { soId: string }) {
  const db = useDb();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const so = db.sos.find((s) => s.id === soId)!;
  const [soLineId, setLine] = useState(so.lines[0]?.id ?? '');
  const line = so.lines.find((l) => l.id === soLineId);
  const lots = db.lots.filter((l) => line && l.itemId === line.itemId && l.gradeId === line.gradeId && lotAtp(db, l.id) > 0);
  const [lotId, setLot] = useState('');
  const [qty, setQty] = useState(0);
  const [reason, setReason] = useState('');
  return (
    <Card>
      <VStack gap={4}>
        <Heading level={3}>Manual batch selection</Heading>
        {alert}
        <Grid columns={{ minWidth: 200, max: 4 }} gap={3}>
          <Selector
            label="SO line"
            value={soLineId || undefined}
            onChange={(v) => { setLine(v ?? ''); setLot(''); }}
            options={so.lines.map((l) => ({ value: l.id, label: ig(l.itemId, l.gradeId), description: `${kg(soLineStats(db, l).toReserveKg)} to reserve` }))}
          />
          <Selector
            label="Lot"
            value={lotId || undefined}
            onChange={(v) => setLot(v ?? '')}
            emptyText="No lot with stock to promise"
            options={lots.map((l) => ({ value: l.id, label: l.code, description: `Received ${l.receivedDate} · ATP ${kg(lotAtp(db, l.id))}` }))}
          />
          <NumberInput label="Quantity" labelTooltip={FIELD_HELP['Quantity']} units="kg" min={0} step={0.001} value={qty} onChange={setQty} />
          <TextInput label="Reason" description="Required when picking a batch by hand" value={reason} onChange={setReason} />
        </Grid>
        <HStack hAlign="end">
          <Button label="Reserve" tooltip={ACTION_HELP['Reserve']} onClick={() => run((d, r) => reserveManual(d, r, soId, soLineId, lotId, qty, reason))} />
        </HStack>
      </VStack>
    </Card>
  );
}

export function SoDetail() {
  const { id } = useParams();
  const db = useDb();
  const party = usePartyName();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const reason = useReasonDialog();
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
          {so.status === 'Draft' && canCreate && <><Button label="Edit" tooltip={ACTION_HELP['Edit']} href={`#/sales/${so.id}/edit`} /><Button label="Submit" tooltip={ACTION_HELP['Submit']} variant="primary" onClick={() => run((d, r) => submitSo(d, r, so.id))} /></>}
          {so.status === 'Submitted' && canApprove && <><Button label="Reject" tooltip={ACTION_HELP['Reject']} variant="destructive" onClick={() => reason.ask('Reject this SO', (why) => run((d, r) => rejectSo(d, r, so.id, why)))} /><Button label="Approve" tooltip={ACTION_HELP['Approve']} variant="primary" onClick={() => run((d, r) => approveSo(d, r, so.id))} /></>}
          {open && canReserve && <Button label="Reserve stock (FIFO)" tooltip={ACTION_HELP['Reserve stock (FIFO)']} onClick={() => run((d, r) => reserveSoFifo(d, r, so.id))} />}
          {open && canDispatch && reservations.some((r) => r.status === 'active') && <Button label="Create dispatch" tooltip={ACTION_HELP['Create dispatch']} variant="primary" href={`#/dispatch/new?so=${so.id}`} />}
          {(['Draft', 'Submitted'].includes(so.status) || open) && canApprove && (
            <Button
              label={status === 'Partially Dispatched' ? 'Close balance' : 'Cancel SO'}
              variant="ghost"
              onClick={() => reason.ask(status === 'Partially Dispatched' ? 'Close the undispatched balance' : 'Cancel this SO', (why) => run((d, r) => cancelOrCloseSo(d, r, so.id, why)))}
            />
          )}
        </>
      }>
      {alert}
      {reason.element}
      {so.status === 'Submitted' && so.approvalReasons.length > 0 && <Banner status="warning" title="Waiting for approval" description={so.approvalReasons.join('. ')} />}
      <Facts items={[['Order date', so.orderDate], ['Requested', so.requestedDate], ['Value (taxable)', inr(docTaxable(so.lines))], ['Remarks', so.remarks || '—'], ...(so.terms ? termsFacts(so.terms) : [])]} />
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
            return { key: r.id, cells: [<Link href={`#/reports/trace/${lot.id}`}>{lot.code}</Link>, ig(lot.itemId, lot.gradeId), kg(r.kg), <StatusLabel status={r.status} />, r.reason ? `Manual: ${r.reason}` : 'FIFO'] };
          })}
        />
      </Block>
      <Block title="Dispatches">
        <DataTable
          columns={['Dispatch', 'Date', 'kg', 'Status']}
          empty="Nothing dispatched yet"
          rows={dispatches.map((d) => ({ key: d.id, cells: [<Link href={`#/dispatch/${d.id}`}>{d.number}</Link>, d.date, kg(d.lines.reduce((a, l) => a + l.kg, 0)), <StatusLabel status={d.status} />] }))}
        />
      </Block>
    </Page>
  );
}

export function DispatchList() {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Dispatches" subtitle="Dispatch from a sales order that has stock reserved.">
      <DataTable
        columns={['Dispatch', 'SO', 'Customer', 'Date', 'kg', 'Vehicle', 'Status']}
        empty="No dispatches yet"
        emptyHint="Reserve stock on a confirmed sales order, then create the dispatch from it."
        rows={[...db.dispatches].reverse().map((d) => {
          const so = db.sos.find((s) => s.id === d.soId)!;
          return {
            key: d.id,
            cells: [<Link href={`#/dispatch/${d.id}`}>{d.number}</Link>, <Link href={`#/sales/${so.id}`}>{so.number}</Link>, party(so.customerId), d.date, kg(d.lines.reduce((a, l) => a + l.kg, 0)), d.vehicle, <StatusLabel status={d.status} />],
          };
        })}
      />
    </Page>
  );
}

export function DispatchNew() {
  const [params] = useSearchParams();
  const db = useDb();
  const nav = useNavigate();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const so = db.sos.find((s) => s.id === params.get('so'));
  const active = db.reservations.filter((r) => r.soId === so?.id && r.status === 'active');
  const [rows, setRows] = useState(() => active.map((r) => ({ soLineId: r.soLineId, lotId: r.lotId, kg: r.kg, packages: 0 })));
  const [date, setDate] = useState(today());
  const [vehicle, setVehicle] = useState('');
  const [transporter, setTransporter] = useState('');
  const [ewayNo, setEway] = useState('');
  if (!so) return <EmptyState title="Choose a sales order" description='Open a sales order and choose "Create dispatch".' />;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = () => {
    const d = run((db2, role) => createDispatch(db2, role, { soId: so.id, date, vehicle, transporter, ewayNo, lines: rows }));
    if (d) nav(`/dispatch/${d.id}`);
  };
  return (
    <Page title="New dispatch" subtitle={`For ${so.number}`} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Create draft dispatch" tooltip={ACTION_HELP['Create draft dispatch']} variant="primary" onClick={save} /></>}>
      {alert}
      <Grid columns={{ minWidth: 200, max: 4 }} gap={4}>
        <DateField label="Date" value={date} onChange={setDate} />
        <TextInput label="Vehicle number" labelTooltip={FIELD_HELP['Vehicle number']} isRequired value={vehicle} onChange={setVehicle} />
        <TextInput label="Transporter" isOptional value={transporter} onChange={setTransporter} />
        <TextInput label="E-way bill no." labelTooltip={FIELD_HELP['E-way bill no.']} isOptional value={ewayNo} onChange={setEway} />
      </Grid>
      <Block title="Packed quantities">
        <DataTable
          columns={['Item / grade', 'Lot', 'Reserved', 'Dispatch kg', 'Packages']}
          rows={active.map((r, i) => {
            const lot = db.lots.find((l) => l.id === r.lotId)!;
            return {
              key: r.id,
              cells: [
                ig(lot.itemId, lot.gradeId), lot.code, kg(r.kg),
                <NumberInput label="Dispatch kg" isLabelHidden size="sm" width={120} min={0} step={0.001} value={rows[i].kg} onChange={(v) => set(i, { kg: v })} />,
                <NumberInput label="Packages" isLabelHidden size="sm" width={90} min={0} isIntegerOnly value={rows[i].packages} onChange={(v) => set(i, { packages: v })} />,
              ],
            };
          })}
        />
      </Block>
    </Page>
  );
}

export function DispatchDetail() {
  const { id } = useParams();
  const db = useDb();
  const ig = useItemGrade();
  const party = usePartyName();
  const nav = useNavigate();
  const { run, alert } = useAction();
  const canPost = useCan('dispatch.post');
  const canInvoice = useCan('invoice.sales');
  const d = db.dispatches.find((x) => x.id === id);
  if (!d) return <EmptyState title="Dispatch not found" />;
  const so = db.sos.find((s) => s.id === d.soId)!;
  const invoice = db.invoices.find((i) => i.kind === 'sales' && i.sourceId === d.id);
  const invoiceNow = () => {
    const inv = run((db2, role) => createSalesInvoice(db2, role, d.id, today()));
    if (inv) nav(`/invoices/${inv.id}`);
  };
  return (
    <Page
      title={d.number}
      status={d.status}
      subtitle={party(so.customerId)}
      actions={
        <>
          {d.status === 'Draft' && canPost && <><Button label="Cancel dispatch" tooltip={ACTION_HELP['Cancel dispatch']} variant="ghost" onClick={() => run((x, r) => setDispatchStatus(x, r, d.id, 'Cancelled'))} /><Button label="Post dispatch" tooltip={ACTION_HELP['Post dispatch']} variant="primary" onClick={() => run((x, r) => postDispatch(x, r, d.id))} /></>}
          {d.status === 'Dispatched' && canPost && <Button label="Mark delivered" tooltip={ACTION_HELP['Mark delivered']} onClick={() => run((x, r) => setDispatchStatus(x, r, d.id, 'Delivered'))} />}
          {(d.status === 'Dispatched' || d.status === 'Delivered') && !invoice && canInvoice && <Button label="Create sales invoice" tooltip={ACTION_HELP['Create sales invoice']} variant="primary" onClick={invoiceNow} />}
        </>
      }>
      {alert}
      <Facts
        items={[
          ['SO', <Link href={`#/sales/${so.id}`}>{so.number}</Link>],
          ['Date', d.date],
          ['Vehicle / transporter', `${d.vehicle} / ${d.transporter || '—'}`],
          ['E-way bill', d.ewayNo || '—'],
          ['Invoice', invoice ? <Link href={`#/invoices/${invoice.id}`}>{invoice.number}</Link> : '—'],
        ]}
      />
      <Block title="Lines">
        <DataTable
          columns={['Item / grade', 'Lot', 'kg', 'Packages']}
          rows={d.lines.map((l) => {
            const lot = db.lots.find((x) => x.id === l.lotId)!;
            return { key: l.id, cells: [ig(lot.itemId, lot.gradeId), <Link href={`#/reports/trace/${lot.id}`}>{lot.code}</Link>, kg(l.kg), l.packages] };
          })}
        />
      </Block>
    </Page>
  );
}
