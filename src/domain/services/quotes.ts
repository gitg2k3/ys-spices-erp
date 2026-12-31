import type { Db, Quotation, Rfq, Role, SupplierQuote } from '../types';
import { assertCan, rolesWith } from '../permissions';
import { audit, buildLines, check, find, nextNumber, notify, r2, sum, today, uid, type LineInput } from '../core';
import { checkUsableParty } from './masters';
import { defaultShipping, savePo } from './procurement';
import { defaultSoTerms, saveSo } from './sales';

export interface RfqInput {
  date: string;
  requiredBy: string;
  supplierIds: string[];
  lines: LineInput[];
  remarks: string;
}

export function saveRfq(db: Db, role: Role, input: RfqInput, id?: string): Rfq {
  assertCan(db, role, 'rfq.create');
  const supplierIds = [...new Set(input.supplierIds)];
  check(supplierIds.length, 'Pick at least one supplier');
  supplierIds.forEach((s) => checkUsableParty(find(db.parties, s, 'Supplier'), 'supplier'));
  check(input.requiredBy >= input.date, 'The required-by date cannot be before the enquiry date');
  const lineInputs = input.lines.map((l) => ({ ...l, rate: 0, discountPct: 0 }));
  if (id) {
    const q = find(db.rfqs, id, 'Enquiry');
    check(q.status === 'Draft', 'Only a Draft enquiry can be edited');
    const before = structuredClone(q);
    Object.assign(q, { ...input, supplierIds, lines: buildLines(db, lineInputs, q.lines) });
    audit(db, role, 'rfq', q.id, 'update', before, q);
    return q;
  }
  const q: Rfq = { ...input, id: uid(), number: nextNumber(db, 'RFQ', input.date), supplierIds, lines: buildLines(db, lineInputs), status: 'Draft', quotes: [] };
  db.rfqs.push(q);
  audit(db, role, 'rfq', q.id, 'create', undefined, q);
  return q;
}

export function sendRfq(db: Db, role: Role, id: string) {
  assertCan(db, role, 'rfq.create');
  const q = find(db.rfqs, id, 'Enquiry');
  check(q.status === 'Draft', 'Only a Draft enquiry can be sent');
  q.status = 'Sent';
  audit(db, role, 'rfq', id, 'send', 'Draft', 'Sent');
}

export function cancelRfq(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'rfq.create');
  const q = find(db.rfqs, id, 'Enquiry');
  check(q.status === 'Draft' || q.status === 'Sent', `An ${q.status} enquiry cannot be cancelled`);
  check(reason.trim(), 'A reason is required');
  const before = q.status;
  q.status = 'Cancelled';
  audit(db, role, 'rfq', id, 'cancel', before, 'Cancelled', reason);
}

/** Records a supplier's quote, or replaces the one they gave before. */
export function recordSupplierQuote(db: Db, role: Role, id: string, input: SupplierQuote) {
  assertCan(db, role, 'rfq.create');
  const q = find(db.rfqs, id, 'Enquiry');
  check(q.status === 'Sent', 'Quotes are recorded once the enquiry is sent');
  check(q.supplierIds.includes(input.supplierId), 'This supplier was not asked');
  check(q.lines.every((l) => input.rates[l.id] > 0), 'Enter a rate for every line');
  check(input.freight >= 0, 'Freight cannot be negative');
  check(input.validTill >= q.date, 'The quote cannot expire before the enquiry date');
  const quote = { ...input, rates: Object.fromEntries(q.lines.map((l) => [l.id, r2(input.rates[l.id])])), freight: r2(input.freight) };
  const at = q.quotes.findIndex((x) => x.supplierId === input.supplierId);
  audit(db, role, 'rfq', id, 'quote', at < 0 ? undefined : q.quotes[at], quote);
  if (at < 0) q.quotes.push(quote);
  else q.quotes[at] = quote;
  if (q.quotes.length === q.supplierIds.length) notify(db, role, rolesWith(db, 'po.create'), `All quotes for ${q.number} are in. Compare them and order`, `/rfq/${id}`);
}

/** Each quote's landed cost, cheapest first. Freight is spread evenly over the kg, as it is on a GRN. */
export function compareQuotes(q: Rfq) {
  const kg = sum(q.lines.map((l) => l.baseKg));
  return q.quotes
    .map((quote) => {
      const goods = r2(sum(q.lines.map((l) => r2(l.baseKg * quote.rates[l.id]))));
      const total = r2(goods + quote.freight);
      return { quote, goods, total, landedPerKg: r2(total / kg), isExpired: quote.validTill < today() };
    })
    .sort((a, b) => a.total - b.total);
}

