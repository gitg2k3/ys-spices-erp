import { describe, expect, it } from 'vitest';
import type { Db } from './types';
import { backfillDummies, backfillMasters, emptyDb, seed } from './seed';
import { toKg } from './core';
import { approvePo, defaultShipping, poDisplayStatus, poLineReceivedKg, poTotals, rejectPo, revisePo, savePo, sendPo, submitPo } from './services/procurement';
import type { PoShipping } from './types';
import { cancelGrn, createGrn, postGrn, recordQc } from './services/receiving';
import { decideHold, lotAtp } from './services/inventory';
import { defaultSoTerms, rejectSo, reserveManual, reserveSoFifo, reviseSo, saveSo, soDisplayStatus, soLineStats, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { allocatePayment, billableKg, createPurchaseInvoice, createSalesInvoice, invoiceOutstanding, recordPayment } from './services/finance';
import { approveParty, rejectParty, saveCode, saveCompany, saveItem, saveParty, savePermissions } from './services/masters';
import { assertCan, canView, defaultPermissions } from './permissions';
import { inbox, markRead, unreadCount } from './services/notifications';
import { pendingTasks, tasksFor } from './services/tasks';
import { priceFor, savePrice } from './services/pricing';
import { compareQuotes, loseQuotation, orderFromQuotation, orderFromRfq, quotationStatus, recordSupplierQuote, saveQuotation, saveRfq, sendRfq, setQuotationStatus } from './services/quotes';
import { createReturn, returnableKg } from './services/returns';
import { ageing, marginLines, partyLedger } from './services/reports';
import { sum, r2, addDays, byDate, today } from './core';
import { EXIT_STEPS, finishExit } from './services/people';
import { invoiceStatus, paymentUnallocated, recordRefund, refundable } from './services/finance';
import { lotBalance } from './services/inventory';
import { cancelVisit, completeVisit, isLastOwner, staffByPhone, hoursText, logIn, logOut, monthStats, proofStamp, saveEmployee, saveVisit, workedMinutes } from './services/hr';

const o = 'owner' as const;
const qc = (acc: number, rej = 0, held = 0) => ({ results: {}, acceptedKg: acc, rejectedKg: rej, heldKg: held, remarks: '' });

/** PO for `kg` of Teja chilli, approved and sent. */
function sentPo(db: Db, kg = 1000) {
  const po = savePo(db, o, { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-05', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: kg, unit: 'kg', rate: 100, discountPct: 0 }] });
  submitPo(db, o, po.id);
  if (po.status === 'Submitted') approvePo(db, o, po.id);
  sendPo(db, o, po.id);
  return po;
}

function receive(db: Db, poId: string, netKg: number, accepted: number, rejected = 0, held = 0) {
  const po = db.pos.find((p) => p.id === poId)!;
  const grn = createGrn(db, o, { poId, receivedAt: '2026-12-05', freight: 0, lines: [{ poLineId: po.lines[0].id, grossKg: netKg, tareKg: 0, packages: 1, supplierLot: 'X' }] });
  recordQc(db, o, grn.id, grn.lines[0].id, qc(accepted, rejected, held));
  postGrn(db, o, grn.id);
  return db.lots.find((l) => l.grnId === grn.id)!;
}

function confirmedSo(db: Db, kg: number) {
  const so = saveSo(db, o, { customerId: 'cus-chennai', orderDate: '2026-12-06', requestedDate: '2026-12-08', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: kg, unit: 'kg', rate: 150, discountPct: 0 }] });
  submitSo(db, o, so.id);
  expect(so.status).toBe('Confirmed');
  return so;
}

describe('blueprint §13.2 critical scenarios', () => {
  it('partial receipt keeps the PO Partially Received and stocks only accepted kg', () => {
    const db = emptyDb();
    const po = sentPo(db, 1000);
    const lot = receive(db, po.id, 600, 590, 10);
    expect(poDisplayStatus(db, po)).toBe('Partially Received');
    expect(lotAtp(db, lot.id)).toBe(590);
    receive(db, po.id, 400, 400);
    expect(poDisplayStatus(db, po)).toBe('Partially Received'); // the 10 kg rejected are still to come
    receive(db, po.id, 10, 10);
    expect(poDisplayStatus(db, po)).toBe('Received');
  });

  it('rejected and held kg are not saleable', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db).id, 1000, 960, 30, 10);
    expect(lotAtp(db, lot.id)).toBe(960);
  });

  it('blocks over-receipt beyond tolerance', () => {
    const db = emptyDb();
    const po = sentPo(db, 1000);
    expect(() => receive(db, po.id, 1030, 1030)).toThrow(/Over-receipt/);
  });

  it('lot cost spreads freight over kept kg, and the supplier invoice is matched to PO rate and accepted kg', () => {
    const db = emptyDb();
    const po = sentPo(db, 1000); // ₹100/kg, no discount
    const grn = createGrn(db, o, { poId: po.id, receivedAt: '2026-12-05', freight: 900, lines: [{ poLineId: po.lines[0].id, grossKg: 1000, tareKg: 0, packages: 20, supplierLot: 'X' }] });
    recordQc(db, o, grn.id, grn.lines[0].id, qc(800, 100, 100));
    postGrn(db, o, grn.id);
    // ₹900 freight over 900 kg kept (accepted + held; rejected goes back) = ₹1/kg on top of the PO rate.
    expect(db.lots.find((l) => l.grnId === grn.id)!.costPerKg).toBe(101);

    const inv = createPurchaseInvoice(db, o, { grnId: grn.id, supplierInvoiceNo: 'S-1', date: '2026-12-06', lines: [{ grnLineId: grn.lines[0].id, kg: 850, rate: 105 }] });
    expect(inv.matchIssues).toHaveLength(2);
    expect(inv.matchIssues.join(' ')).toMatch(/invoiced 850 kg vs accepted 800 kg.*invoice rate ₹105 vs PO rate ₹100/);
    expect(inv.taxable).toBe(89250);
    expect(() => createPurchaseInvoice(db, o, { grnId: grn.id, supplierInvoiceNo: 'S-2', date: '2026-12-06', lines: [] })).toThrow(/already invoiced/);
  });

  it('cannot reserve beyond ATP', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db).id, 100, 100);
    const so = confirmedSo(db, 150);
    expect(() => reserveManual(db, o, so.id, so.lines[0].id, lot.id, 150, 'test')).toThrow(/available to promise/);
    reserveSoFifo(db, o, so.id);
    expect(soLineStats(db, so.lines[0]).reservedKg).toBe(100);
    expect(soDisplayStatus(db, so)).toBe('Partially Reserved');
    expect(lotAtp(db, lot.id)).toBe(0);
  });

  it('two dispatches of one 500 kg SO leave correct order and lot balances', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db).id, 1000, 1000);
    const so = confirmedSo(db, 500);
    reserveSoFifo(db, o, so.id);
    const ship = (kg: number) => {
      const d = createDispatch(db, o, { soId: so.id, date: '2026-12-07', vehicle: 'TS09', transporter: '', ewayNo: '', lines: [{ soLineId: so.lines[0].id, lotId: lot.id, kg, packages: 1 }] });
      postDispatch(db, o, d.id);
      return d;
    };
    ship(300);
    expect(soDisplayStatus(db, so)).toBe('Partially Dispatched');
    expect(soLineStats(db, so.lines[0])).toMatchObject({ dispatchedKg: 300, reservedKg: 200 });
    ship(200);
    expect(soDisplayStatus(db, so)).toBe('Dispatched');
    expect(lotAtp(db, lot.id)).toBe(500);
  });

  it('cannot dispatch more than reserved', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db).id, 1000, 1000);
    const so = confirmedSo(db, 200);
    reserveSoFifo(db, o, so.id);
    expect(() => createDispatch(db, o, { soId: so.id, date: '2026-12-07', vehicle: 'TS09', transporter: '', ewayNo: '', lines: [{ soLineId: so.lines[0].id, lotId: lot.id, kg: 250, packages: 1 }] })).toThrow(/exceeds the 200 kg reserved/);
  });

  it('payment allocation cannot exceed invoice outstanding or payment amount', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db).id, 100, 100);
    const so = confirmedSo(db, 100);
    reserveSoFifo(db, o, so.id);
    const d = createDispatch(db, o, { soId: so.id, date: '2026-12-07', vehicle: 'TS09', transporter: '', ewayNo: '', lines: [{ soLineId: so.lines[0].id, lotId: lot.id, kg: 100, packages: 1 }] });
    postDispatch(db, o, d.id);
    const inv = createSalesInvoice(db, o, d.id, '2026-12-07');
    expect(inv.igst).toBe(750); // Chennai is out of state: 5% IGST on ₹15,000
    expect(inv.total).toBe(15750);
    const p = recordPayment(db, o, { direction: 'in', partyId: 'cus-chennai', date: '2026-12-07', amount: 20000, method: 'Bank', reference: '', allocations: [] });
    expect(() => allocatePayment(db, o, p.id, inv.id, 16000)).toThrow(/outstanding/);
    allocatePayment(db, o, p.id, inv.id, 15750);
    expect(invoiceOutstanding(db, inv)).toBe(0);
    expect(() => createSalesInvoice(db, o, d.id, '2026-12-07')).toThrow(/already invoiced/);
  });

  it('editing an item after invoicing leaves the invoice snapshot unchanged', () => {
    const db = seed();
    const inv = db.invoices.find((i) => i.kind === 'sales')!;
    const item = db.items.find((i) => i.id === 'itm-chilli')!;
    saveItem(db, o, { ...item, name: 'Renamed Chilli', gstPct: 12 }, item.id);
    expect(inv.lines[0]).toMatchObject({ itemName: 'Red Chilli', gstPct: 5 });
  });

  it('denies actions outside the role', () => {
    const db = emptyDb();
    expect(() => savePo(db, 'sales_exec', { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-02', remarks: '', lines: [] })).toThrow(/not allowed/);
    const po = sentPo(db);
    expect(() => createGrn(db, 'auditor', { poId: po.id, receivedAt: '2026-12-05', freight: 0, lines: [] })).toThrow(/not allowed/);
  });

  it('PO above the approval limit waits for approval', () => {
    const db = emptyDb();
    const po = savePo(db, o, { supplierId: 'sup-erode', orderDate: '2026-12-01', expectedDate: '2026-12-02', remarks: '', lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 5, unit: 'tonne', rate: 140, discountPct: 0 }] });
    submitPo(db, o, po.id);
    expect(po.status).toBe('Submitted');
    expect(() => sendPo(db, o, po.id)).toThrow();
  });
});

