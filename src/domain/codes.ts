import type { CodeEntry, CodeListKey, Db } from './types';

/** A field a code list has beyond code, name, description and active. */
export interface CodeField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'yesno' | 'code';
  options?: string[];
  list?: CodeListKey; // for type 'code': the master the value is picked from
  min?: number;
  max?: number;
  unit?: string;
  hint?: string;
  pattern?: RegExp; // for type 'text': what it must look like, explained by the hint
}

export interface CodeList {
  key: CodeListKey;
  label: string;
  singular: string;
  group: 'Products & quality' | 'Commercial' | 'Operations' | 'People' | 'System';
  description: string;
  fields: CodeField[];
  /** Fixed lists name things the workflow relies on: rows can be relabelled, never added or switched off. */
  isFixed?: boolean;
}

export const STATUS_COLOURS = ['neutral', 'info', 'success', 'warning', 'error'];

export const CODE_LISTS: CodeList[] = [
  {
    key: 'attributes', label: 'Attribute categories', singular: 'attribute', group: 'Products & quality',
    description: 'Quality and physical attributes measured on products, e.g. moisture or colour.',
    fields: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['Quality', 'Physical', 'Origin', 'Packing'] },
      { key: 'unit', label: 'Unit', type: 'text', hint: 'e.g. %, g/l, ASTA' },
    ],
  },
  {
    key: 'terms', label: 'Terms', singular: 'transport term', group: 'Commercial',
    description: 'Transport terms (Incoterms) offered on purchase and sales orders.',
    fields: [{ key: 'insuranceBy', label: 'Usually insured by', type: 'select', options: ['Buyer', 'Seller'] }],
  },
  {
    key: 'paymentTerms', label: 'Payment terms', singular: 'payment term', group: 'Commercial',
    description: 'Credit periods and advances agreed with suppliers and customers.',
    fields: [
      { key: 'days', label: 'Credit days', type: 'number', min: 0, max: 365, unit: 'days' },
      { key: 'advancePct', label: 'Advance', type: 'number', min: 0, max: 100, unit: '%' },
    ],
  },
  {
    key: 'methods', label: 'Transaction methods', singular: 'transaction method', group: 'Commercial',
    description: 'How money is received and paid.',
    fields: [{ key: 'needsReference', label: 'Needs a reference number', type: 'yesno' }],
  },
  {
    key: 'gst', label: 'GST codes', singular: 'GST code', group: 'Commercial',
    description: 'GST rates applied to products. Rates must be confirmed by the CA.',
    fields: [
      { key: 'rate', label: 'Rate', type: 'number', min: 0, max: 28, unit: '%' },
      { key: 'hsnHint', label: 'Typical HSN', type: 'text' },
      // shortcut: one rate per code with its start date; add dated rate history when a rate actually changes.
      { key: 'effectiveFrom', label: 'Effective from', type: 'text', hint: 'YYYY-MM-DD' },
    ],
  },
  {
    key: 'addresses', label: 'Address codes', singular: 'address', group: 'Operations',
    description: 'Offices, godowns, ports and markets used as ship-from and ship-to places.',
    fields: [
      { key: 'kind', label: 'Kind', type: 'select', options: ['Office', 'Godown', 'Port', 'Market', 'Customer site'] },
      { key: 'line', label: 'Address', type: 'text' },
      { key: 'city', label: 'City', type: 'text' },
      { key: 'state', label: 'State', type: 'text' },
      { key: 'pincode', label: 'Pincode', type: 'text' },
      // Office staff log in only near their workplace; 0, 0 means the position is not set.
      { key: 'lat', label: 'Latitude', type: 'number', min: -90, max: 90 },
      { key: 'lng', label: 'Longitude', type: 'number', min: -180, max: 180 },
      { key: 'radiusM', label: 'Log in within', type: 'number', min: 0, max: 5000, unit: 'm' },
    ],
  },
  {
    key: 'operations', label: 'Operation codes', singular: 'operation', group: 'Operations',
    description: 'Processing steps such as cleaning and grinding, for the processing module.',
    fields: [{ key: 'lossPct', label: 'Standard loss', type: 'number', min: 0, max: 100, unit: '%' }],
  },
  {
    key: 'machines', label: 'Machine codes', singular: 'machine', group: 'Operations',
    description: 'Processing machines and their capacity, for the processing module.',
    fields: [
      { key: 'type', label: 'Type', type: 'text' },
      { key: 'capacityKgH', label: 'Capacity', type: 'number', min: 0, unit: 'kg/h' },
      { key: 'location', label: 'Location', type: 'text' },
    ],
  },
  {
    key: 'departments', label: 'Departments', singular: 'department', group: 'People',
    description: 'Departments employees and designations belong to.',
    fields: [{ key: 'head', label: 'Head', type: 'text', hint: 'Who runs the department' }],
  },
  {
    key: 'designations', label: 'Designations', singular: 'designation', group: 'People',
    description: 'Job titles for employees, with their department and whether the job is in the field.',
    fields: [
      { key: 'department', label: 'Department', type: 'code', list: 'departments' },
      { key: 'isField', label: 'Field job (logs location)', type: 'yesno' },
    ],
  },
  {
    key: 'shifts', label: 'Shifts', singular: 'shift', group: 'People',
    description: 'Working hours and weekly offs. Late arrivals and half days are worked out from them. A change counts from the day you make it; earlier days keep the old hours.',
    fields: [
      { key: 'start', label: 'Starts', type: 'text', hint: 'HH:MM, 24-hour', pattern: /^([01]\d|2[0-3]):[0-5]\d$/ },
      { key: 'end', label: 'Ends', type: 'text', hint: 'HH:MM, 24-hour', pattern: /^([01]\d|2[0-3]):[0-5]\d$/ },
      { key: 'graceMin', label: 'Late after', type: 'number', min: 0, max: 240, unit: 'min' },
      { key: 'fullDayHours', label: 'Half day if under', type: 'number', min: 0, max: 24, unit: 'h' },
      { key: 'weekOff', label: 'Weekly off', type: 'select', options: ['Sunday', 'Saturday and Sunday', 'None'] },
    ],
  },
  {
    key: 'holidays', label: 'Holidays', singular: 'holiday', group: 'People',
    description: 'Paid holidays. Leave over a holiday does not use up leave days. A yearly holiday counts from the day you add it; for a day that is over, enter the full date.',
    fields: [{ key: 'date', label: 'Date', type: 'text', hint: 'YYYY-MM-DD, or MM-DD if it is the same day every year', pattern: /^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/ }],
  },
  {
    key: 'leaveTypes', label: 'Leave types', singular: 'leave type', group: 'People',
    description: 'Kinds of leave and how many days a year each employee gets.',
    fields: [
      { key: 'days', label: 'Days a year', type: 'number', min: 0, max: 365, unit: 'days' },
      { key: 'isPaid', label: 'Paid', type: 'yesno' },
      { key: 'isEarned', label: 'Earned by working on offs and holidays', type: 'yesno' },
    ],
  },
  {
    key: 'statuses', label: 'Status codes', singular: 'status', group: 'System', isFixed: true,
    description: 'Names, colours and explanations of document statuses.',
    fields: [
      { key: 'colour', label: 'Colour', type: 'select', options: STATUS_COLOURS },
      { key: 'usedBy', label: 'Used by', type: 'text' },
    ],
  },
  {
    key: 'movements', label: 'Movement codes', singular: 'movement', group: 'System', isFixed: true,
    description: 'Names of the stock ledger movements.',
    fields: [{ key: 'direction', label: 'Direction', type: 'select', options: ['In', 'Out', 'Move'] }],
  },
];

