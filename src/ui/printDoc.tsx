import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Section } from '@astryxdesign/core/Section';
import { TableHeaderCell } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import type { Company, TradeTerms } from '../domain/types';
import { incotermText, inr, packingText } from './shared';
import logo from '../assets/ys-spices-logo.webp';

/** Shared parts of the printable documents (PO, sales invoice), in the style of the invoice template. */

export const longDate = (iso: string) => new Date(iso + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
export const dash = (v?: string) => v?.trim() || '—';

/** A label over its lines, like "Office Address" / "To :"; red in the footer band. */
export function Block({ title, children, isAccent }: { title: string; children: ReactNode; isAccent?: boolean }) {
  return (
    <VStack gap={0.5}>
      <Text weight="semibold" color={isAccent ? 'accent' : 'primary'}>{title}</Text>
      {children}
    </VStack>
  );
}

/** One label/amount row of the totals. */
export function Total({ label, value, isStrong }: { label: string; value: number; isStrong?: boolean }) {
  return (
    <HStack hAlign="between" gap={4}>
      <Text weight={isStrong ? 'bold' : 'semibold'}>{label}</Text>
      <Text weight={isStrong ? 'bold' : 'normal'}>{inr(value)}</Text>
    </HStack>
  );
}

/** Table cell content pushed to the end, for amounts. */
export const End = ({ children }: { children: ReactNode }) => <HStack hAlign="end">{children}</HStack>;
export const Head = ({ children, isEnd }: { children: string; isEnd?: boolean }) => {
  const t = <Text weight="semibold" color="accent">{children}</Text>;
  return <TableHeaderCell>{isEnd ? <End>{t}</End> : t}</TableHeaderCell>;
};

/** True while the browser prints, so the toolbar can step aside without print CSS. */
function useIsPrinting() {
  const [isPrinting, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => setPrinting(true);
    const off = () => setPrinting(false);
    window.addEventListener('beforeprint', on);
    window.addEventListener('afterprint', off);
    return () => {
      window.removeEventListener('beforeprint', on);
      window.removeEventListener('afterprint', off);
    };
  }, []);
  return isPrinting;
}

/**
 * Page frame. On screen: a toolbar bar (Back, Print) pinned above a grey desk with the document as a paper sheet on it,
 * so the buttons are clearly not part of the document. While printing: only the document, on plain white.
 */
export function PrintPage({ backLabel, backHref, fileName, notice, children }: { backLabel: string; backHref: string; fileName: string; notice?: ReactNode; children: ReactNode }) {
  const isPrinting = useIsPrinting();
  // The browser names a saved PDF after the page title, so it is saved as e.g. PO-26-27-HYD-00005.pdf.
  useEffect(() => {
    const before = document.title;
    document.title = fileName;
    return () => {
      document.title = before;
    };
  }, [fileName]);
  if (isPrinting)
    // The Section paints the paper background; the bare page would show the browser's (possibly dark) canvas.
    return (
      <Section variant="section" padding={0} minHeight="100vh">
        <Layout contentWidth={860} content={<LayoutContent padding={6}><VStack gap={6}>{children}</VStack></LayoutContent>} />
      </Section>
    );
  return (
    <Section variant="muted" padding={0} minHeight="100vh">
      <header className="sticky top-0 z-10">
        <Section variant="section" padding={3} paddingInline={6} dividers={['bottom']}>
          <HStack gap={2} hAlign="between" vAlign="center" wrap="wrap">
            <Button label={backLabel} variant="secondary" href={backHref} />
            <HStack gap={3} vAlign="center" wrap="wrap" hAlign="end">
              <Text color="secondary">For a PDF, set Destination to “Save as PDF” in the print window.</Text>
              <Button label="Print" variant="primary" tooltip="Opens the print window. Pick a printer, or set Destination to Save as PDF to get a file." onClick={() => window.print()} />
            </HStack>
          </HStack>
        </Section>
      </header>
      <Layout
        contentWidth={920}
        content={
          <LayoutContent padding={6}>
            <VStack gap={4}>
              {notice}
              <article aria-label="Document" className="rounded-ys border border-ys-border bg-ys-surface p-10 shadow-ys">
                <VStack gap={6}>{children}</VStack>
              </article>
            </VStack>
          </LayoutContent>
        }
      />
    </Section>
  );
}

/** Logo on the left; document title, date and an optional red note on the right. */
export function DocHeader({ title, date, note }: { title: string; date: string; note?: string }) {
  return (
    <HStack hAlign="between" vAlign="start" gap={6} wrap="wrap">
      <img src={logo} alt="YS Spices" width={200} height={78} />
      <VStack gap={1} hAlign="end">
        <Heading level={1} weight="bold">{title}</Heading>
        <Text weight="semibold">{longDate(date)}</Text>
        {note && <Text color="accent" weight="semibold">{note}</Text>}
      </VStack>
    </HStack>
  );
}

export function OfficeAddress({ c }: { c: Company }) {
  return (
    <Block title="Office Address">
      <Text weight="semibold">{c.name}</Text>
      <Text>{dash(c.address)}</Text>
      <Text>{[c.city, c.pincode].filter(Boolean).join(' – ') || '—'}</Text>
      <Text>{dash(c.phone)} · {dash(c.email)}</Text>
      <Text>GSTIN {c.gstin}</Text>
    </Block>
  );
}

/** A small label over its value, for the terms grid. */
function Term({ label, value }: { label: string; value: string }) {
  return (
    <VStack gap={0.5}>
      <Text size="sm" weight="semibold">{label}</Text>
      <Text size="sm">{value}</Text>
    </VStack>
  );
}

/** An order's trade terms as a grid; `dates` are the document's own [label, ISO date] pairs (order and delivery). */
export function TermsGrid({ t, dates }: { t: TradeTerms; dates: [string, string][] }) {
  const [order, delivery] = dates;
  return (
    <VStack gap={3}>
      <Grid columns={{ minWidth: 150, max: 4 }} gap={4}>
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
      </Grid>
      {t.currency !== 'INR' && <Text size="sm" color="secondary">Payment in {t.currency}; amounts shown in ₹.</Text>}
    </VStack>
  );
}
