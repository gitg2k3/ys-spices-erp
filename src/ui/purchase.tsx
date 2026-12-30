import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';

import { EmptyState } from '@astryxdesign/core/EmptyState';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { docTaxable, r3, today, type LineInput } from '../domain/core';
import { approvePo, cancelOrClosePo, defaultShipping, poDisplayStatus, poLineReceivedKg, rejectPo, savePo, sendPo, submitPo } from '../domain/services/procurement';
import { createGrn, postGrn, recordQc } from '../domain/services/receiving';
import { createPurchaseInvoice } from '../domain/services/finance';
import type { GoodsReceipt, GrnLine, PoShipping } from '../domain/types';
import { roleLabel } from '../domain/permissions';
import { Block, DataTable, DateField, Facts, LineEditor, Page, PartySelect, StatusLabel, blankLine, inr, kg, termsFacts, TradeTermsFields, useAction, useCan, useItemGrade, usePartyName, useReasonDialog, useRole } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

const entered = (l: { qty: number; unit: string; bagKg?: number }) => `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''}`;

export function PoList() {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Purchase Orders" actions={useCan('po.create') && <Button label="New purchase order" tooltip={ACTION_HELP['New purchase order']} variant="primary" href="#/purchase/new" />}>
      <DataTable
        columns={['PO', 'Supplier', 'Order date', 'Expected', 'Value (taxable)', 'Status']}
        empty="No purchase orders yet"
        emptyHint="Create one with New purchase order; it starts as a draft."
        rows={[...db.pos].reverse().map((po) => ({
          key: po.id,
          cells: [<Link href={`#/purchase/${po.id}`}>{po.number}</Link>, party(po.supplierId), po.orderDate, po.expectedDate, inr(docTaxable(po.lines)), <StatusLabel status={poDisplayStatus(db, po)} />],
        }))}
      />
    </Page>
  );
}

export function PoForm() {
  const { id } = useParams();
  const db = useDb();
  const nav = useNavigate();
  const { run, alert } = useAction();
  const po = id ? db.pos.find((p) => p.id === id) : undefined;
  const [supplierId, setSupplier] = useState(po?.supplierId ?? '');
  const [orderDate, setOrderDate] = useState(po?.orderDate ?? today());
  const [expectedDate, setExpected] = useState(po?.expectedDate ?? today());
  const [remarks, setRemarks] = useState(po?.remarks ?? '');
  const [lines, setLines] = useState<LineInput[]>(po?.lines.map((l) => ({ ...l })) ?? [blankLine()]);
  const role = useRole();
  const [shipping, setShipping] = useState<PoShipping>(po?.shipping ?? defaultShipping(db, '', today(), roleLabel(db, role)));
  const ship = (patch: Partial<PoShipping>) => setShipping((s) => ({ ...s, ...patch }));
  const supplier = db.parties.find((p) => p.id === supplierId);
  // Picking a supplier fills ship-from and payment terms, but never overwrites what was typed.
  const pickSupplier = (sid: string) => {
    setSupplier(sid);
    const d = defaultShipping(db, sid, orderDate);
    ship({ shipFrom: shipping.shipFrom || d.shipFrom, terms: shipping.terms || d.terms });
  };
  const save = () => {
    const saved = run((d, role) => savePo(d, role, { supplierId, orderDate, expectedDate, remarks, lines, shipping }, id));
    if (saved) nav(`/purchase/${saved.id}`);
  };
  return (
    <Page title={po ? `Edit ${po.number}` : 'New purchase order'} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Save draft" tooltip={ACTION_HELP['Save draft']} variant="primary" onClick={save} /></>}>
      {alert}
      <Block title="Supplier">
        <Grid columns={{ minWidth: 220, max: 4 }} gap={4}>
          <PartySelect kind="supplier" value={supplierId} onChange={pickSupplier} />
          <TextInput label="Remarks / quality terms" labelTooltip={FIELD_HELP['Remarks / quality terms']} isOptional value={remarks} onChange={setRemarks} />
        </Grid>
        {supplier && (
          <Facts
            items={[
              ['GSTIN', supplier.gstin || '—'],
              ['Address', [supplier.address, supplier.city, supplier.state, supplier.pincode].filter(Boolean).join(', ')],
              ['Contact', [supplier.contactName, supplier.phone, supplier.email].filter(Boolean).join(' · ') || '—'],
              ['Credit terms', `${supplier.termsDays} days`],
            ]}
          />
        )}
      </Block>
      <TradeTermsFields
        value={shipping}
        onChange={setShipping}
        dates={
          <>
            <DateField label="PO date" value={orderDate} onChange={setOrderDate} />
            <DateField label="Delivery date" labelTooltip={FIELD_HELP['Expected delivery']} value={expectedDate} onChange={setExpected} />
          </>
        }
      />
      <Block title="Lines">
        <LineEditor lines={lines} onChange={setLines} />
      </Block>
      <Block title="People & charges">
        <Grid columns={{ minWidth: 220, max: 4 }} gap={4}>
          <TextInput label="Requisitioner" labelTooltip={FIELD_HELP['Requisitioner']} value={shipping.requisitioner} onChange={(v) => ship({ requisitioner: v })} />
          <TextInput label="Ship-to attention" labelTooltip={FIELD_HELP['Ship-to attention']} isOptional value={shipping.shipToAttn} onChange={(v) => ship({ shipToAttn: v })} />
          <NumberInput label="S&H" labelTooltip={FIELD_HELP['S&H']} units="₹" min={0} step={0.01} value={shipping.charges} onChange={(v) => ship({ charges: v })} />
          <NumberInput label="Other charges" labelTooltip={FIELD_HELP['Other charges']} units="₹" min={0} step={0.01} value={shipping.otherCharges} onChange={(v) => ship({ otherCharges: v })} />
        </Grid>
      </Block>
    </Page>
  );
}

