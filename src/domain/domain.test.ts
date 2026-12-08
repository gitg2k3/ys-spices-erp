import { describe, expect, it } from 'vitest';
import type { Db } from './types';
import { emptyDb, seed } from './seed';
import { toKg } from './core';
import { approvePo, poDisplayStatus, savePo, sendPo, submitPo } from './services/procurement';
import { createGrn, postGrn, recordQc } from './services/receiving';
import { lotAtp } from './services/inventory';
import { reserveManual, reserveSoFifo, saveSo, soDisplayStatus, soLineStats, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { allocatePayment, createSalesInvoice, invoiceOutstanding, recordPayment } from './services/finance';
import { saveItem } from './services/masters';
import { inbox, markRead, unreadCount } from './services/notifications';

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
