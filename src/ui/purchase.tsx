import { defineComponent, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Alert } from 'frappe-ui';
import { useDb } from '../domain/store';
import { docTaxable, r3, sum, today, type LineInput } from '../domain/core';
import { approvePo, cancelOrClosePo, defaultShipping, poDisplayStatus, poLineReceivedKg, rejectPo, revisePo, savePo, sendPo, submitPo } from '../domain/services/procurement';
import { cancelGrn, createGrn, postGrn, recordQc } from '../domain/services/receiving';
import { autoBillNo, billableKg, createPurchaseInvoice } from '../domain/services/finance';
import type { GoodsReceipt, GrnLine, PoShipping } from '../domain/types';
import { roleLabel } from '../domain/permissions';
import {
  Button, Block,
  CreateMenu,
  DataTable,
  DateField,
  Facts,
  LineEditor,
  OnCard,
  Page,
  PartySelect,
  StatusLabel,
  docLink,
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
  useRole,
  TextField,
  NumberField,
  EmptyState,
} from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';
import { DocConnections } from './connections';

const entered = (l: { qty: number; unit: string; bagKg?: number }) => `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''}`;

export const PoList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Purchase Orders" actions={useCan('po.create') && <Button label="New purchase order" tooltip={ACTION_HELP['New purchase order']} variant="solid" route="/purchase/new" />}>
      <DataTable
        columns={['PO', 'Supplier', 'Order date', 'Expected', 'Value (taxable)', 'Status']}
        hasSearch
        empty="No purchase orders yet"
        emptyHint="Create one with New purchase order; it starts as a draft."
        rows={[...db.pos].reverse().map((po) => ({
          key: po.id,
          cells: [
            <a class="text-ink-blue-link hover:underline" href={`#/purchase/${po.id}`}>
              {po.number}
            </a>,
            party(po.supplierId),
            po.orderDate,
            po.expectedDate,
            inr(docTaxable(po.lines)),
            <StatusLabel status={poDisplayStatus(db, po)} />,
          ],
        }))}
      />
    </Page>
  );
});

export const PoForm = defineComponent(() => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const po = id ? db.pos.find((p) => p.id === id) : undefined;
  const role = useRole();
  const router = useRouter();
  const { run, alert } = useAction();
  const supplierId = shallowRef(po?.supplierId ?? '');
  const orderDate = shallowRef(po?.orderDate ?? today());
  const expectedDate = shallowRef(po?.expectedDate ?? today());
  const remarks = shallowRef(po?.remarks ?? '');
  const lines = shallowRef<LineInput[]>(po?.lines.map((l) => ({ ...l })) ?? [blankLine()]);
  const shipping = shallowRef<PoShipping>(po?.shipping ?? defaultShipping(db, '', today(), roleLabel(db, role)));
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const po = id ? db.pos.find((p) => p.id === id) : undefined;
    const ship = (patch: Partial<PoShipping>) => (shipping.value = { ...shipping.value, ...patch });
    const supplier = db.parties.find((p) => p.id === supplierId.value);
    // Picking a supplier fills ship-from and payment terms, but never overwrites what was typed.
    const pickSupplier = (sid: string) => {
      supplierId.value = sid;
      const d = defaultShipping(db, sid, orderDate.value);
      ship({ shipFrom: shipping.value.shipFrom || d.shipFrom, terms: shipping.value.terms || d.terms });
    };
    const save = () => {
      const saved = run((d, role) =>
        savePo(d, role, { supplierId: supplierId.value, orderDate: orderDate.value, expectedDate: expectedDate.value, remarks: remarks.value, lines: lines.value, shipping: shipping.value }, id),
      );
      if (saved) router.push(`/purchase/${saved.id}`);
    };
    return (
      <Page
        title={po ? `Edit ${po.number}` : 'New purchase order'}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Save draft" tooltip={ACTION_HELP['Save draft']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Block title="Supplier">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <PartySelect kind="supplier" value={supplierId.value} onChange={pickSupplier} />
            <TextField label="Remarks / quality terms" labelTooltip={FIELD_HELP['Remarks / quality terms']} isOptional value={remarks.value} onChange={(v) => (remarks.value = v)} />
          </div>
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
          value={shipping.value}
          onChange={(v) => (shipping.value = v)}
          dates={
            <>
              <DateField label="PO date" value={orderDate.value} onChange={(v) => (orderDate.value = v)} />
              <DateField label="Delivery date" labelTooltip={FIELD_HELP['Expected delivery']} value={expectedDate.value} onChange={(v) => (expectedDate.value = v)} />
            </>
          }
        />
        <Block title="Lines">
          <LineEditor lines={lines.value} onChange={(v) => (lines.value = v)} priceKind="buying" partyId={supplierId.value} />
        </Block>
        <Block title="People & charges">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <TextField label="Requisitioner" labelTooltip={FIELD_HELP['Requisitioner']} value={shipping.value.requisitioner} onChange={(v) => ship({ requisitioner: v })} />
            <TextField label="Ship-to attention" labelTooltip={FIELD_HELP['Ship-to attention']} isOptional value={shipping.value.shipToAttn} onChange={(v) => ship({ shipToAttn: v })} />
            <NumberField label="S&H" labelTooltip={FIELD_HELP['S&H']} units="₹" min={0} step={0.01} value={shipping.value.charges} onChange={(v) => ship({ charges: v })} />
            <NumberField
              label="Other charges"
              labelTooltip={FIELD_HELP['Other charges']}
              units="₹"
              min={0}
              step={0.01}
              value={shipping.value.otherCharges}
              onChange={(v) => ship({ otherCharges: v })}
            />
          </div>
        </Block>
      </Page>
    );
  };
});

