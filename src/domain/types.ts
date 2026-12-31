// Entities follow blueprint §9.3. Dates are ISO strings: 'YYYY-MM-DD' or full timestamps.

export type Role =
  | 'owner'
  | 'purchase_mgr'
  | 'purchase_exec'
  | 'qc'
  | 'warehouse'
  | 'sales_mgr'
  | 'sales_exec'
  | 'accounts'
  | 'hr'
  | 'auditor';

export type Unit = 'kg' | 'quintal' | 'tonne' | 'bag';

export interface Company {
  name: string;
  branchCode: string;
  state: string;
  gstin: string;
  warehouse: string;
  // Contact details printed on documents; optional so data saved before they existed still loads.
  address?: string;
  city?: string;
  pincode?: string;
  phone?: string;
  email?: string;
  warehouseAddress?: string;
}

export interface Settings {
  poApprovalLimit: number; // ₹, PO taxable value above this needs approval
  soDiscountLimitPct: number; // line discount above this needs approval
  overReceiptTolerancePct: number;
}

export interface Party {
  id: string;
  code: string; // SUP-001 or CUS-001, given on the first save and never changed
  kind: 'supplier' | 'customer';
  name: string;
  gstin: string;
  state: string;
  city: string;
  creditLimit: number; // customers: most they may owe us; suppliers: most we may owe them (0 = not set)
  termsDays: number; // follows paymentTerm when one is picked
  paymentTerm?: string; // code from the Payment terms master
  active: boolean;
  approval: 'Pending approval' | 'Approved' | 'Rejected'; // new and edited parties need approval before use
  rejectReason?: string;
  address?: string;
  pincode?: string;
  phone?: string;
  email?: string;
  contactName?: string;
}

export interface QualityParam {
  name: string;
  min?: number;
  max?: number;
}

export interface Item {
  id: string;
  sku: string;
  name: string;
  hsn: string;
  gstPct: number; // copied from gstCode on save, so tax maths and posted invoices don't depend on the master
  gstCode?: string; // code from the GST codes master
  bagSizesKg: number[];
  qualityParams: QualityParam[];
  active: boolean;
}

export interface Grade {
  id: string;
  itemId: string;
  code: string;
  name: string;
}

export interface DocLine {
  id: string;
  itemId: string;
  gradeId: string;
  qty: number; // as entered
  unit: Unit;
  bagKg?: number; // required when unit = bag
  baseKg: number;
  rate: number; // shortcut: rate is always ₹/kg; add rate UOM when quintal pricing is needed
  discountPct: number;
}

export type PoStatus = 'Draft' | 'Submitted' | 'Approved' | 'Sent' | 'Rejected' | 'Cancelled' | 'Closed';

/** The purchase-order template's shipping row and extra charges. */
export const CURRENCIES = ['INR', 'USD', 'EUR', 'AED', 'GBP'] as const;
export const PACKAGE_TYPES = ['Bag', 'Crate', 'Carton', 'Drum'] as const;

export interface PoPacking {
  type: (typeof PACKAGE_TYPES)[number];
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  kgPerPackage: number;
}

/** Trade and shipment terms of an order (PO or SO), shown in its header beside the party and dates. */
export interface TradeTerms {
  shipVia: string; // transport method
  fob: string; // named place of the transport term (legacy key from the F.O.B. field)
  terms: string; // payment terms
  incoterm: string; // a code from the Terms master
  currency: (typeof CURRENCIES)[number]; // label only: amounts stay in ₹
  shipmentDate: string;
  shipFrom: string;
  shipTo: string;
  shippingMarks: string;
  insuranceBy: 'Buyer' | 'Seller';
  packing: PoPacking;
}

/** A PO's terms plus who asked for it, who receives it, and its extra charges. */
export interface PoShipping extends TradeTerms {
  requisitioner: string;
  shipToAttn: string;
  charges: number; // S&H ₹
  otherCharges: number; // ₹
}

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  orderDate: string;
  expectedDate: string;
  status: PoStatus;
  approvalReasons: string[];
  remarks: string;
  lines: DocLine[];
  shipping?: PoShipping;
}

export interface QcResult {
  results: Record<string, number>;
  acceptedKg: number;
  rejectedKg: number;
  heldKg: number;
  remarks: string;
  at: string;
}

export interface GrnLine {
  id: string;
  poLineId: string;
  itemId: string;
  gradeId: string;
  grossKg: number;
  tareKg: number;
  netKg: number;
  packages: number;
  supplierLot: string;
  qc?: QcResult;
  lotId?: string;
}

export interface GoodsReceipt {
  id: string;
  number: string;
  poId: string;
  receivedAt: string;
  freight: number;
  status: 'Inspection Pending' | 'Inspected' | 'Posted' | 'Cancelled';
  lines: GrnLine[];
}

export interface Lot {
  id: string;
  code: string;
  itemId: string;
  gradeId: string;
  supplierId: string;
  grnId: string;
  grnLineId: string;
  supplierLot: string;
  receivedDate: string;
  costPerKg: number; // landed: PO net rate + allocated freight
  qcResults: Record<string, number>;
}

