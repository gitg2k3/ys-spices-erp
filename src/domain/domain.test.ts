import { describe, expect, it } from 'vitest';
import type { Db } from './types';
import { backfillDummies, backfillMasters, emptyDb, seed } from './seed';
import { toKg } from './core';
import { approvePo, defaultShipping, poDisplayStatus, poTotals, savePo, sendPo, submitPo } from './services/procurement';
import type { PoShipping } from './types';
import { createGrn, postGrn, recordQc } from './services/receiving';
import { lotAtp } from './services/inventory';
import { defaultSoTerms, reserveManual, reserveSoFifo, saveSo, soDisplayStatus, soLineStats, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { allocatePayment, createPurchaseInvoice, createSalesInvoice, invoiceOutstanding, recordPayment } from './services/finance';
import { approveParty, rejectParty, saveCode, saveCompany, saveItem, saveParty, savePermissions } from './services/masters';
import { assertCan, canView, defaultPermissions } from './permissions';
import { inbox, markRead, unreadCount } from './services/notifications';
import { tasksFor } from './services/tasks';
import { cancelVisit, completeVisit, hoursText, logIn, logOut, monthStats, proofStamp, saveEmployee, saveVisit, workedMinutes } from './services/hr';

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
    expect(inv.lines[0]).toMatchObject({ itemName: 'Red Chilli (Dry)', gstPct: 5 });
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
    expect(db.pos.map((p) => poDisplayStatus(db, p))).toEqual(['Partially Received', 'Received', 'Submitted', 'Draft', 'Received']);
    expect(db.sos.map((s) => soDisplayStatus(db, s))).toEqual(['Partially Dispatched', 'Submitted', 'Reserved']);
    expect(db.invoices.find((i) => i.kind === 'purchase' && i.matchIssues.length)).toBeTruthy();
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
    expect(modules(db, 'purchase_mgr')).toEqual(['/purchase']);
    expect(modules(db, 'sales_mgr')).toEqual(['/invoices', '/sales']); // payment follow-ups go to everyone who can create SOs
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
    expect(() => saveCode(db, o, 'statuses', { code: 'Lost', name: 'Lost', description: '', active: true, colour: 'error', usedBy: '' })).toThrow(/fixed/);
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
    expect(() => logIn(db, 'qc', 'emp-ravi', here)).toThrow(/already logged in since 09:00/);
    expect(() => logOut(db, 'qc', 'emp-ravi', here, '2026-12-14T03:00:00.000Z')).toThrow(/after log in/);
    logOut(db, 'qc', 'emp-ravi', { error: 'Location was not shared' }, '2026-12-14T12:00:00.000Z');
    expect(a).toMatchObject({ date: '2026-12-14', loginLoc: here, logoutLoc: { error: 'Location was not shared' } });
    expect(hoursText(workedMinutes(a))).toBe('8 h 30 m');
    expect(() => logOut(db, 'qc', 'emp-ravi', here)).toThrow(/not logged in/);
  });

  it('refuses inactive employees, and only HR managers edit employees', () => {
    const db = seed();
    const e = db.employees.find((x) => x.id === 'emp-meena')!;
    saveEmployee(db, 'purchase_mgr', { ...e, active: false }, e.id);
    expect(() => logIn(db, 'qc', e.id, here)).toThrow(/inactive/);
    expect(() => saveEmployee(db, 'qc', { ...e }, e.id)).toThrow(/not allowed/);
    expect(() => saveEmployee(db, o, { ...e, phone: '123' })).toThrow(/10 digits/);
  });

  it('backfills employees, attendance and the HR permission', () => {
    const db = seed() as Db;
    delete (db as Partial<Db>).employees;
    delete (db as Partial<Db>).attendance;
    for (const r of ['owner', 'purchase_mgr', 'sales_mgr'] as const) db.permissions[r] = db.permissions[r].filter((a) => a !== 'hr.manage');
    backfillMasters(db);
    expect(db.employees.length).toBeGreaterThan(0);
    expect(db.attendance.length).toBeGreaterThan(0);
    expect(db.permissions.sales_mgr).toContain('hr.manage');
  });
});

describe('employee designations and codes', () => {
  it('assigns the next code, and fills the designation name and department from the masters', () => {
    const db = seed();
    const e = saveEmployee(db, o, { name: 'Kiran', phone: '', designation: '', designationCode: 'QC-INSP', isField: false, active: true });
    expect(e).toMatchObject({ code: 'E005', designation: 'Quality inspector', departmentCode: 'QC' });
    saveEmployee(db, o, { ...e, name: 'Kiran K', departmentCode: 'WH' }, e.id);
    expect(e).toMatchObject({ code: 'E005', departmentCode: 'WH' }); // the code never changes
    expect(saveEmployee(db, o, { name: 'Lata', phone: '', designation: '', isField: true, active: true }).code).toBe('E006');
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
    const v = saveVisit(db, 'purchase_mgr', visit);
    expect(v.status).toBe('Planned');
    expect(() => completeVisit(db, 'qc', v.id, here, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/Log in first/);
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    completeVisit(db, 'qc', v.id, here, 'Bought 40 bags', photo, '2026-12-14T06:00:00.000Z');
    expect(v).toMatchObject({ status: 'Done', doneLoc: here, outcome: 'Bought 40 bags', photo });
    expect(() => completeVisit(db, 'qc', v.id, here, '', photo, '2026-12-14T07:00:00.000Z')).toThrow(/already done/);
    expect(() => saveVisit(db, o, visit, v.id)).toThrow(/planned visit/);
  });

  it('needs proof of work: a location and a photo', () => {
    const db = seed();
    const v = saveVisit(db, o, visit);
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    expect(() => completeVisit(db, 'qc', v.id, { error: 'Location was not shared' }, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/location is needed/);
    expect(() => completeVisit(db, 'qc', v.id, here, '', '', '2026-12-14T06:00:00.000Z')).toThrow(/photo/);
    expect(() => completeVisit(db, 'qc', v.id, here, '', 'https://example.com/x.jpg', '2026-12-14T06:00:00.000Z')).toThrow(/photo/);
    expect(v.status).toBe('Planned');
  });

  it("can't complete a future visit, and cancelling needs a reason", () => {
    const db = seed();
    const v = saveVisit(db, o, { ...visit, date: '2026-12-20' });
    logIn(db, 'qc', 'emp-ravi', here, '2026-12-14T03:30:00.000Z');
    expect(() => completeVisit(db, 'qc', v.id, here, '', photo, '2026-12-14T06:00:00.000Z')).toThrow(/planned for 2026-12-20/);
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
    completeVisit(db, 'qc', v.id, fix, '', photo, '2026-11-04T05:00:00.000Z');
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