/** Orders from the chosen supplier: a draft PO at the quoted rates. */
export function orderFromRfq(db: Db, role: Role, id: string, supplierId: string) {
  const q = find(db.rfqs, id, 'Enquiry');
  check(q.status === 'Sent', `This enquiry is ${q.status.toLowerCase()}, so it cannot be ordered from`);
  const quote = q.quotes.find((x) => x.supplierId === supplierId);
  check(quote, 'This supplier has not quoted');
  check(quote.validTill >= today(), `This quote expired on ${quote.validTill}. Ask the supplier for a new one`);
  const orderDate = today();
  const po = savePo(db, role, {
    supplierId, orderDate,
    expectedDate: q.requiredBy > orderDate ? q.requiredBy : orderDate,
    remarks: q.remarks,
    lines: q.lines.map((l) => ({ ...l, rate: quote.rates[l.id] })),
    shipping: { ...defaultShipping(db, supplierId, orderDate), charges: quote.freight },
  });
  q.status = 'Ordered';
  q.poId = po.id;
  audit(db, role, 'rfq', id, 'order', 'Sent', 'Ordered');
  return po;
}

export interface QuotationInput {
  customerId: string;
  date: string;
  validTill: string;
  lines: LineInput[];
  remarks: string;
}

export function saveQuotation(db: Db, role: Role, input: QuotationInput, id?: string): Quotation {
  assertCan(db, role, 'quote.create');
  checkUsableParty(find(db.parties, input.customerId, 'Customer'), 'customer');
  check(input.validTill >= input.date, 'The valid-till date cannot be before the quotation date');
  if (id) {
    const q = find(db.quotations, id, 'Quotation');
    check(q.status === 'Draft', 'Only a Draft quotation can be edited');
    const before = structuredClone(q);
    Object.assign(q, { ...input, lines: buildLines(db, input.lines, q.lines) });
    audit(db, role, 'quotation', q.id, 'update', before, q);
    return q;
  }
  const q: Quotation = { ...input, id: uid(), number: nextNumber(db, 'QTN', input.date), lines: buildLines(db, input.lines), status: 'Draft' };
  db.quotations.push(q);
  audit(db, role, 'quotation', q.id, 'create', undefined, q);
  return q;
}

export const quotationStatus = (q: Quotation, asOf = today()) => (q.status === 'Sent' && q.validTill < asOf ? 'Expired' : q.status);

/** Sends a draft, or takes a sent (or expired) quotation back to Draft to change it. */
export function setQuotationStatus(db: Db, role: Role, id: string, to: 'Sent' | 'Draft') {
  assertCan(db, role, 'quote.create');
  const q = find(db.quotations, id, 'Quotation');
  check(q.status === (to === 'Sent' ? 'Draft' : 'Sent'), to === 'Sent' ? 'Only a Draft quotation can be sent' : 'Only a Sent quotation can be revised');
  check(to === 'Draft' || q.validTill >= today(), 'The valid-till date has passed. Edit it before sending');
  const before = q.status;
  q.status = to;
  audit(db, role, 'quotation', id, to === 'Sent' ? 'send' : 'revise', before, to);
}

export function loseQuotation(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'quote.create');
  const q = find(db.quotations, id, 'Quotation');
  check(q.status === 'Sent', 'Only a Sent quotation can be marked lost');
  check(reason.trim(), 'A reason is required');
  q.status = 'Lost';
  q.lostReason = reason.trim();
  audit(db, role, 'quotation', id, 'lose', 'Sent', 'Lost', reason);
}

/** The customer accepted: a draft SO with the quoted lines. Credit and discount are checked when that SO is submitted. */
export function orderFromQuotation(db: Db, role: Role, id: string) {
  const q = find(db.quotations, id, 'Quotation');
  const status = quotationStatus(q);
  check(status !== 'Expired', `${q.number} expired on ${q.validTill}. Revise it first`);
  check(status === 'Sent', `Only a Sent quotation can become an order; this one is ${status}`);
  const orderDate = today();
  const so = saveSo(db, role, { customerId: q.customerId, orderDate, requestedDate: orderDate, remarks: q.remarks, lines: q.lines, terms: defaultSoTerms(db, q.customerId, orderDate) });
  q.status = 'Ordered';
  q.soId = so.id;
  audit(db, role, 'quotation', id, 'order', 'Sent', 'Ordered');
  return so;
}