describe('hand-off notifications', () => {
  it('each step notifies the next role in the pipeline', () => {
    const db = emptyDb();
    const po = savePo(db, 'purchase_exec', { supplierId: 'sup-erode', orderDate: '2026-12-01', expectedDate: '2026-12-02', remarks: '', lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 5, unit: 'tonne', rate: 140, discountPct: 0 }] });
    submitPo(db, 'purchase_exec', po.id);
    expect(inbox(db, 'purchase_mgr')[0].message).toMatch(/^Approve/);
    expect(inbox(db, 'warehouse')).toHaveLength(0);
    approvePo(db, 'purchase_mgr', po.id);
    sendPo(db, 'purchase_exec', po.id);
    expect(inbox(db, 'warehouse')[0].message).toMatch(/Create a GRN/);
    receive(db, po.id, 1000, 900, 0, 100);
    expect(inbox(db, 'qc').map((n) => n.message).join()).toMatch(/QC hold/);
    expect(inbox(db, 'accounts')[0].message).toMatch(/supplier's invoice/);
    expect(inbox(db, 'owner')).toHaveLength(db.notifications.length);
  });

  it('marks read per role', () => {
    const db = emptyDb();
    sentPo(db);
    const n = unreadCount(db, 'warehouse');
    expect(n).toBeGreaterThan(0);
    markRead(db, 'warehouse', inbox(db, 'warehouse').map((x) => x.id));
    expect(unreadCount(db, 'warehouse')).toBe(0);
    expect(unreadCount(db, 'owner')).toBeGreaterThan(0);
  });
});

describe('units', () => {
  const item = emptyDb().items.find((i) => i.id === 'itm-chilli')!;
  it('converts quintal, tonne and item bag sizes to kg', () => {
    expect(toKg(2.5, 'quintal', item)).toBe(250);
    expect(toKg(1.2, 'tonne', item)).toBe(1200);
    expect(toKg(10, 'bag', item, 40)).toBe(400);
  });
  it('rejects a bag size the item does not have', () => {
    expect(() => toKg(10, 'bag', item, 50)).toThrow(/bag sizes/);
  });
});

describe('seed', () => {
  it('builds without errors and has documents at several stages', () => {
    const db = seed();
    expect(db.pos.map((p) => poDisplayStatus(db, p))).toEqual(['Received', 'Received', 'Submitted', 'Draft', 'Received']);
    expect(db.sos.map((s) => soDisplayStatus(db, s))).toEqual(['Dispatched', 'Submitted', 'Reserved']);
    expect(db.invoices.map((i) => [i.kind, invoiceOutstanding(db, i)])).toEqual([['purchase', 0], ['purchase', 315000], ['sales', 59700]]);
  });
});