export function PoDetail() {
  const { id } = useParams();
  const db = useDb();
  const party = usePartyName();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const canCreate = useCan('po.create');
  const canApprove = useCan('po.approve');
  const canSend = useCan('po.send');
  const canReceive = useCan('grn.create');
  const po = db.pos.find((p) => p.id === id);
  if (!po) return <EmptyState title="PO not found" />;
  const status = poDisplayStatus(db, po);
  const grns = db.grns.filter((g) => g.poId === po.id);
  const open = ['Draft', 'Submitted', 'Approved', 'Sent', 'Partially Received'].includes(status);
  return (
    <Page
      title={po.number}
      status={status}
      subtitle={party(po.supplierId)}
      actions={
        <>
          <Button label="Print PO" tooltip={ACTION_HELP['Print PO']} href={`#/purchase/${po.id}/print`} />
          {po.status === 'Draft' && canCreate && <><Button label="Edit" tooltip={ACTION_HELP['Edit']} href={`#/purchase/${po.id}/edit`} /><Button label="Submit" tooltip={ACTION_HELP['Submit']} variant="primary" onClick={() => run((d, r) => submitPo(d, r, po.id))} /></>}
          {po.status === 'Submitted' && canApprove && <><Button label="Reject" tooltip={ACTION_HELP['Reject']} variant="destructive" onClick={() => reason.ask('Reject this PO', (why) => run((d, r) => rejectPo(d, r, po.id, why)))} /><Button label="Approve" tooltip={ACTION_HELP['Approve']} variant="primary" onClick={() => run((d, r) => approvePo(d, r, po.id))} /></>}
          {po.status === 'Approved' && canSend && <Button label="Mark sent to supplier" tooltip={ACTION_HELP['Mark sent to supplier']} variant="primary" onClick={() => run((d, r) => sendPo(d, r, po.id))} />}
          {['Approved', 'Sent', 'Partially Received'].includes(status) && canReceive && <Button label="Receive goods" tooltip={ACTION_HELP['Receive goods']} variant="primary" href={`#/grn/new?po=${po.id}`} />}
          {open && canApprove && (
            <Button
              label={status === 'Partially Received' ? 'Close balance' : 'Cancel PO'}
              variant="ghost"
              onClick={() => reason.ask(status === 'Partially Received' ? 'Close the open balance' : 'Cancel this PO', (why) => run((d, r) => cancelOrClosePo(d, r, po.id, why)))}
            />
          )}
        </>
      }>
      {alert}
      {reason.element}
      {po.status === 'Submitted' && po.approvalReasons.length > 0 && <Banner status="warning" title="Waiting for approval" description={po.approvalReasons.join('. ')} />}
      <Facts
        items={[
          ['PO date', po.orderDate],
          ['Delivery date', po.expectedDate],
          ['Value (taxable)', inr(docTaxable(po.lines))],
          ['Remarks', po.remarks || '—'],
          ...(po.shipping ? termsFacts(po.shipping) : []),
        ]}
      />
      <Block title="Lines">
        <DataTable
          columns={['Item / grade', 'Entered', 'Ordered', 'Received (net)', 'Balance', 'Rate ₹/kg', 'Disc %']}
          rows={po.lines.map((l) => {
            const rec = poLineReceivedKg(db, l.id);
            return { key: l.id, cells: [ig(l.itemId, l.gradeId), entered(l), kg(l.baseKg), kg(rec), kg(r3(Math.max(0, l.baseKg - rec))), inr(l.rate), l.discountPct] };
          })}
        />
      </Block>
      <Block title="Goods receipts">
        <DataTable
          columns={['GRN', 'Received', 'Net kg', 'Status']}
          empty="Nothing received yet"
          rows={grns.map((g) => ({ key: g.id, cells: [<Link href={`#/grn/${g.id}`}>{g.number}</Link>, g.receivedAt.slice(0, 10), kg(g.lines.reduce((a, l) => a + l.netKg, 0)), <StatusLabel status={g.status} />] }))}
        />
      </Block>
    </Page>
  );
}

