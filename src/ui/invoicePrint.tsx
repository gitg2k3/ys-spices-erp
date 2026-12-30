import { useParams } from 'react-router-dom';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Section } from '@astryxdesign/core/Section';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { invoiceOutstanding, invoicePaid, invoiceStatus } from '../domain/services/finance';
import { inr, kg } from './shared';
import { Block, DocHeader, End, Head, OfficeAddress, PrintPage, TermsGrid, Total, dash, longDate } from './printDoc';

/** The sales invoice as a document, in the same style as the printed PO. Print or save as PDF from the browser. */
export function InvoicePrint() {
  const { id } = useParams();
  const db = useDb();
  const inv = db.invoices.find((i) => i.id === id && i.kind === 'sales');
  if (!inv) return <EmptyState title="Sales invoice not found" />;
  const c = db.company;
  const cust = db.parties.find((p) => p.id === inv.partyId)!;
  const dsp = db.dispatches.find((d) => d.id === inv.sourceId);
  const so = dsp && db.sos.find((s) => s.id === dsp.soId);
  const paid = invoicePaid(db, inv);
  const due = invoiceOutstanding(db, inv);
  const lotCode = (lotId?: string) => db.lots.find((l) => l.id === lotId)?.code;

  return (
    <PrintPage backLabel="Back to invoice" backHref={`#/invoices/${inv.id}`} fileName={inv.number}>
      <DocHeader title="TAX INVOICE" date={inv.date} note={due <= 0 ? 'PAID' : undefined} />

      <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
        <OfficeAddress c={c} />
        <Block title="To :">
          <Text weight="semibold">{cust.name}</Text>
          {cust.contactName && <Text>Attn: {cust.contactName}</Text>}
          <Text>{dash(cust.address)}</Text>
          <Text>{[cust.city, cust.state, cust.pincode].filter(Boolean).join(', ')}</Text>
          <Text>{dash(cust.phone)}</Text>
          <Text>GSTIN {dash(cust.gstin)}</Text>
        </Block>
      </Grid>

      <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
        <VStack gap={0.5}>
          <Text weight="semibold">Invoice Number</Text>
          <Text weight="semibold" color="accent">{inv.number}</Text>
          <Text color="secondary">Status: {invoiceStatus(db, inv)}</Text>
        </VStack>
        <VStack gap={0.5}>
          <Text weight="semibold">Total Due :</Text>
          <Heading level={2} weight="bold">{inr(due)}</Heading>
          <Text color="secondary">by {longDate(inv.dueDate)}</Text>
        </VStack>
      </Grid>

      {so?.terms && <TermsGrid t={so.terms} dates={[['Order date', so.orderDate], ['Requested delivery', so.requestedDate]]} />}

      <VStack gap={0}>
        <Divider variant="strong" />
        <Table dividers="none" verticalAlign="top">
          <TableHeader>
            <TableRow isHeaderRow>
              <Head>ITEM DESCRIPTION</Head>
              <Head isEnd>UNIT PRICE</Head>
              <Head isEnd>QTY</Head>
              <Head isEnd>TOTAL</Head>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell colSpan={4}><Divider variant="strong" /></TableCell>
            </TableRow>
            {inv.lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell>
                  <VStack gap={0.5}>
                    <Text weight="semibold">{l.itemName} – {l.gradeName}</Text>
                    <Text size="sm" color="secondary">
                      {[`HSN ${l.hsn}`, `GST ${l.gstPct}%`, l.discountPct ? `Disc ${l.discountPct}%` : '', lotCode(l.lotId) ? `Lot ${lotCode(l.lotId)}` : ''].filter(Boolean).join(' · ')}
                    </Text>
                  </VStack>
                </TableCell>
                <TableCell><End><Text>{inr(l.rate)}/kg</Text></End></TableCell>
                <TableCell><End><Text>{kg(l.kg)}</Text></End></TableCell>
                <TableCell><End><Text weight="semibold">{inr(l.taxable)}</Text></End></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Divider variant="strong" />
      </VStack>

      <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
        <VStack gap={1} vAlign="end">
          <Text>For {c.name}</Text>
          <Divider />
          <Text color="secondary">Authorised signatory</Text>
        </VStack>
        <VStack gap={1.5}>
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
          {paid > 0 && <Total label="PAID" value={paid} />}
          <Total label="TOTAL DUE" value={due} isStrong />
        </VStack>
      </Grid>

      <Section variant="muted" padding={6}>
        <Grid columns={{ minWidth: 200, max: 3 }} gap={6}>
          <Block title="Payment" isAccent>
            <Text size="sm">Due by {longDate(inv.dueDate)} ({cust.termsDays} days)</Text>
            {so?.terms?.terms && <Text size="sm">Terms: {so.terms.terms}</Text>}
            <Text size="sm">Bank transfer (NEFT/RTGS) or UPI to {c.name}</Text>
            <Text size="sm">Quote invoice {inv.number} with the payment</Text>
          </Block>
          <Block title="Dispatch" isAccent>
            <Text size="sm">Dispatch: {dash(dsp?.number)}</Text>
            <Text size="sm">Sales order: {dash(so?.number)}</Text>
            <Text size="sm">Vehicle: {dash(dsp?.vehicle)}</Text>
            <Text size="sm">Transporter: {dash(dsp?.transporter)}</Text>
            <Text size="sm">E-way bill: {dash(dsp?.ewayNo)}</Text>
          </Block>
          <Block title="Terms & Conditions" isAccent>
            <Text size="sm">Goods once dispatched are not returnable except for quality claims raised within 7 days of delivery.</Text>
            <Text size="sm" color="secondary">GST rates and split are placeholders until the company's CA validates them.</Text>
            <Text size="sm" color="secondary">Questions? {[c.phone, c.email].filter(Boolean).join(' · ')}</Text>
          </Block>
        </Grid>
      </Section>
    </PrintPage>
  );
}
