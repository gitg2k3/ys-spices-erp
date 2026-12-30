import { codeList, seedCodes } from './codes';
import { defaultPermissions, defaultRoles } from './permissions';
import type { Attendance, Company, Db, Employee, Visit, Grade, Item, Party, PoShipping, TradeTerms } from './types';
import { addDays, today } from './core';
import { approvePo, defaultShipping, savePo, sendPo, submitPo } from './services/procurement';
import { createGrn, postGrn, recordQc } from './services/receiving';
import { defaultSoTerms, reserveSoFifo, saveSo, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { createPurchaseInvoice, createSalesInvoice, recordPayment } from './services/finance';

// Demo data only: names and GSTINs are made up (format-valid).

const CONTACTS: Record<string, Partial<Party>> = {
  'sup-warangal': { contactName: 'K. Ramesh', address: 'Shop 14, Enumamula Chilli Yard', pincode: '506015', phone: '+91 90000 11001', email: 'sales@warangalchilli.example' },
  'sup-erode': { contactName: 'S. Murugan', address: '22 Turmeric Market Road', pincode: '638001', phone: '+91 90000 11002', email: 'orders@erodeturmeric.example' },
  'sup-wayanad': { contactName: 'Thomas Varghese', address: 'Co-op Building, Main Road', pincode: '673121', phone: '+91 90000 11003', email: 'coop@wayanadpepper.example' },
  'sup-unjha': { contactName: 'Hitesh Patel', address: 'APMC Market Yard, Plot 7', pincode: '384170', phone: '+91 90000 11004', email: 'trade@unjhajeera.example' },
  'cus-hydmasala': { contactName: 'A. Reddy', address: 'IDA Kattedan, Plot 31', pincode: '500077', phone: '+91 90000 22001', email: 'purchase@hydmasala.example' },
  'cus-blrfoods': { contactName: 'Priya Nair', address: 'Peenya Industrial Area, 2nd Stage', pincode: '560058', phone: '+91 90000 22002', email: 'buying@blrfoods.example' },
  'cus-chennai': { contactName: 'R. Karthik', address: 'Ambattur Industrial Estate', pincode: '600058', phone: '+91 90000 22003', email: 'orders@chennaispice.example' },
  'cus-secbad': { contactName: 'M. Khan', address: 'Rashtrapati Road', pincode: '500003', phone: '+91 90000 22004', email: 'accounts@secbadtraders.example' },
};

// Office, phone and email from ysspices.com/contact; pincode and godown address are dummies.
const COMPANY_CONTACT: Partial<Company> = {
  address: 'Ballari Ring Road', city: 'Ballari, Karnataka', pincode: '583101', phone: '+91 839 229 4470', email: 'info@ysspices.com',
  warehouseAddress: 'Plot 12, Spice Park, Kattedan Industrial Area, Hyderabad, Telangana 500077',
};

/** Dummy trade terms on top of the supplier-based defaults. */
const dummyShipping = (db: Db, supplierId: string, orderDate: string, over: Partial<PoShipping> = {}): PoShipping => ({
  ...defaultShipping(db, supplierId, orderDate, 'Purchase Manager'),
  shipToAttn: 'Godown in-charge', shipVia: 'Road transport', fob: 'Hyderabad godown',
  shippingMarks: 'YS SPICES – HYD / PO no. / bag no.',
  packing: { type: 'Bag', lengthCm: 90, widthCm: 60, heightCm: 15, kgPerPackage: 50 },
  ...over,
});

/** Dummy SO terms on top of the customer-based defaults. */
const dummySoTerms = (db: Db, customerId: string, orderDate: string, over: Partial<TradeTerms> = {}): TradeTerms => ({
  ...defaultSoTerms(db, customerId, orderDate),
  shipVia: 'Road transport',
  shippingMarks: 'YS SPICES – HYD / SO no. / bag no.',
  packing: { type: 'Bag', lengthCm: 90, widthCm: 60, heightCm: 15, kgPerPackage: 25 },
  ...over,
});

const EMPLOYEES: [id: string, code: string, name: string, phone: string, designationCode: string, isField: boolean, base?: [lat: number, lng: number]][] = [
  ['emp-ravi', 'E001', 'Ravi Kumar', '9000011001', 'FB-CHILLI', true, [16.3067, 80.4365]], // Guntur yard
  ['emp-selvi', 'E002', 'Selvi Murugan', '9000011002', 'FB-TURMERIC', true, [11.341, 77.7172]], // Erode market
  ['emp-arjun', 'E003', 'Arjun Reddy', '9000011003', 'FIELD-SALES', true, [17.385, 78.4867]], // Hyderabad
  ['emp-meena', 'E004', 'Meena Rao', '9000011004', 'OFFICE-ACC', false],
];

const PROFILES: Record<string, Pick<Employee, 'joinedOn' | 'baseCity' | 'emergencyName' | 'emergencyPhone'>> = {
  'emp-ravi': { joinedOn: '2021-06-01', baseCity: 'Guntur', emergencyName: 'Lakshmi Kumar', emergencyPhone: '9000021001' },
  'emp-selvi': { joinedOn: '2022-02-14', baseCity: 'Erode', emergencyName: 'Murugan S', emergencyPhone: '9000021002' },
  'emp-arjun': { joinedOn: '2023-08-07', baseCity: 'Hyderabad', emergencyName: 'Padma Reddy', emergencyPhone: '9000021003' },
  'emp-meena': { joinedOn: '2020-04-01', baseCity: 'Hyderabad', emergencyName: 'Srinivas Rao', emergencyPhone: '9000021004' },
};

const demoEmployees = (): Employee[] =>
  EMPLOYEES.map(([id, code, name, phone, designationCode, isField]) => {
    const des = seedCodes().designations.find((d) => d.code === designationCode)!;
    return { id, code, name, phone, designationCode, designation: des.name, departmentCode: String(des.department), isField, active: true, ...PROFILES[id] };
  });

/** Six working days of sample log-ins for the field staff, a few hundred metres apart each day. */
function demoAttendance(): Attendance[] {
  const out: Attendance[] = [];
  EMPLOYEES.forEach(([employeeId, , , , , isField, base], e) => {
    if (!isField || !base) return;
    for (let n = 1; n <= 6; n++) {
      const date = addDays(today(), -n);
      const jitter = (k: number) => Math.round(((n * 37 + e * 11 + k) % 9 - 4) * 0.0012 * 1e6) / 1e6;
      out.push({
        id: `att-${employeeId}-${n}`,
        employeeId,
        date,
        loginAt: `${date}T0${3 + (n % 2)}:${10 + e * 7}:00.000Z`, // 08:40–09:57 IST
        loginLoc: { lat: base[0] + jitter(1), lng: base[1] + jitter(2), accuracyM: 12 + n * 3 },
        logoutAt: `${date}T1${1 + (n % 3)}:${20 + e * 5}:00.000Z`,
        logoutLoc: n === 4 && e === 1 ? { error: 'Location was not shared' } : { lat: base[0] + jitter(3), lng: base[1] + jitter(4), accuracyM: 18 + n * 2 },
      });
    }
  });
  return out;
}

const VISITS: [employeeId: string, day: number, place: string, purpose: string, partyId?: string][] = [
  ['emp-ravi', -1, 'Guntur Mirchi Yard', 'Check arrivals of Teja chilli and note yard prices'],
  ['emp-ravi', 0, 'Guntur Mirchi Yard', 'Inspect Teja lots, moisture ≤ 11%'],
  ['emp-ravi', 0, 'Warangal', 'Meet Warangal Chilli Mandi Traders about next PO', 'sup-warangal'],
  ['emp-ravi', 2, 'Guntur Mirchi Yard', 'Sample Byadgi lots for colour'],
  ['emp-selvi', -1, 'Erode Turmeric Market', 'Record auction prices for finger turmeric'],
  ['emp-selvi', 0, 'Erode', 'Visit Erode Turmeric Company: confirm dispatch date', 'sup-erode'],
  ['emp-selvi', 3, 'Erode Turmeric Market', 'Sample new-crop turmeric for curcumin'],
  ['emp-arjun', -1, 'Hyderabad', 'Visit Secunderabad Retail Mart: take order', 'cus-secbad'],
  ['emp-arjun', 0, 'Hyderabad', 'Visit Hyderabad Masala Works: collect payment', 'cus-hydmasala'],
  ['emp-arjun', 1, 'Hyderabad', 'Show new chilli grades to Hyderabad Masala Works', 'cus-hydmasala'],
];

/** Sample visits: yesterday's done, today's and the next few days' planned. */
const demoVisits = (): Visit[] =>
  VISITS.map(([employeeId, day, place, purpose, partyId], i): Visit => {
    const date = addDays(today(), day);
    const v: Visit = { id: `visit-${i + 1}`, employeeId, date, place, purpose, ...(partyId ? { partyId } : {}), status: 'Planned' };
    // Yesterday's visits are done, near the employee's base like their log-ins.
    const base = EMPLOYEES.find(([id]) => id === employeeId)?.[6];
    if (day >= 0 || !base) return v;
    return { ...v, status: 'Done', doneAt: `${date}T07:30:00.000Z`, doneLoc: { lat: base[0] + 0.0021, lng: base[1] - 0.0014, accuracyM: 14 }, outcome: 'Done as planned' };
  });

/** Adds the masters to data saved before they existed, and links items and parties to their GST code and payment term. */
export function backfillMasters(db: Db) {
  const seeded = seedCodes();
  db.codes ??= seeded;
  for (const key of Object.keys(seeded) as (keyof typeof seeded)[]) {
    db.codes[key] ??= seeded[key];
    // Fixed lists gain rows as the workflow grows (e.g. party approval statuses).
    if (codeList(key).isFixed) for (const row of seeded[key]) if (!db.codes[key].some((c) => c.code === row.code)) db.codes[key].push(row);
    // Early saves gave Active and active the same id; make every id unique again.
    const seen = new Set<string>();
    for (const c of db.codes[key]) {
      if (seen.has(c.id)) c.id = `${c.id}-${c.code}`;
      seen.add(c.id);
    }
  }
  db.permissions ??= defaultPermissions();
  db.roles ??= defaultRoles();
  if (!Object.values(db.permissions).some((list) => list.includes('hr.manage'))) {
    for (const r of ['owner', 'purchase_mgr', 'sales_mgr'] as const) db.permissions[r].push('hr.manage');
  }
  db.employees ??= demoEmployees();
  db.attendance ??= demoAttendance();
  db.visits ??= demoVisits();
  for (const d of db.codes.designations) {
    // Designations saved before the Departments master stored the department's name.
    const dep = db.codes.departments.find((x) => x.code === d.department || x.name === d.department);
    if (dep) d.department = dep.code;
  }
  for (const e of db.employees) {
    e.designationCode ??= db.codes.designations.find((d) => d.name === e.designation)?.code;
    e.departmentCode ??= db.codes.designations.find((d) => d.code === e.designationCode)?.department as string | undefined;
    // Sample profile details, only for employees never saved since these fields existed (a save stores every field, blank or not).
    if (!('baseCity' in e)) Object.assign(e, PROFILES[e.id]);
  }
  if (!Object.values(db.permissions).some((list) => list.includes('party.approve'))) {
    db.permissions.owner.push('party.approve');
    db.permissions.accounts.push('party.approve');
  }
  for (const i of db.items) i.gstCode ??= db.codes.gst.find((g) => g.rate === i.gstPct)?.code;
  for (const p of db.parties) p.approval ??= 'Approved'; // parties in use before onboarding approval existed
  for (const p of db.parties) p.paymentTerm ??= db.codes.paymentTerms.find((t) => t.days === p.termsDays && !t.advancePct)?.code;
}

/** Fills only blank contact and shipping fields in saved data with the dummies above; never overwrites what was entered. */
export function backfillDummies(db: Db) {
  const fill = <T extends object>(target: T, src: Partial<T>) => {
    for (const [k, v] of Object.entries(src)) if (!(target as Record<string, unknown>)[k]) (target as Record<string, unknown>)[k] = v;
  };
  fill(db.company, COMPANY_CONTACT);
  for (const p of db.parties) if (CONTACTS[p.id]) fill(p, CONTACTS[p.id]);
  for (const po of db.pos) {
    const d = dummyShipping(db, po.supplierId, po.orderDate);
    if (!po.shipping) {
      po.shipping = d;
      continue;
    }
    const { charges: _c, otherCharges: _o, ...rest } = d; // a 0 charge is a real value, not a blank
    fill(po.shipping, rest);
  }
  for (const so of db.sos) {
    const d = dummySoTerms(db, so.customerId, so.orderDate);
    if (so.terms) fill(so.terms, d);
    else so.terms = d;
  }
}

const party = (id: string, kind: Party['kind'], name: string, gstin: string, state: string, city: string, creditLimit: number, termsDays: number): Party => ({ id, kind, name, gstin, state, city, creditLimit, termsDays, paymentTerm: `NET${termsDays}`, active: true, approval: 'Approved', ...CONTACTS[id] });

const moisture = { name: 'Moisture %', max: 11 };
const foreign = { name: 'Foreign matter %', max: 1 };

const ITEMS: Item[] = [
  { id: 'itm-chilli', sku: 'CHL-RED', name: 'Red Chilli (Dry)', hsn: '0904', gstPct: 5, gstCode: 'GST5', bagSizesKg: [25, 40], qualityParams: [moisture, foreign, { name: 'Colour ASTA', min: 80 }], active: true },
  { id: 'itm-turmeric', sku: 'TUR', name: 'Turmeric', hsn: '0910', gstPct: 5, gstCode: 'GST5', bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 10 }, foreign, { name: 'Curcumin %', min: 3 }], active: true },
  { id: 'itm-pepper', sku: 'PEP-BLK', name: 'Black Pepper', hsn: '0904', gstPct: 5, gstCode: 'GST5', bagSizesKg: [25, 50], qualityParams: [{ name: 'Moisture %', max: 12 }, foreign, { name: 'Bulk density g/l', min: 550 }], active: true },
  { id: 'itm-cumin', sku: 'CUM', name: 'Cumin Seed', hsn: '0909', gstPct: 5, gstCode: 'GST5', bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 9 }, { name: 'Purity %', min: 98 }], active: true },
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
    company: {
      name: 'YS Spices', branchCode: 'HYD', state: 'Telangana', gstin: '36AAACY1234B1Z7', warehouse: 'Hyderabad Main Godown',
      ...COMPANY_CONTACT,
    },
    settings: { poApprovalLimit: 500000, soDiscountLimitPct: 5, overReceiptTolerancePct: 2 },
    codes: seedCodes(),
    permissions: defaultPermissions(),
    roles: defaultRoles(),
    parties: [
      party('sup-warangal', 'supplier', 'Warangal Chilli Mandi Traders', '36AAFCW2345C1Z2', 'Telangana', 'Warangal', 2500000, 15),
      party('sup-erode', 'supplier', 'Erode Turmeric Company', '33AABCE3456D1Z9', 'Tamil Nadu', 'Erode', 2000000, 30),
      party('sup-wayanad', 'supplier', 'Wayanad Pepper Growers Co-op', '32AACCW4567E1Z1', 'Kerala', 'Kalpetta', 1500000, 21),
      party('sup-unjha', 'supplier', 'Unjha Jeera Mart', '24AADFU5678F1Z4', 'Gujarat', 'Unjha', 1000000, 30),
      party('cus-hydmasala', 'customer', 'Hyderabad Masala Works', '36AAGCH6789G1Z6', 'Telangana', 'Hyderabad', 1000000, 30),
      party('cus-blrfoods', 'customer', 'Bengaluru Foods Pvt Ltd', '29AAHCB7890H1Z3', 'Karnataka', 'Bengaluru', 1500000, 45),
      party('cus-chennai', 'customer', 'Chennai Spice Exports', '33AAJCC8901J1Z8', 'Tamil Nadu', 'Chennai', 2000000, 30),
      party('cus-secbad', 'customer', 'Secunderabad Retail Mart', '36AAKFS9012K1Z5', 'Telangana', 'Secunderabad', 200000, 15),
      { ...party('cus-mysuru', 'customer', 'Mysuru Spice Traders', '29AALFM1234L1Z2', 'Karnataka', 'Mysuru', 500000, 30), approval: 'Pending approval' }, // onboarding demo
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
    employees: demoEmployees(),
    attendance: demoAttendance(),
    visits: demoVisits(),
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
  const po1 = savePo(db, o, { supplierId: 'sup-warangal', orderDate: d(50), expectedDate: d(42), remarks: 'Moisture ≤ 11%', shipping: dummyShipping(db, 'sup-warangal', d(50), { requisitioner: 'Purchase Manager', shipVia: 'Supplier truck', shipmentDate: d(45) }), lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 20, unit: 'quintal', rate: 180, discountPct: 0 }] });
  submitPo(db, o, po1.id);
  sendPo(db, o, po1.id);
  const g1 = createGrn(db, o, { poId: po1.id, receivedAt: d(44), freight: 6000, lines: [{ poLineId: po1.lines[0].id, grossKg: 1230, tareKg: 30, packages: 30, supplierLot: 'WCM-778' }] });
  recordQc(db, o, g1.id, g1.lines[0].id, qcOk(1200, 20));
  postGrn(db, o, g1.id);
  const pi1 = createPurchaseInvoice(db, o, { grnId: g1.id, supplierInvoiceNo: 'WCM/26/1142', date: d(44), lines: [{ grnLineId: g1.lines[0].id, kg: 1180, rate: 180 }] });
  recordPayment(db, o, { direction: 'out', partyId: 'sup-warangal', date: d(30), amount: 150000, method: 'Bank transfer (NEFT/RTGS)', reference: 'NEFT 88213', allocations: [{ invoiceId: pi1.id, amount: 150000 }] });

  // PO2: turmeric 100 bags × 50 kg, above approval limit, received; 100 kg on QC hold; invoice overdue.
  const po2 = savePo(db, o, { supplierId: 'sup-erode', orderDate: d(48), expectedDate: d(40), remarks: 'Curcumin ≥ 3%. Lot certificate with every consignment.', shipping: dummyShipping(db, 'sup-erode', d(48), { requisitioner: 'Purchase Manager', shipVia: 'Road transport (Erode Roadways)', fob: 'Erode', incoterm: 'FOB', insuranceBy: 'Buyer', shipmentDate: d(44), charges: 12000, otherCharges: 500 }), lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 100, unit: 'bag', bagKg: 50, rate: 140, discountPct: 0 }] });
  submitPo(db, o, po2.id);
  approvePo(db, o, po2.id);
  sendPo(db, o, po2.id);
  const g2 = createGrn(db, o, { poId: po2.id, receivedAt: d(40), freight: 15000, lines: [{ poLineId: po2.lines[0].id, grossKg: 5050, tareKg: 50, packages: 100, supplierLot: 'ETC-2231' }] });
  recordQc(db, o, g2.id, g2.lines[0].id, qcOk(5000, 0, 100));
  postGrn(db, o, g2.id);
  createPurchaseInvoice(db, o, { grnId: g2.id, supplierInvoiceNo: 'ETC-INV-552', date: d(40), lines: [{ grnLineId: g2.lines[0].id, kg: 4900, rate: 142 }] });

  // PO3: pepper, awaiting approval. PO4: cumin, draft. PO5: chilli S4, received, waiting for QC.
  const po3 = savePo(db, o, { supplierId: 'sup-wayanad', orderDate: d(3), expectedDate: addDays(today(), 7), remarks: 'Pack in 50 kg jute bags. Lot certificate with every consignment.', shipping: dummyShipping(db, 'sup-wayanad', d(3), { requisitioner: 'Purchase Executive', shipVia: 'Road transport (VRL)', fob: 'Hyderabad', incoterm: 'CFR', insuranceBy: 'Buyer', shipmentDate: addDays(today(), 2), charges: 4500, otherCharges: 750 }), lines: [{ itemId: 'itm-pepper', gradeId: 'grd-mg1', qty: 1, unit: 'tonne', rate: 620, discountPct: 0 }] });
  submitPo(db, o, po3.id);
  savePo(db, o, { supplierId: 'sup-unjha', orderDate: d(1), expectedDate: addDays(today(), 10), remarks: '', shipping: dummyShipping(db, 'sup-unjha', d(1), { requisitioner: 'Purchase Executive', shipVia: 'Rail parcel', fob: 'Unjha', incoterm: 'FOB', insuranceBy: 'Buyer', terms: '50% advance, balance on delivery', shipmentDate: addDays(today(), 5), charges: 2000 }), lines: [{ itemId: 'itm-cumin', gradeId: 'grd-eu', qty: 10, unit: 'quintal', rate: 290, discountPct: 0 }] });
  const po5 = savePo(db, o, { supplierId: 'sup-warangal', orderDate: d(6), expectedDate: d(1), remarks: 'Moisture ≤ 11%', shipping: dummyShipping(db, 'sup-warangal', d(6), { requisitioner: 'Purchase Executive', shipVia: 'Supplier truck', shipmentDate: d(3) }), lines: [{ itemId: 'itm-chilli', gradeId: 'grd-s4', qty: 40, unit: 'bag', bagKg: 25, rate: 165, discountPct: 0 }] });
  submitPo(db, o, po5.id);
  sendPo(db, o, po5.id);
  createGrn(db, o, { poId: po5.id, receivedAt: d(1), freight: 2500, lines: [{ poLineId: po5.lines[0].id, grossKg: 1012, tareKg: 12, packages: 40, supplierLot: 'WCM-801' }] });

  // SO1: chilli, 500 of 800 kg dispatched and invoiced, partly received.
  const so1 = saveSo(db, o, { customerId: 'cus-hydmasala', orderDate: d(35), requestedDate: d(30), remarks: '', terms: dummySoTerms(db, 'cus-hydmasala', d(35), { shipmentDate: d(32), fob: 'Hyderabad' }), lines: [{ itemId: 'itm-chilli', gradeId: 'grd-teja', qty: 800, unit: 'kg', rate: 230, discountPct: 0 }] });
  submitSo(db, o, so1.id);
  reserveSoFifo(db, o, so1.id);
  const res = db.reservations.find((r) => r.soId === so1.id)!;
  const dsp = createDispatch(db, o, { soId: so1.id, date: d(32), vehicle: 'TS09 UB 4471', transporter: 'Sri Sai Logistics', ewayNo: '', lines: [{ soLineId: so1.lines[0].id, lotId: res.lotId, kg: 500, packages: 20 }] });
  postDispatch(db, o, dsp.id);
  const si1 = createSalesInvoice(db, o, dsp.id, d(32));
  recordPayment(db, o, { direction: 'in', partyId: 'cus-hydmasala', date: d(10), amount: 60000, method: 'UPI', reference: 'UTR 4402113', allocations: [{ invoiceId: si1.id, amount: 60000 }] });

  // SO2: turmeric with 8% discount, awaiting approval. SO3: turmeric, confirmed and reserved.
  const so2 = saveSo(db, o, { customerId: 'cus-blrfoods', orderDate: d(2), requestedDate: addDays(today(), 5), remarks: '', terms: dummySoTerms(db, 'cus-blrfoods', d(2), { shipmentDate: addDays(today(), 3), incoterm: 'CIF', fob: 'Bengaluru', packing: { type: 'Bag', lengthCm: 100, widthCm: 65, heightCm: 18, kgPerPackage: 50 } }), lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 40, unit: 'bag', bagKg: 50, rate: 175, discountPct: 8 }] });
  submitSo(db, o, so2.id);
  const so3 = saveSo(db, o, { customerId: 'cus-chennai', orderDate: d(4), requestedDate: addDays(today(), 3), remarks: '', terms: dummySoTerms(db, 'cus-chennai', d(4), { shipmentDate: addDays(today(), 1), incoterm: 'EXW', fob: 'Hyderabad godown', insuranceBy: 'Buyer', terms: '100% advance' }), lines: [{ itemId: 'itm-turmeric', gradeId: 'grd-finger', qty: 10, unit: 'quintal', rate: 178, discountPct: 0 }] });
  submitSo(db, o, so3.id);
  reserveSoFifo(db, o, so3.id);
  db.notifications = []; // seeded steps happened "in the past"; their hand-offs would be stale
  return db;
}
