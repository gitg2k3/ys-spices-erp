import { codeList, seedCodes } from './codes';
import { ROLES, defaultPermissions, defaultRoles } from './permissions';
import { nextEmployeeCode } from './services/hr';
import { nextPartyCode } from './services/masters';
import type { Role, Announcement, Attendance, Company, Db, Employee, HrRequest, Visit, Grade, Item, ItemPrice, Party, PoShipping, TradeTerms } from './types';
import { addDays, today } from './core';
import { defaultShipping, savePo, sendPo, submitPo } from './services/procurement';
import { createGrn, postGrn, recordQc } from './services/receiving';
import { defaultSoTerms, reserveSoFifo, saveSo, submitSo } from './services/sales';
import { createDispatch, postDispatch } from './services/dispatch';
import { createPurchaseInvoice, createSalesInvoice, recordPayment } from './services/finance';
import { recordSupplierQuote, saveQuotation, saveRfq, sendRfq, setQuotationStatus } from './services/quotes';
import { createReturn } from './services/returns';

// Demo data only: names and GSTINs are made up (format-valid).

const CONTACTS: Record<string, Partial<Party>> = {
  'sup-warangal': { contactName: 'Ramesh', address: 'Chilli Market Road', pincode: '506015', phone: '+91 90000 33001', email: 'warangal@example.com' },
  'sup-erode': { contactName: 'Murugan', address: 'Turmeric Market Road', pincode: '638001', phone: '+91 90000 33002', email: 'erode@example.com' },
  'sup-wayanad': { contactName: 'Thomas', address: 'Main Road', pincode: '673121', phone: '+91 90000 33003', email: 'wayanad@example.com' },
  'sup-unjha': { contactName: 'Hitesh', address: 'Market Yard Road', pincode: '384170', phone: '+91 90000 33004', email: 'unjha@example.com' },
  'cus-hydmasala': { contactName: 'Anil', address: 'Kattedan Industrial Area', pincode: '500077', phone: '+91 90000 22001', email: 'hyderabad@example.com' },
  'cus-blrfoods': { contactName: 'Pooja', address: 'Peenya Industrial Area', pincode: '560058', phone: '+91 90000 22002', email: 'bengaluru@example.com' },
  'cus-chennai': { contactName: 'Karthik', address: 'Ambattur Industrial Estate', pincode: '600058', phone: '+91 90000 22003', email: 'chennai@example.com' },
  'cus-secbad': { contactName: 'Salman', address: 'Rashtrapati Road', pincode: '500003', phone: '+91 90000 22004', email: 'secunderabad@example.com' },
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

const EMPLOYEES: [id: string, code: string, name: string, phone: string, designationCode: string, role: Role, isField: boolean, base?: [lat: number, lng: number]][] = [
  ['emp-ravi', 'E001', 'Ravi Kumar', '9000011001', 'FB-CHILLI', 'purchase_exec', true, [16.3067, 80.4365]], // Guntur yard
  ['emp-selvi', 'E002', 'Selvi Murugan', '9000011002', 'FB-TURMERIC', 'purchase_exec', true, [11.341, 77.7172]], // Erode market
  ['emp-arjun', 'E003', 'Arjun Reddy', '9000011003', 'FIELD-SALES', 'sales_exec', true, [17.385, 78.4867]], // Hyderabad
  ['emp-meena', 'E004', 'Meena Rao', '9000011004', 'OFFICE-ACC', 'accounts', false, [17.3117, 78.4344]], // Hyderabad godown
  // One person for each other role but the Auditor, who changes nothing. New today, so they have no past days and can log in from anywhere.
  ['emp-suresh', 'E005', 'Suresh Varma', '9000011005', 'DIRECTOR', 'owner', false],
  ['emp-kavitha', 'E006', 'Kavitha Nair', '9000011006', 'PUR-MGR', 'purchase_mgr', false],
  ['emp-imran', 'E007', 'Imran Shaik', '9000011007', 'PUR-EXEC', 'purchase_exec', false],
  ['emp-divya', 'E008', 'Divya Iyer', '9000011008', 'QC-INSP', 'qc', false],
  ['emp-mahesh', 'E009', 'Mahesh Goud', '9000011009', 'GODOWN-SUP', 'warehouse', false],
  ['emp-anita', 'E010', 'Anita Joshi', '9000011010', 'SAL-MGR', 'sales_mgr', false],
  ['emp-rohit', 'E011', 'Rohit Menon', '9000011011', 'SAL-EXEC', 'sales_exec', false],
  ['emp-priya', 'E012', 'Priya Sharma', '9000011012', 'HR-MGR', 'hr', false],
];

const PROFILES: Record<string, Pick<Employee, 'joinedOn' | 'baseCity' | 'emergencyName' | 'emergencyPhone'>> = {
  'emp-ravi': { joinedOn: '2021-06-01', baseCity: 'Guntur', emergencyName: 'Lakshmi Kumar', emergencyPhone: '9000021001' },
  'emp-selvi': { joinedOn: '2022-02-14', baseCity: 'Erode', emergencyName: 'Murugan S', emergencyPhone: '9000021002' },
  'emp-arjun': { joinedOn: '2023-08-07', baseCity: 'Hyderabad', emergencyName: 'Padma Reddy', emergencyPhone: '9000021003' },
  'emp-meena': { joinedOn: '2020-04-01', baseCity: 'Hyderabad', emergencyName: 'Srinivas Rao', emergencyPhone: '9000021004' },
};

const demoEmployees = (): Employee[] =>
  EMPLOYEES.map(([id, code, name, phone, designationCode, role, isField, base]) => {
    const des = seedCodes().designations.find((d) => d.code === designationCode)!;
    return { id, code, name, phone, designationCode, designation: des.name, departmentCode: String(des.department), role, isField, active: true, shiftCode: 'GEN', ...(base && !isField ? { workplace: 'HYD-GDN' } : {}), ...(PROFILES[id] ?? { joinedOn: today(), baseCity: 'Hyderabad' }) };
  });

/** About two months of sample log-ins, with a few late and absent days, so last month has something to show. */
function demoAttendance(): Attendance[] {
  const out: Attendance[] = [];
  EMPLOYEES.forEach(([employeeId, , , , , , isField, base], e) => {
    if (!base) return;
    for (let n = 1; n <= 62; n++) {
      const date = addDays(today(), -n);
      const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
      if ((isSunday && n > 7) || (n + e * 5) % 17 === 0) continue;
      const jitter = (k: number) => Math.round(((n * 37 + e * 11 + k) % 9 - 4) * (isField ? 0.0012 : 0.0001) * 1e6) / 1e6;
      out.push({
        id: `att-${employeeId}-${n}`,
        employeeId,
        date,
        loginAt: `${date}T0${n % 7 === 0 ? 4 : 3}:${10 + e * 7}:00.000Z`, // 08:40–09:01 IST, an hour later once a week
        loginLoc: { lat: base[0] + jitter(1), lng: base[1] + jitter(2), accuracyM: 12 + (n % 7) * 3 },
        logoutAt: `${date}T1${n % 11 === 0 ? 1 : 2 + (n % 2)}:${35 + e * 5}:00.000Z`,
        logoutLoc: n === 4 && e === 1 ? { error: 'Location was not shared' } : { lat: base[0] + jitter(3), lng: base[1] + jitter(4), accuracyM: 18 + (n % 7) * 2 },
        workType: isField ? 'On duty' : 'Office',
      });
    }
  });
  return out;
}

const VISITS: [employeeId: string, day: number, place: string, purpose: string, partyId?: string][] = [
  ['emp-ravi', -1, 'Guntur Chilli Market', "Note today's chilli prices"],
  ['emp-ravi', 0, 'Warangal', 'Meet Warangal Chilli Traders about the next order', 'sup-warangal'],
  ['emp-ravi', 2, 'Guntur Chilli Market', 'Collect chilli samples'],
  ['emp-selvi', -1, 'Erode Turmeric Market', "Note today's turmeric prices"],
  ['emp-selvi', 0, 'Erode', 'Check turmeric quality at Erode Turmeric Traders', 'sup-erode'],
  ['emp-arjun', -1, 'Secunderabad', 'Take an order from Secunderabad Retail Mart', 'cus-secbad'],
  ['emp-arjun', 0, 'Hyderabad', 'Collect payment from Hyderabad Masala Works', 'cus-hydmasala'],
  ['emp-arjun', 1, 'Hyderabad', 'Show chilli samples to Hyderabad Masala Works', 'cus-hydmasala'],
];

/** Sample visits: yesterday's done, today's and the next few days' planned. */
const demoVisits = (): Visit[] =>
  VISITS.map(([employeeId, day, place, purpose, partyId], i): Visit => {
    const date = addDays(today(), day);
    const v: Visit = { id: `visit-${i + 1}`, employeeId, date, place, purpose, ...(partyId ? { partyId } : {}), status: 'Planned' };
    // Yesterday's visits are done, near the employee's base like their log-ins.
    const base = EMPLOYEES.find(([id]) => id === employeeId)?.[7];
    if (day >= 0 || !base) return v;
    return { ...v, status: 'Done', doneAt: `${date}T07:30:00.000Z`, doneLoc: { lat: base[0] + 0.0021, lng: base[1] - 0.0014, accuracyM: 14 }, outcome: 'Done as planned' };
  });

/** Sample leave: one waiting for a manager, one approved. */
const demoRequests = (): HrRequest[] => {
  const d = (n: number) => addDays(today(), n);
  const at = new Date(Date.now() - 864e5).toISOString();
  return [
    { id: 'req-1', employeeId: 'emp-selvi', from: d(4), to: d(5), leaveType: 'CL', reason: 'Family function', status: 'Pending approval', at },
    { id: 'req-4', employeeId: 'emp-meena', from: d(-2), to: d(-2), leaveType: 'SL', reason: 'Fever', status: 'Approved', at, decidedAt: at },
  ];
};

const demoAnnouncements = (): Announcement[] => [
  { id: 'ann-1', title: 'Log out before you leave', body: 'Please log out at the end of the day. If you forget, tell your manager when you left.', at: new Date(Date.now() - 3 * 864e5).toISOString() },
];

const PRICES: [kind: ItemPrice['kind'], gradeId: string, rate: number, partyId?: string][] = [
  ['buying', 'grd-teja', 200], ['buying', 'grd-s4', 160], ['buying', 'grd-finger', 150], ['buying', 'grd-bulb', 130], ['buying', 'grd-mg1', 600], ['buying', 'grd-eu', 300],
  ['selling', 'grd-teja', 250], ['selling', 'grd-s4', 200], ['selling', 'grd-finger', 180], ['selling', 'grd-bulb', 160], ['selling', 'grd-mg1', 720], ['selling', 'grd-eu', 360],
  ['selling', 'grd-teja', 240, 'cus-hydmasala'], // a special price for a regular customer
];
const demoPrices = (): ItemPrice[] =>
  PRICES.map(([kind, gradeId, rate, partyId], i) => ({ id: `price-${i + 1}`, kind, gradeId, rate, validFrom: addDays(today(), -60), ...(partyId ? { partyId } : {}) }));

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
  // Before the HR role, these two managed employees. Once HR exists, what the Owner ticks is kept.
  if (!db.permissions.hr) for (const r of ['purchase_mgr', 'sales_mgr'] as const) db.permissions[r] = db.permissions[r].filter((a) => a !== 'hr.manage');
  // Actions added after the first release go to the roles that hold them by default, once: later changes are kept.
  for (const action of ['rfq.create', 'quote.create', 'return.create', 'staff.self']) {
    if (Object.values(db.permissions).some((list) => list.includes(action))) continue;
    for (const [r, list] of Object.entries(defaultPermissions())) if (list.includes(action)) db.permissions[r as keyof Db['permissions']]?.push(action);
  }
  // Roles added later (HR). This comes last: their own grants would make the checks above skip the older roles.
  for (const r of ROLES) {
    db.permissions[r] ??= defaultPermissions()[r];
    db.roles[r] ??= defaultRoles()[r];
  }
  db.returns ??= [];
  db.rfqs ??= [];
  db.quotations ??= [];
  db.prices ??= demoPrices().filter((p) => db.grades.some((g) => g.id === p.gradeId) && (!p.partyId || db.parties.some((x) => x.id === p.partyId)));
  db.employees ??= demoEmployees();
  // Demo data saved before the office roles had someone on the staff list, or before staff had a role. Employees are never deleted, so this adds each once.
  if (db.employees.some((e) => e.id === 'emp-ravi')) {
    for (const e of demoEmployees()) {
      const saved = db.employees.find((x) => x.id === e.id);
      if (saved) saved.role ??= e.role;
      if (saved || db.employees.some((x) => x.phone === e.phone)) continue;
      if (!db.codes.designations.some((d) => d.code === e.designationCode)) db.codes.designations.push(seeded.designations.find((d) => d.code === e.designationCode)!);
      db.employees.push({ ...e, code: nextEmployeeCode(db) });
    }
  }
  db.attendance ??= demoAttendance();
  db.visits ??= demoVisits();
  const isDemoStaff = (id: string) => db.employees.some((e) => e.id === id);
  db.requests ??= demoRequests().filter((r) => isDemoStaff(r.employeeId));
  // Payroll and every request but leave were removed. What was saved of them stays in the saved data, unread, rather than being deleted.
  const removed = db.requests.filter((r) => ((r as { kind?: string }).kind ?? 'leave') !== 'leave');
  if (removed.length) {
    Object.assign(db, { removedRequests: removed });
    db.requests = db.requests.filter((r) => !removed.includes(r));
  }
  db.codes.statuses = db.codes.statuses.filter((c) => c.code !== 'Generated');
  for (const c of db.codes.statuses) if (c.usedBy === 'Invoice, Claim, Payslip') c.usedBy = 'Invoice';
  for (const a of db.announcements ?? []) if (a.id === 'ann-1') a.body = a.body.replace(/If you forgot, send an attendance request for that day\.|If you forget, the day shows no hours\./, 'If you forget, tell your manager when you left.');
  db.shiftHistory ??= [];
  db.documents ??= [];
  db.announcements ??= demoAnnouncements();
  // Leads were removed too. The saved ones stay in the data, unread; only their statuses and reminders go, as those would show or link to nothing.
  db.codes.statuses = db.codes.statuses.filter((c) => c.usedBy !== 'Lead');
  for (const c of db.codes.statuses) if (c.usedBy === 'Quotation, Lead') c.usedBy = 'Quotation';
  db.notifications = db.notifications.filter((n) => !n.link.startsWith('/leads'));
  // Address codes saved before they had a map position: the seeded godown gets its own, the rest stay unset.
  for (const a of db.codes.addresses) for (const [k, v] of Object.entries({ lat: 0, lng: 0, radiusM: 100, ...seeded.addresses.find((s) => s.id === a.id) })) a[k] ??= v;
  for (const d of db.codes.designations) {
    // Designations saved before the Departments master stored the department's name.
    const dep = db.codes.departments.find((x) => x.code === d.department || x.name === d.department);
    if (dep) d.department = dep.code;
  }
  for (const e of db.employees) {
    // Staff saved without a shift followed whichever came first in the master; naming it keeps their past days if that changes.
    e.shiftCode ??= db.codes.shifts.find((s) => s.active)?.code;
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
  fillPartyCodes(db);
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

const party = (id: string, kind: Party['kind'], name: string, gstin: string, state: string, city: string, creditLimit: number, termsDays: number): Party => ({ id, code: '', kind, name, gstin, state, city, creditLimit, termsDays, paymentTerm: `NET${termsDays}`, active: true, approval: 'Approved', ...CONTACTS[id] });

const moisture = { name: 'Moisture %', max: 11 };
const foreign = { name: 'Foreign matter %', max: 1 };

const ITEMS: Item[] = [
  { id: 'itm-chilli', sku: 'CHL-RED', name: 'Red Chilli', hsn: '0904', gstPct: 5, gstCode: 'GST5', bagSizesKg: [25, 40], qualityParams: [moisture, foreign, { name: 'Colour ASTA', min: 80 }], active: true },
  { id: 'itm-turmeric', sku: 'TUR', name: 'Turmeric', hsn: '0910', gstPct: 5, gstCode: 'GST5', bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 10 }, foreign, { name: 'Curcumin %', min: 3 }], active: true },
  { id: 'itm-pepper', sku: 'PEP-BLK', name: 'Black Pepper', hsn: '0904', gstPct: 5, gstCode: 'GST5', bagSizesKg: [25, 50], qualityParams: [{ name: 'Moisture %', max: 12 }, foreign, { name: 'Bulk density g/l', min: 550 }], active: true },
  { id: 'itm-cumin', sku: 'CUM', name: 'Cumin Seed', hsn: '0909', gstPct: 5, gstCode: 'GST5', bagSizesKg: [50], qualityParams: [{ name: 'Moisture %', max: 9 }, { name: 'Purity %', min: 98 }], active: true },
];