export type Bucket = 'available' | 'hold';

export interface LedgerEntry {
  id: string;
  at: string;
  lotId: string;
  bucket: Bucket;
  inKg: number;
  outKg: number;
  movement: 'GRN' | 'GRN_CANCEL' | 'QC_RELEASE' | 'QC_REJECT' | 'DISPATCH' | 'SALES_RETURN' | 'PURCHASE_RETURN';
  sourceNo: string;
}

export interface Reservation {
  id: string;
  soId: string;
  soLineId: string;
  lotId: string;
  kg: number; // still reserved; dispatch reduces it
  status: 'active' | 'consumed' | 'released';
  reason?: string;
}

export type SoStatus = 'Draft' | 'Submitted' | 'Confirmed' | 'Rejected' | 'Cancelled' | 'Closed';

export interface SalesOrder {
  id: string;
  number: string;
  customerId: string;
  orderDate: string;
  requestedDate: string;
  status: SoStatus;
  approvalReasons: string[];
  remarks: string;
  lines: DocLine[];
  terms?: TradeTerms;
}

export interface DispatchLine {
  id: string;
  soLineId: string;
  lotId: string;
  kg: number;
  packages: number;
}

export interface Dispatch {
  id: string;
  number: string;
  soId: string;
  date: string;
  vehicle: string;
  transporter: string;
  ewayNo: string;
  status: 'Draft' | 'Dispatched' | 'Delivered' | 'Cancelled';
  lines: DispatchLine[];
}

export interface InvoiceLine {
  itemName: string;
  gradeName: string;
  hsn: string;
  kg: number;
  rate: number;
  discountPct: number;
  taxable: number;
  gstPct: number;
  lotId?: string;
  costPerKg?: number; // snapshot of lot landed cost, for margin
}

export interface Invoice {
  id: string;
  number: string;
  kind: 'purchase' | 'sales';
  partyId: string;
  sourceId: string; // GRN id (purchase) or Dispatch id (sales)
  sourceNo: string;
  supplierInvoiceNo: string;
  date: string;
  dueDate: string;
  lines: InvoiceLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  matchIssues: string[];
}

/** One line of a return, pointing at the invoice line it reverses. */
export interface ReturnLine extends InvoiceLine {
  invoiceLine: number; // index in the invoice's lines, which never change once posted
}

