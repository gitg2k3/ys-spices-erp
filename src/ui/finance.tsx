import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import { allocatePayment, invoiceOutstanding, invoicePaid, invoiceStatus, paymentUnallocated, recordPayment } from '../domain/services/finance';
import type { Payment } from '../domain/types';
import { activeCodes } from '../domain/codes';
import { Block, DataTable, DateField, Facts, Page, PartySelect, StatusLabel, inr, kg, useAction, useCan, usePartyName } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

export function InvoiceList() {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Invoices" subtitle="Purchase invoices come from posted GRNs, sales invoices from posted dispatches.">
      <DataTable
        columns={['Invoice', 'Type', 'Party', 'Source', 'Date', 'Due', 'Total', 'Outstanding', 'Status']}
        empty="No invoices yet"
        emptyHint="Purchase invoices are entered from posted GRNs; sales invoices are raised from dispatches."
        rows={[...db.invoices].reverse().map((inv) => ({
          key: inv.id,
          cells: [
            <Link href={`#/invoices/${inv.id}`}>{inv.number}</Link>,
            inv.kind === 'purchase' ? 'Purchase' : 'Sales',
            party(inv.partyId), inv.sourceNo, inv.date, inv.dueDate, inr(inv.total), inr(invoiceOutstanding(db, inv)),
            <HStack gap={2} vAlign="center"><StatusLabel status={invoiceStatus(db, inv)} />{inv.matchIssues.length > 0 && <Text color="secondary">· match differences</Text>}</HStack>,
          ],
        }))}
      />
    </Page>
  );
}

export function InvoiceDetail() {
  const { id } = useParams();
  const db = useDb();
  const party = usePartyName();
  const inv = db.invoices.find((i) => i.id === id);
  if (!inv) return <EmptyState title="Invoice not found" />;
  const source = inv.kind === 'purchase' ? `#/grn/${inv.sourceId}` : `#/dispatch/${inv.sourceId}`;
  const payments = db.payments.filter((p) => p.allocations.some((a) => a.invoiceId === inv.id));
  const taxes: [string, string][] = inv.igst ? [['IGST', inr(inv.igst)]] : [['CGST', inr(inv.cgst)], ['SGST', inr(inv.sgst)]];
  return (
    <Page title={`${inv.kind === 'purchase' ? 'Purchase' : 'Sales'} invoice ${inv.number}`} status={invoiceStatus(db, inv)}
      subtitle={party(inv.partyId)}
      actions={inv.kind === 'sales' && <Button label="Print invoice" tooltip={ACTION_HELP['Print invoice']} href={`#/invoices/${inv.id}/print`} />}>
      {inv.matchIssues.length > 0 && <Banner status="warning" title="Three-way match differences" description={inv.matchIssues.join('. ')} />}
      <Facts
        items={[
          ['Source', <Link href={source}>{inv.sourceNo}</Link>],
          ...(inv.supplierInvoiceNo ? [['Supplier invoice no.', inv.supplierInvoiceNo] as [string, string]] : []),
          ['Date', inv.date],
          ['Due', inv.dueDate],
        ]}
      />
      <Block title="Lines">
        <DataTable
          columns={['Item', 'Grade', 'HSN', 'kg', 'Rate ₹/kg', 'Disc %', 'Taxable', 'GST %']}
          rows={inv.lines.map((l, i) => ({ key: String(i), cells: [l.itemName, l.gradeName, l.hsn, kg(l.kg), inr(l.rate), l.discountPct, inr(l.taxable), l.gstPct] }))}
        />
      </Block>
      <Block title="Totals">
        <Facts items={[['Taxable', inr(inv.taxable)], ...taxes, ['Total', inr(inv.total)], ['Paid', inr(invoicePaid(db, inv))], ['Outstanding', inr(invoiceOutstanding(db, inv))]]} />
        <Text color="secondary">GST rates and split are placeholders until the company's CA validates them.</Text>
      </Block>
      <Block title={inv.kind === 'sales' ? 'Receipts' : 'Payments'}>
        <DataTable
          columns={['Number', 'Date', 'Allocated']}
          empty="Nothing allocated yet"
          rows={payments.map((p) => ({ key: p.id, cells: [<Link href={`#/payments/${p.id}`}>{p.number}</Link>, p.date, inr(p.allocations.find((a) => a.invoiceId === inv.id)!.amount)] }))}
        />
      </Block>
    </Page>
  );
}

export function PaymentList() {
  const db = useDb();
  const party = usePartyName();
  const canPay = useCan('payment.record');
  return (
    <Page
      title="Receipts & Payments"
      actions={canPay && <><Button label="Record supplier payment" tooltip={ACTION_HELP['Record supplier payment']} href="#/payments/new/out" /><Button label="Record customer receipt" tooltip={ACTION_HELP['Record customer receipt']} variant="primary" href="#/payments/new/in" /></>}>
      <DataTable
        columns={['Number', 'Type', 'Party', 'Date', 'Method', 'Amount', 'Unallocated']}
        empty="No receipts or payments yet"
        emptyHint="Record a customer receipt or a supplier payment, then allocate it to invoices."
        rows={[...db.payments].reverse().map((p) => ({
          key: p.id,
          cells: [<Link href={`#/payments/${p.id}`}>{p.number}</Link>, p.direction === 'in' ? 'Receipt' : 'Payment', party(p.partyId), p.date, p.method, inr(p.amount), inr(paymentUnallocated(p))],
        }))}
      />
    </Page>
  );
}