describe('purchase order document', () => {
  it('backfills blank PO document fields in saved data without overwriting entered ones', () => {
    const db = seed();
    db.company.phone = '+91 11111 11111';
    db.company.pincode = undefined;
    db.parties[0].phone = '';
    db.pos[0].shipping = undefined;
    // saved before the trade-terms fields existed
    db.pos[1].shipping = { requisitioner: 'Me', shipToAttn: '', shipVia: '', fob: '', terms: '', charges: 0, otherCharges: 0 } as unknown as PoShipping;
    backfillDummies(db);
    expect(db.company.phone).toBe('+91 11111 11111');
    expect(db.company.pincode).toBe('583101');
    expect(db.parties[0].phone).toBeTruthy();
    expect(db.pos.at(0)?.shipping?.shipVia).toBeTruthy();
    expect(db.pos[1].shipping).toMatchObject({ requisitioner: 'Me', shipToAttn: 'Godown in-charge', charges: 0, incoterm: 'DAP', currency: 'INR', insuranceBy: 'Seller' });
    expect(db.pos[1].shipping?.packing.kgPerPackage).toBe(50);
  });

  const ship: PoShipping = { ...defaultShipping(emptyDb(), 'sup-warangal', '2026-12-01', 'PM'), charges: 500, otherCharges: 100 };
  const line = { itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 100, unit: 'kg' as const, rate: 200, discountPct: 0 };

  it('splits GST as CGST + SGST for an in-state supplier and adds S&H and other charges', () => {
    const db = emptyDb();
    const po = savePo(db, o, { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-02', remarks: '', shipping: ship, lines: [line] });
    expect(poTotals(db, po)).toEqual({ subtotal: 20000, cgst: 500, sgst: 500, igst: 0, shipping: 500, other: 100, total: 21600 });
  });

  it('checks the shipment date and packing', () => {
    const db = emptyDb();
    const input = { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-10', remarks: '', lines: [line] };
    expect(() => savePo(db, o, { ...input, shipping: { ...ship, shipmentDate: '2026-12-11' } })).toThrow(/Shipment date/);
    expect(() => savePo(db, o, { ...input, shipping: { ...ship, packing: { ...ship.packing, heightCm: -1 } } })).toThrow(/cannot be negative/);
    expect(savePo(db, o, { ...input, shipping: { ...ship, shipmentDate: '2026-12-05', incoterm: 'CFR' } }).shipping?.incoterm).toBe('CFR');
  });

  it('uses IGST for an out-of-state supplier', () => {
    const db = emptyDb();
    const po = savePo(db, o, { supplierId: 'sup-erode', orderDate: '2026-12-01', expectedDate: '2026-12-02', remarks: '', lines: [line] });
    expect(poTotals(db, po)).toMatchObject({ cgst: 0, sgst: 0, igst: 1000, shipping: 0, total: 21000 });
  });

  it('only the Owner can change company details, and they are validated', () => {
    const db = emptyDb();
    expect(() => saveCompany(db, 'purchase_mgr', { phone: '1' })).toThrow(/not allowed/);
    expect(() => saveCompany(db, o, { pincode: '12' })).toThrow(/6 digits/);
    saveCompany(db, o, { phone: '+91 1', pincode: '583101' });
    expect(db.company.phone).toBe('+91 1');
  });
});

describe('pending tasks', () => {
  const modules = (db: Db, role: Parameters<typeof tasksFor>[1]) => [...new Set(tasksFor(db, role).map((t) => t.module))].sort();

  it('files the seeded work under the right role and module', () => {
    const db = seed();
    expect(modules(db, 'qc')).toEqual(['/grn', '/inventory']);
    expect(modules(db, 'purchase_mgr')).toEqual(['/purchase', '/rfq']);
    expect(modules(db, 'sales_mgr')).toEqual(['/invoices', '/quotations', '/sales']); // payment follow-ups go to everyone who can create SOs
    expect(modules(db, 'warehouse')).toContain('/dispatch');
    expect(modules(db, 'accounts')).toEqual(['/customers', '/invoices']); // the seeded customer waiting for approval
    expect(tasksFor(db, 'owner')).toEqual([]);
    expect(tasksFor(db, 'auditor')).toEqual([]);
  });

  it('a task goes away once the work is done', () => {
    const db = seed();
    const po3 = db.pos.find((p) => p.status === 'Submitted')!;
    expect(tasksFor(db, 'purchase_mgr').some((t) => t.label === `Approve ${po3.number}`)).toBe(true);
    approvePo(db, o, po3.id);
    expect(tasksFor(db, 'purchase_mgr').some((t) => t.label === `Approve ${po3.number}`)).toBe(false);
    expect(tasksFor(db, 'purchase_exec').some((t) => t.label.startsWith(`Send ${po3.number}`))).toBe(true);
  });
});

describe('sales order terms', () => {
  const line = { itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 100, unit: 'kg' as const, rate: 200, discountPct: 0 };

  it('defaults from the customer and is checked like a PO', () => {
    const db = seed();
    const t = defaultSoTerms(db, 'cus-chennai', '2026-12-01');
    expect(t).toMatchObject({ shipTo: 'Chennai, Tamil Nadu', incoterm: 'DAP', insuranceBy: 'Seller' });
    expect(t.terms).toMatch(/^Net \d+ days$/);
    const input = { customerId: 'cus-chennai', orderDate: '2026-12-01', requestedDate: '2026-12-10', remarks: '', lines: [line] };
    expect(() => saveSo(db, o, { ...input, terms: { ...t, shipmentDate: '2026-12-11' } })).toThrow(/Shipment date/);
    expect(saveSo(db, o, { ...input, terms: { ...t, incoterm: 'CIF' } }).terms?.incoterm).toBe('CIF');
  });

  it('backfills terms on sales orders saved before they existed', () => {
    const db = seed();
    db.sos[0].terms = undefined;
    db.sos[1].terms = { terms: 'Typed by me' } as unknown as typeof db.sos[1]['terms'];
    backfillDummies(db);
    expect(db.sos.at(0)?.terms?.incoterm).toBe('DAP');
    expect(db.sos[1].terms).toMatchObject({ terms: 'Typed by me', currency: 'INR' });
  });
});

describe('masters', () => {
  const term = { code: 'NET60', name: 'Net 60 days', description: '', active: true, days: 60, advancePct: 0 };

  it('adds code entries with checks, and keeps fixed lists fixed', () => {
    const db = seed();
    saveCode(db, o, 'paymentTerms', term);
    expect(db.codes.paymentTerms.some((t) => t.code === 'NET60')).toBe(true);
    expect(() => saveCode(db, o, 'paymentTerms', { ...term, code: 'net60' })).toThrow(/already exists/);
    expect(() => saveCode(db, o, 'gst', { code: 'GST40', name: 'x', description: '', active: true, rate: 40, hsnHint: '', effectiveFrom: '' })).toThrow(/Rate must be between/);
    expect(() => saveCode(db, o, 'statuses', { code: 'Misplaced', name: 'Misplaced', description: '', active: true, colour: 'error', usedBy: '' })).toThrow(/fixed/);
    const draft = db.codes.statuses.find((s) => s.code === 'Draft')!;
    saveCode(db, o, 'statuses', { ...draft, name: 'Being drafted' }, draft.id);
    expect(db.codes.statuses.find((s) => s.code === 'Draft')!.name).toBe('Being drafted');
    expect(() => saveCode(db, 'qc', 'paymentTerms', { ...term, code: 'NET90' })).toThrow(/not allowed/);
  });

  it('links products to a GST code and parties to a payment term', () => {
    const db = seed();
    const item = db.items[0];
    saveItem(db, o, { ...item, gstCode: 'GST12' }, item.id);
    expect(db.items[0].gstPct).toBe(12);
    saveCode(db, o, 'paymentTerms', term);
    const party = db.parties[0];
    saveParty(db, o, { ...party, paymentTerm: 'NET60' }, party.id);
    expect(db.parties[0].termsDays).toBe(60);
  });

  it('needs a reference for methods that ask for one', () => {
    const db = seed();
    const pay = { direction: 'in' as const, partyId: 'cus-chennai', date: '2026-12-10', amount: 100, reference: '', allocations: [] };
    expect(() => recordPayment(db, o, { ...pay, method: 'UPI' })).toThrow(/reference/);
    expect(recordPayment(db, o, { ...pay, method: 'Cash' }).method).toBe('Cash');
  });

  it('the permission matrix decides who may act and who gets the task', () => {
    const db = seed();
    expect(() => assertCan(db, 'qc', 'po.approve')).toThrow();
    const po3 = db.pos.find((p) => p.status === 'Submitted')!;
    savePermissions(db, o, { ...db.permissions, qc: [...db.permissions.qc, 'po.approve'], purchase_mgr: db.permissions.purchase_mgr.filter((a) => a !== 'po.approve'), owner: [] });
    expect(() => assertCan(db, 'qc', 'po.approve')).not.toThrow();
    expect(() => assertCan(db, 'purchase_mgr', 'po.approve')).toThrow(/not allowed/);
    expect(() => assertCan(db, 'owner', 'po.approve')).not.toThrow(); // the Owner keeps everything
    expect(tasksFor(db, 'qc').some((t) => t.label === `Approve ${po3.number}`)).toBe(true);
    expect(tasksFor(db, 'purchase_mgr').some((t) => t.label === `Approve ${po3.number}`)).toBe(false);
  });

  it('shows master pages only to roles that maintain them, and the Auditor', () => {
    const db = seed();
    expect(['owner', 'purchase_mgr', 'sales_mgr', 'auditor'].every((r) => canView(db, r as 'owner', 'master.edit'))).toBe(true);
    expect(canView(db, 'qc', 'master.edit')).toBe(false);
    expect(canView(db, 'purchase_mgr', 'settings.edit')).toBe(false);
    savePermissions(db, o, { ...db.permissions, qc: [...db.permissions.qc, 'master.edit'] });
    expect(canView(db, 'qc', 'master.edit')).toBe(true);
  });

  it('backfills masters into data saved before they existed', () => {
    const db = seed() as Partial<Db> & Db;
    delete (db as Partial<Db>).codes;
    delete (db as Partial<Db>).permissions;
    delete (db as Partial<Db>).roles;
    db.items.forEach((i) => delete i.gstCode);
    db.parties.forEach((p) => delete p.paymentTerm);
    backfillMasters(db);
    expect(db.codes.terms.map((t) => t.code)).toContain('CIF');
    const ids = Object.values(db.codes).flat().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(db.permissions).toEqual(defaultPermissions());
    expect(db.items.every((i) => i.gstCode === 'GST5')).toBe(true);
    expect(db.parties.every((p) => p.paymentTerm === `NET${p.termsDays}`)).toBe(true);
  });
});

describe('supplier and customer onboarding', () => {
  const newCustomer = { kind: 'customer' as const, name: 'Kochi Curry Co', gstin: '', state: 'Kerala', city: 'Kochi', creditLimit: 300000, termsDays: 30, active: true, approval: 'Approved' as const };
  const soInput = (customerId: string) => ({ customerId, orderDate: '2026-12-06', requestedDate: '2026-12-08', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 10, unit: 'kg' as const, rate: 150, discountPct: 0 }] });

  it('a new party needs a credit limit and approval before it can be used', () => {
    const db = seed();
    expect(() => saveParty(db, o, { ...newCustomer, creditLimit: 0 })).toThrow(/credit limit/);
    const c = saveParty(db, o, newCustomer);
    expect(c.approval).toBe('Pending approval'); // whatever the input says
    expect(tasksFor(db, 'accounts').some((t) => t.label === 'Approve customer Kochi Curry Co')).toBe(true);
    expect(() => saveSo(db, o, soInput(c.id))).toThrow(/waiting for approval/);
    expect(() => approveParty(db, 'sales_mgr', c.id)).toThrow(/not allowed/);
    approveParty(db, 'accounts', c.id);
    expect(saveSo(db, o, soInput(c.id)).status).toBe('Draft');
  });

  it('gives each party a code once, and older saved parties get theirs on load', () => {
    const db = seed();
    const codes = () => db.parties.map((p) => p.code);
    expect(codes()).toEqual(['SUP-001', 'SUP-002', 'SUP-003', 'SUP-004', 'CUS-001', 'CUS-002', 'CUS-003', 'CUS-004', 'CUS-005']);
    const c = saveParty(db, o, newCustomer);
    expect(c.code).toBe('CUS-006');
    saveParty(db, o, { ...newCustomer, name: 'Kochi Curry', ...{ code: 'CUS-001' } }, c.id); // an edit can't change it
    expect(c.code).toBe('CUS-006');
    const saved = codes();
    db.parties.slice(0, 4).forEach((p) => delete (p as Partial<typeof p>).code);
    backfillMasters(db);
    expect(codes()).toEqual(saved);
  });

  it("numbers a supplier's bill from their code unless one is typed", () => {
    const db = emptyDb();
    const bill = (supplierInvoiceNo: string) => {
      const lot = receive(db, sentPo(db, 100).id, 100, 100);
      return createPurchaseInvoice(db, o, { grnId: lot.grnId, supplierInvoiceNo, date: '2026-12-06', lines: [{ grnLineId: lot.grnLineId, kg: 100, rate: 100 }] }).supplierInvoiceNo;
    };
    expect([bill(''), bill('WCT/77'), bill(' ')]).toEqual(['SUP-001-001', 'WCT/77', 'SUP-001-003']);
  });

  it('any edit sends it back for approval, and a rejection needs a reason', () => {
    const db = seed();
    const sup = db.parties.find((p) => p.id === 'sup-warangal')!;
    saveParty(db, o, { ...sup, phone: '+91 90000 00000' }, sup.id);
    expect(sup.approval).toBe('Pending approval');
    expect(() => rejectParty(db, o, sup.id, ' ')).toThrow(/reason/);
    rejectParty(db, o, sup.id, 'GSTIN not verified');
    expect(sup).toMatchObject({ approval: 'Rejected', rejectReason: 'GSTIN not verified' });
    expect(() => sentPo(db)).toThrow(/rejected/);
  });

  it("a PO above the supplier's credit limit goes for approval", () => {
    const db = seed();
    db.parties.find((p) => p.id === 'sup-warangal')!.creditLimit = 50000;
    const po = savePo(db, o, { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-05', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 1000, unit: 'kg', rate: 100, discountPct: 0 }] });
    submitPo(db, o, po.id);
    expect(po.status).toBe('Submitted');
    expect(po.approvalReasons.join()).toMatch(/credit limit/);
  });

  it('backfill approves parties saved before onboarding approval existed', () => {
    const db = seed();
    db.parties.forEach((p) => delete (p as Partial<typeof p>).approval);
    db.permissions.accounts = db.permissions.accounts.filter((a) => a !== 'party.approve');
    db.permissions.owner = db.permissions.owner.filter((a) => a !== 'party.approve');
    db.codes.statuses = db.codes.statuses.filter((s) => s.code !== 'Pending approval');
    backfillMasters(db);
    expect(db.parties.every((p) => p.approval === 'Approved')).toBe(true);
    expect(db.permissions.accounts).toContain('party.approve');
    expect(db.codes.statuses.some((s) => s.code === 'Pending approval')).toBe(true);
  });
});

describe('attendance', () => {
  const here = { lat: 16.3067, lng: 80.4365, accuracyM: 15 };

  it('logs a day in and out with both locations', () => {
    const db = seed();
    const a = logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    expect(() => logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T05:00:00.000Z')).toThrow(/already logged in since 09:00/);
    expect(() => logOut(db, 'qc', 'emp-ravi', here, '2026-12-14T03:00:00.000Z')).toThrow(/after log in/);
    logOut(db, 'qc', 'emp-ravi', { error: 'Location was not shared' }, '2026-12-14T12:00:00.000Z');
    expect(a).toMatchObject({ date: '2026-12-14', loginLoc: here, logoutLoc: { error: 'Location was not shared' } });
    expect(hoursText(workedMinutes(a))).toBe('8 h 30 m');
    expect(() => logOut(db, 'qc', 'emp-ravi', here)).toThrow(/not logged in/);
  });

  it('finds the employee who signs in by mobile number', () => {
    const db = seed();
    for (const typed of ['9000011001', '+91 90000 11001', '09000011001']) expect(staffByPhone(db, typed).id).toBe('emp-ravi');
    expect(() => staffByPhone(db, '90000')).toThrow(/10-digit/);
    expect(staffByPhone(db, '9000011004').id).toBe('emp-meena'); // office staff sign in too
    expect(() => staffByPhone(db, '9000099999')).toThrow(/No employee/);
    db.employees.find((e) => e.id === 'emp-selvi')!.phone = '9000011001';
    expect(() => staffByPhone(db, '9000011001')).toThrow(/More than one/);
    db.employees.find((e) => e.id === 'emp-ravi')!.active = false;
    expect(staffByPhone(db, '9000011001').id).toBe('emp-selvi');
  });

  it('keeps every number to one person, and always leaves an Owner who can sign in', () => {
    const db = seed();
    const suresh = { ...db.employees.find((e) => e.id === 'emp-suresh')! };
    const priya = { ...db.employees.find((e) => e.id === 'emp-priya')! };
    expect(() => saveEmployee(db, 'hr', { ...priya, phone: suresh.phone }, priya.id)).toThrow(/Suresh Varma already has this phone/);
    expect(() => saveEmployee(db, 'hr', { ...suresh, phone: '9000088888' }, suresh.id)).toThrow(/Only the Owner/);
    for (const change of [{ role: 'qc' as const }, { phone: '' }, { active: false }, { isField: true }]) expect(() => saveEmployee(db, o, { ...suresh, ...change }, suresh.id)).toThrow(/only Owner/);
    saveEmployee(db, o, { ...suresh, phone: '9000088888', exit: { kind: 'Resigned', lastDay: today(), reason: 'x', canRehire: true, done: [...EXIT_STEPS] } }, suresh.id);
    expect(() => finishExit(db, o, suresh.id)).toThrow(/only Owner/);
    saveEmployee(db, o, { ...priya, role: 'owner' }, priya.id);
    finishExit(db, o, suresh.id);
    expect(isLastOwner(db, db.employees.find((e) => e.id === 'emp-priya')!)).toBe(true);
    // A number is free again once its owner has left.
    expect(saveEmployee(db, o, { ...priya, role: 'owner', phone: '9000088888' }, priya.id).phone).toBe('9000088888');
  });

  it('only the Owner gives an employee a role, and nobody signs in without one', () => {
    const db = seed();
    const input = { name: 'Lata', phone: '9000088888', designation: '', isField: false, active: true };
    expect(() => saveEmployee(db, 'hr', { ...input, role: 'owner' })).toThrow(/Only the Owner/);
    const e = saveEmployee(db, 'hr', { ...input, role: undefined });
    expect(() => staffByPhone(db, '9000088888')).toThrow(/no ERP role/);
    saveEmployee(db, o, { ...e, role: 'qc' }, e.id);
    expect(staffByPhone(db, '9000088888').role).toBe('qc');
    saveEmployee(db, 'hr', { ...e, baseCity: 'Guntur' }, e.id); // the rest can be edited with the role left as it is
    expect(() => saveEmployee(db, 'hr', { ...e, role: undefined }, e.id)).toThrow(/Only the Owner/);
    expect(e).toMatchObject({ role: 'qc', baseCity: 'Guntur' });
    // Demo staff saved before they had a role get theirs; a role the Owner changed is kept.
    delete db.employees.find((x) => x.id === 'emp-priya')!.role;
    db.employees.find((x) => x.id === 'emp-meena')!.role = 'auditor';
    backfillMasters(db);
    expect(staffByPhone(db, '9000011012').role).toBe('hr');
    expect(staffByPhone(db, '9000011004').role).toBe('auditor');
  });

  it('refuses inactive employees, and only HR managers edit employees', () => {
    const db = seed();
    const e = db.employees.find((x) => x.id === 'emp-meena')!;
    saveEmployee(db, 'hr', { ...e, active: false }, e.id);
    expect(() => logIn(db, 'qc', e.id, here)).toThrow(/inactive/);
    for (const r of ['qc', 'purchase_mgr', 'sales_mgr'] as const) expect(() => saveEmployee(db, r, { ...e }, e.id)).toThrow(/not allowed/);
    expect(() => saveEmployee(db, o, { ...e, phone: '123' })).toThrow(/10 digits/);
  });

  it('backfills employees, attendance and the HR permission', () => {
    const db = seed() as Db;
    delete (db as Partial<Db>).employees;
    delete (db as Partial<Db>).attendance;
    for (const list of Object.values(db.permissions)) list.splice(0, list.length, ...list.filter((a) => a !== 'staff.self'));
    // Data this old has no HR role yet; the managers looked after employees.
    for (const r of ['purchase_mgr', 'sales_mgr'] as const) db.permissions[r].push('hr.manage');
    delete (db.permissions as Partial<Db['permissions']>).hr;
    delete (db.roles as Partial<Db['roles']>).hr;
    backfillMasters(db);
    expect(db.employees.length).toBeGreaterThan(0);
    expect(db.attendance.length).toBeGreaterThan(0);
    for (const r of ['purchase_mgr', 'sales_mgr'] as const) expect(db.permissions[r]).not.toContain('hr.manage');
    expect(db.permissions.qc).toContain('staff.self');
    expect(db.permissions.hr).toEqual(['hr.manage', 'staff.self']);
    expect(db.roles.hr.label).toBe('HR Manager');
    // What the Owner changes later is kept.
    db.permissions.hr = [];
    db.permissions.sales_mgr.push('hr.manage');
    backfillMasters(db);
    expect(db.permissions.hr).toEqual([]);
    expect(db.permissions.sales_mgr).toContain('hr.manage');
  });

  it('saved demo data gets the office staff once, after the employees already added', () => {
    const db = seed();
    const isNew = (id: string) => !['emp-ravi', 'emp-selvi', 'emp-arjun', 'emp-meena'].includes(id);
    db.employees = db.employees.filter((e) => !isNew(e.id));
    db.codes.designations = db.codes.designations.filter((d) => d.code !== 'HR-MGR');
    saveEmployee(db, o, { name: 'Lata', phone: '', designation: '', isField: false, active: true });
    backfillMasters(db);
    backfillMasters(db);
    expect(db.employees.map((e) => e.code)).toEqual(Array.from({ length: 13 }, (_, i) => `E${String(i + 1).padStart(3, '0')}`));
    expect(db.employees.at(-1)).toMatchObject({ name: 'Priya Sharma', designation: 'HR manager', departmentCode: 'ADM', isField: false });
    expect(db.codes.designations.some((d) => d.code === 'HR-MGR')).toBe(true);
    const a = logIn(db, 'hr', 'emp-priya', { error: 'Location was not shared' });
    expect(a.workType).toBe('Office');
    expect(() => saveVisit(db, 'hr', { employeeId: 'emp-priya', date: today(), place: 'Guntur', purpose: 'x' })).toThrow(/field employee/);
  });

  it('HR looks after employees, and nothing else', () => {
    const db = seed();
    const { id, code, ...ravi } = db.employees.find((e) => e.id === 'emp-ravi')!;
    expect(saveEmployee(db, 'hr', { ...ravi, baseCity: 'Tenali' }, id)).toMatchObject({ code, baseCity: 'Tenali' });
    expect(new Set(tasksFor(db, 'hr').map((t) => t.module))).toEqual(new Set(['/requests']));
    expect(() => assertCan(db, 'hr', 'po.approve')).toThrow(/not allowed/);
    expect(canView(db, 'hr', 'master.edit')).toBe(false);
  });
});

describe('employee designations and codes', () => {
  it('assigns the next code, and fills the designation name and department from the masters', () => {
    const db = seed();
    const e = saveEmployee(db, o, { name: 'Kiran', phone: '', designation: '', designationCode: 'QC-INSP', isField: false, active: true });
    expect(e).toMatchObject({ code: 'E013', designation: 'Quality inspector', departmentCode: 'QC' });
    saveEmployee(db, o, { ...e, name: 'Kiran K', departmentCode: 'WH' }, e.id);
    expect(e).toMatchObject({ code: 'E013', departmentCode: 'WH' }); // the code never changes
    expect(saveEmployee(db, o, { name: 'Lata', phone: '', designation: '', isField: true, active: true }).code).toBe('E014');
    expect(() => saveEmployee(db, o, { ...e, departmentCode: 'NOPE' }, e.id)).toThrow(/Departments master/);
    expect(() => saveEmployee(db, o, { ...e, designationCode: 'NOPE' }, e.id)).toThrow(/Designations master/);
  });

  it('links saved employees to designations by name', () => {
    const db = seed();
    db.employees.forEach((e) => {
      delete e.designationCode;
      delete e.departmentCode;
    });
    delete (db.codes as Partial<Db['codes']>).departments;
    db.codes.designations.forEach((d) => (d.department = d.code === 'FB-CHILLI' ? 'Purchase' : d.department)); // old saves held the name
    backfillMasters(db);
    expect(db.employees.find((e) => e.id === 'emp-ravi')!).toMatchObject({ designationCode: 'FB-CHILLI', departmentCode: 'PUR' });
  });
});

const photo = 'data:image/jpeg;base64,AAAA';

describe('field visits', () => {
  const here = { lat: 16.3, lng: 80.4, accuracyM: 10 };
  const visit = { employeeId: 'emp-ravi', date: '2026-12-14', place: 'Guntur Mirchi Yard', purpose: 'Inspect lots' };

  it('a manager assigns, and the logged-in employee completes it with location', () => {
    const db = seed();
    expect(() => saveVisit(db, 'qc', visit)).toThrow(/not allowed/);
    expect(() => saveVisit(db, o, { ...visit, employeeId: 'emp-meena' })).toThrow(/field employee/);
    const v = saveVisit(db, 'hr', visit);
    expect(v.status).toBe('Planned');
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, here, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/Log in first/);
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    completeVisit(db, 'qc', 'emp-ravi', v.id, here, 'Bought 40 bags', photo, '2026-12-14T06:00:00.000Z');
    expect(v).toMatchObject({ status: 'Done', doneLoc: here, outcome: 'Bought 40 bags', photo });
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, here, '', photo, '2026-12-14T07:00:00.000Z')).toThrow(/already done/);
    expect(() => saveVisit(db, o, visit, v.id)).toThrow(/planned visit/);
  });

  it('needs proof of work: a location and a photo', () => {
    const db = seed();
    const v = saveVisit(db, o, visit);
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, { error: 'Location was not shared' }, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/location is needed/);
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, here, '', '', '2026-12-14T06:00:00.000Z')).toThrow(/photo/);
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, here, '', 'https://example.com/x.jpg', '2026-12-14T06:00:00.000Z')).toThrow(/photo/);
    expect(v.status).toBe('Planned');
  });

  it("can't complete a future visit, and cancelling needs a reason", () => {
    const db = seed();
    const v = saveVisit(db, o, { ...visit, date: '2026-12-20' });
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    expect(() => completeVisit(db, 'qc', 'emp-ravi', v.id, here, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/planned for 2026-12-20/);
    expect(() => cancelVisit(db, o, v.id, ' ')).toThrow(/reason/);
    cancelVisit(db, o, v.id, 'Yard closed');
    expect(v.status).toBe('Cancelled');
  });

  it('backfills demo visits into saved data', () => {
    const db = seed();
    delete (db as Partial<Db>).visits;
    backfillMasters(db);
    expect(db.visits.some((v) => v.status === 'Planned')).toBe(true);
  });
});

