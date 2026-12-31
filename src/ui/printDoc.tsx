import { defineComponent, onUnmounted, watchEffect, type FunctionalComponent, type VNodeChild } from 'vue';
import type { Company, Party, TradeTerms } from '../domain/types';
import { Button, incotermText, inr, packingText } from './shared';
import logo from '../assets/ys-spices-logo.webp';

/** Shared parts of the printable documents (PO, sales invoice, receipt), in the style of the invoice template. */

export const longDate = (iso: string) => new Date(iso + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
export const dash = (v?: string) => v?.trim() || '—';

/** A label over its lines, like "Office Address" / "To :"; red in the footer band. */
export const Block = defineComponent((props: { title: string; isAccent?: boolean }, { slots }) => () => {
  const { title, isAccent } = props;
  return (
    <div class="flex flex-col gap-0.5">
      <span class={['font-semibold', isAccent ? 'text-ys-red' : 'text-ink-gray-9']}>{title}</span>
      {slots.default?.()}
    </div>
  );
});

/** One label/amount row of the totals. */
export const Total = defineComponent((props: { label: string; value: number; isStrong?: boolean }) => () => {
  const { label, value, isStrong } = props;
  return (
    <div class="flex gap-4 items-center justify-between">
      <span class={[isStrong ? 'font-bold' : 'font-semibold']}>{label}</span>
      <span class={[isStrong ? 'font-bold' : 'font-normal']}>{inr(value)}</span>
    </div>
  );
});

/** Table cell content pushed to the end, for amounts. */
export const End: FunctionalComponent = (_, { slots }) => <div class="flex items-center justify-end text-right">{slots.default?.()}</div>;
export const Head = defineComponent((props: { isEnd?: boolean }, { slots }) => () => (
  <th scope="col" class={['py-2 font-semibold text-ys-red', props.isEnd ? 'text-right' : 'text-left']}>{slots.default?.()}</th>
));

/**
 * Page frame. On screen: a toolbar (Back, Print) pinned above a grey desk with the document as a paper sheet on it,
 * so the buttons are clearly not part of the document. While printing: only the document, on plain white.
 */
export const PrintPage = defineComponent((props: { backLabel: string; backRoute: string; fileName: string; notice?: VNodeChild }, { slots }) => {
  // The browser names a saved PDF after the page title, so it is saved as e.g. PO-26-27-HYD-00005.pdf.
  watchEffect(() => (document.title = props.fileName));
  onUnmounted(() => (document.title = 'YS Spices ERP'));
  return () => (
    <main class="min-h-full bg-surface-gray-2 print:bg-white">
      <header class="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-outline-gray-2 bg-surface-base px-5 py-2 print:hidden">
        <Button label={props.backLabel} iconLeft="lucide-arrow-left" route={props.backRoute} />
        <div class="flex flex-wrap items-center justify-end gap-3">
          <span class="text-ink-gray-6">For a PDF, set Destination to “Save as PDF” in the print window.</span>
          <Button label="Print" iconLeft="lucide-printer" tooltip="Opens the print window. Pick a printer, or set Destination to Save as PDF to get a file." onClick={() => window.print()} variant="solid" />
        </div>
      </header>
      <div class="mx-auto flex max-w-4xl flex-col gap-4 p-4 sm:p-6 print:max-w-none print:p-0">
        {props.notice && <div class="print:hidden">{props.notice}</div>}
        <article aria-label="Document" class="flex flex-col gap-6 rounded-6 border border-outline-gray-2 bg-surface-base p-6 text-ink-gray-9 sm:p-10 print:rounded-none print:border-0 print:p-6">
          {slots.default?.()}
        </article>
      </div>
    </main>
  );
});

/** Logo on the left; document title, date and an optional red note on the right. */
export const DocHeader = defineComponent((props: { title: string; date: string; note?: string }) => () => {
  const { title, date, note } = props;
  return (
    <div class="flex gap-6 items-start justify-between flex-wrap">
      <img src={logo} alt="YS Spices" width={200} height={78} />
      <div class="flex flex-col gap-1 items-end">
        <h1 class="text-2xl text-ink-gray-9 font-bold">{title}</h1>
        <span class="font-semibold">{longDate(date)}</span>
        {note && <span class="font-semibold text-ys-red">{note}</span>}
      </div>
    </div>
  );
});

export const OfficeAddress = defineComponent((props: { c: Company }) => () => {
  const { c } = props;
  return (
    <Block title="Office Address">
      <span class="font-semibold">{c.name}</span>
      <span>{dash(c.address)}</span>
      <span>{[c.city, c.pincode].filter(Boolean).join(' – ') || '—'}</span>
      <span>
        {dash(c.phone)} · {dash(c.email)}
      </span>
      <span>GSTIN {c.gstin}</span>
    </Block>
  );
});

/** The supplier or customer a document is for, with their code. */
export const PartyAddress = defineComponent((props: { p: Party; title?: string }) => () => {
  const { p, title = 'To :' } = props;
  return (
    <Block title={title}>
      <span class="font-semibold">{p.name}</span>
      <span>Code {p.code}</span>
      {p.contactName && <span>Attn: {p.contactName}</span>}
      <span>{dash(p.address)}</span>
      <span>{[p.city, p.state, p.pincode].filter(Boolean).join(', ')}</span>
      <span>{dash(p.phone)}</span>
      <span>GSTIN {dash(p.gstin)}</span>
    </Block>
  );
});

export const Signatory = defineComponent((props: { c: Company }) => () => (
  <div class="flex flex-col gap-1 justify-end">
    <span>For {props.c.name}</span>
    <hr class="border-outline-gray-2" />
    <span class="text-ink-gray-6">Authorised signatory</span>
  </div>
));

/** A small label over its value, for the terms grid. */
const Term = defineComponent((props: { label: string; value: string }) => () => {
  const { label, value } = props;
  return (
    <div class="flex flex-col gap-0.5">
      <span class="text-sm font-semibold">{label}</span>
      <span class="text-sm">{value}</span>
    </div>
  );
});

/** An order's trade terms as a grid; `dates` are the document's own [label, ISO date] pairs (order and delivery). */
export const TermsGrid = defineComponent((props: { t: TradeTerms; dates: [string, string][] }) => () => {
  const { t, dates } = props;
  const [order, delivery] = dates;
  return (
    <div class="flex flex-col gap-3">
      <div class="grid gap-4 grid-cols-1 sm:grid-cols-4">
        <Term label={order[0]} value={longDate(order[1])} />
        <Term label="Shipment date" value={t.shipmentDate ? longDate(t.shipmentDate) : '—'} />
        <Term label={delivery[0]} value={longDate(delivery[1])} />
        <Term label="Payment" value={`${t.currency} · ${dash(t.terms)}`} />
        <Term label="Ship from" value={dash(t.shipFrom)} />
        <Term label="Ship to" value={dash(t.shipTo)} />
        <Term label="Transport" value={[t.shipVia, incotermText(t)].filter(Boolean).join(' · ') || '—'} />
        <Term label="Insurance" value={`Borne by ${t.insuranceBy.toLowerCase()}`} />
        <Term label="Packing" value={packingText(t.packing)} />
        <Term label="Shipping marks" value={dash(t.shippingMarks)} />
      </div>
      {t.currency !== 'INR' && <span class="text-sm text-ink-gray-6">Payment in {t.currency}; amounts shown in ₹.</span>}
    </div>
  );
});