/** Outstanding invoices of a party with an amount box each; used when recording and when allocating later. */
function AllocationTable({ partyId, kind, amounts, onChange }: { partyId: string; kind: 'sales' | 'purchase'; amounts: Record<string, number>; onChange: (a: Record<string, number>) => void }) {
  const db = useDb();
  const open = db.invoices.filter((i) => i.partyId === partyId && i.kind === kind && invoiceOutstanding(db, i) > 0);
  return (
    <DataTable
      columns={['Invoice', 'Due', 'Outstanding', 'Allocate ₹']}
      empty="No outstanding invoices for this party"
      rows={open.map((i) => ({
        key: i.id,
        cells: [
          i.number, i.dueDate, inr(invoiceOutstanding(db, i)),
          <NumberInput label={`Allocate to ${i.number}`} isLabelHidden size="sm" width={140} min={0} step={0.01} value={amounts[i.id] ?? 0} onChange={(v) => onChange({ ...amounts, [i.id]: v })} />,
        ],
      }))}
    />
  );
}

export function PaymentNew() {
  const { direction } = useParams() as { direction: 'in' | 'out' };
  const nav = useNavigate();
  const db = useDb();
  const methods = activeCodes(db, 'methods');
  const { run, alert } = useAction();
  const [partyId, setParty] = useState('');
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<Payment['method']>(methods[0]?.name ?? '');
  const [reference, setReference] = useState('');
  const [alloc, setAlloc] = useState<Record<string, number>>({});
  const save = () => {
    const allocations = Object.entries(alloc).map(([invoiceId, a]) => ({ invoiceId, amount: a }));
    const p = run((d, role) => recordPayment(d, role, { direction, partyId, date, amount, method, reference, allocations }));
    if (p) nav(`/payments/${p.id}`);
  };
  return (
    <Page title={direction === 'in' ? 'Record customer receipt' : 'Record supplier payment'} actions={<><Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={() => nav(-1)} /><Button label="Post" tooltip={ACTION_HELP['Post']} variant="primary" onClick={save} /></>}>
      {alert}
      <Grid columns={{ minWidth: 200, max: 3 }} gap={4}>
        <PartySelect kind={direction === 'in' ? 'customer' : 'supplier'} value={partyId} onChange={(id) => { setParty(id); setAlloc({}); }} />
        <DateField label="Date" value={date} onChange={setDate} />
        <NumberInput label="Amount" units="₹" min={0} step={0.01} value={amount} onChange={setAmount} />
        <Selector label="Method" value={method} onChange={(v) => setMethod(v ?? '')} options={methods.map((m) => ({ value: m.name, label: m.name, description: m.description }))} />
        <TextInput label="Reference" labelTooltip={FIELD_HELP['Reference']} description="UTR or cheque number" isOptional={!methods.find((m) => m.name === method)?.needsReference} isRequired={!!methods.find((m) => m.name === method)?.needsReference} value={reference} onChange={setReference} />
      </Grid>
      {partyId && (
        <Block title="Allocate to invoices">
          <Text color="secondary">Optional. Whatever you don't allocate stays on the payment as unallocated.</Text>
          <AllocationTable partyId={partyId} kind={direction === 'in' ? 'sales' : 'purchase'} amounts={alloc} onChange={setAlloc} />
        </Block>
      )}
    </Page>
  );
}

export function PaymentDetail() {
  const { id } = useParams();
  const db = useDb();
  const party = usePartyName();
  const { run, alert } = useAction();
  const canPay = useCan('payment.record');
  const [alloc, setAlloc] = useState<Record<string, number>>({});
  const p = db.payments.find((x) => x.id === id);
  if (!p) return <EmptyState title="Payment not found" />;
  const allocateMore = () => {
    const ok = run((d, role) => {
      Object.entries(alloc).filter(([, a]) => a > 0).forEach(([invoiceId, a]) => allocatePayment(d, role, p.id, invoiceId, a));
      return true;
    });
    if (ok) setAlloc({});
  };
  const unallocated = paymentUnallocated(p);
  return (
    <Page title={`${p.direction === 'in' ? 'Receipt' : 'Payment'} ${p.number}`} subtitle={party(p.partyId)}>
      {alert}
      <Facts items={[['Date', p.date], ['Method', p.method], ['Reference', p.reference || '—'], ['Amount', inr(p.amount)], ['Unallocated', inr(unallocated)]]} />
      <Block title="Allocations">
        <DataTable
          columns={['Invoice', 'Amount']}
          empty="Not allocated to any invoice"
          rows={p.allocations.map((a) => {
            const inv = db.invoices.find((i) => i.id === a.invoiceId)!;
            return { key: a.invoiceId, cells: [<Link href={`#/invoices/${inv.id}`}>{inv.number}</Link>, inr(a.amount)] };
          })}
        />
      </Block>
      {canPay && unallocated > 0 && (
        <Block title="Allocate the unallocated balance" actions={<Button label="Allocate" tooltip={ACTION_HELP['Allocate']} variant="primary" onClick={allocateMore} />}>
          <AllocationTable partyId={p.partyId} kind={p.direction === 'in' ? 'sales' : 'purchase'} amounts={alloc} onChange={setAlloc} />
        </Block>
      )}
    </Page>
  );
}