describe('employee profile and month numbers', () => {
  const base = (db: Db) => ({ ...db.employees.find((e) => e.id === 'emp-ravi')! });

  it('checks reports-to, emergency phone and joining date', () => {
    const db = seed();
    const e = base(db);
    expect(() => saveEmployee(db, o, { ...e, reportsTo: 'emp-ravi' }, 'emp-ravi')).toThrow(/themself/);
    expect(() => saveEmployee(db, o, { ...e, emergencyPhone: '123' }, 'emp-ravi')).toThrow(/Emergency phone/);
    expect(() => saveEmployee(db, o, { ...e, joinedOn: '2999-01-01' }, 'emp-ravi')).toThrow(/future/);
    saveEmployee(db, o, { ...e, reportsTo: 'emp-meena', baseCity: '' }, 'emp-ravi');
    expect(db.employees.find((x) => x.id === 'emp-ravi')).toMatchObject({ reportsTo: 'emp-meena', baseCity: '' });
    backfillMasters(db); // a cleared field stays cleared
    expect(db.employees.find((x) => x.id === 'emp-ravi')!.baseCity).toBe('');
  });

  it('backfills sample profiles into old saved employees', () => {
    const db = seed();
    const e = db.employees.find((x) => x.id === 'emp-selvi')!;
    delete e.baseCity;
    delete e.joinedOn;
    backfillMasters(db);
    expect(e).toMatchObject({ baseCity: 'Erode', joinedOn: '2022-02-14' });
  });

  it('counts a month: days, hours, done and missed', () => {
    const db = seed();
    db.attendance = db.attendance.filter((a) => a.employeeId !== 'emp-ravi');
    db.visits = db.visits.filter((v) => v.employeeId !== 'emp-ravi');
    const fix = { lat: 16.3, lng: 80.4, accuracyM: 10 };
    logIn(db, 'qc', 'emp-ravi', fix, '2026-11-03T03:30:00.000Z');
    logOut(db, 'qc', 'emp-ravi', fix, '2026-11-03T11:30:00.000Z');
    logIn(db, 'qc', 'emp-ravi', fix, '2026-11-04T03:30:00.000Z'); // never logged out: no hours
    const v = saveVisit(db, o, { employeeId: 'emp-ravi', date: '2026-11-04', place: 'Guntur', purpose: 'Check lots' });
    completeVisit(db, 'qc', 'emp-ravi', v.id, fix, '', photo, '2026-11-04T05:00:00.000Z');
    saveVisit(db, o, { employeeId: 'emp-ravi', date: '2026-11-05', place: 'Guntur', purpose: 'Sample' });
    expect(monthStats(db, 'emp-ravi', '2026-11', '2026-12-15T06:00:00.000Z')).toEqual({ days: 2, minutes: 480, notLoggedOut: 1, done: 1, missed: 1 });
  });
});

