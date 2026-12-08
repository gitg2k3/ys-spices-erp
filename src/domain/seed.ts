import type { Db, Grade, Item, Party } from './types';
import { addDays, today } from './core';
import { approvePo, savePo, sendPo, submitPo } from './services/procurement';
import { createGrn, postGrn, recordQc } from './services/receiving';
import { reserveSoFifo, saveSo, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { createPurchaseInvoice, createSalesInvoice, recordPayment } from './services/finance';

// Demo data only: names and GSTINs are made up (format-valid).

const party = (id: string, kind: Party['kind'], name: string, gstin: string, state: string, city: string, creditLimit: number, termsDays: number): Party => ({ id, kind, name, gstin, state, city, creditLimit, termsDays, active: true });

const moisture = { name: 'Moisture %', max: 11 };
const foreign = { name: 'Foreign matter %', max: 1 };

const ITEMS: Item[] = [
  { id: 'itm-chilli', sku: 'CHL-RED', name: 'Red Chilli (Dry)', hsn: '0904', gstPct: 5, bagSizesKg: [25, 40], qualityParams: [moisture, foreign, { name: 'Colour ASTA', min: 80 }], active: true },
  { id: 'itm-turmeric', sku: 'TUR', name: 'Turmeric', hsn: '0910', gstPct: 5, bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 10 }, foreign, { name: 'Curcumin %', min: 3 }], active: true },
  { id: 'itm-pepper', sku: 'PEP-BLK', name: 'Black Pepper', hsn: '0904', gstPct: 5, bagSizesKg: [25, 50], qualityParams: [{ name: 'Moisture %', max: 12 }, foreign, { name: 'Bulk density g/l', min: 550 }], active: true },
  { id: 'itm-cumin', sku: 'CUM', name: 'Cumin Seed', hsn: '0909', gstPct: 5, bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 9 }, { name: 'Purity %', min: 98 }], active: true },
];

const GRADES: Grade[] = [
  { id: 'grd-s4', itemId: 'itm-chilli', code: 'S4', name: 'Guntur Sannam S4' },
  { id: 'grd-teja', itemId: 'itm-chilli', code: 'TEJA', name: 'Teja (S17)' },
  { id: 'grd-finger', itemId: 'itm-turmeric', code: 'FINGER', name: 'Erode Finger' },
  { id: 'grd-bulb', itemId: 'itm-turmeric', code: 'BULB', name: 'Bulb' },
  { id: 'grd-mg1', itemId: 'itm-pepper', code: 'MG1', name: 'Malabar Garbled 1' },
  { id: 'grd-eu', itemId: 'itm-cumin', code: 'EU', name: 'Europe 99%' },
  { id: 'grd-sg', itemId: 'itm-cumin', code: 'SG', name: 'Singapore 98%' },
];

export function emptyDb(): Db {
  return {
    company: { name: 'YS Spices', branchCode: 'HYD', state: 'Telangana', gstin: '36AAACY1234B1Z7', warehouse: 'Hyderabad Main Godown' },
    settings: { poApprovalLimit: 500000, soDiscountLimitPct: 5, overReceiptTolerancePct: 2 },
    parties: [
      party('sup-warangal', 'supplier', 'Warangal Chilli Mandi Traders', '36AAFCW2345C1Z2', 'Telangana', 'Warangal', 0, 15),
      party('sup-erode', 'supplier', 'Erode Turmeric Company', '33AABCE3456D1Z9', 'Tamil Nadu', 'Erode', 0, 30),
      party('sup-wayanad', 'supplier', 'Wayanad Pepper Growers Co-op', '32AACCW4567E1Z1', 'Kerala', 'Kalpetta', 0, 21),
      party('sup-unjha', 'supplier', 'Unjha Jeera Mart', '24AADFU5678F1Z4', 'Gujarat', 'Unjha', 0, 30),
      party('cus-hydmasala', 'customer', 'Hyderabad Masala Works', '36AAGCH6789G1Z6', 'Telangana', 'Hyderabad', 1000000, 30),
      party('cus-blrfoods', 'customer', 'Bengaluru Foods Pvt Ltd', '29AAHCB7890H1Z3', 'Karnataka', 'Bengaluru', 1500000, 45),
      party('cus-chennai', 'customer', 'Chennai Spice Exports', '33AAJCC8901J1Z8', 'Tamil Nadu', 'Chennai', 2000000, 30),
      party('cus-secbad', 'customer', 'Secunderabad Retail Mart', '36AAKFS9012K1Z5', 'Telangana', 'Secunderabad', 200000, 15),
    ],
    items: structuredClone(ITEMS),
    grades: structuredClone(GRADES),
    pos: [],
    grns: [],
    lots: [],
    ledger: [],
    reservations: [],
    sos: [],
    dispatches: [],
    invoices: [],
    payments: [],
    audit: [],
    notifications: [],
    seq: {},
  };
}

