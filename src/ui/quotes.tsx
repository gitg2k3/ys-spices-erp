import { defineComponent, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Badge } from 'frappe-ui';
import { useDb } from '../domain/store';
import { addDays, docTaxable, today, type LineInput } from '../domain/core';
import type { DocLine, SupplierQuote } from '../domain/types';
import {
  cancelRfq, compareQuotes, loseQuotation, orderFromQuotation, orderFromRfq, quotationStatus, recordSupplierQuote, saveQuotation, saveRfq, sendRfq, setQuotationStatus,
} from '../domain/services/quotes';
import {
  Block, Button, CheckField, DataTable, DateField, EditDialog, EmptyState, Facts, LineEditor, NumberField, Page, PartySelect, StatusLabel, TextField,
  blankLine, docLink, inr, kg, useAction, useCan, useItemGrade, partyLabel, usePartyName, useReasonDialog,
} from './shared';
import { DocConnections } from './connections';
import { ACTION_HELP, FIELD_HELP } from './help';

const entered = (l: DocLine) => (l.unit === 'bag' ? `${l.qty} bag × ${l.bagKg} kg` : `${l.qty} ${l.unit}`);

export const RfqList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page
      title="Supplier Enquiries"
      subtitle="Ask several suppliers for a price, compare what each would cost landed, and order from the best."
      actions={useCan('rfq.create') && <Button label="New enquiry" tooltip={ACTION_HELP['New enquiry']} variant="solid" route="/rfq/new" />}>
      <DataTable
        hasSearch
        columns={['Enquiry', 'Date', 'Required by', 'Suppliers', 'Quotes in', 'Status']}
        empty="No enquiries yet"
        emptyHint="Create one with New enquiry, then record each supplier's quote."
        rows={[...db.rfqs].reverse().map((q) => ({
          key: q.id,
          cells: [docLink(`/rfq/${q.id}`, q.number), q.date, q.requiredBy, q.supplierIds.map(party).join(', '), `${q.quotes.length} of ${q.supplierIds.length}`, <StatusLabel status={q.status} />],
        }))}
      />
    </Page>
  );
});

export const RfqForm = defineComponent(() => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const rfq = useDb().rfqs.find((q) => q.id === id);
  const router = useRouter();
  const { run, alert } = useAction();
  const form = shallowRef({
    date: rfq?.date ?? today(), requiredBy: rfq?.requiredBy ?? addDays(today(), 14), supplierIds: rfq?.supplierIds ?? [], remarks: rfq?.remarks ?? '',
    lines: (rfq?.lines ?? [blankLine()]) as LineInput[],
  });
  const set = (patch: Partial<typeof form.value>) => (form.value = { ...form.value, ...patch });
  const save = () => {
    const saved = run((d, role) => saveRfq(d, role, form.value, id));
    if (saved) router.push(`/rfq/${saved.id}`);
  };
  return () => {
    const f = form.value;
    const suppliers = useDb().parties.filter((p) => p.kind === 'supplier' && p.active && p.approval === 'Approved');
    return (
      <Page
        title={rfq ? `Edit ${rfq.number}` : 'New enquiry'}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Save draft" tooltip={ACTION_HELP['Save draft']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Block title="Enquiry">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DateField label="Date" value={f.date} onChange={(v) => set({ date: v })} />
            <DateField label="Required by" labelTooltip={FIELD_HELP['Required by']} value={f.requiredBy} onChange={(v) => set({ requiredBy: v })} />
            <TextField label="Remarks / quality terms" labelTooltip={FIELD_HELP['Remarks / quality terms']} isOptional value={f.remarks} onChange={(v) => set({ remarks: v })} />
          </div>
        </Block>
        <Block title="Suppliers to ask">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {suppliers.map((s) => (
              <CheckField
                key={s.id}
                label={partyLabel(s)}
                description={`${s.city}, ${s.state}`}
                value={f.supplierIds.includes(s.id)}
                onChange={(on) => set({ supplierIds: on ? [...f.supplierIds, s.id] : f.supplierIds.filter((x) => x !== s.id) })}
              />
            ))}
          </div>
        </Block>
        <Block title="Lines">
          <LineEditor isQtyOnly lines={f.lines} onChange={(v) => set({ lines: v })} />
        </Block>
      </Page>
    );
  };
});