describe('proof photo stamp', () => {
  it('stamps IST time, GPS with accuracy, and who', () => {
    expect(proofStamp('2026-12-15T06:19:05.000Z', { lat: 11.3412, lng: 77.7181, accuracyM: 12 }, 'Selvi Murugan · E002 · Erode')).toEqual([
      '15 Dec 2026, 11:49:05 IST',
      '11.34120, 77.71810 ±12 m',
      'Selvi Murugan · E002 · Erode',
    ]);
  });
});

describe('price lists', () => {
  it("offers the party's own price first, then the one that started last, within its dates", () => {
    const db = emptyDb();
    db.prices = [];
    const price = (rate: number, validFrom: string, partyId?: string, validTo?: string) => savePrice(db, o, { kind: 'selling', gradeId: 'grd-teja', partyId, rate, validFrom, validTo });
    price(200, '2026-01-01');
    price(210, '2026-06-01');
    price(190, '2026-02-01', 'cus-chennai', '2026-08-31');
    const at = (date: string, party?: string) => priceFor(db, 'selling', 'grd-teja', party, date);
    expect(at('2025-12-31')).toBeUndefined();
    expect(at('2026-03-01')).toBe(200);
    expect(at('2026-06-01')).toBe(210);
    expect(at('2026-07-01', 'cus-chennai')).toBe(190);
    expect(at('2026-08-31', 'cus-chennai')).toBe(190);
    expect(at('2026-09-01', 'cus-chennai')).toBe(210);
    expect(at('2026-07-01', 'cus-secbad')).toBe(210);
    expect(priceFor(db, 'buying', 'grd-teja', '', '2026-07-01')).toBeUndefined();
  });

  it('checks the rate, dates, party and duplicates', () => {
    const db = emptyDb();
    const base = { kind: 'selling' as const, gradeId: 'grd-teja', rate: 200, validFrom: '2026-01-01' };
    savePrice(db, o, base);
    expect(() => savePrice(db, o, base)).toThrow(/already a price/);
    expect(() => savePrice(db, o, { ...base, rate: 0 })).toThrow(/more than 0/);
    expect(() => savePrice(db, o, { ...base, validTo: '2025-12-31' })).toThrow(/end date/);
    expect(() => savePrice(db, o, { ...base, partyId: 'sup-erode' })).toThrow(/customer/);
    expect(() => savePrice(db, 'qc', { ...base, validFrom: '2026-02-01' })).toThrow(/not allowed/);
  });
});