/** Masters plus a few documents at different stages, all created through the services. */
export function seed(): Db {
  const db = emptyDb();
  const o = 'owner' as const;
  const d = (n: number) => addDays(today(), -n);
  const qcOk = (kg: number, rej = 0, held = 0) => ({ results: { 'Moisture %': 10.2, 'Foreign matter %': 0.6 }, acceptedKg: kg - rej - held, rejectedKg: rej, heldKg: held, remarks: '' });

  // PO1: chilli, partly received, accepted 1180 / rejected 20, invoiced, partly paid.
  const po1 = savePo(db, o, { supplierId: 'sup-warangal', orderDate: d(50), expectedDate: d(42), remarks: 'Moisture ≤ 11%', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 20, unit: 'quintal', rate: 180, discountPct: 0 }] });
  submitPo(db, o, po1.id);
  sendPo(db, o, po1.id);
  const g1 = createGrn(db, o, { poId: po1.id, receivedAt: d(44), freight: 6000, lines: [{ poLineId: po1.lines[0].id, grossKg: 1230, tareKg: 30, packages: 30, supplierLot: 'WCM-778' }] });
  recordQc(db, o, g1.id, g1.lines[0].id, qcOk(1200, 20));
  postGrn(db, o, g1.id);
  const pi1 = createPurchaseInvoice(db, o, { grnId: g1.id, supplierInvoiceNo: 'WCM/26/1142', date: d(44), lines: [{ grnLineId: g1.lines[0].id, kg: 1180, rate: 180 }] });
  recordPayment(db, o, { direction: 'out', partyId: 'sup-warangal', date: d(30), amount: 150000, method: 'Bank', reference: 'NEFT 88213', allocations: [{ invoiceId: pi1.id, amount: 150000 }] });

  // PO2: turmeric 100 bags × 50 kg, above approval limit, received; 100 kg on QC hold; invoice overdue.
  const po2 = savePo(db, o, { supplierId: 'sup-erode', orderDate: d(48), expectedDate: d(40), remarks: '', lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 100, unit: 'bag', bagKg: 50, rate: 140, discountPct: 0 }] });
  submitPo(db, o, po2.id);
  approvePo(db, o, po2.id);
  sendPo(db, o, po2.id);
  const g2 = createGrn(db, o, { poId: po2.id, receivedAt: d(40), freight: 15000, lines: [{ poLineId: po2.lines[0].id, grossKg: 5050, tareKg: 50, packages: 100, supplierLot: 'ETC-2231' }] });
  recordQc(db, o, g2.id, g2.lines[0].id, qcOk(5000, 0, 100));
  postGrn(db, o, g2.id);
  createPurchaseInvoice(db, o, { grnId: g2.id, supplierInvoiceNo: 'ETC-INV-552', date: d(40), lines: [{ grnLineId: g2.lines[0].id, kg: 4900, rate: 142 }] });

  // PO3: pepper, awaiting approval. PO4: cumin, draft. PO5: chilli S4, received, waiting for QC.
  const po3 = savePo(db, o, { supplierId: 'sup-wayanad', orderDate: d(3), expectedDate: addDays(today(), 7), remarks: '', lines: [{ itemId: 'itm-pepper', gradeId: 'grd-mg1', qty: 1, unit: 'tonne', rate: 620, discountPct: 0 }] });
  submitPo(db, o, po3.id);
  savePo(db, o, { supplierId: 'sup-unjha', orderDate: d(1), expectedDate: addDays(today(), 10), remarks: '', lines: [{ itemId: 'itm-cumin', gradeId: 'grd-eu', qty: 10, unit: 'quintal', rate: 290, discountPct: 0 }] });
  const po5 = savePo(db, o, { supplierId: 'sup-warangal', orderDate: d(6), expectedDate: d(1), remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-s4', qty: 40, unit: 'bag', bagKg: 25, rate: 165, discountPct: 0 }] });
  submitPo(db, o, po5.id);
  sendPo(db, o, po5.id);
  createGrn(db, o, { poId: po5.id, receivedAt: d(1), freight: 2500, lines: [{ poLineId: po5.lines[0].id, grossKg: 1012, tareKg: 12, packages: 40, supplierLot: 'WCM-801' }] });

  // SO1: chilli, 500 of 800 kg dispatched and invoiced, partly received.
  const so1 = saveSo(db, o, { customerId: 'cus-hydmasala', orderDate: d(35), requestedDate: d(30), remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 800, unit: 'kg', rate: 230, discountPct: 0 }] });
  submitSo(db, o, so1.id);
  reserveSoFifo(db, o, so1.id);
  const res = db.reservations.find((r) => r.soId === so1.id)!;
  const dsp = createDispatch(db, o, { soId: so1.id, date: d(32), vehicle: 'TS09 UB 4471', transporter: 'Sri Sai Logistics', ewayNo: '', lines: [{ soLineId: so1.lines[0].id, lotId: res.lotId, kg: 500, packages: 20 }] });
  postDispatch(db, o, dsp.id);
  const si1 = createSalesInvoice(db, o, dsp.id, d(32));
  recordPayment(db, o, { direction: 'in', partyId: 'cus-hydmasala', date: d(10), amount: 60000, method: 'UPI', reference: 'UTR 4402113', allocations: [{ invoiceId: si1.id, amount: 60000 }] });

  // SO2: turmeric with 8% discount, awaiting approval. SO3: turmeric, confirmed and reserved.
  const so2 = saveSo(db, o, { customerId: 'cus-blrfoods', orderDate: d(2), requestedDate: addDays(today(), 5), remarks: '', lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 40, unit: 'bag', bagKg: 50, rate: 175, discountPct: 8 }] });
  submitSo(db, o, so2.id);
  const so3 = saveSo(db, o, { customerId: 'cus-chennai', orderDate: d(4), requestedDate: addDays(today(), 3), remarks: '', lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 10, unit: 'quintal', rate: 178, discountPct: 0 }] });
  submitSo(db, o, so3.id);
  reserveSoFifo(db, o, so3.id);
  db.notifications = []; // seeded steps happened "in the past"; their hand-offs would be stale
  return db;
}