export const RfqDetail = defineComponent(() => {
  const { id } = useRoute().params as Record<string, string>;
  const router = useRouter();
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const editing = shallowRef<SupplierQuote | null>(null);
  const setQuote = (patch: Partial<SupplierQuote>) => (editing.value = editing.value && { ...editing.value, ...patch });
  const saveQuote = () => {
    const q = editing.value;
    if (q && run((d, r) => (recordSupplierQuote(d, r, id, q), true))) editing.value = null;
  };
  const order = (supplierId: string) => {
    const po = run((d, r) => orderFromRfq(d, r, id, supplierId));
    if (po) router.push(`/purchase/${po.id}`);
  };
  return () => {
    const db = useDb();
    const party = usePartyName();
    const ig = useItemGrade();
    const canEdit = useCan('rfq.create');
    const canOrder = useCan('po.create');
    const q = db.rfqs.find((x) => x.id === id);
    if (!q) return <EmptyState title="Enquiry not found" />;
    const ranked = compareQuotes(q);
    const best = ranked.find((c) => !c.isExpired);
    const ordered = db.pos.find((p) => p.id === q.poId)?.supplierId;
    const startQuote = (supplierId: string) =>
      (editing.value = q.quotes.find((x) => x.supplierId === supplierId) ?? { supplierId, rates: {}, freight: 0, validTill: addDays(today(), 7), remarks: '' });
    const quoteButton = (supplierId: string, label: string) => q.status === 'Sent' && canEdit && <Button label={label} tooltip={ACTION_HELP['Record quote']} onClick={() => startQuote(supplierId)} variant="ghost" />;
    return (
      <Page
        title={q.number}
        status={q.status}
        subtitle={`Asked ${q.supplierIds.map(party).join(', ')}`}
        actions={
          canEdit && (
            <>
              {(q.status === 'Draft' || q.status === 'Sent') && (
                <Button label="Cancel enquiry" onClick={() => reason.ask('Cancel this enquiry', (why) => run((d, r) => cancelRfq(d, r, q.id, why)))} theme="red" />
              )}
              {q.status === 'Draft' && (
                <>
                  <Button label="Edit" tooltip={ACTION_HELP['Edit']} route={`/rfq/${q.id}/edit`} />
                  <Button label="Mark sent to suppliers" tooltip={ACTION_HELP['Mark sent to suppliers']} onClick={() => run((d, r) => sendRfq(d, r, q.id))} variant="solid" />
                </>
              )}
            </>
          )
        }>
        {!editing.value && alert()}
        {reason.element()}
        <Facts items={[['Date', q.date], ['Required by', q.requiredBy], ['Remarks', q.remarks || '—']]} />
        <Block title="Lines">
          <DataTable columns={['Item / grade', 'Entered', 'Quantity']} rows={q.lines.map((l) => ({ key: l.id, cells: [ig(l.itemId, l.gradeId), entered(l), kg(l.baseKg)] }))} />
        </Block>
        <Block title="Compare quotes">
          <p class="text-p-base text-ink-gray-6">Cheapest first. Landed ₹/kg is the goods plus freight, over the whole quantity, before GST.</p>
          <DataTable
            columns={['Supplier', 'Landed ₹/kg', 'Total', 'Valid till', '', ...q.lines.map((l) => `${ig(l.itemId, l.gradeId)} ₹/kg`), 'Freight', 'Remarks']}
            rows={[
              ...ranked.map(({ quote, total, landedPerKg, isExpired }) => ({
                key: quote.supplierId,
                cells: [
                  <span class="flex items-center gap-2 font-medium">
                    {party(quote.supplierId)}
                    {quote.supplierId === ordered ? <StatusLabel status="Ordered" /> : quote === best?.quote && q.status === 'Sent' && <Badge theme="green" label="Lowest" />}
                  </span>,
                  <span class="font-medium">{inr(landedPerKg)}</span>,
                  inr(total),
                  <span class="flex items-center gap-2">
                    {quote.validTill}
                    {isExpired && q.status === 'Sent' && <StatusLabel status="Expired" />}
                  </span>,
                  <div class="flex gap-2">
                    {quoteButton(quote.supplierId, 'Change quote')}
                    {q.status === 'Sent' && canOrder && !isExpired && (
                      <Button label="Create PO" tooltip={ACTION_HELP['Create PO']} onClick={() => order(quote.supplierId)} variant={quote === best?.quote ? 'solid' : 'ghost'} />
                    )}
                  </div>,
                  ...q.lines.map((l) => inr(quote.rates[l.id])),
                  inr(quote.freight),
                  quote.remarks || '—',
                ],
              })),
              ...q.supplierIds
                .filter((s) => !q.quotes.some((x) => x.supplierId === s))
                .map((s) => ({ key: s, cells: [<span class="font-medium">{party(s)}</span>, '—', '—', 'No quote yet', quoteButton(s, 'Record quote'), ...q.lines.map(() => '—'), '—', '—'] })),
            ]}
          />
        </Block>
        <DocConnections poId={q.poId} self={q.id} />
        <EditDialog title={`Quote from ${party(editing.value?.supplierId ?? '')}`} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={saveQuote} alert={alert()}>
          {editing.value && (
            <>
              {q.lines.map((l) => (
                <NumberField
                  key={l.id}
                  label={`${ig(l.itemId, l.gradeId)}, ${kg(l.baseKg)}`}
                  isRequired
                  units="₹/kg"
                  min={0}
                  step={0.01}
                  value={editing.value!.rates[l.id] ?? 0}
                  onChange={(v) => setQuote({ rates: { ...editing.value!.rates, [l.id]: v } })}
                />
              ))}
              <NumberField label="Freight" labelTooltip={FIELD_HELP['Quoted freight']} units="₹" min={0} step={0.01} value={editing.value.freight} onChange={(v) => setQuote({ freight: v })} />
              <DateField label="Valid till" labelTooltip={FIELD_HELP['Valid till']} value={editing.value.validTill} onChange={(v) => setQuote({ validTill: v })} />
              <TextField label="Remarks" isOptional value={editing.value.remarks} onChange={(v) => setQuote({ remarks: v })} />
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});

export const QuotationList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page
      title="Quotations"
      subtitle="Prices offered to customers. An accepted quotation becomes a draft sales order."
      actions={useCan('quote.create') && <Button label="New quotation" tooltip={ACTION_HELP['New quotation']} variant="solid" route="/quotations/new" />}>
      <DataTable
        hasSearch
        columns={['Quotation', 'Customer', 'Date', 'Valid till', 'Value (taxable)', 'Status']}
        empty="No quotations yet"
        emptyHint="Create one with New quotation; it starts as a draft."
        rows={[...db.quotations].reverse().map((q) => ({
          key: q.id,
          cells: [docLink(`/quotations/${q.id}`, q.number), party(q.customerId), q.date, q.validTill, inr(docTaxable(q.lines)), <StatusLabel status={quotationStatus(q)} />],
        }))}
      />
    </Page>
  );
});

export const QuotationForm = defineComponent(() => {
  const route = useRoute();
  const { id } = route.params as Record<string, string | undefined>;
  const quotation = useDb().quotations.find((q) => q.id === id);
  const router = useRouter();
  const { run, alert } = useAction();
  const form = shallowRef({
    customerId: quotation?.customerId ?? String(route.query.customer ?? ''), date: quotation?.date ?? today(), validTill: quotation?.validTill ?? addDays(today(), 15), remarks: quotation?.remarks ?? '',
    lines: (quotation?.lines ?? [blankLine()]) as LineInput[],
  });
  const set = (patch: Partial<typeof form.value>) => (form.value = { ...form.value, ...patch });
  const save = () => {
    const saved = run((d, role) => saveQuotation(d, role, form.value, id));
    if (saved) router.push(`/quotations/${saved.id}`);
  };
  return () => {
    const f = form.value;
    return (
      <Page
        title={quotation ? `Edit ${quotation.number}` : 'New quotation'}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Save draft" tooltip={ACTION_HELP['Save draft']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Block title="Customer">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <PartySelect kind="customer" value={f.customerId} onChange={(v) => set({ customerId: v })} />
            <DateField label="Date" value={f.date} onChange={(v) => set({ date: v })} />
            <DateField label="Valid till" labelTooltip={FIELD_HELP['Valid till']} value={f.validTill} onChange={(v) => set({ validTill: v })} />
            <TextField label="Remarks" isOptional value={f.remarks} onChange={(v) => set({ remarks: v })} />
          </div>
        </Block>
        <Block title="Lines">
          <LineEditor lines={f.lines} onChange={(v) => set({ lines: v })} priceKind="selling" partyId={f.customerId} />
        </Block>
      </Page>
    );
  };
});

export const QuotationDetail = defineComponent(() => {
  const { id } = useRoute().params as Record<string, string>;
  const router = useRouter();
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const order = () => {
    const so = run((d, r) => orderFromQuotation(d, r, id));
    // The draft opens for editing: the delivery date and shipment terms were not part of the quotation.
    if (so) router.push(`/sales/${so.id}/edit`);
  };
  return () => {
    const db = useDb();
    const party = usePartyName();
    const ig = useItemGrade();
    const canEdit = useCan('quote.create');
    const canOrder = useCan('so.create');
    const q = db.quotations.find((x) => x.id === id);
    if (!q) return <EmptyState title="Quotation not found" />;
    const status = quotationStatus(q);
    return (
      <Page
        title={q.number}
        status={status}
        subtitle={party(q.customerId)}
        actions={
          <>
            {q.status === 'Draft' && canEdit && (
              <>
                <Button label="Edit" tooltip={ACTION_HELP['Edit']} route={`/quotations/${q.id}/edit`} />
                <Button label="Mark sent to customer" tooltip={ACTION_HELP['Mark sent to customer']} onClick={() => run((d, r) => setQuotationStatus(d, r, q.id, 'Sent'))} variant="solid" />
              </>
            )}
            {q.status === 'Sent' && canEdit && (
              <>
                <Button label="Mark lost" tooltip={ACTION_HELP['Mark lost']} onClick={() => reason.ask('Why was it lost?', (why) => run((d, r) => loseQuotation(d, r, q.id, why)))} />
                <Button label="Revise" tooltip={ACTION_HELP['Revise']} onClick={() => run((d, r) => setQuotationStatus(d, r, q.id, 'Draft'))} />
              </>
            )}
            {status === 'Sent' && canOrder && <Button label="Create sales order" tooltip={ACTION_HELP['Create sales order']} onClick={order} variant="solid" />}
          </>
        }>
        {alert()}
        {reason.element()}
        <Facts
          items={[
            ['Date', q.date],
            ['Valid till', q.validTill],
            ['Value (taxable)', inr(docTaxable(q.lines))],
            ['Remarks', q.remarks || '—'],
            ...(q.lostReason ? [['Lost because', q.lostReason] as [string, string]] : []),
          ]}
        />
        <Block title="Lines">
          <DataTable
            columns={['Item / grade', 'Entered', 'Quantity', 'Rate ₹/kg', 'Disc %', 'Taxable']}
            rows={q.lines.map((l) => ({ key: l.id, cells: [ig(l.itemId, l.gradeId), entered(l), kg(l.baseKg), inr(l.rate), l.discountPct, inr(docTaxable([l]))] }))}
          />
        </Block>
        <DocConnections soId={q.soId} self={q.id} />
      </Page>
    );
  };
});