describe('enquiries and quotations', () => {
  const chilli = { itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 10, unit: 'quintal' as const, rate: 0, discountPct: 0 };
  const enquiry = (db: Db) => {
    const q = saveRfq(db, o, { date: today(), requiredBy: addDays(today(), 9), supplierIds: ['sup-warangal', 'sup-unjha'], lines: [chilli], remarks: '' });
    sendRfq(db, o, q.id);
    return q;
  };
  const answer = (db: Db, id: string, supplierId: string, rate: number, freight: number, validTill = addDays(today(), 5)) =>
    recordSupplierQuote(db, o, id, { supplierId, rates: { [db.rfqs.find((q) => q.id === id)!.lines[0].id]: rate }, freight, validTill, remarks: '' });

  it('ranks quotes on landed cost and turns the chosen one into a draft PO', () => {
    const db = emptyDb();
    const q = enquiry(db);
    answer(db, q.id, 'sup-unjha', 100, 9000); // cheaper goods, dearer landed
    answer(db, q.id, 'sup-warangal', 105, 1000);
    expect(compareQuotes(q).map((c) => [c.quote.supplierId, c.landedPerKg])).toEqual([['sup-warangal', 106], ['sup-unjha', 109]]);
    const po = orderFromRfq(db, o, q.id, 'sup-warangal');
    expect(po).toMatchObject({ status: 'Draft', supplierId: 'sup-warangal', expectedDate: q.requiredBy });
    expect(po.lines[0]).toMatchObject({ baseKg: 1000, rate: 105 });
    expect(po.shipping!.charges).toBe(1000);
    expect(q).toMatchObject({ status: 'Ordered', poId: po.id });
    expect(() => orderFromRfq(db, o, q.id, 'sup-unjha')).toThrow(/ordered/);
  });

  it('refuses a quote that is incomplete, uninvited or expired', () => {
    const db = emptyDb();
    const q = enquiry(db);
    expect(() => answer(db, q.id, 'sup-warangal', 0, 0)).toThrow(/every line/);
    expect(() => answer(db, q.id, 'sup-erode', 100, 0)).toThrow(/not asked/);
    answer(db, q.id, 'sup-warangal', 100, 0);
    q.quotes[0].validTill = addDays(today(), -1);
    expect(() => orderFromRfq(db, o, q.id, 'sup-warangal')).toThrow(/expired/);
    answer(db, q.id, 'sup-warangal', 102, 0); // a new quote replaces the old one
    expect(q.quotes).toHaveLength(1);
    expect(orderFromRfq(db, o, q.id, 'sup-warangal').lines[0].rate).toBe(102);
  });

  it('a sent quotation becomes a draft SO once; an expired one must be revised first', () => {
    const db = emptyDb();
    const q = saveQuotation(db, 'sales_exec', { customerId: 'cus-chennai', date: today(), validTill: today(), lines: [{ ...chilli, rate: 235, discountPct: 2 }], remarks: '' });
    expect(() => orderFromQuotation(db, 'sales_exec', q.id)).toThrow(/Only a Sent/);
    setQuotationStatus(db, 'sales_exec', q.id, 'Sent');
    q.validTill = addDays(today(), -1);
    expect(quotationStatus(q)).toBe('Expired');
    expect(() => orderFromQuotation(db, 'sales_exec', q.id)).toThrow(/expired/);
    setQuotationStatus(db, 'sales_exec', q.id, 'Draft');
    expect(() => setQuotationStatus(db, 'sales_exec', q.id, 'Sent')).toThrow(/valid-till/);
    q.validTill = today();
    setQuotationStatus(db, 'sales_exec', q.id, 'Sent');
    const so = orderFromQuotation(db, 'sales_exec', q.id);
    expect(so).toMatchObject({ status: 'Draft', customerId: 'cus-chennai' });
    expect(so.lines[0]).toMatchObject({ baseKg: 1000, rate: 235, discountPct: 2 });
    expect(q).toMatchObject({ status: 'Ordered', soId: so.id });
    expect(() => orderFromQuotation(db, 'sales_exec', q.id)).toThrow(/Ordered/);
  });

  it('a lost quotation keeps its reason', () => {
    const db = emptyDb();
    const q = saveQuotation(db, o, { customerId: 'cus-chennai', date: today(), validTill: today(), lines: [{ ...chilli, rate: 235 }], remarks: '' });
    setQuotationStatus(db, o, q.id, 'Sent');
    expect(() => loseQuotation(db, o, q.id, ' ')).toThrow(/reason/);
    loseQuotation(db, o, q.id, 'Price');
    expect(q).toMatchObject({ status: 'Lost', lostReason: 'Price' });
  });
});

