import { defineComponent } from 'vue';
import { useRoute } from 'vue-router';
import { useDb } from '../domain/store';
import { paymentType, paymentUnallocated } from '../domain/services/finance';
import { EmptyState, inr } from './shared';
import { Block, DocHeader, End, Head, OfficeAddress, PartyAddress, PrintPage, Signatory, Total, dash, longDate } from './printDoc';

const LOOK = {
  Receipt: { title: 'PAYMENT RECEIPT', party: 'Received from :', amount: 'Amount Received :', back: 'Back to receipt' },
  Payment: { title: 'PAYMENT VOUCHER', party: 'Paid to :', amount: 'Amount Paid :', back: 'Back to payment' },
  Refund: { title: 'REFUND VOUCHER', party: 'Refunded to :', amount: 'Amount Refunded :', back: 'Back to refund' },
};

/** A customer receipt, supplier payment or refund as a document, in the same style as the printed invoice. */
export const PaymentPrint = defineComponent(() => () => {
  const { id } = useRoute().params as Record<string, string | undefined>;
  const db = useDb();
  const p = db.payments.find((x) => x.id === id);
  if (!p) return <EmptyState title="Payment not found" />;
  const c = db.company;
  const look = LOOK[paymentType(p)];
  const unallocated = paymentUnallocated(p);
  return (
    <PrintPage backLabel={look.back} backRoute={`/payments/${p.id}`} fileName={p.number}>
      <DocHeader title={look.title} date={p.date} />

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <OfficeAddress c={c} />
        <PartyAddress p={db.parties.find((x) => x.id === p.partyId)!} title={look.party} />
      </div>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">{paymentType(p)} Number</span>
          <span class="font-semibold text-ys-red">{p.number}</span>
        </div>
        <div class="flex flex-col gap-0.5">
          <span class="font-semibold">{look.amount}</span>
          <h2 class="text-lg text-ink-gray-9 font-bold">{inr(p.amount)}</h2>
        </div>
      </div>

      <table class="w-full border-y-2 border-ys-red text-base">
        <thead>
          <tr class="border-b-2 border-ys-red">
            <Head>INVOICE</Head>
            <Head>INVOICE DATE</Head>
            <Head isEnd>INVOICE TOTAL</Head>
            <Head isEnd>{p.isRefund ? 'REFUNDED' : 'PAID NOW'}</Head>
          </tr>
        </thead>
        <tbody>
          {p.allocations.map((a) => {
            const inv = db.invoices.find((i) => i.id === a.invoiceId)!;
            return (
              <tr key={inv.id} class="border-b border-outline-gray-1">
                <td class="py-2 align-top">
                  <div class="flex flex-col gap-0.5">
                    <span class="font-semibold">{inv.number}</span>
                    {inv.supplierInvoiceNo && <span class="text-sm text-ink-gray-6">Supplier's number {inv.supplierInvoiceNo}</span>}
                  </div>
                </td>
                <td class="py-2 align-top">{longDate(inv.date)}</td>
                <td class="py-2 align-top"><End>{inr(inv.total)}</End></td>
                <td class="py-2 align-top"><End>{inr(Math.abs(a.amount))}</End></td>
              </tr>
            );
          })}
          {unallocated > 0 && (
            <tr>
              <td class="py-2 align-top" colspan={3}>Advance, not set against an invoice yet</td>
              <td class="py-2 align-top"><End>{inr(unallocated)}</End></td>
            </tr>
          )}
        </tbody>
      </table>

      <div class="grid gap-8 grid-cols-1 sm:grid-cols-2">
        <Signatory c={c} />
        <div class="flex flex-col gap-3">
          <Total label="TOTAL" value={p.amount} isStrong />
          <Block title="Payment" isAccent>
            <span class="text-sm">Method: {p.method}</span>
            <span class="text-sm">Reference: {dash(p.reference)}</span>
          </Block>
        </div>
      </div>
    </PrintPage>
  );
});