export const PoDetail = defineComponent(() => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const party = usePartyName();
    const ig = useItemGrade();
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
            <Button label="Print PO" tooltip={ACTION_HELP['Print PO']} route={`/purchase/${po.id}/print`} />
            {open && canApprove && (
              <Button
                label={status === 'Partially Received' ? 'Close balance' : 'Cancel PO'}
                onClick={() => reason.ask(status === 'Partially Received' ? 'Close the open balance' : 'Cancel this PO', (why) => run((d, r) => cancelOrClosePo(d, r, po.id, why)))}
                theme="red"
              />
            )}
            {po.status === 'Draft' && canCreate && (
              <>
                <Button label="Edit" tooltip={ACTION_HELP['Edit']} route={`/purchase/${po.id}/edit`} />
                <Button label="Submit" tooltip={ACTION_HELP['Submit']} onClick={() => run((d, r) => submitPo(d, r, po.id))} variant="solid" />
              </>
            )}
            {po.status === 'Rejected' && canCreate && <Button label="Revise" tooltip={ACTION_HELP['Revise']} onClick={() => run((d, r) => revisePo(d, r, po.id))} variant="solid" />}
            {po.status === 'Submitted' && canApprove && (
              <>
                <Button label="Reject" tooltip={ACTION_HELP['Reject']} onClick={() => reason.ask('Reject this PO', (why) => run((d, r) => rejectPo(d, r, po.id, why)))} theme="red" />
                <Button label="Approve" tooltip={ACTION_HELP['Approve']} onClick={() => run((d, r) => approvePo(d, r, po.id))} variant="solid" />
              </>
            )}
            <CreateMenu options={['Approved', 'Sent', 'Partially Received'].includes(status) && canReceive ? [{ label: 'Goods receipt', route: `/grn/new?po=${po.id}` }] : []} isSecondary={po.status === 'Approved' && canSend} />
            {po.status === 'Approved' && canSend && (
              <Button label="Mark sent to supplier" tooltip={ACTION_HELP['Mark sent to supplier']} onClick={() => run((d, r) => sendPo(d, r, po.id))} variant="solid" />
            )}
          </>
        }>
        {alert()}
        {reason.element()}
        {po.status === 'Submitted' && po.approvalReasons.length > 0 && <Alert theme="amber" title="Waiting for approval" description={po.approvalReasons.join('. ')} />}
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
            columns={['Item / grade', 'Entered', 'Ordered', 'Received, less rejected', 'Balance', 'Rate ₹/kg', 'Disc %']}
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
            rows={grns.map((g) => ({
              key: g.id,
              cells: [
                <a class="text-ink-blue-link hover:underline" href={`#/grn/${g.id}`}>
                  {g.number}
                </a>,
                g.receivedAt.slice(0, 10),
                kg(g.lines.reduce((a, l) => a + l.netKg, 0)),
                <StatusLabel status={g.status} />,
              ],
            }))}
          />
        </Block>
        <DocConnections poId={po.id} self={po.id} />
      </Page>
    );
  };
});