export function GrnList() {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Goods Receipts" subtitle="Receive goods from an approved or sent purchase order.">
      <DataTable
        columns={['GRN', 'PO', 'Supplier', 'Received', 'Net kg', 'Status']}
        empty="No goods received yet"
        emptyHint="Open an approved or sent PO and choose Receive goods when the truck arrives."
        rows={[...db.grns].reverse().map((g) => {
          const po = db.pos.find((p) => p.id === g.poId)!;
          return {
            key: g.id,
            cells: [<Link href={`#/grn/${g.id}`}>{g.number}</Link>, <Link href={`#/purchase/${po.id}`}>{po.number}</Link>, party(po.supplierId), g.receivedAt.slice(0, 10), kg(g.lines.reduce((a, l) => a + l.netKg, 0)), <StatusLabel status={g.status} />],
          };
        })}
      />
    </Page>
  );
}

export function GrnNew() {
  const [params] = useSearchParams();
  const db = useDb();
  const nav = useNavigate();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const po = db.pos.find((p) => p.id === params.get('po'));
  const [receivedAt, setReceivedAt] = useState(today());
  const [freight, setFreight] = useState(0);
  const [rows, setRows] = useState(() => (po?.lines ?? []).map((l) => ({ poLineId: l.id, grossKg: 0, tareKg: 0, packages: 0, supplierLot: '' })));
  if (!po) return <EmptyState title="Choose a purchase order" description='Open an approved purchase order and choose "Receive goods".' />;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = () => {
    const g = run((d, role) => createGrn(d, role, { poId: po.id, receivedAt, freight, lines: rows }));
    if (g) nav(`/grn/${g.id}`);
  };
  return (
    <Page title="Receive goods" subtitle={`Against ${po.number}`} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Create GRN" tooltip={ACTION_HELP['Create GRN']} variant="primary" onClick={save} /></>}>
      {alert}
      <Grid columns={{ minWidth: 220, max: 3 }} gap={4}>
        <DateField label="Received on" value={receivedAt} onChange={setReceivedAt} />
        <NumberInput label="Freight / unloading" labelTooltip={FIELD_HELP['Freight / unloading']} units="₹" description="Spread over the lots by kg" value={freight} min={0} onChange={setFreight} />
      </Grid>
      <Block title="Weighment">
        <DataTable
          columns={['Item / grade', 'Open balance', 'Gross kg', 'Tare kg', 'Net kg', 'Packages', 'Supplier lot']}
          rows={po.lines.map((l, i) => ({
            key: l.id,
            cells: [
              ig(l.itemId, l.gradeId),
              kg(r3(Math.max(0, l.baseKg - poLineReceivedKg(db, l.id)))),
              <NumberInput label="Gross kg" isLabelHidden size="sm" width={110} min={0} step={0.001} value={rows[i].grossKg} onChange={(v) => set(i, { grossKg: v })} />,
              <NumberInput label="Tare kg" isLabelHidden size="sm" width={100} min={0} step={0.001} value={rows[i].tareKg} onChange={(v) => set(i, { tareKg: v })} />,
              kg(r3(rows[i].grossKg - rows[i].tareKg)),
              <NumberInput label="Packages" isLabelHidden size="sm" width={90} min={0} isIntegerOnly value={rows[i].packages} onChange={(v) => set(i, { packages: v })} />,
              <TextInput label="Supplier lot" isLabelHidden size="sm" width={130} value={rows[i].supplierLot} onChange={(v) => set(i, { supplierLot: v })} />,
            ],
          }))}
        />
      </Block>
    </Page>
  );
}

