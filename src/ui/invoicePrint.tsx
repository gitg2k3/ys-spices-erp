import { defineComponent } from 'vue';
import { useRoute } from 'vue-router';
import { useDb } from '../domain/store';
import { invoiceOutstanding, invoicePaid, invoiceReturned, invoiceStatus } from '../domain/services/finance';
import { inr, kg, EmptyState } from './shared';
import { Block, DocHeader, End, Head, OfficeAddress, PrintPage, TermsGrid, Total, dash, longDate } from './printDoc';

/** The sales invoice as a document, in the same style as the printed PO. Print or save as PDF from the browser. */
export const InvoicePrint = defineComponent(() => () => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const inv = db.invoices.find((i) => i.id === id && i.kind === 'sales');
  if (!inv) return <EmptyState title="Sales invoice not found" />;
  const c = db.company;
  const cust = db.parties.find((p) => p.id === inv.partyId)!;
  const dsp = db.dispatches.find((d) => d.id === inv.sourceId);
  const so = dsp && db.sos.find((s) => s.id === dsp.soId);
  const paid = invoicePaid(db, inv);
  const returned = invoiceReturned(db, inv);
  const due = Math.max(0, invoiceOutstanding(db, inv)); // a credit left after a return is on the party's statement
  const lotCode = (lotId?: string) => db.lots.find((l) => l.id === lotId)?.code;
  return (
    <PrintPage backLabel="Back to invoice" backRoute={`/invoices/${inv.id}`} fileName={inv.number}>
      <DocHeader title="TAX INVOICE" date={inv.date} note={due <= 0 ? invoiceStatus(db, inv).toUpperCase() : undefined} />

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <OfficeAddress c={c} />
        <Block title="To :">
          <span class="font-semibold">{cust.name}</span>
          {cust.contactName && <span>Attn: {cust.contactName}</span>}
          <span>{dash(cust.address)}</span>
          <span>{[cust.city, cust.state, cust.pincode].filter(Boolean).join(', ')}</span>
          <span>{dash(cust.phone)}</span>
          <span>GSTIN {dash(cust.gstin)}</span>
        </Block>
      </div>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">Invoice Number</span>
          <span class="font-semibold text-ys-red">{inv.number}</span>
          <span class="text-ink-gray-6">Status: {invoiceStatus(db, inv)}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">Total Due :</span>
          <h2 class="text-lg text-ink-gray-9 font-bold">{inr(due)}</h2>
          <span class="text-ink-gray-6">by {longDate(inv.dueDate)}</span>
        </div>
      </div>

      {so?.terms && (
        <TermsGrid
          t={so.terms}
          dates={[
            ['Order date', so.orderDate],
            ['Requested delivery', so.requestedDate],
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
            {inv.lines.map((l, i) => (
              <tr key={i}>
                <td class="py-2 align-top">
                  <div class="flex flex-col gap-0.5">
                    <span class="font-semibold">
                      {l.itemName} – {l.gradeName}
                    </span>
                    <span class="text-sm text-ink-gray-6">
                      {[`HSN ${l.hsn}`, `GST ${l.gstPct}%`, l.discountPct ? `Disc ${l.discountPct}%` : '', lotCode(l.lotId) ? `Lot ${lotCode(l.lotId)}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                </td>
                <td class="py-2 align-top">
                  <End>
                    <span>{inr(l.rate)}/kg</span>
                  </End>
                </td>
                <td class="py-2 align-top">
                  <End>
                    <span>{kg(l.kg)}</span>
                  </End>
                </td>
                <td class="py-2 align-top">
                  <End>
                    <span class="font-semibold">{inr(l.taxable)}</span>
                  </End>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <hr class="border-t-2 border-ys-red" />
      </div>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <div class="flex flex-col gap-1 justify-end">
          <span>For {c.name}</span>
          <hr class="border-outline-gray-2" />
          <span class="text-ink-gray-6">Authorised signatory</span>
        </div>
        <div class="flex flex-col gap-1.5">
          <Total label="SUBTOTAL" value={inv.taxable} />
          {inv.igst > 0 ? (
            <Total label="IGST" value={inv.igst} />
          ) : (
            <>
              <Total label="CGST" value={inv.cgst} />
              <Total label="SGST" value={inv.sgst} />
            </>
          )}
          <Total label="TOTAL" value={inv.total} isStrong />
          {returned > 0 && <Total label="CREDIT NOTES" value={-returned} />}
          {paid > 0 && <Total label="PAID" value={paid} />}
          <Total label="TOTAL DUE" value={due} isStrong />
        </div>
      </div>

      <section class="bg-surface-gray-1 p-6">
        <div class="grid gap-6 grid-cols-1 sm:grid-cols-3">
          <Block title="Payment" isAccent>
            <span class="text-sm">
              Due by {longDate(inv.dueDate)} ({cust.termsDays} days)
            </span>
            {so?.terms?.terms && <span class="text-sm">Terms: {so.terms.terms}</span>}
            <span class="text-sm">Bank transfer (NEFT/RTGS) or UPI to {c.name}</span>
            <span class="text-sm">Quote invoice {inv.number} with the payment</span>
          </Block>
          <Block title="Dispatch" isAccent>
            <span class="text-sm">Dispatch: {dash(dsp?.number)}</span>
            <span class="text-sm">Sales order: {dash(so?.number)}</span>
            <span class="text-sm">Vehicle: {dash(dsp?.vehicle)}</span>
            <span class="text-sm">Transporter: {dash(dsp?.transporter)}</span>
            <span class="text-sm">E-way bill: {dash(dsp?.ewayNo)}</span>
          </Block>
          <Block title="Terms & Conditions" isAccent>
            <span class="text-sm">Goods once dispatched are not returnable except for quality claims raised within 7 days of delivery.</span>
            <span class="text-sm text-ink-gray-6">GST rates and split are placeholders until the company's CA validates them.</span>
            <span class="text-sm text-ink-gray-6">Questions? {[c.phone, c.email].filter(Boolean).join(' · ')}</span>
          </Block>
        </div>
      </section>
    </PrintPage>
  );
});