export const GrnList = defineComponent(() => () => {
  const db = useDb();
  const party = usePartyName();
  return (
    <Page title="Goods Receipts" subtitle="Receive goods from an approved or sent purchase order.">
      <DataTable
        columns={['GRN', 'PO', 'Supplier', 'Received', 'Net kg', 'Status']}
        hasSearch
        empty="No goods received yet"
        emptyHint="Open an approved or sent PO and choose Receive goods when the truck arrives."
        rows={[...db.grns].reverse().map((g) => {
          const po = db.pos.find((p) => p.id === g.poId)!;
          return {
            key: g.id,
            cells: [
              <a class="text-ink-blue-link hover:underline" href={`#/grn/${g.id}`}>
                {g.number}
              </a>,
              <a class="text-ink-blue-link hover:underline" href={`#/purchase/${po.id}`}>
                {po.number}
              </a>,
              party(po.supplierId),
              g.receivedAt.slice(0, 10),
              kg(g.lines.reduce((a, l) => a + l.netKg, 0)),
              <StatusLabel status={g.status} />,
            ],
          };
        })}
      />
    </Page>
  );
});

export const GrnNew = defineComponent(() => {
  const route = useRoute();
  const db = useDb();
  const po = db.pos.find((p) => p.id === route.query.po);
    const router = useRouter();
  const { run, alert } = useAction();
  const receivedAt = shallowRef(today());
  const freight = shallowRef(0);
  const rows = shallowRef((po?.lines ?? []).map((l) => ({ poLineId: l.id, grossKg: 0, tareKg: 0, packages: 0, supplierLot: '' })));
  return () => {
    const db = useDb();
    const ig = useItemGrade();
    const po = db.pos.find((p) => p.id === route.query.po);
    if (!po) return <EmptyState title="Choose a purchase order" description='Open an approved purchase order and choose "Receive goods".' />;
    const set = (i: number, patch: Partial<(typeof rows.value)[number]>) => (rows.value = rows.value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    const save = () => {
      const g = run((d, role) => createGrn(d, role, { poId: po.id, receivedAt: receivedAt.value, freight: freight.value, lines: rows.value }));
      if (g) router.push(`/grn/${g.id}`);
    };
    return (
      <Page
        title="Receive goods"
        subtitle={`Against ${po.number}`}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Create GRN" tooltip={ACTION_HELP['Create GRN']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <OnCard padding="p-4">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DateField label="Received on" value={receivedAt.value} onChange={(v) => (receivedAt.value = v)} />
            <NumberField
              label="Freight / unloading"
              labelTooltip={FIELD_HELP['Freight / unloading']}
              units="₹"
              description="Spread over the lots by kg"
              value={freight.value}
              min={0}
              onChange={(v) => (freight.value = v)}
            />
          </div>
        </OnCard>
        <Block title="Weighment">
          <DataTable
            columns={['Item / grade', 'Open balance', 'Gross kg', 'Tare kg', 'Net kg', 'Packages', 'Supplier lot']}
            rows={po.lines.map((l, i) => ({
              key: l.id,
              cells: [
                ig(l.itemId, l.gradeId),
                kg(r3(Math.max(0, l.baseKg - poLineReceivedKg(db, l.id)))),
                <NumberField label="Gross kg" isLabelHidden width={110} min={0} step={0.001} value={rows.value[i].grossKg} onChange={(v) => set(i, { grossKg: v })} />,
                <NumberField label="Tare kg" isLabelHidden width={100} min={0} step={0.001} value={rows.value[i].tareKg} onChange={(v) => set(i, { tareKg: v })} />,
                kg(r3(rows.value[i].grossKg - rows.value[i].tareKg)),
                <NumberField label="Packages" isLabelHidden width={90} min={0} isIntegerOnly value={rows.value[i].packages} onChange={(v) => set(i, { packages: v })} />,
                <TextField label="Supplier lot" isLabelHidden width={130} value={rows.value[i].supplierLot} onChange={(v) => set(i, { supplierLot: v })} />,
              ],
            }))}
          />
        </Block>
      </Page>
    );
  };
});

const QcForm = defineComponent((props: { grn: GoodsReceipt; line: GrnLine }) => {
  const { run, alert } = useAction();
  const results = shallowRef<Record<string, number>>(props.line.qc?.results ?? {});
  const acceptedKg = shallowRef(props.line.qc?.acceptedKg ?? props.line.netKg);
  const rejectedKg = shallowRef(props.line.qc?.rejectedKg ?? 0);
  const heldKg = shallowRef(props.line.qc?.heldKg ?? 0);
  const remarks = shallowRef(props.line.qc?.remarks ?? '');
  return () => {
    const { grn, line } = props;
    const db = useDb();
    const item = db.items.find((i) => i.id === line.itemId)!;
    return (
      <section class="flex flex-col gap-4 border-t border-outline-gray-2 pt-4 first-of-type:border-t-0 first-of-type:pt-0">
        <div class="flex items-center justify-between">
          <h3 class="font-semibold text-ink-gray-9">QC — {item.name} / {db.grades.find((g) => g.id === line.gradeId)?.code}</h3>
          <span class="tabular-nums text-ink-gray-6">Net {kg(line.netKg)}</span>
        </div>
        {alert()}
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {item.qualityParams.map((p) => {
            const v = results.value[p.name];
            const bad = v !== undefined && ((p.max !== undefined && v > p.max) || (p.min !== undefined && v < p.min));
            const spec = `${p.min !== undefined ? `≥ ${p.min}` : ''}${p.max !== undefined ? `≤ ${p.max}` : ''}`;
            return (
              <NumberField
                key={p.name}
                label={p.name}
                description={`Spec ${spec}`}
                value={v}
                step={0.01}
                onChange={(n) => (results.value = { ...results.value, [p.name]: n })}
                warning={bad ? 'Out of spec' : undefined}
              />
            );
          })}
        </div>
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField label="Accepted kg" labelTooltip={FIELD_HELP['Accepted kg']} min={0} step={0.001} value={acceptedKg.value} onChange={(v) => (acceptedKg.value = v)} />
          <NumberField label="Rejected kg" labelTooltip={FIELD_HELP['Rejected kg']} min={0} step={0.001} value={rejectedKg.value} onChange={(v) => (rejectedKg.value = v)} />
          <NumberField
            label="Held kg"
            labelTooltip={FIELD_HELP['Held kg']}
            description="Quarantine, pending results"
            min={0}
            step={0.001}
            value={heldKg.value}
            onChange={(v) => (heldKg.value = v)}
          />
          <TextField label="Remarks" isOptional value={remarks.value} onChange={(v) => (remarks.value = v)} />
        </div>
        <div class="flex items-center justify-end">
          <Button
            label="Save QC result"
            tooltip={ACTION_HELP['Save QC result']}
            onClick={() =>
              run((d, r) => recordQc(d, r, grn.id, line.id, { results: results.value, acceptedKg: acceptedKg.value, rejectedKg: rejectedKg.value, heldKg: heldKg.value, remarks: remarks.value }))
            }
          />
        </div>
      </section>
    );
  };
});

export const GrnDetail = defineComponent(() => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  return () => {
    const { id } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const ig = useItemGrade();
    const party = usePartyName();
    const canQc = useCan('qc.record');
    const canPost = useCan('grn.post');
    const canInvoice = useCan('invoice.purchase');
    const grn = db.grns.find((g) => g.id === id);
    if (!grn) return <EmptyState title="GRN not found" />;
    const po = db.pos.find((p) => p.id === grn.poId)!;
    const invoices = db.invoices.filter((i) => i.kind === 'purchase' && i.sourceId === grn.id);
    const toBill = r3(sum(grn.lines.map((l) => billableKg(db, grn, l))));
    const isOpen = grn.status === 'Inspection Pending' || grn.status === 'Inspected';
    return (
      <Page
        title={grn.number}
        status={grn.status}
        subtitle={party(po.supplierId)}
        actions={
          <>
            {grn.status !== 'Cancelled' && !invoices.length && canPost && <Button label="Cancel receipt" tooltip={ACTION_HELP['Cancel receipt']} onClick={() => reason.ask(`Cancel ${grn.number}`, (why) => run((d, r) => cancelGrn(d, r, grn.id, why)))} theme="red" />}
            {grn.status === 'Inspected' && canPost && <Button label="Post to stock" tooltip={ACTION_HELP['Post to stock']} onClick={() => run((d, r) => postGrn(d, r, grn.id))} variant="solid" />}
            <CreateMenu options={grn.status === 'Posted' && (!invoices.length || toBill > 0) && canInvoice ? [{ label: 'Supplier invoice', route: `/invoices/purchase/new?grn=${grn.id}` }] : []} />
          </>
        }>
        {alert()}
        {reason.element()}
        <Facts
          items={[
            [
              'PO',
              <a class="text-ink-blue-link hover:underline" href={`#/purchase/${po.id}`}>
                {po.number}
              </a>,
            ],
            ['Received', grn.receivedAt.slice(0, 10)],
            ['Freight', inr(grn.freight)],
            [
              'Invoice',
              invoices.length ? <span class="flex flex-wrap gap-x-3">{invoices.map((i) => docLink(`/invoices/${i.id}`, i.number))}</span> : '—',
            ],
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
                  ig(l.itemId, l.gradeId),
                  kg(l.grossKg),
                  kg(l.tareKg),
                  kg(l.netKg),
                  l.packages,
                  l.supplierLot || '—',
                  l.qc ? kg(l.qc.acceptedKg) : <StatusLabel status="Inspection Pending" />,
                  l.qc ? kg(l.qc.rejectedKg) : '',
                  l.qc ? kg(l.qc.heldKg) : '',
                  lot ? (
                    <a class="text-ink-blue-link hover:underline" href={`#/reports/trace/${lot.id}`}>
                      {lot.code}
                    </a>
                  ) : (
                    '—'
                  ),
                ],
              };
            })}
          />
        </Block>
        {isOpen && canQc && (
          <Block title="Quality inspection">
            {grn.lines.map((l) => (
              <QcForm key={l.id} grn={grn} line={l} />
            ))}
          </Block>
        )}
        <DocConnections poId={po.id} self={grn.id} />
      </Page>
    );
  };
});

