import { defineComponent } from 'vue';
import { useRoute } from 'vue-router';
import { Alert } from 'frappe-ui';
import { useDb } from '../domain/store';
import { roleLabel } from '../domain/permissions';
import { lineTaxable } from '../domain/core';
import { poTotals } from '../domain/services/procurement';
import { inr, kg, EmptyState } from './shared';
import { Block, DocHeader, End, Head, OfficeAddress, PrintPage, TermsGrid, Total, dash } from './printDoc';

/** The purchase order as a document, laid out like "Purchase Order template - Doc.pdf". Print or save as PDF from the browser. */
export const PoPrint = defineComponent(() => () => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const po = db.pos.find((p) => p.id === id);
  if (!po) return <EmptyState title="PO not found" />;
  const c = db.company;
  const v = db.parties.find((p) => p.id === po.supplierId)!;
  const s = po.shipping;
  const t = poTotals(db, po);
  const isDraft = po.status === 'Draft' || po.status === 'Submitted';
  const approval = [...db.audit].reverse().find((a) => a.entity === 'po' && a.entityId === po.id && (a.action === 'approve' || (a.action === 'submit' && a.after === 'Approved')));
  const approvedBy = approval ? (approval.action === 'approve' ? roleLabel(db, approval.role) : 'Within approval limit') : '';
  const item = (itemId: string) => db.items.find((i) => i.id === itemId)!;
  const grade = (gradeId: string) => db.grades.find((g) => g.id === gradeId)!;
  return (
    <PrintPage
      backLabel="Back to PO"
      fileName={po.number}
      backRoute={`/purchase/${po.id}`}
      notice={isDraft && <Alert theme="amber" title="This PO is not approved yet" description="It prints marked DRAFT. Send the supplier the approved version." />}>
      <DocHeader title="PURCHASE ORDER" date={po.orderDate} note={isDraft ? 'DRAFT – not approved' : undefined} />

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <OfficeAddress c={c} />
        <Block title="To :">
          <span class="font-semibold">{v.name}</span>
          {v.contactName && <span>Attn: {v.contactName}</span>}
          <span>{dash(v.address)}</span>
          <span>{[v.city, v.state, v.pincode].filter(Boolean).join(', ')}</span>
          <span>{dash(v.phone)}</span>
          <span>GSTIN {dash(v.gstin)}</span>
        </Block>
      </div>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">P.O. Number</span>
          <span class="font-semibold text-ys-red">{po.number}</span>
          <span class="text-ink-gray-6">Status: {po.status}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">Total :</span>
          <h2 class="text-lg text-ink-gray-9 font-bold">{inr(t.total)}</h2>
        </div>
      </div>

      {s && (
        <TermsGrid
          t={s}
          dates={[
            ['PO date', po.orderDate],
            ['Delivery date', po.expectedDate],
          ]}
        />
      )}

      <div class="flex flex-col gap-0">
        <hr class="border-t-2 border-ys-red" />
        <table class="w-full text-base">
          <thead>
            <tr>
              <Head>ITEM DESCRIPTION</Head>
              <Head isEnd>UNIT PRICE</Head>
              <Head isEnd>QTY</Head>
              <Head isEnd>TOTAL</Head>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="py-2 align-top" colspan={4}>
                <hr class="border-t-2 border-ys-red" />
              </td>
            </tr>
            {po.lines.map((l) => {
              const it = item(l.itemId);
              return (
                <tr key={l.id}>
                  <td class="py-2 align-top">
                    <div class="flex flex-col gap-0.5">
                      <span class="font-semibold">
                        {it.name} – {grade(l.gradeId).name}
                      </span>
                      <span class="text-sm text-ink-gray-6">{[`SKU ${it.sku}`, `HSN ${it.hsn}`, `GST ${it.gstPct}%`, l.discountPct ? `Disc ${l.discountPct}%` : ''].filter(Boolean).join(' · ')}</span>
                    </div>
                  </td>
                  <td class="py-2 align-top">
                    <End>
                      <span>{inr(l.rate)}/kg</span>
                    </End>
                  </td>
                  <td class="py-2 align-top">
                    <End>
                      <span>{l.unit === 'kg' ? kg(l.baseKg) : `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''} (${kg(l.baseKg)})`}</span>
                    </End>
                  </td>
                  <td class="py-2 align-top">
                    <End>
                      <span class="font-semibold">{inr(lineTaxable(l.baseKg, l.rate, l.discountPct))}</span>
                    </End>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <hr class="border-t-2 border-ys-red" />
      </div>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <div class="flex flex-col gap-1 justify-end">
          <span>
            {approvedBy || ' '}
            {approval ? ` · ${approval.at.slice(0, 10)}` : ''}
          </span>
          <hr class="border-outline-gray-2" />
          <span class="text-ink-gray-6">Authorized by · Date</span>
        </div>
        <div class="flex flex-col gap-1.5">
          <Total label="SUBTOTAL" value={t.subtotal} />
          {t.igst > 0 ? (
            <Total label="IGST" value={t.igst} />
          ) : (
            <>
              <Total label="CGST" value={t.cgst} />
              <Total label="SGST" value={t.sgst} />
            </>
          )}
          <Total label="S & H" value={t.shipping} />
          <Total label="OTHER" value={t.other} />
          <Total label="TOTAL" value={t.total} isStrong />
        </div>
      </div>

      <section class="bg-surface-gray-1 p-6">
        <div class="grid gap-6 grid-cols-1 sm:grid-cols-3">
          <Block title="Ship To" isAccent>
            {s?.shipToAttn && <span>Attn: {s.shipToAttn}</span>}
            <span class="font-semibold">
              {c.name} – {c.warehouse}
            </span>
            <span class="text-sm">{dash(c.warehouseAddress)}</span>
          </Block>
          <Block title="Requested by" isAccent>
            <span class="text-sm">{dash(s?.requisitioner)}</span>
          </Block>
          <Block title="Terms & Instructions" isAccent>
            <span class="text-sm">{dash(po.remarks)}</span>
            <span class="text-sm text-ink-gray-6">GST rates and split are placeholders until the company's CA validates them.</span>
            <span class="text-sm text-ink-gray-6">Questions? {[c.phone, c.email].filter(Boolean).join(' · ')}</span>
          </Block>
        </div>
      </section>
    </PrintPage>
  );
});