describe('returns', () => {
  /** 500 kg sold at ₹150 to an out-of-state customer, from a lot costing ₹100. */
  function sold(db: Db) {
    const lot = receive(db, sentPo(db).id, 1000, 1000);
    const so = confirmedSo(db, 500);
    reserveSoFifo(db, o, so.id);
    const dsp = createDispatch(db, o, { soId: so.id, date: '2026-12-08', vehicle: 'TS', transporter: '', ewayNo: '', lines: [{ soLineId: so.lines[0].id, lotId: lot.id, kg: 500, packages: 1 }] });
    postDispatch(db, o, dsp.id);
    return { lot, inv: createSalesInvoice(db, o, dsp.id, '2026-12-08') };
  }
  const back = (db: Db, invoiceId: string, kg: number) => createReturn(db, 'accounts', { invoiceId, date: '2026-12-10', reason: 'Damp', lines: [{ invoiceLine: 0, kg }] });

  it('a customer return credits value and GST, and puts the kg on QC hold in the same lot', () => {
    const db = emptyDb();
    const { lot, inv } = sold(db);
    const note = back(db, inv.id, 100);
    expect(note).toMatchObject({ kind: 'sales', taxable: 15000, igst: 750, cgst: 0, sgst: 0, total: 15750 });
    expect(lotBalance(db, lot.id)).toEqual({ available: 500, hold: 100 });
    expect(invoiceOutstanding(db, inv)).toBe(63000);
    expect(invoiceStatus(db, inv, '2026-12-10')).toBe('Posted');
    expect(marginLines(db)[0]).toMatchObject({ revenue: 60000, cost: 40000, margin: 20000 });
    expect(ageing(db, 'sales')[0].total).toBe(63000);
    expect(() => back(db, inv.id, 401)).toThrow(/only 400 kg/);
    expect(() => back(db, inv.id, -1)).toThrow(/more than 0/);
    expect(db.returns).toHaveLength(1);
  });

  it('part returns add up to the invoice exactly, to the paisa', () => {
    const db = emptyDb();
    const { inv } = sold(db);
    [166.667, 166.667, 166.666].forEach((kg) => back(db, inv.id, kg));
    expect(invoiceOutstanding(db, inv)).toBe(0);
    expect(invoiceStatus(db, inv)).toBe('Returned');
  });

  it('a return after payment leaves the customer in credit', () => {
    const db = emptyDb();
    const { inv } = sold(db);
    recordPayment(db, o, { direction: 'in', partyId: inv.partyId, date: '2026-12-09', amount: inv.total, method: 'Cash', reference: '', allocations: [{ invoiceId: inv.id, amount: inv.total }] });
    back(db, inv.id, 100);
    expect(invoiceStatus(db, inv)).toBe('Paid');
    expect(partyLedger(db, inv.partyId, '2026-12-01', '2026-12-31').closing).toBe(-15750);
  });

  it('a refund pays back the credit once, and settles the invoice and the ledger', () => {
    const db = emptyDb();
    const { inv } = sold(db);
    const refund = (amount: number, over = {}, role: Parameters<typeof recordRefund>[1] = 'accounts') => recordRefund(db, role, { invoiceId: inv.id, date: '2026-12-11', amount, method: 'Cash', reference: '', ...over });
    back(db, inv.id, 50);
    expect(() => refund(1)).toThrow(/no credit/); // not paid yet, so the return only lowers what is owed
    const due = invoiceOutstanding(db, inv);
    recordPayment(db, o, { direction: 'in', partyId: inv.partyId, date: '2026-12-10', amount: due, method: 'Cash', reference: '', allocations: [{ invoiceId: inv.id, amount: due }] });
    back(db, inv.id, 100);
    expect(refundable(db, inv)).toBe(15750);
    expect(() => refund(15750.01)).toThrow(/only ₹15750/);
    expect(() => refund(0.001)).toThrow(/more than 0/);
    expect(() => refund(100, { date: '2026-12-09' })).toThrow(/before the return/);
    expect(() => refund(100, { method: 'UPI' })).toThrow(/reference/);
    expect(() => refund(100, {}, 'sales_exec')).toThrow(/not allowed/);
    const part = refund(5750);
    expect(part.number).toMatch(/^RFD-/);
    expect(paymentUnallocated(part)).toBe(0);
    expect(() => allocatePayment(db, o, part.id, inv.id, 1)).toThrow();
    refund(10000);
    expect(() => refund(1)).toThrow(/no credit/);
    expect(invoiceOutstanding(db, inv)).toBe(0);
    expect(invoiceStatus(db, inv)).toBe('Paid');
    const ledger = partyLedger(db, inv.partyId, '2026-12-01', '2026-12-31');
    expect(ledger.closing).toBe(0);
    expect(ledger.rows.at(-1)).toMatchObject({ type: 'Refund', debit: 10000, credit: 0 });
  });

  it('a supplier return takes held stock first and never touches reserved kg', () => {
    const db = emptyDb();
    const po = sentPo(db, 1000);
    const lot = receive(db, po.id, 1000, 900, 0, 100);
    const inv = createPurchaseInvoice(db, o, { grnId: lot.grnId, supplierInvoiceNo: 'S1', date: '2026-12-06', lines: [{ grnLineId: lot.grnLineId, kg: 1000, rate: 100 }] });
    reserveSoFifo(db, o, confirmedSo(db, 700).id);
    expect(returnableKg(db, inv, 0)).toBe(300);
    expect(() => back(db, inv.id, 301)).toThrow(/only 300 kg/);
    const note = back(db, inv.id, 150);
    expect(note).toMatchObject({ kind: 'purchase', taxable: 15000, cgst: 375, sgst: 375, igst: 0 });
    expect(note.number).toMatch(/^DN-/);
    expect(lotBalance(db, lot.id)).toEqual({ available: 850, hold: 0 });
    expect(invoiceOutstanding(db, inv)).toBe(105000 - 15750);
  });

  it('a supplier return never refunds held kg the supplier did not bill', () => {
    const db = emptyDb();
    const lot = receive(db, sentPo(db, 1000).id, 1000, 900, 0, 100);
    const inv = createPurchaseInvoice(db, o, { grnId: lot.grnId, supplierInvoiceNo: 'S1', date: '2026-12-06', lines: [{ grnLineId: lot.grnLineId, kg: 900, rate: 100 }] });
    back(db, inv.id, 100);
    expect(lotBalance(db, lot.id)).toEqual({ available: 800, hold: 100 });
  });

  it('only roles with the permission can record one, with a reason', () => {
    const db = emptyDb();
    const { inv } = sold(db);
    expect(() => createReturn(db, 'sales_exec', { invoiceId: inv.id, date: '2026-12-10', reason: 'x', lines: [{ invoiceLine: 0, kg: 1 }] })).toThrow(/not allowed/);
    expect(() => createReturn(db, o, { invoiceId: inv.id, date: '2026-12-10', reason: '', lines: [{ invoiceLine: 0, kg: 1 }] })).toThrow(/reason/);
    expect(() => createReturn(db, o, { invoiceId: inv.id, date: '2026-12-01', reason: 'x', lines: [{ invoiceLine: 0, kg: 1 }] })).toThrow(/before its invoice/);
  });
});

it('orders by date either way, and keeps the sequence within a day', () => {
  const rows = [['b1', '2026-12-02'], ['a', '2026-11-30'], ['b2', '2026-12-02'], ['c', '2027-01-01']];
  const order = (isLatestFirst: boolean) => byDate(rows, (r) => r[1], isLatestFirst).map((r) => r[0]).join(' ');
  expect(order(false)).toBe('a b1 b2 c');
  expect(order(true)).toBe('c b2 b1 a');
});

describe('party ledger', () => {
  it('closes at what is outstanding less unallocated payments, for every party', () => {
    const db = seed();
    recordPayment(db, o, { direction: 'in', partyId: 'cus-hydmasala', date: today(), amount: 500, method: 'Cash', reference: '', allocations: [] });
    for (const p of db.parties) {
      const due = sum(db.invoices.filter((i) => i.partyId === p.id).map((i) => invoiceOutstanding(db, i)));
      const loose = sum(db.payments.filter((x) => x.partyId === p.id).map(paymentUnallocated));
      expect(partyLedger(db, p.id, '2000-01-01', today()).closing).toBe(r2(due - loose));
    }
  });

  it('carries earlier entries into the opening balance and keeps debit and credit on the right side', () => {
    const db = seed();
    const all = partyLedger(db, 'cus-hydmasala', '2000-01-01', today());
    expect(all.rows.map((r) => r.type)).toEqual(['Invoice', 'Credit note', 'Receipt']);
    expect(all.rows[0].debit).toBeGreaterThan(0);
    const late = partyLedger(db, 'cus-hydmasala', all.rows[1].date, today());
    expect(late.opening).toBe(all.rows[0].balance);
    expect(late.closing).toBe(all.closing);
    expect(partyLedger(db, 'sup-warangal', '2000-01-01', today()).rows[0]).toMatchObject({ type: 'Invoice', debit: 0 });
  });
});

