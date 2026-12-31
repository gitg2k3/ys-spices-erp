import { defineComponent, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Alert } from 'frappe-ui';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import { allocatePayment, invoiceOutstanding, invoicePaid, invoiceReturned, invoiceStatus, paymentType, paymentUnallocated, recordPayment, recordRefund, refundable } from '../domain/services/finance';
import { returnableKg } from '../domain/services/returns';
import type { Payment } from '../domain/types';
import { activeCodes } from '../domain/codes';
import { Button, Block, CreateMenu, DataTable, DateField, Facts, Page, PartySelect, StatusLabel, inr, kg, useAction, useCan, usePartyName, EmptyState, NumberField, SelectField, TextField } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';
import { DocConnections, invoiceOrder } from './connections';

export const InvoiceList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Invoices" subtitle="Purchase invoices come from posted GRNs, sales invoices from posted dispatches.">
      <DataTable
        columns={['Invoice', 'Type', 'Party', 'Source', 'Date', 'Due', 'Total', 'Outstanding', 'Status']}
        hasSearch
        empty="No invoices yet"
        emptyHint="Purchase invoices are entered from posted GRNs; sales invoices are raised from dispatches."
        rows={[...db.invoices].reverse().map((inv) => ({
          key: inv.id,
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/invoices/${inv.id}`}>
              {inv.number}
            </a>,
            inv.kind === 'purchase' ? 'Purchase' : 'Sales',
            party(inv.partyId),
            inv.sourceNo,
            inv.date,
            inv.dueDate,
            inr(inv.total),
            inr(invoiceOutstanding(db, inv)),
            <div class="flex gap-2 items-center">
              <StatusLabel status={invoiceStatus(db, inv)} />
              {inv.matchIssues.length > 0 && <span class="text-ink-gray-6">· match differences</span>}
            </div>,
          ],
        }))}
      />
    </Page>
  );
});

export const InvoiceDetail = defineComponent(() => () => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const party = usePartyName();
  const inv = db.invoices.find((i) => i.id === id);
  if (!inv) return <EmptyState title="Invoice not found" />;
  const isSales = inv.kind === 'sales';
  const next = [
    ...(useCan('payment.record') && invoiceOutstanding(db, inv) > 0 ? [{ label: isSales ? 'Customer receipt' : 'Supplier payment', route: `/payments/new/${isSales ? 'in' : 'out'}?invoice=${inv.id}` }] : []),
    ...(useCan('return.create') && inv.lines.some((_, i) => returnableKg(db, inv, i) > 0) ? [{ label: isSales ? 'Customer return (credit note)' : 'Return to supplier (debit note)', route: `/returns/new?invoice=${inv.id}` }] : []),
    ...(useCan('payment.record') && refundable(db, inv) > 0 ? [{ label: 'Refund to customer', route: `/payments/refund?invoice=${inv.id}` }] : []),
  ];
  const source = inv.kind === 'purchase' ? `#/grn/${inv.sourceId}` : `#/dispatch/${inv.sourceId}`;
  const payments = db.payments.filter((p) => p.allocations.some((a) => a.invoiceId === inv.id));
  const taxes: [string, string][] = inv.igst
    ? [['IGST', inr(inv.igst)]]
    : [
        ['CGST', inr(inv.cgst)],
        ['SGST', inr(inv.sgst)],
      ];
  return (
    <Page
      title={`${inv.kind === 'purchase' ? 'Purchase' : 'Sales'} invoice ${inv.number}`}
      status={invoiceStatus(db, inv)}
      subtitle={party(inv.partyId)}
      actions={
        <>
          {isSales && <Button label="Print invoice" tooltip={ACTION_HELP['Print invoice']} route={`/invoices/${inv.id}/print`} />}
          <CreateMenu options={next} />
        </>
      }>
      {inv.matchIssues.length > 0 && <Alert theme="amber" title="Three-way match differences" description={inv.matchIssues.join('. ')} />}
      <Facts
        items={[
          [
            'Source',
            <a class="text-ink-blue-link hover:underline" href={source}>
              {inv.sourceNo}
            </a>,
          ],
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
        <Facts items={[['Taxable', inr(inv.taxable)], ...taxes, ['Total', inr(inv.total)], ['Paid', inr(invoicePaid(db, inv))], ['Returned', inr(invoiceReturned(db, inv))], ['Outstanding', inr(invoiceOutstanding(db, inv))]]} />
        <p class="text-p-base text-ink-gray-6">GST rates and split are placeholders until the company's CA validates them.</p>
      </Block>
      <Block title={inv.kind === 'sales' ? 'Receipts and refunds' : 'Payments'}>
        <DataTable
          columns={['Number', 'Date', 'Allocated']}
          empty="Nothing allocated yet"
          rows={payments.map((p) => ({
            key: p.id,
            cells: [
              <a class="text-ink-blue-link hover:underline" href={`#/payments/${p.id}`}>
                {p.number}
              </a>,
              p.date,
              inr(p.allocations.find((a) => a.invoiceId === inv.id)!.amount),
            ],
          }))}
        />
      </Block>
      <DocConnections {...invoiceOrder(db, inv)} self={inv.id} />
    </Page>
  );
});

export const PaymentList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  const canPay = useCan('payment.record');
  return (
    <Page
      title="Receipts & Payments"
      actions={
        canPay && (
          <>
            <Button label="Record supplier payment" tooltip={ACTION_HELP['Record supplier payment']} route="/payments/new/out" />
            <Button label="Record customer receipt" tooltip={ACTION_HELP['Record customer receipt']} variant="solid" route="/payments/new/in" />
          </>
        )
      }>
      <DataTable
        columns={['Number', 'Type', 'Party', 'Date', 'Method', 'Amount', 'Unallocated']}
        hasSearch
        empty="No receipts or payments yet"
        emptyHint="Record a customer receipt or a supplier payment, then allocate it to invoices."
        rows={[...db.payments].reverse().map((p) => ({
          key: p.id,
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/payments/${p.id}`}>
              {p.number}
            </a>,
            paymentType(p),
            party(p.partyId),
            p.date,
            p.method,
            inr(p.amount),
            inr(paymentUnallocated(p)),
          ],
        }))}
      />
    </Page>
  );
});

/** Outstanding invoices of a party with an amount box each; used when recording and when allocating later. */
const AllocationTable = defineComponent((props: { partyId: string; kind: 'sales' | 'purchase'; amounts: Record<string, number>; onChange: (a: Record<string, number>) => void }) => () => {
  const { partyId, kind, amounts, onChange } = props;
  const db = useDb();
  const open = db.invoices.filter((i) => i.partyId === partyId && i.kind === kind && invoiceOutstanding(db, i) > 0);
  return (
    <DataTable
      columns={['Invoice', 'Due', 'Outstanding', 'Allocate ₹']}
      empty="No outstanding invoices for this party"
      rows={open.map((i) => ({
        key: i.id,
        cells: [
          i.number,
          i.dueDate,
          inr(invoiceOutstanding(db, i)),
          <NumberField label={`Allocate to ${i.number}`} isLabelHidden width={140} min={0} step={0.01} value={amounts[i.id] ?? 0} onChange={(v) => onChange({ ...amounts, [i.id]: v })} />,
        ],
      }))}
    />
  );
});

/** How the money moved, and its reference when the method asks for one. */
const MethodFields = defineComponent((props: { method: string; reference: string; onMethod: (v: string) => void; onReference: (v: string) => void }) => () => {
  const methods = activeCodes(useDb(), 'methods');
  const needsReference = !!methods.find((m) => m.name === props.method)?.needsReference;
  return (
    <>
      <SelectField label="Method" value={props.method} onChange={(v) => props.onMethod(v ?? '')} options={methods.map((m) => ({ value: m.name, label: m.name, description: m.description }))} />
      <TextField
        label="Reference"
        labelTooltip={FIELD_HELP['Reference']}
        description="UTR or cheque number"
        isOptional={!needsReference}
        isRequired={needsReference}
        value={props.reference}
        onChange={props.onReference}
      />
    </>
  );
});

/** #/payments/refund?invoice=…: pays back the credit a return left on a paid invoice. */
export const RefundNew = defineComponent(() => {
  const db = useDb();
  const router = useRouter();
  const { run, alert } = useAction();
  const { query } = useRoute();
  const invoice = db.invoices.find((i) => i.id === query.invoice);
  const date = shallowRef(today());
  const amount = shallowRef(invoice ? refundable(db, invoice) : 0);
  const method = shallowRef<Payment['method']>(activeCodes(db, 'methods')[0]?.name ?? '');
  const reference = shallowRef('');
  return () => {
    const db = useDb();
    const party = usePartyName();
    const inv = db.invoices.find((i) => i.id === query.invoice);
    if (!inv || refundable(db, inv) <= 0) return <EmptyState title="Nothing to refund" description="A refund starts from a paid sales invoice whose goods came back." />;
    const save = () => {
      const p = run((d, role) => recordRefund(d, role, { invoiceId: inv.id, date: date.value, amount: amount.value, method: method.value, reference: reference.value }));
      if (p) router.push(`/payments/${p.id}`);
    };
    return (
      <Page
        title="Refund to customer"
        subtitle={`${party(inv.partyId)}, ${inv.number}. ${inr(refundable(db, inv))} can be refunded.`}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Post refund" tooltip={ACTION_HELP['Post refund']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <DateField label="Date" value={date.value} onChange={(v) => (date.value = v)} />
          <NumberField label="Amount" units="₹" min={0} step={0.01} value={amount.value} onChange={(v) => (amount.value = v)} />
          <MethodFields method={method.value} reference={reference.value} onMethod={(v) => (method.value = v)} onReference={(v) => (reference.value = v)} />
        </div>
      </Page>
    );
  };
});

export const PaymentNew = defineComponent(() => {
  const db = useDb();
  const router = useRouter();
  const { run, alert } = useAction();
  const { query } = useRoute();
  // Opened from an invoice's Create menu: start with that invoice's party and outstanding amount.
  const invoice = db.invoices.find((i) => i.id === query.invoice);
  const due = invoice ? Math.max(0, invoiceOutstanding(db, invoice)) : 0;
  const partyId = shallowRef(invoice?.partyId ?? '');
  const date = shallowRef(today());
  const amount = shallowRef(due);
  const method = shallowRef<Payment['method']>(activeCodes(db, 'methods')[0]?.name ?? '');
  const reference = shallowRef('');
  const alloc = shallowRef<Record<string, number>>(invoice ? { [invoice.id]: due } : {});
  return () => {
    const { direction } = useRoute().params as Record<string, string | undefined> as { direction: 'in' | 'out' };
    const save = () => {
      const allocations = Object.entries(alloc.value).map(([invoiceId, a]) => ({ invoiceId, amount: a }));
      const p = run((d, role) => recordPayment(d, role, { direction, partyId: partyId.value, date: date.value, amount: amount.value, method: method.value, reference: reference.value, allocations }));
      if (p) router.push(`/payments/${p.id}`);
    };
    return (
      <Page
        title={direction === 'in' ? 'Record customer receipt' : 'Record supplier payment'}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Post" tooltip={ACTION_HELP['Post']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <PartySelect
            kind={direction === 'in' ? 'customer' : 'supplier'}
            value={partyId.value}
            onChange={(id) => {
              partyId.value = id;
              alloc.value = {};
            }}
          />
          <DateField label="Date" value={date.value} onChange={(v) => (date.value = v)} />
          <NumberField label="Amount" units="₹" min={0} step={0.01} value={amount.value} onChange={(v) => (amount.value = v)} />
          <MethodFields method={method.value} reference={reference.value} onMethod={(v) => (method.value = v)} onReference={(v) => (reference.value = v)} />
        </div>
        {partyId.value && (
          <Block title="Allocate to invoices">
            <p class="text-p-base text-ink-gray-6">Optional. Whatever you don't allocate stays on the payment as unallocated.</p>
            <AllocationTable partyId={partyId.value} kind={direction === 'in' ? 'sales' : 'purchase'} amounts={alloc.value} onChange={(v) => (alloc.value = v)} />
          </Block>
        )}
      </Page>
    );
  };
});

export const PaymentDetail = defineComponent(() => {
  const { run, alert } = useAction();
  const alloc = shallowRef<Record<string, number>>({});
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const party = usePartyName();
    const canPay = useCan('payment.record');
    const p = db.payments.find((x) => x.id === id);
    if (!p) return <EmptyState title="Payment not found" />;
    const allocateMore = () => {
      const ok = run((d, role) => {
        Object.entries(alloc.value)
          .filter(([, a]) => a > 0)
          .forEach(([invoiceId, a]) => allocatePayment(d, role, p.id, invoiceId, a));
        return true;
      });
      if (ok) alloc.value = {};
    };
    const unallocated = paymentUnallocated(p);
    return (
      <Page
        title={`${paymentType(p)} ${p.number}`}
        subtitle={party(p.partyId)}
        actions={<Button label={p.direction === 'in' ? 'Print receipt' : 'Print voucher'} tooltip={ACTION_HELP['Print receipt']} route={`/payments/${p.id}/print`} />}>
        {alert()}
        <Facts
          items={[
            ['Date', p.date],
            ['Method', p.method],
            ['Reference', p.reference || '—'],
            ['Amount', inr(p.amount)],
            ...(p.isRefund ? [] : [['Unallocated', inr(unallocated)] as [string, string]]),
          ]}
        />
        <Block title={p.isRefund ? 'Refunded on' : 'Allocations'}>
          <DataTable
            columns={['Invoice', 'Amount']}
            empty="Not allocated to any invoice"
            rows={p.allocations.map((a) => {
              const inv = db.invoices.find((i) => i.id === a.invoiceId)!;
              return {
                key: a.invoiceId,
                cells: [
                  <a class="text-ink-blue-link hover:underline" href={`#/invoices/${inv.id}`}>
                    {inv.number}
                  </a>,
                  inr(Math.abs(a.amount)),
                ],
              };
            })}
          />
        </Block>
        {canPay && unallocated > 0 && (
          <Block title="Allocate the unallocated balance" actions={<Button label="Allocate" tooltip={ACTION_HELP['Allocate']} onClick={allocateMore} variant="solid" />}>
            <AllocationTable partyId={p.partyId} kind={p.direction === 'in' ? 'sales' : 'purchase'} amounts={alloc.value} onChange={(v) => (alloc.value = v)} />
          </Block>
        )}
      </Page>
    );
  };
});
