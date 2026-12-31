import { defineComponent, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import { createReturn, returnableKg } from '../domain/services/returns';
import { refundable } from '../domain/services/finance';
import { Block, Button, DataTable, DateField, EmptyState, Facts, NumberField, Page, TextField, docLink, inr, kg, useAction, useCan, usePartyName } from './shared';
import { DocConnections, invoiceOrder } from './connections';
import { ACTION_HELP } from './help';

export const ReturnList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Returns" subtitle="Goods sent back: credit notes to customers and debit notes to suppliers. Start one from its invoice.">
      <DataTable
        hasSearch
        columns={['Number', 'Type', 'Party', 'Invoice', 'Date', 'kg', 'Total', 'Reason']}
        empty="No returns yet"
        emptyHint="Open a purchase or sales invoice and choose Create, then the return."
        rows={[...db.returns].reverse().map((n) => ({
          key: n.id,
          cells: [
            docLink(`/returns/${n.id}`, n.number),
            n.kind === 'sales' ? 'Credit note' : 'Debit note',
            party(n.partyId),
            docLink(`/invoices/${n.invoiceId}`, n.invoiceNo),
            n.date,
            kg(n.lines.reduce((a, l) => a + l.kg, 0)),
            inr(n.total),
            n.reason,
          ],
        }))}
      />
    </Page>
  );
});

export const ReturnNew = defineComponent(() => {
  const route = useRoute();
  const router = useRouter();
  const { run, alert } = useAction();
  const date = shallowRef(today());
  const reason = shallowRef('');
  const qty = shallowRef<Record<number, number>>({});
  return () => {
    const db = useDb();
    const party = usePartyName();
    const inv = db.invoices.find((i) => i.id === route.query.invoice);
    if (!inv) return <EmptyState title="Choose an invoice" description="Open the invoice the goods were on, then choose Create and the return." />;
    const isSales = inv.kind === 'sales';
    const save = () => {
      const n = run((d, r) => createReturn(d, r, { invoiceId: inv.id, date: date.value, reason: reason.value, lines: Object.entries(qty.value).map(([i, v]) => ({ invoiceLine: Number(i), kg: v })) }));
      if (n) router.push(`/returns/${n.id}`);
    };
    return (
      <Page
        title={isSales ? 'Customer return' : 'Return to supplier'}
        subtitle={`${party(inv.partyId)}, against ${inv.number}`}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label={isSales ? 'Post credit note' : 'Post debit note'} tooltip={ACTION_HELP['Post return']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Block title="Return">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DateField label="Date" value={date.value} onChange={(v) => (date.value = v)} />
            <TextField label="Reason" isRequired value={reason.value} onChange={(v) => (reason.value = v)} />
          </div>
          <p class="text-p-base text-ink-gray-6">
            {isSales ? 'The goods go back into the same lot on QC hold, where QC releases or rejects them.' : 'The goods leave the lot. Stock reserved for customers, and held stock the supplier has not billed, cannot be returned here.'}
          </p>
        </Block>
        <DataTable
          columns={['Item / grade', 'Lot', 'Invoiced kg', 'Can return', 'Return kg', 'Rate ₹/kg']}
          rows={inv.lines.map((l, i) => {
            const max = returnableKg(db, inv, i);
            return {
              key: String(i),
              cells: [
                `${l.itemName} / ${l.gradeName}`,
                db.lots.find((x) => x.id === l.lotId)?.code ?? '—',
                kg(l.kg),
                kg(max),
                <NumberField label={`Return kg of ${l.itemName}`} isLabelHidden width={120} min={0} max={max} step={0.001} isDisabled={max <= 0} value={qty.value[i] ?? 0} onChange={(v) => (qty.value = { ...qty.value, [i]: v })} />,
                inr(l.rate),
              ],
            };
          })}
        />
      </Page>
    );
  };
});

export const ReturnDetail = defineComponent(() => () => {
  const { id } = useRoute().params as Record<string, string>;
  const db = useDb();
  const party = usePartyName();
  const n = db.returns.find((x) => x.id === id);
  if (!n) return <EmptyState title="Return not found" />;
  const inv = db.invoices.find((i) => i.id === n.invoiceId)!;
  const taxes: [string, string][] = n.igst ? [['IGST', inr(n.igst)]] : [['CGST', inr(n.cgst)], ['SGST', inr(n.sgst)]];
  return (
    <Page title={`${n.kind === 'sales' ? 'Credit note' : 'Debit note'} ${n.number}`} subtitle={party(n.partyId)} actions={useCan('payment.record') && refundable(db, inv) > 0 && <Button label="Record refund" tooltip={ACTION_HELP['Record refund']} route={`/payments/refund?invoice=${inv.id}`} variant="solid" />}>
      <Facts items={[['Against invoice', docLink(`/invoices/${n.invoiceId}`, n.invoiceNo)], ['Date', n.date], ['Reason', n.reason]]} />
      <Block title="Lines">
        <DataTable
          columns={['Item / grade', 'Lot', 'kg', 'Rate ₹/kg', 'Disc %', 'Taxable', 'GST %']}
          rows={n.lines.map((l) => {
            const lot = db.lots.find((x) => x.id === l.lotId);
            return { key: String(l.invoiceLine), cells: [`${l.itemName} / ${l.gradeName}`, lot ? docLink(`/reports/trace/${lot.id}`, lot.code) : '—', kg(l.kg), inr(l.rate), l.discountPct, inr(l.taxable), l.gstPct] };
          })}
        />
      </Block>
      <Block title="Totals">
        <Facts items={[['Taxable', inr(n.taxable)], ...taxes, ['Total', inr(n.total)]]} />
      </Block>
      <DocConnections {...invoiceOrder(db, inv)} self={n.id} />
    </Page>
  );
});