const GRADES: Grade[] = [
  { id: 'grd-s4', itemId: 'itm-chilli', code: 'S4', name: 'Sannam' },
  { id: 'grd-teja', itemId: 'itm-chilli', code: 'TEJA', name: 'Teja' },
  { id: 'grd-finger', itemId: 'itm-turmeric', code: 'FINGER', name: 'Finger' },
  { id: 'grd-bulb', itemId: 'itm-turmeric', code: 'BULB', name: 'Bulb' },
  { id: 'grd-mg1', itemId: 'itm-pepper', code: 'MALABAR', name: 'Malabar' },
  { id: 'grd-eu', itemId: 'itm-cumin', code: 'WHOLE', name: 'Whole' },
];

/** Gives every supplier and customer without a code the next one. */
function fillPartyCodes(db: Db) {
  for (const p of db.parties) p.code ||= nextPartyCode(db, p.kind);
}

export function emptyDb(): Db {
  const db: Db = {
    company: {
      name: 'YS Spices', branchCode: 'HYD', state: 'Telangana', gstin: '36AAACY1234B1Z7', warehouse: 'Hyderabad Main Godown',
      ...COMPANY_CONTACT,
    },
    settings: { poApprovalLimit: 500000, soDiscountLimitPct: 5, overReceiptTolerancePct: 2 },
    codes: seedCodes(),
    permissions: defaultPermissions(),
    roles: defaultRoles(),
    parties: [
      party('sup-warangal', 'supplier', 'Warangal Chilli Traders', '36AAFCW2345C1Z2', 'Telangana', 'Warangal', 2500000, 15),
      party('sup-erode', 'supplier', 'Erode Turmeric Traders', '33AABCE3456D1Z9', 'Tamil Nadu', 'Erode', 2000000, 30),
      party('sup-wayanad', 'supplier', 'Wayanad Pepper Growers', '32AACCW4567E1Z1', 'Kerala', 'Kalpetta', 1500000, 21),
      party('sup-unjha', 'supplier', 'Unjha Spice Traders', '24AADFU5678F1Z4', 'Gujarat', 'Unjha', 1000000, 30),
      party('cus-hydmasala', 'customer', 'Hyderabad Masala Works', '36AAGCH6789G1Z6', 'Telangana', 'Hyderabad', 1000000, 30),
      party('cus-blrfoods', 'customer', 'Bengaluru Foods', '29AAHCB7890H1Z3', 'Karnataka', 'Bengaluru', 1500000, 45),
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
    returns: [],
    prices: demoPrices(),
    rfqs: [],
    quotations: [],
    audit: [],
    notifications: [],
    employees: demoEmployees(),
    attendance: demoAttendance(),
    visits: demoVisits(),
    requests: demoRequests(),
    shiftHistory: [],
    documents: [],
    announcements: demoAnnouncements(),
    seq: {},
  };
  fillPartyCodes(db);
  return db;
}

/** Masters plus a few documents at different stages, all created through the services. */
export function seed(): Db {
  const db = emptyDb();
  const o = 'owner' as const;
  const d = (n: number) => addDays(today(), -n);
  const buy = (supplierId: string, orderDate: string, expectedDate: string, itemId: string, gradeId: string, kg: number, rate: number) =>
    savePo(db, o, { supplierId, orderDate, expectedDate, remarks: '', shipping: dummyShipping(db, supplierId, orderDate), lines: [{ itemId, gradeId, qty: kg, unit: 'kg', rate, discountPct: 0 }] });
  const sell = (customerId: string, orderDate: string, requestedDate: string, itemId: string, gradeId: string, kg: number, rate: number, discountPct = 0) =>
    saveSo(db, o, { customerId, orderDate, requestedDate, remarks: '', terms: dummySoTerms(db, customerId, orderDate), lines: [{ itemId, gradeId, qty: kg, unit: 'kg', rate, discountPct }] });
  /** The goods arrive in 50 kg bags of 1 kg each. */
  const receive = (po: ReturnType<typeof buy>, receivedAt: string, supplierLot: string) => {
    const kg = po.lines[0].qty;
    return createGrn(db, o, { poId: po.id, receivedAt, freight: 5000, lines: [{ poLineId: po.lines[0].id, grossKg: kg + kg / 50, tareKg: kg / 50, packages: kg / 50, supplierLot }] });
  };
  const passQcAndBill = (grn: ReturnType<typeof receive>, date: string, supplierInvoiceNo: string, rate: number) => {
    const { id, netKg } = grn.lines[0];
    recordQc(db, o, grn.id, id, { results: { 'Moisture %': 9, 'Foreign matter %': 0.5 }, acceptedKg: netKg, rejectedKg: 0, heldKg: 0, remarks: '' });
    postGrn(db, o, grn.id);
    return createPurchaseInvoice(db, o, { grnId: grn.id, supplierInvoiceNo, date, lines: [{ grnLineId: id, kg: netKg, rate }] });
  };

  // Buying, one order at each step.
  // 1: chilli, received, billed and paid.
  const po1 = buy('sup-warangal', d(60), d(55), 'itm-chilli', 'grd-teja', 1000, 200);
  submitPo(db, o, po1.id);
  sendPo(db, o, po1.id);
  const bill1 = passQcAndBill(receive(po1, d(55), 'CHILLI-1'), d(55), 'BILL-101', 200);
  recordPayment(db, o, { direction: 'out', partyId: 'sup-warangal', date: d(45), amount: 210000, method: 'Bank transfer (NEFT/RTGS)', reference: 'NEFT 1001', allocations: [{ invoiceId: bill1.id, amount: 210000 }] });
  // 2: turmeric, received and billed, still to be paid.
  const po2 = buy('sup-erode', d(20), d(15), 'itm-turmeric', 'grd-finger', 2000, 150);
  submitPo(db, o, po2.id);
  sendPo(db, o, po2.id);
  passQcAndBill(receive(po2, d(15), 'TURMERIC-1'), d(15), 'BILL-201', 150);
  // 3: pepper, above ₹5 lakh, so waiting for approval.
  submitPo(db, o, buy('sup-wayanad', d(3), addDays(today(), 7), 'itm-pepper', 'grd-mg1', 1000, 600).id);
  // 4: cumin, a draft.
  buy('sup-unjha', d(1), addDays(today(), 10), 'itm-cumin', 'grd-eu', 500, 300);
  // 5: chilli, arrived yesterday, waiting for the quality check.
  const po5 = buy('sup-warangal', d(6), d(1), 'itm-chilli', 'grd-s4', 500, 160);
  submitPo(db, o, po5.id);
  sendPo(db, o, po5.id);
  receive(po5, d(1), 'CHILLI-2');

  // Selling, one order at each step.
  // 1: chilli, delivered and invoiced, part paid and now overdue. One 25 kg bag came back.
  const so1 = sell('cus-hydmasala', d(45), d(40), 'itm-chilli', 'grd-teja', 500, 240);
  submitSo(db, o, so1.id);
  reserveSoFifo(db, o, so1.id);
  const { lotId } = db.reservations.find((r) => r.soId === so1.id)!;
  const dispatch = createDispatch(db, o, { soId: so1.id, date: d(40), vehicle: 'TS09 AB 1234', transporter: 'Hyderabad Transport', ewayNo: '', lines: [{ soLineId: so1.lines[0].id, lotId, kg: 500, packages: 20 }] });
  postDispatch(db, o, dispatch.id);
  const invoice = createSalesInvoice(db, o, dispatch.id, d(40));
  recordPayment(db, o, { direction: 'in', partyId: 'cus-hydmasala', date: d(20), amount: 60000, method: 'UPI', reference: 'UPI 2001', allocations: [{ invoiceId: invoice.id, amount: 60000 }] });
  createReturn(db, o, { invoiceId: invoice.id, date: d(35), reason: 'One bag was damp', lines: [{ invoiceLine: 0, kg: 25 }] });
  // 2: turmeric with a 10% discount, above the 5% limit, so waiting for approval.
  submitSo(db, o, sell('cus-blrfoods', d(2), addDays(today(), 5), 'itm-turmeric', 'grd-finger', 500, 180, 10).id);
  // 3: turmeric, confirmed and reserved, ready to dispatch.
  const so3 = sell('cus-chennai', d(4), addDays(today(), 3), 'itm-turmeric', 'grd-finger', 1000, 180);
  submitSo(db, o, so3.id);
  reserveSoFifo(db, o, so3.id);

  // One enquiry, answered by both suppliers.
  const rfq = saveRfq(db, o, { date: d(4), requiredBy: addDays(today(), 12), supplierIds: ['sup-warangal', 'sup-unjha'], remarks: '', lines: [{ itemId: 'itm-chilli', gradeId: 'grd-s4', qty: 1000, unit: 'kg', rate: 0, discountPct: 0 }] });
  sendRfq(db, o, rfq.id);
  for (const [supplierId, rate, freight] of [['sup-warangal', 160, 5000], ['sup-unjha', 155, 15000]] as const) recordSupplierQuote(db, o, rfq.id, { supplierId, rates: { [rfq.lines[0].id]: rate }, freight, validTill: addDays(today(), 10), remarks: '' });

  // Two quotations: one waiting for the customer, one a draft.
  const quote = (customerId: string, gradeId: string, itemId: string, qty: number, rate: number) =>
    saveQuotation(db, o, { customerId, date: d(1), validTill: addDays(today(), 14), remarks: '', lines: [{ itemId, gradeId, qty, unit: 'kg', rate, discountPct: 0 }] });
  setQuotationStatus(db, o, quote('cus-secbad', 'grd-finger', 'itm-turmeric', 200, 180).id, 'Sent');
  quote('cus-chennai', 'grd-teja', 'itm-chilli', 400, 250);
  db.notifications = []; // seeded steps happened "in the past"; their hand-offs would be stale
  return db;
}