function QcForm({ grn, line }: { grn: GoodsReceipt; line: GrnLine }) {
  const db = useDb();
  const { run, alert } = useAction();
  const item = db.items.find((i) => i.id === line.itemId)!;
  const [results, setResults] = useState<Record<string, number>>(line.qc?.results ?? {});
  const [acceptedKg, setAcc] = useState(line.qc?.acceptedKg ?? line.netKg);
  const [rejectedKg, setRej] = useState(line.qc?.rejectedKg ?? 0);
  const [heldKg, setHeld] = useState(line.qc?.heldKg ?? 0);
  const [remarks, setRemarks] = useState(line.qc?.remarks ?? '');
  return (
    <Card>
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center">
          <Heading level={3}>QC — {item.name}</Heading>
          <Text color="secondary">Net {kg(line.netKg)}</Text>
        </HStack>
        {alert}
        <Grid columns={{ minWidth: 180, max: 4 }} gap={3}>
          {item.qualityParams.map((p) => {
            const v = results[p.name];
            const bad = v !== undefined && ((p.max !== undefined && v > p.max) || (p.min !== undefined && v < p.min));
            const spec = `${p.min !== undefined ? `≥ ${p.min}` : ''}${p.max !== undefined ? `≤ ${p.max}` : ''}`;
            return (
              <NumberInput
                key={p.name}
                label={p.name}
                description={`Spec ${spec}`}
                value={v}
                step={0.01}
                onChange={(n) => setResults({ ...results, [p.name]: n })}
                status={bad ? { type: 'warning', message: 'Out of spec' } : undefined}
              />
            );
          })}
        </Grid>
        <Grid columns={{ minWidth: 180, max: 4 }} gap={3}>
          <NumberInput label="Accepted kg" labelTooltip={FIELD_HELP['Accepted kg']} min={0} step={0.001} value={acceptedKg} onChange={setAcc} />
          <NumberInput label="Rejected kg" labelTooltip={FIELD_HELP['Rejected kg']} min={0} step={0.001} value={rejectedKg} onChange={setRej} />
          <NumberInput label="Held kg" labelTooltip={FIELD_HELP['Held kg']} description="Quarantine, pending results" min={0} step={0.001} value={heldKg} onChange={setHeld} />
          <TextInput label="Remarks" isOptional value={remarks} onChange={setRemarks} />
        </Grid>
        <HStack hAlign="end">
          <Button label="Save QC result" tooltip={ACTION_HELP['Save QC result']} onClick={() => run((d, r) => recordQc(d, r, grn.id, line.id, { results, acceptedKg, rejectedKg, heldKg, remarks }))} />
        </HStack>
      </VStack>
    </Card>
  );
}