export const codeList = (key: CodeListKey) => CODE_LISTS.find((l) => l.key === key)!;

/** Active entries of a list, for pickers. */
export const activeCodes = (db: Db, key: CodeListKey) => (db.codes?.[key] ?? []).filter((c) => c.active);

export const findCode = (db: Db, key: CodeListKey, code: string | undefined) => (db.codes?.[key] ?? []).find((c) => c.code === code);

/** A party's payment terms as printed on orders: its master entry's name, else "Net N days". */
export const paymentTermText = (db: Db, party: { paymentTerm?: string; termsDays: number }) =>
  findCode(db, 'paymentTerms', party.paymentTerm)?.name ?? `Net ${party.termsDays} days`;

// Ids keep the code's case: statuses have both Active and active.
const row = (key: string, code: string, name: string, description: string, extra: Record<string, string | number | boolean> = {}): CodeEntry => ({
  id: `${key}-${code}`.replace(/[^A-Za-z0-9]+/g, '-'), code, name, description, active: true, ...extra,
});

const STATUSES: [code: string, colour: string, usedBy: string, description: string][] = [
  ['Draft', 'neutral', 'Enquiry, Quotation, PO, SO, Dispatch', 'Still being prepared; can be edited and has no effect yet.'],
  ['Submitted', 'warning', 'PO, SO', 'Waiting for a manager to approve it.'],
  ['Approved', 'info', 'PO, Supplier, Customer, Request', 'Approved: a PO can be sent to the supplier; a supplier or customer can be used on orders; a request takes effect.'],
  ['Sent', 'info', 'PO, Enquiry, Quotation', 'Sent out: goods can be received against a PO; an enquiry or quotation is waiting for an answer.'],
  ['Ordered', 'success', 'Enquiry, Quotation', 'Turned into an order.'],
  ['Lost', 'error', 'Quotation', 'The customer did not buy; the reason is kept.'],
  ['Expired', 'warning', 'Quotation', 'Past its valid-till date. Revise it to offer it again.'],
  ['Confirmed', 'info', 'SO', 'Approved order; stock can be reserved and dispatched.'],
  ['Partially Received', 'info', 'PO', 'Some of the ordered quantity has been received.'],
  ['Received', 'success', 'PO', 'The full ordered quantity has been received.'],
  ['Partially Reserved', 'info', 'SO', 'Some of the ordered quantity has stock reserved.'],
  ['Reserved', 'info', 'SO', 'All of the order has stock reserved for it.'],
  ['Partially Dispatched', 'info', 'SO', 'Some of the order has left the warehouse.'],
  ['Dispatched', 'success', 'SO, Dispatch', 'Goods have left the warehouse.'],
  ['Delivered', 'success', 'Dispatch', 'The customer has received the goods.'],
  ['Inspection Pending', 'warning', 'GRN', 'Weighed in, waiting for a QC result.'],
  ['Inspected', 'info', 'GRN', 'QC done; ready to post accepted stock into lots.'],
  ['Posted', 'success', 'GRN, Invoice', 'Final: stock or accounts have been updated and it can no longer be edited.'],
  ['Partially Paid', 'info', 'Invoice', 'Part of the amount has been paid.'],
  ['Paid', 'success', 'Invoice', 'Fully paid.'],
  ['Returned', 'neutral', 'Invoice', 'Everything on it was returned, so nothing is owed.'],
  ['Overdue', 'error', 'Invoice', 'Past its due date and not fully paid.'],
  ['Pending approval', 'warning', 'Supplier, Customer, Leave', 'New or changed; waiting for approval before it takes effect.'],
  ['Rejected', 'error', 'PO, SO, Supplier, Customer', 'Turned down; revise it to try again.'],
  ['Cancelled', 'error', 'Enquiry, PO, GRN, SO, Dispatch', 'Cancelled; it has no effect.'],
  ['Closed', 'neutral', 'PO, SO', 'Finished; nothing more will happen on it.'],
  ['Planned', 'info', 'Visit', 'Assigned; waiting to be done.'],
  ['Missed', 'warning', 'Visit', 'Planned for a past day and never marked done.'],
  ['Done', 'success', 'Visit', 'Completed by the field employee, with time and location.'],
  ['Logged in', 'info', 'Attendance', 'Working now; has not logged out yet.'],
  ['Not logged out', 'error', 'Attendance', 'Logged in on an earlier day and never logged out.'],
  ['No location', 'warning', 'Attendance', 'The phone did not share a location at this point.'],
  ['Poor accuracy', 'warning', 'Attendance', 'The location is more than 200 m uncertain.'],
  ['Present', 'success', 'Attendance', 'Worked a full day.'],
  ['Half day', 'warning', 'Attendance', 'Worked, or took leave for, half of the day.'],
  ['Absent', 'error', 'Attendance', 'A working day without approved leave, and with no log in or under 30 minutes of work.'],
  ['Leave', 'info', 'Attendance', 'On approved paid leave.'],
  ['Loss of pay', 'error', 'Attendance', 'On approved unpaid leave.'],
  ['Holiday', 'neutral', 'Attendance', 'A holiday from the Holidays master.'],
  ['Week off', 'neutral', 'Attendance', "The shift's weekly off."],
  ['Holiday present', 'success', 'Attendance', 'Worked on a holiday; earns a comp off.'],
  ['Week-off present', 'success', 'Attendance', 'Worked on a weekly off; earns a comp off.'],
  ['Late', 'warning', 'Attendance', "Logged in after the shift's start and grace time."],
  ['Left early', 'warning', 'Attendance', 'Logged out before the shift ended.'],
  ['Joining', 'info', 'Employee', 'New; the joining checklist is not finished yet.'],
  ['Resigned', 'warning', 'Employee', 'Leaving at their own request; clearance is under way.'],
  ['Terminated', 'error', 'Employee', 'Employment ended by the company; clearance is under way.'],
  ['Active', 'success', 'Masters', 'Can be used on new documents.'],
  ['Inactive', 'neutral', 'Masters', 'Hidden from new documents; history is kept.'],
  ['active', 'info', 'Reservation', 'Stock is held for this order and cannot be sold to anyone else.'],
  ['consumed', 'success', 'Reservation', 'The reserved stock has been dispatched.'],
  ['released', 'neutral', 'Reservation', 'The reservation was given up; stock is available again.'],
];