export const PurchaseInvoiceNew = defineComponent(() => {
  const route = useRoute();
  const db = useDb();
  const grn = db.grns.find((g) => g.id === route.query.grn);
  const po = grn && db.pos.find((p) => p.id === grn.poId);
    const router = useRouter();
  const { run, alert } = useAction();
  const supplierInvoiceNo = shallowRef(po ? autoBillNo(db, po.supplierId) : '');
  const date = shallowRef(today());
  const rows = shallowRef((grn?.lines ?? []).map((l) => ({ grnLineId: l.id, kg: billableKg(db, grn!, l), rate: po?.lines.find((pl) => pl.id === l.poLineId)?.rate ?? 0 })));
  return () => {
    const db = useDb();
    const ig = useItemGrade();
    const grn = db.grns.find((g) => g.id === route.query.grn);
    const po = grn && db.pos.find((p) => p.id === grn.poId);
    if (!grn || !po) return <EmptyState title="Choose a GRN" description='Open a posted GRN and choose Create, then Supplier invoice.' />;
    const set = (i: number, patch: Partial<(typeof rows.value)[number]>) => (rows.value = rows.value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    const save = () => {
      const inv = run((d, role) => createPurchaseInvoice(d, role, { grnId: grn.id, supplierInvoiceNo: supplierInvoiceNo.value, date: date.value, lines: rows.value }));
      if (inv) router.push(`/invoices/${inv.id}`);
    };
    return (
      <Page
        title="Supplier invoice"
        subtitle={`For ${grn.number}`}
        actions={
          <>
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={() => router.back()} />
            <Button label="Post purchase invoice" tooltip={ACTION_HELP['Post purchase invoice']} onClick={save} variant="solid" />
          </>
        }>
        {alert()}
        <Alert theme="blue" title="Three-way match" description="Quantity and rate start at the accepted kg not billed yet and the PO rate. Any difference is flagged on the invoice." />
        <OnCard padding="p-4">
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <TextField
              label="Supplier's invoice number"
              labelTooltip={FIELD_HELP["Supplier's invoice number"]}
              description="Filled in from the supplier's code. If their bill has its own number, type that instead: GST claims need it."
              value={supplierInvoiceNo.value}
              onChange={(v) => (supplierInvoiceNo.value = v)}
            />
            <DateField label="Invoice date" value={date.value} onChange={(v) => (date.value = v)} />
          </div>
        </OnCard>
        <DataTable
          columns={['Item / grade', 'To bill', 'Invoiced kg', 'Rate ₹/kg']}
          rows={grn.lines.map((l, i) => ({
            key: l.id,
            cells: [
              ig(l.itemId, l.gradeId),
              kg(billableKg(db, grn, l)),
              <NumberField label="Invoiced kg" isLabelHidden width={120} min={0} step={0.001} value={rows.value[i].kg} onChange={(v) => set(i, { kg: v })} />,
              <NumberField label="Rate" isLabelHidden width={110} min={0} step={0.01} value={rows.value[i].rate} onChange={(v) => set(i, { rate: v })} />,
            ],
          }))}
        />
      </Page>
    );
  };
});