/** Goods sent back against an invoice: a credit note to a customer, or a debit note to a supplier. */
export interface ReturnNote {
  id: string;
  number: string;
  kind: Invoice['kind'];
  partyId: string;
  invoiceId: string;
  invoiceNo: string;
  date: string;
  reason: string;
  lines: ReturnLine[];
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

/** A price for a grade: general, or agreed with one party. */
export interface ItemPrice {
  id: string;
  kind: 'buying' | 'selling';
  gradeId: string;
  partyId?: string; // blank = general price list
  rate: number; // ₹/kg
  validFrom: string;
  validTo?: string; // blank = until further notice
}

/** One supplier's answer to an enquiry. */
export interface SupplierQuote {
  supplierId: string;
  rates: Record<string, number>; // enquiry line id → ₹/kg
  freight: number; // ₹ for the whole enquiry
  validTill: string;
  remarks: string;
}

/** Request for quotation: the same lines sent to several suppliers, whose quotes are then compared. */
export interface Rfq {
  id: string;
  number: string;
  date: string;
  requiredBy: string;
  supplierIds: string[];
  lines: DocLine[]; // rate and discount stay 0; the prices are in the quotes
  remarks: string;
  status: 'Draft' | 'Sent' | 'Ordered' | 'Cancelled';
  quotes: SupplierQuote[];
  poId?: string;
}

export interface Quotation {
  id: string;
  number: string;
  customerId: string;
  date: string;
  validTill: string;
  lines: DocLine[];
  remarks: string;
  status: 'Draft' | 'Sent' | 'Ordered' | 'Lost'; // Expired is worked out from validTill
  lostReason?: string;
  soId?: string;
}

export interface Allocation {
  invoiceId: string;
  amount: number;
}

export interface Payment {
  id: string;
  number: string;
  direction: 'in' | 'out'; // in = customer receipt, out = supplier payment or customer refund
  isRefund?: boolean; // credit paid back to a customer; its allocation is negative, so the invoice counts as paid by that much less
  partyId: string;
  date: string;
  amount: number;
  method: string; // a name from the Transaction methods master
  reference: string;
  allocations: Allocation[];
}

export interface AuditEntry {
  id: string;
  at: string;
  role: Role;
  entity: string;
  entityId: string;
  action: string;
  by?: string; // the employee signed in on the device it was done on
  before?: unknown;
  after?: unknown;
  reason?: string;
}

/** A hand-off: tells the next role in the pipeline that something is waiting for them. */
export interface Notification {
  id: string;
  at: string;
  fromRole: Role;
  toRoles: Role[];
  toEmployeeId?: string; // set when it is for one person only; toRoles is then empty
  message: string;
  link: string;
  readBy: Role[];
}

/** One row of a code-list master (see codes.ts for each list's own fields). */
export interface CodeEntry {
  id: string;
  code: string;
  name: string;
  description: string;
  active: boolean;
  [field: string]: string | number | boolean;
}

export type CodeListKey =
  | 'attributes' | 'statuses' | 'movements' | 'operations' | 'machines'
  | 'terms' | 'paymentTerms' | 'methods' | 'gst' | 'addresses' | 'designations' | 'departments'
  | 'shifts' | 'holidays' | 'leaveTypes';

export interface RoleInfo {
  label: string;
  description: string;
}

/** A member of staff; field employees log their day in and out with a location. */
export interface Employee {
  id: string;
  code: string;
  name: string;
  phone: string;
  designation: string; // name copied from designationCode on save
  designationCode?: string; // code from the Designations master
  departmentCode?: string; // code from the Departments master; defaults from the designation
  role?: Role; // what they may do in the ERP once signed in; only the Owner sets it
  isField: boolean;
  active: boolean;
  joinedOn?: string;
  baseCity?: string; // where they work from, e.g. Guntur
  reportsTo?: string; // id of the employee they report to
  emergencyName?: string;
  emergencyPhone?: string;
  shiftCode?: string; // code from the Shifts master; saving without one sets the first active shift
  pastShifts?: { until: string; shiftCode: string }[]; // shifts before the current one, oldest first, so earlier days keep theirs
  workplace?: string; // Address code where they must be to log in, if that address has a map position
  exit?: EmployeeExit;
  pastExits?: (EmployeeExit & { backOn: string })[]; // left and came back; the days between don't count
  joining?: string[]; // JOINING_STEPS ticked off; missing for staff who were here before the checklist
}

/** An employee leaving: why, their last day, and the clearance steps done so far. */
export interface EmployeeExit {
  kind: 'Resigned' | 'Terminated';
  lastDay: string;
  reason: string;
  canRehire: boolean;
  done: string[]; // EXIT_STEPS ticked off
}

/** Where the phone was: a GPS fix, or why there is none (refused, no signal, timed out). */
export type GeoFix = { lat: number; lng: number; accuracyM: number } | { error: string };

export interface Attendance {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD of the log-in
  loginAt: string; // ISO time
  loginLoc: GeoFix;
  logoutAt?: string;
  logoutLoc?: GeoFix;
  logoutAlertAt?: string; // when HR and the Owner were told that the log out is missing
  note?: string;
  workType?: WorkType;
  selfie?: string; // small JPEG data: URL taken at log in
}

export const WORK_TYPES = ['Office', 'On duty'] as const;
export type WorkType = (typeof WORK_TYPES)[number];

/** Who did something: the role acted as, and the employee signed in on the device (the Owner may have none). */
export interface Actor {
  role: Role;
  employeeId?: string;
}

/** Leave an employee asks for and a manager decides. */
export interface HrRequest {
  id: string;
  employeeId: string;
  from: string;
  to: string;
  isHalf?: boolean; // half of one day
  leaveType: string; // code from the Leave types master
  reason: string;
  status: 'Pending approval' | 'Approved' | 'Rejected' | 'Cancelled';
  at: string;
  sentBy?: Actor;
  decidedAt?: string;
  decidedBy?: Actor;
  decisionNote?: string;
}

/** A photo of an employee's paper. */
export interface EmployeeDocument {
  id: string;
  employeeId: string;
  kind: string; // one of DOCUMENT_KINDS
  photo: string; // JPEG data: URL
  expiresOn: string; // blank = never
  status: 'Pending approval' | 'Approved' | 'Rejected';
  decisionNote?: string;
  at: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  at: string;
}

/** Work a manager assigns to a field employee for a day: a place to go and what to do there. */
export interface Visit {
  id: string;
  employeeId: string;
  date: string;
  place: string;
  partyId?: string;
  purpose: string;
  status: 'Planned' | 'Done' | 'Cancelled';
  doneAt?: string;
  doneLoc?: GeoFix;
  outcome?: string;
  photo?: string; // proof of work: a small JPEG as a data: URL
  cancelReason?: string;
}

export interface Db {
  company: Company;
  settings: Settings;
  codes: Record<CodeListKey, CodeEntry[]>;
  permissions: Record<Role, string[]>; // granted actions per role; the Owner is always allowed everything
  roles: Record<Role, RoleInfo>;
  parties: Party[];
  items: Item[];
  grades: Grade[];
  pos: PurchaseOrder[];
  grns: GoodsReceipt[];
  lots: Lot[];
  ledger: LedgerEntry[];
  reservations: Reservation[];
  sos: SalesOrder[];
  dispatches: Dispatch[];
  invoices: Invoice[];
  payments: Payment[];
  returns: ReturnNote[];
  prices: ItemPrice[];
  rfqs: Rfq[];
  quotations: Quotation[];
  audit: AuditEntry[];
  notifications: Notification[];
  employees: Employee[];
  attendance: Attendance[];
  visits: Visit[];
  requests: HrRequest[];
  shiftHistory: (CodeEntry & { until: string })[]; // a shift's hours and weekly off before they were changed, oldest first
  documents: EmployeeDocument[];
  announcements: Announcement[];
  seq: Record<string, number>;
}