export function GrnDetail() {
  const { id } = useParams();
  const db = useDb();
  const ig = useItemGrade();
  const party = usePartyName();
  const { run, alert } = useAction();
  const canQc = useCan('qc.record');
  const canPost = useCan('grn.post');
  const canInvoice = useCan('invoice.purchase');
  const grn = db.grns.find((g) => g.id === id);
  if (!grn) return <EmptyState title="GRN not found" />;
  const po = db.pos.find((p) => p.id === grn.poId)!;
  const invoice = db.invoices.find((i) => i.kind === 'purchase' && i.sourceId === grn.id);
  return (
    <Page
      title={grn.number}
      status={grn.status}
      subtitle={party(po.supplierId)}
      actions={
        <>
          {grn.status === 'Inspected' && canPost && <Button label="Post to stock" tooltip={ACTION_HELP['Post to stock']} variant="primary" onClick={() => run((d, r) => postGrn(d, r, grn.id))} />}
          {grn.status === 'Posted' && !invoice && canInvoice && <Button label="Enter supplier invoice" tooltip={ACTION_HELP['Enter supplier invoice']} variant="primary" href={`#/invoices/purchase/new?grn=${grn.id}`} />}
        </>
      }>
      {alert}
      <Facts
        items={[
          ['PO', <Link href={`#/purchase/${po.id}`}>{po.number}</Link>],
          ['Received', grn.receivedAt.slice(0, 10)],
          ['Freight', inr(grn.freight)],
          ['Invoice', invoice ? <Link href={`#/invoices/${invoice.id}`}>{invoice.number}</Link> : '—'],
        ]}
      />
      <Block title="Lines">
        <DataTable
          columns={['Item / grade', 'Gross', 'Tare', 'Net', 'Packages', 'Supplier lot', 'Accepted', 'Rejected', 'Held', 'Lot']}
          rows={grn.lines.map((l) => {
            const lot = db.lots.find((x) => x.id === l.lotId);
            return {
              key: l.id,
              cells: [
                ig(l.itemId, l.gradeId), kg(l.grossKg), kg(l.tareKg), kg(l.netKg), l.packages, l.supplierLot || '—',
                l.qc ? kg(l.qc.acceptedKg) : <StatusLabel status="Inspection Pending" />,
                l.qc ? kg(l.qc.rejectedKg) : '', l.qc ? kg(l.qc.heldKg) : '',
                lot ? <Link href={`#/reports/trace/${lot.id}`}>{lot.code}</Link> : '—',
              ],
            };
          })}
        />
      </Block>
      {grn.status !== 'Posted' && canQc && (
        <Block title="Quality inspection">
          {grn.lines.map((l) => <QcForm key={l.id} grn={grn} line={l} />)}
        </Block>
      )}
    </Page>
  );
}

export function PurchaseInvoiceNew() {
  const [params] = useSearchParams();
  const db = useDb();
  const nav = useNavigate();
  const ig = useItemGrade();
  const { run, alert } = useAction();
  const grn = db.grns.find((g) => g.id === params.get('grn'));
  const po = grn && db.pos.find((p) => p.id === grn.poId);
  const [supplierInvoiceNo, setNo] = useState('');
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState(() =>
    (grn?.lines ?? []).map((l) => ({ grnLineId: l.id, kg: l.qc?.acceptedKg ?? 0, rate: po?.lines.find((pl) => pl.id === l.poLineId)?.rate ?? 0 })),
  );
  if (!grn || !po) return <EmptyState title="Choose a GRN" description='Open a posted GRN and choose "Enter supplier invoice".' />;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = () => {
    const inv = run((d, role) => createPurchaseInvoice(d, role, { grnId: grn.id, supplierInvoiceNo, date, lines: rows }));
    if (inv) nav(`/invoices/${inv.id}`);
  };
  return (
    <Page title="Supplier invoice" subtitle={`For ${grn.number}`} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Post purchase invoice" tooltip={ACTION_HELP['Post purchase invoice']} variant="primary" onClick={save} /></>}>
      {alert}
      <Banner status="info" title="Three-way match" description="Quantity and rate start at the GRN's accepted kg and the PO rate. Any difference is flagged on the invoice." />
      <FormLayout direction="horizontal">
        <TextInput label="Supplier's invoice number" labelTooltip={FIELD_HELP["Supplier's invoice number"]} isRequired value={supplierInvoiceNo} onChange={setNo} />
        <DateField label="Invoice date" value={date} onChange={setDate} />
      </FormLayout>
      <DataTable
        columns={['Item / grade', 'Accepted', 'Invoiced kg', 'Rate ₹/kg']}
        rows={grn.lines.map((l, i) => ({
          key: l.id,
          cells: [
            ig(l.itemId, l.gradeId),
            kg(l.qc?.acceptedKg ?? 0),
            <NumberInput label="Invoiced kg" isLabelHidden size="sm" width={120} min={0} step={0.001} value={rows[i].kg} onChange={(v) => set(i, { kg: v })} />,
            <NumberInput label="Rate" isLabelHidden size="sm" width={110} min={0} step={0.01} value={rows[i].rate} onChange={(v) => set(i, { rate: v })} />,
          ],
        }))}
      />
    </Page>
  );
}