describe('data saved before quotes, returns and prices existed', () => {
  it('gains empty lists, sample prices, permissions and codes, and keeps later permission changes', () => {
    const db = seed();
    for (const k of ['returns', 'rfqs', 'quotations', 'prices'] as const) delete (db as Partial<Db>)[k];
    for (const list of Object.values(db.permissions)) list.splice(0, list.length, ...list.filter((a) => !['rfq.create', 'quote.create', 'return.create'].includes(a)));
    db.codes.statuses = db.codes.statuses.filter((c) => c.code !== 'Expired');
    db.codes.movements = db.codes.movements.filter((c) => c.code !== 'SALES_RETURN');
    backfillMasters(db);
    expect([db.returns, db.rfqs, db.quotations]).toEqual([[], [], []]);
    expect(db.prices.length).toBeGreaterThan(0);
    expect(db.permissions.sales_exec).toContain('quote.create');
    expect(db.permissions.accounts).toContain('return.create');
    expect(db.codes.statuses.some((c) => c.code === 'Expired') && db.codes.movements.some((c) => c.code === 'SALES_RETURN')).toBe(true);
    db.permissions.accounts = db.permissions.accounts.filter((a) => a !== 'return.create');
    backfillMasters(db);
    expect(db.permissions.accounts).not.toContain('return.create');
  });
});

describe('correcting the flow', () => {
  const line = (db: Db, lot: { grnId: string; grnLineId: string }) => db.grns.find((g) => g.id === lot.grnId)!.lines.find((l) => l.id === lot.grnLineId)!;
  const bill = (db: Db, lot: { grnId: string; grnLineId: string }, kg: number, no = 'S1') =>
    createPurchaseInvoice(db, o, { grnId: lot.grnId, supplierInvoiceNo: no, date: '2026-12-06', lines: [{ grnLineId: lot.grnLineId, kg, rate: 100 }] });
  const invoiceTasks = (db: Db) => pendingTasks(db).filter((t) => t.module === '/invoices').length;

  it('a PO stays open for goods QC rejected, on arrival or later from hold', () => {
    const db = emptyDb();
    const po = sentPo(db, 100);
    const lot = receive(db, po.id, 100, 50, 30, 20);
    expect(poDisplayStatus(db, po)).toBe('Partially Received');
    receive(db, po.id, 30, 30);
    expect(poDisplayStatus(db, po)).toBe('Received');
    decideHold(db, o, lot.id, 20, 'reject', 'Mould');
    expect(poLineReceivedKg(db, po.lines[0].id)).toBe(80);
    receive(db, po.id, 20, 20);
    expect(poDisplayStatus(db, po)).toBe('Received');
  });

  it('goods a customer returned and QC rejects do not reopen the PO', () => {
    const db = emptyDb();
    const po = sentPo(db, 100);
    const lot = receive(db, po.id, 100, 100);
    db.ledger.push({ id: 'ret', at: '', lotId: lot.id, bucket: 'hold', inKg: 10, outKg: 0, movement: 'SALES_RETURN', sourceNo: 'CN-1' });
    decideHold(db, o, lot.id, 10, 'reject', 'Wet');
    expect(poDisplayStatus(db, po)).toBe('Received');
  });

  it('stock released from hold can be billed on a second invoice, once', () => {
    const db = emptyDb();
    const po = sentPo(db, 100);
    const lot = receive(db, po.id, 100, 80, 0, 20);
    expect(invoiceTasks(db)).toBe(1);
    expect(bill(db, lot, 80).matchIssues).toEqual([]);
    expect(invoiceTasks(db)).toBe(0);
    expect(() => bill(db, lot, 20, 'S2')).toThrow(/already invoiced/);
    decideHold(db, o, lot.id, 20, 'release', 'Retested');
    expect(inbox(db, 'accounts')[0].message).toMatch(/20 kg .* released from hold/);
    expect(invoiceTasks(db)).toBe(1);
    const second = bill(db, lot, 20, 'S2');
    expect(second).toMatchObject({ matchIssues: [], taxable: 2000 });
    expect(billableKg(db, db.grns.find((g) => g.id === lot.grnId)!, line(db, lot))).toBe(0);
    expect(() => bill(db, lot, 20, 'S3')).toThrow(/already invoiced/);
  });

  it('a first invoice after the release covers both, and a short bill does not stay open', () => {
    const db = emptyDb();
    const both = receive(db, sentPo(db, 100).id, 100, 80, 0, 20);
    decideHold(db, o, both.id, 20, 'release', 'Retested');
    expect(bill(db, both, 100).matchIssues).toEqual([]);
    const short = receive(db, sentPo(db, 100).id, 100, 100);
    expect(bill(db, short, 95, 'S2').matchIssues[0]).toMatch(/invoiced 95 kg vs accepted 100 kg/);
    expect(invoiceTasks(db)).toBe(0);
  });

  it('a wrong receipt can be cancelled and received again', () => {
    const db = emptyDb();
    const po = sentPo(db, 100);
    const lot = receive(db, po.id, 100, 90, 0, 10);
    expect(() => cancelGrn(db, 'purchase_exec', lot.grnId, 'Wrong weight')).toThrow(/not allowed/);
    expect(() => cancelGrn(db, 'warehouse', lot.grnId, ' ')).toThrow(/reason/);
    cancelGrn(db, 'warehouse', lot.grnId, 'Wrong weight');
    expect(lotBalance(db, lot.id)).toEqual({ available: 0, hold: 0 });
    expect(poDisplayStatus(db, po)).toBe('Sent');
    expect(() => cancelGrn(db, o, lot.grnId, 'Again')).toThrow(/already cancelled/);
    expect(() => recordQc(db, o, lot.grnId, lot.grnLineId, qc(100))).toThrow(/cancelled/);
    receive(db, po.id, 95, 95);
    expect(poLineReceivedKg(db, po.lines[0].id)).toBe(95);
  });

  it('a receipt in use or invoiced cannot be cancelled', () => {
    const db = emptyDb();
    const reserved = receive(db, sentPo(db, 100).id, 100, 100);
    reserveSoFifo(db, o, confirmedSo(db, 50).id);
    expect(() => cancelGrn(db, o, reserved.grnId, 'x')).toThrow(/reserved/);
    const decided = receive(db, sentPo(db, 100).id, 100, 80, 0, 20);
    decideHold(db, o, decided.id, 5, 'release', 'ok');
    expect(() => cancelGrn(db, o, decided.grnId, 'x')).toThrow(/already been released/);
    const billed = receive(db, sentPo(db, 100).id, 100, 100);
    bill(db, billed, 100);
    expect(() => cancelGrn(db, o, billed.grnId, 'x')).toThrow(/already invoiced/);
    expect(lotBalance(db, billed.id).available).toBe(100);
  });

  it('rejected orders go back to draft and need approval again', () => {
    const db = emptyDb();
    const po = savePo(db, o, { supplierId: 'sup-warangal', orderDate: '2026-12-01', expectedDate: '2026-12-05', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 10000, unit: 'kg', rate: 100, discountPct: 0 }] });
    submitPo(db, o, po.id);
    expect(() => revisePo(db, o, po.id)).toThrow(/Rejected/);
    rejectPo(db, o, po.id, 'Too much');
    expect(() => revisePo(db, 'qc', po.id)).toThrow(/not allowed/);
    revisePo(db, 'purchase_exec', po.id);
    expect(po).toMatchObject({ status: 'Draft', approvalReasons: [] });
    submitPo(db, 'purchase_exec', po.id);
    expect(po.status).toBe('Submitted');

    const so = saveSo(db, o, { customerId: 'cus-chennai', orderDate: '2026-12-06', requestedDate: '2026-12-08', remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 10, unit: 'kg', rate: 150, discountPct: 20 }] });
    submitSo(db, o, so.id);
    rejectSo(db, o, so.id, 'Discount too high');
    reviseSo(db, 'sales_exec', so.id);
    expect(so.status).toBe('Draft');
  });
});
