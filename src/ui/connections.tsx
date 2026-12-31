import { defineComponent } from 'vue';
import { useDb } from '../domain/store';
import type { Db, Invoice } from '../domain/types';
import { poDisplayStatus } from '../domain/services/procurement';
import { soDisplayStatus } from '../domain/services/sales';
import { invoiceStatus } from '../domain/services/finance';
import { quotationStatus } from '../domain/services/quotes';
import { Connections, type Connection } from './shared';

type Groups = [kind: string, docs: Connection[]][];

const invoiceGroups = (db: Db, invoices: Invoice[]): Groups => {
  const ids = new Set(invoices.map((i) => i.id));
  return [
    ['Invoices', invoices.map((i) => ({ label: i.number, route: `/invoices/${i.id}`, status: invoiceStatus(db, i) }))],
    ['Returns', db.returns.filter((n) => ids.has(n.invoiceId)).map((n) => ({ label: n.number, route: `/returns/${n.id}` }))],
    ['Payments', db.payments.filter((p) => p.allocations.some((a) => ids.has(a.invoiceId))).map((p) => ({ label: p.number, route: `/payments/${p.id}` }))],
  ];
};

function buyingChain(db: Db, poId: string | undefined): Groups {
  const grns = db.grns.filter((g) => g.poId === poId);
  return [
    ['Enquiry', db.rfqs.filter((q) => q.poId === poId).map((q) => ({ label: q.number, route: `/rfq/${q.id}`, status: q.status }))],
    ['Purchase order', db.pos.filter((p) => p.id === poId).map((p) => ({ label: p.number, route: `/purchase/${p.id}`, status: poDisplayStatus(db, p) }))],
    ['Goods receipts', grns.map((g) => ({ label: g.number, route: `/grn/${g.id}`, status: g.status }))],
    ...invoiceGroups(db, db.invoices.filter((i) => i.kind === 'purchase' && grns.some((g) => g.id === i.sourceId))),
  ];
}

function sellingChain(db: Db, soId: string | undefined): Groups {
  const dispatches = db.dispatches.filter((d) => d.soId === soId);
  return [
    ['Quotation', db.quotations.filter((q) => q.soId === soId).map((q) => ({ label: q.number, route: `/quotations/${q.id}`, status: quotationStatus(q) }))],
    ['Sales order', db.sos.filter((s) => s.id === soId).map((s) => ({ label: s.number, route: `/sales/${s.id}`, status: soDisplayStatus(db, s) }))],
    ['Dispatches', dispatches.map((d) => ({ label: d.number, route: `/dispatch/${d.id}`, status: d.status }))],
    ...invoiceGroups(db, db.invoices.filter((i) => i.kind === 'sales' && dispatches.some((d) => d.id === i.sourceId))),
  ];
}

/** Every document in the same order's chain, leaving out the one being shown. Pass the PO or the SO it belongs to. */
export const DocConnections = defineComponent((props: { poId?: string; soId?: string; self: string }) => () => {
  const db = useDb();
  // An enquiry or quotation not ordered yet has no order, so it has no chain.
  const groups = props.poId ? buyingChain(db, props.poId) : props.soId ? sellingChain(db, props.soId) : [];
  return <Connections groups={groups.map(([kind, docs]) => [kind, docs.filter((d) => !d.route.endsWith(`/${props.self}`))])} />;
});

/** The order an invoice belongs to, through its GRN or dispatch. */
export const invoiceOrder = (db: Db, inv: Invoice) =>
  inv.kind === 'purchase' ? { poId: db.grns.find((g) => g.id === inv.sourceId)?.poId } : { soId: db.dispatches.find((d) => d.id === inv.sourceId)?.soId };