/** Starting master data for every code list. */
export function seedCodes(): Record<CodeListKey, CodeEntry[]> {
  return {
    attributes: [
      row('attr', 'MOIST', 'Moisture %', 'Water content; drives weight loss and mould risk.', { kind: 'Quality', unit: '%' }),
      row('attr', 'FM', 'Foreign matter %', 'Stones, stems and dust by weight.', { kind: 'Quality', unit: '%' }),
      row('attr', 'ASTA', 'Colour ASTA', 'Extractable colour of chilli.', { kind: 'Quality', unit: 'ASTA' }),
      row('attr', 'CURC', 'Curcumin %', 'Active colour content of turmeric.', { kind: 'Quality', unit: '%' }),
      row('attr', 'BD', 'Bulk density g/l', 'Weight per litre; boldness of pepper.', { kind: 'Quality', unit: 'g/l' }),
      row('attr', 'PURITY', 'Purity %', 'Clean seed by weight.', { kind: 'Quality', unit: '%' }),
      row('attr', 'ORIGIN', 'Origin', 'Growing region, e.g. Guntur, Erode.', { kind: 'Origin', unit: '' }),
      row('attr', 'BAGWT', 'Bag weight', 'Net weight per bag.', { kind: 'Packing', unit: 'kg' }),
    ],
    terms: [
      row('term', 'EXW', 'Ex works', "We collect from the supplier's premises and carry all freight and risk.", { insuranceBy: 'Buyer' }),
      row('term', 'FCA', 'Free carrier', 'Supplier hands over to our carrier at the named place.', { insuranceBy: 'Buyer' }),
      row('term', 'FOB', 'Free on board', 'Supplier loads at the named place; freight and risk from there are ours.', { insuranceBy: 'Buyer' }),
      row('term', 'CFR', 'Cost and freight (C&F)', 'Supplier pays freight to the named place; risk passes to us at loading.', { insuranceBy: 'Buyer' }),
      row('term', 'CIF', 'Cost, insurance and freight', 'Like CFR, and the supplier also insures the goods.', { insuranceBy: 'Seller' }),
      row('term', 'DAP', 'Delivered at place', 'Supplier delivers to the named place, unloading is ours.', { insuranceBy: 'Seller' }),
      row('term', 'DDP', 'Delivered duty paid', 'Supplier delivers to the named place with all costs and duties paid.', { insuranceBy: 'Seller' }),
    ],
    paymentTerms: [
      row('pt', 'NET15', 'Net 15 days', 'Pay within 15 days of the invoice.', { days: 15, advancePct: 0 }),
      row('pt', 'NET21', 'Net 21 days', 'Pay within 21 days of the invoice.', { days: 21, advancePct: 0 }),
      row('pt', 'NET30', 'Net 30 days', 'Pay within 30 days of the invoice.', { days: 30, advancePct: 0 }),
      row('pt', 'NET45', 'Net 45 days', 'Pay within 45 days of the invoice.', { days: 45, advancePct: 0 }),
      row('pt', 'ADV50', '50% advance, balance in 15 days', 'Half before dispatch, the rest within 15 days.', { days: 15, advancePct: 50 }),
      row('pt', 'ADV100', '100% advance', 'Full payment before dispatch.', { days: 0, advancePct: 100 }),
    ],
    methods: [
      row('tm', 'NEFT', 'Bank transfer (NEFT/RTGS)', 'Bank-to-bank transfer; note the UTR.', { needsReference: true }),
      row('tm', 'UPI', 'UPI', 'UPI payment; note the transaction ID.', { needsReference: true }),
      row('tm', 'CHQ', 'Cheque', 'Cheque; note the cheque number.', { needsReference: true }),
      row('tm', 'DD', 'Demand draft', 'Bank demand draft; note the DD number.', { needsReference: true }),
      row('tm', 'CASH', 'Cash', 'Cash; keep within legal cash limits.', { needsReference: false }),
    ],
    gst: [
      row('gst', 'GST0', 'Nil rated', 'Exempt or nil-rated goods.', { rate: 0, hsnHint: '', effectiveFrom: '2017-07-01' }),
      row('gst', 'GST5', 'GST 5%', 'Whole and dried spices.', { rate: 5, hsnHint: '0904, 0909, 0910', effectiveFrom: '2017-07-01' }),
      row('gst', 'GST12', 'GST 12%', 'Some processed goods.', { rate: 12, hsnHint: '', effectiveFrom: '2017-07-01' }),
      row('gst', 'GST18', 'GST 18%', 'Services such as freight forwarding.', { rate: 18, hsnHint: '9965', effectiveFrom: '2017-07-01' }),
    ],
    addresses: [
      row('addr', 'BLR-OFF', 'Ballari office', 'Head office.', { kind: 'Office', line: 'Ballari Ring Road', city: 'Ballari', state: 'Karnataka', pincode: '583101', lat: 0, lng: 0, radiusM: 100 }),
      row('addr', 'HYD-GDN', 'YS Spices – Hyderabad Main Godown', 'Main receiving and dispatch godown.', { kind: 'Godown', line: 'Plot 12, Spice Park, Kattedan Industrial Area', city: 'Hyderabad', state: 'Telangana', pincode: '500077', lat: 17.3117, lng: 78.4344, radiusM: 100 }),
      row('addr', 'GUNTUR-MKT', 'Guntur Mirchi Yard', 'Chilli market yard.', { kind: 'Market', line: 'Mirchi Yard', city: 'Guntur', state: 'Andhra Pradesh', pincode: '522004', lat: 0, lng: 0, radiusM: 100 }),
      row('addr', 'ERODE-MKT', 'Erode Turmeric Market', 'Regulated turmeric market.', { kind: 'Market', line: 'Perundurai Road', city: 'Erode', state: 'Tamil Nadu', pincode: '638011', lat: 0, lng: 0, radiusM: 100 }),
      row('addr', 'KOCHI-PORT', 'Kochi port', 'Port for pepper shipments.', { kind: 'Port', line: 'Willingdon Island', city: 'Kochi', state: 'Kerala', pincode: '682003', lat: 0, lng: 0, radiusM: 100 }),
    ],
    operations: [
      row('op', 'CLEAN', 'Cleaning', 'Removing stones, dust and stems.', { lossPct: 1 }),
      row('op', 'SORTEX', 'Sortex grading', 'Colour sorting by machine.', { lossPct: 2 }),
      row('op', 'GRIND', 'Grinding', 'Milling into powder.', { lossPct: 1.5 }),
      row('op', 'STERIL', 'Steam sterilising', 'Killing microbes for export grades.', { lossPct: 0.5 }),
      row('op', 'PACK', 'Packing', 'Bagging and labelling.', { lossPct: 0 }),
    ],
    machines: [
      row('mc', 'SRT-01', 'Sortex colour sorter', 'Chilli and pepper colour sorting.', { type: 'Colour sorter', capacityKgH: 2000, location: 'Hyderabad Main Godown' }),
      row('mc', 'PLV-01', 'Pulveriser', 'Grinding line 1.', { type: 'Grinder', capacityKgH: 500, location: 'Hyderabad Main Godown' }),
      row('mc', 'STM-01', 'Steam steriliser', 'Batch steam steriliser.', { type: 'Steriliser', capacityKgH: 1000, location: 'Hyderabad Main Godown' }),
    ],
    departments: [
      row('dep', 'PUR', 'Purchase', 'Buying from farmers, mandis and traders.', { head: 'Purchase Manager' }),
      row('dep', 'SAL', 'Sales', 'Selling to customers and exporters.', { head: 'Sales Manager' }),
      row('dep', 'WH', 'Warehouse', 'Receiving, storage and dispatch.', { head: 'Warehouse Manager' }),
      row('dep', 'QC', 'Quality', 'Sampling, grading and QC holds.', { head: 'Quality Controller' }),
      row('dep', 'ACC', 'Accounts', 'Invoices, payments and books.', { head: 'Accounts Executive' }),
      row('dep', 'ADM', 'Admin', 'Management and office.', { head: 'Owner / Director' }),
    ],
    designations: [
      row('des', 'FB-CHILLI', 'Field buyer – chilli', 'Buys chilli at mandis and yards.', { department: 'PUR', isField: true }),
      row('des', 'FB-TURMERIC', 'Field buyer – turmeric', 'Buys turmeric at regulated markets.', { department: 'PUR', isField: true }),
      row('des', 'FIELD-SALES', 'Field sales', 'Visits customers and takes orders.', { department: 'SAL', isField: true }),
      row('des', 'GODOWN-SUP', 'Godown supervisor', 'Runs receiving, storage and dispatch.', { department: 'WH', isField: false }),
      row('des', 'QC-INSP', 'Quality inspector', 'Samples and grades incoming lots.', { department: 'QC', isField: false }),
      row('des', 'OFFICE-ACC', 'Office accounts', 'Invoices, payments and books.', { department: 'ACC', isField: false }),
      row('des', 'DIRECTOR', 'Director', 'Owns and runs the business.', { department: 'ADM', isField: false }),
      row('des', 'PUR-MGR', 'Purchase manager', 'Approves purchase orders and suppliers’ prices.', { department: 'PUR', isField: false }),
      row('des', 'PUR-EXEC', 'Purchase executive', 'Sends enquiries and prepares purchase orders.', { department: 'PUR', isField: false }),
      row('des', 'SAL-MGR', 'Sales manager', 'Approves sales orders and discounts.', { department: 'SAL', isField: false }),
      row('des', 'SAL-EXEC', 'Sales executive', 'Prepares quotations and sales orders.', { department: 'SAL', isField: false }),
      row('des', 'HR-MGR', 'HR manager', 'Looks after employees, attendance and leave.', { department: 'ADM', isField: false }),
    ],
    shifts: [
      row('shift', 'GEN', 'General shift', 'Office and field hours.', { start: '09:00', end: '18:00', graceMin: 15, fullDayHours: 5, weekOff: 'Sunday' }),
      row('shift', 'AFT', 'Afternoon shift', 'Second godown shift.', { start: '14:00', end: '22:00', graceMin: 15, fullDayHours: 5, weekOff: 'Sunday' }),
      row('shift', 'NGT', 'Night shift', 'Overnight loading and security.', { start: '21:00', end: '06:00', graceMin: 15, fullDayHours: 5, weekOff: 'Sunday' }),
    ],
    holidays: [
      row('hol', 'REPUBLIC', 'Republic Day', '', { date: '01-26' }),
      row('hol', 'MAY', 'May Day', '', { date: '05-01' }),
      row('hol', 'INDEPENDENCE', 'Independence Day', '', { date: '08-15' }),
      row('hol', 'GANDHI', 'Gandhi Jayanti', '', { date: '10-02' }),
      row('hol', 'CHRISTMAS', 'Christmas', '', { date: '12-25' }),
    ],
    leaveTypes: [
      row('leave', 'CL', 'Casual leave', 'Personal work at short notice.', { days: 12, isPaid: true, isEarned: false }),
      row('leave', 'SL', 'Sick leave', 'Illness or a medical visit.', { days: 12, isPaid: true, isEarned: false }),
      row('leave', 'CO', 'Comp off', 'A day off for a holiday or weekly off worked.', { days: 0, isPaid: true, isEarned: true }),
      row('leave', 'LOP', 'Loss of pay', 'Unpaid leave.', { days: 0, isPaid: false, isEarned: false }),
    ],
    statuses: STATUSES.map(([code, colour, usedBy, description]) => row('st', code, code, description, { colour, usedBy })),
    movements: [
      row('mv', 'GRN', 'Goods received', 'Stock in from a posted goods receipt.', { direction: 'In' }),
      row('mv', 'GRN_CANCEL', 'Goods receipt cancelled', 'Stock taken back out because the receipt was wrong.', { direction: 'Out' }),
      row('mv', 'QC_RELEASE', 'QC hold released', 'Held stock moved to available after QC.', { direction: 'Move' }),
      row('mv', 'QC_REJECT', 'QC hold rejected', 'Held stock written off after QC.', { direction: 'Out' }),
      row('mv', 'DISPATCH', 'Dispatched', 'Stock out on a posted dispatch.', { direction: 'Out' }),
      row('mv', 'SALES_RETURN', 'Customer return', 'Goods back from a customer, onto QC hold.', { direction: 'In' }),
      row('mv', 'PURCHASE_RETURN', 'Returned to supplier', 'Goods sent back to the supplier.', { direction: 'Out' }),
    ],
  };
}
