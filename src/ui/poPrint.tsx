import { useParams } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Section } from '@astryxdesign/core/Section';
import { Table, TableBody, TableCell, TableHeader, TableRow } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { roleLabel } from '../domain/permissions';
import { lineTaxable } from '../domain/core';
import { poTotals } from '../domain/services/procurement';
import { inr, kg } from './shared';
import { Block, DocHeader, End, Head, OfficeAddress, PrintPage, TermsGrid, Total, dash } from './printDoc';

/** The purchase order as a document, laid out like "Purchase Order template - Doc.pdf". Print or save as PDF from the browser. */
export function PoPrint() {
  const { id } = useParams();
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
      backHref={`#/purchase/${po.id}`}
      notice={isDraft && <Banner status="warning" title="This PO is not approved yet" description="It prints marked DRAFT. Send the supplier the approved version." />}>
            <DocHeader title="PURCHASE ORDER" date={po.orderDate} note={isDraft ? 'DRAFT – not approved' : undefined} />

            <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
              <OfficeAddress c={c} />
              <Block title="To :">
                <Text weight="semibold">{v.name}</Text>
                {v.contactName && <Text>Attn: {v.contactName}</Text>}
                <Text>{dash(v.address)}</Text>
                <Text>{[v.city, v.state, v.pincode].filter(Boolean).join(', ')}</Text>
                <Text>{dash(v.phone)}</Text>
                <Text>GSTIN {dash(v.gstin)}</Text>
              </Block>
            </Grid>

            <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
              <VStack gap={0.5}>
                <Text weight="semibold">P.O. Number</Text>
                <Text weight="semibold" color="accent">{po.number}</Text>
                <Text color="secondary">Status: {po.status}</Text>
              </VStack>
              <VStack gap={0.5}>
                <Text weight="semibold">Total :</Text>
                <Heading level={2} weight="bold">{inr(t.total)}</Heading>
              </VStack>
            </Grid>

            {s && <TermsGrid t={s} dates={[['PO date', po.orderDate], ['Delivery date', po.expectedDate]]} />}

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
                  {po.lines.map((l) => {
                    const it = item(l.itemId);
                    return (
                      <TableRow key={l.id}>
                        <TableCell>
                          <VStack gap={0.5}>
                            <Text weight="semibold">{it.name} – {grade(l.gradeId).name}</Text>
                            <Text size="sm" color="secondary">
                              {[`SKU ${it.sku}`, `HSN ${it.hsn}`, `GST ${it.gstPct}%`, l.discountPct ? `Disc ${l.discountPct}%` : ''].filter(Boolean).join(' · ')}
                            </Text>
                          </VStack>
                        </TableCell>
                        <TableCell><End><Text>{inr(l.rate)}/kg</Text></End></TableCell>
                        <TableCell>
                          <End>
                            <Text>{l.unit === 'kg' ? kg(l.baseKg) : `${l.qty} ${l.unit}${l.unit === 'bag' ? ` × ${l.bagKg} kg` : ''} (${kg(l.baseKg)})`}</Text>
                          </End>
                        </TableCell>
                        <TableCell><End><Text weight="semibold">{inr(lineTaxable(l.baseKg, l.rate, l.discountPct))}</Text></End></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <Divider variant="strong" />
            </VStack>

            <Grid columns={{ minWidth: 260, max: 2 }} gap={8}>
              <VStack gap={1} vAlign="end">
                <Text>{approvedBy || ' '}{approval ? ` · ${approval.at.slice(0, 10)}` : ''}</Text>
                <Divider />
                <Text color="secondary">Authorized by · Date</Text>
              </VStack>
              <VStack gap={1.5}>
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
              </VStack>
            </Grid>

            <Section variant="muted" padding={6}>
              <Grid columns={{ minWidth: 200, max: 3 }} gap={6}>
                <Block title="Ship To" isAccent>
                  {s?.shipToAttn && <Text>Attn: {s.shipToAttn}</Text>}
                  <Text weight="semibold">{c.name} – {c.warehouse}</Text>
                  <Text size="sm">{dash(c.warehouseAddress)}</Text>
                </Block>
                <Block title="Requested by" isAccent>
                  <Text size="sm">{dash(s?.requisitioner)}</Text>
                </Block>
                <Block title="Terms & Instructions" isAccent>
                  <Text size="sm">{dash(po.remarks)}</Text>
                  <Text size="sm" color="secondary">GST rates and split are placeholders until the company's CA validates them.</Text>
                  <Text size="sm" color="secondary">Questions? {[c.phone, c.email].filter(Boolean).join(' · ')}</Text>
                </Block>
              </Grid>
            </Section>
    </PrintPage>
  );
}
