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
  | 'auditor';

export type Unit = 'kg' | 'quintal' | 'tonne' | 'bag';

export interface Company {
  name: string;
  branchCode: string;
  state: string;
  gstin: string;
  warehouse: string;
}

export interface Settings {
  poApprovalLimit: number; // ₹, PO taxable value above this needs approval
  soDiscountLimitPct: number; // line discount above this needs approval
  overReceiptTolerancePct: number;
}

export interface Party {
  id: string;
  kind: 'supplier' | 'customer';
  name: string;
  gstin: string;
  state: string;
  city: string;
  creditLimit: number; // customers only
  termsDays: number;
  active: boolean;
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
  gstPct: number; // placeholder, CA to validate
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
  status: 'Inspection Pending' | 'Inspected' | 'Posted';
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
  movement: 'GRN' | 'QC_RELEASE' | 'QC_REJECT' | 'DISPATCH';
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

export interface Allocation {
  invoiceId: string;
  amount: number;
}

export interface Payment {
  id: string;
  number: string;
  direction: 'in' | 'out'; // in = customer receipt, out = supplier payment
  partyId: string;
  date: string;
  amount: number;
  method: 'Bank' | 'UPI' | 'Cheque' | 'Cash';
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
  message: string;
  link: string;
  readBy: Role[];
}

export interface Db {
  company: Company;
  settings: Settings;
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
  audit: AuditEntry[];
  notifications: Notification[];
  seq: Record<string, number>;
}
