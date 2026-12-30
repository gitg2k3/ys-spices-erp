import type { Attendance, Db, Employee, GeoFix, Role, Visit } from '../types';
import { assertCan } from '../permissions';
import { audit, check, find, localDate, uid } from '../core';
import { findCode } from '../codes';

/** Codes are assigned automatically: a new employee gets the next free code, and an existing code never changes. */
export function saveEmployee(db: Db, role: Role, input: Omit<Employee, 'id' | 'code'>, id?: string): Employee {
  assertCan(db, role, 'hr.manage');
  check(input.name.trim(), 'Name is required');
  const code = id ? find(db.employees, id, 'Employee').code : nextEmployeeCode(db);
  check(!input.phone || /^[0-9]{10}$/.test(input.phone), 'Phone must be 10 digits');
  check(!input.emergencyPhone || /^[0-9]{10}$/.test(input.emergencyPhone), 'Emergency phone must be 10 digits');
  check(!input.joinedOn || input.joinedOn <= localDate(new Date().toISOString()), 'Joining date cannot be in the future');
  check(!input.reportsTo || input.reportsTo !== id, 'An employee cannot report to themself');
  check(!input.reportsTo || db.employees.some((x) => x.id === input.reportsTo && x.active), 'Reports to must be an active employee');
  const des = input.designationCode ? findCode(db, 'designations', input.designationCode) : undefined;
  check(!input.designationCode || des, `Designation ${input.designationCode} is not in the Designations master`);
  // The department defaults from the designation when none is picked.
  const departmentCode = input.departmentCode || (des ? String(des.department) : undefined);
  check(!departmentCode || findCode(db, 'departments', departmentCode), `Department ${departmentCode} is not in the Departments master`);
  const clean = { ...input, code, name: input.name.trim(), designation: des ? des.name : input.designation, departmentCode };
  if (id) {
    const e = find(db.employees, id, 'Employee');
    const before = { ...e };
    Object.assign(e, clean);
    audit(db, role, 'employee', id, 'update', before, { ...e });
    return e;
  }
  const e: Employee = { id: uid(), ...clean };
  db.employees.push(e);
  audit(db, role, 'employee', e.id, 'create', undefined, { ...e });
  return e;
}

/** Next free code in the E001 series, suggested for a new employee. */
export function nextEmployeeCode(db: Db) {
  const n = Math.max(0, ...db.employees.map((e) => Number(/^E(\d+)$/i.exec(e.code)?.[1] ?? 0)));
  return `E${String(n + 1).padStart(3, '0')}`;
}

export const openEntry = (db: Db, employeeId: string) => db.attendance.find((a) => a.employeeId === employeeId && !a.logoutAt);

/** Starts the day. Anyone may log their own day; a missing GPS fix is kept with its reason rather than blocking. */
export function logIn(db: Db, role: Role, employeeId: string, fix: GeoFix, at = new Date().toISOString(), note = ''): Attendance {
  const emp = find(db.employees, employeeId, 'Employee');
  check(emp.active, `${emp.name} is inactive`);
  const open = openEntry(db, employeeId);
  check(!open, `${emp.name} is already logged in since ${open ? timeOf(open.loginAt) : ''}`);
  const a: Attendance = { id: uid(), employeeId, date: localDate(at), loginAt: at, loginLoc: fix, ...(note.trim() ? { note: note.trim() } : {}) };
  db.attendance.push(a);
  audit(db, role, 'attendance', a.id, 'log in', undefined, { employee: emp.code, at, fix });
  return a;
}

export function logOut(db: Db, role: Role, employeeId: string, fix: GeoFix, at = new Date().toISOString(), note = ''): Attendance {
  const emp = find(db.employees, employeeId, 'Employee');
  const a = openEntry(db, employeeId);
  check(a, `${emp.name} is not logged in`);
  check(at > a!.loginAt, 'Log out must be after log in');
  a!.logoutAt = at;
  a!.logoutLoc = fix;
  if (note.trim()) a!.note = [a!.note, note.trim()].filter(Boolean).join(' · ');
  audit(db, role, 'attendance', a!.id, 'log out', undefined, { employee: emp.code, at, fix });
  return a!;
}

export type VisitInput = Pick<Visit, 'employeeId' | 'date' | 'place' | 'partyId' | 'purpose'>;

/** A manager assigns (or changes) a visit for a field employee. */
export function saveVisit(db: Db, role: Role, input: VisitInput, id?: string): Visit {
  assertCan(db, role, 'hr.manage');
  const emp = find(db.employees, input.employeeId, 'Employee');
  check(emp.active && emp.isField, 'Pick an active field employee');
  check(input.date && input.place.trim() && input.purpose.trim(), 'Date, place and purpose are required');
  check(!input.partyId || db.parties.some((p) => p.id === input.partyId), 'Pick a supplier or customer from the list');
  const clean = { ...input, place: input.place.trim(), purpose: input.purpose.trim() };
  if (id) {
    const v = find(db.visits, id, 'Visit');
    check(v.status === 'Planned', 'Only a planned visit can be changed');
    const before = { ...v };
    Object.assign(v, clean);
    audit(db, role, 'visit', id, 'update', before, { ...v });
    return v;
  }
  const v: Visit = { id: uid(), ...clean, status: 'Planned' };
  db.visits.push(v);
  audit(db, role, 'visit', v.id, 'create', undefined, { ...v });
  return v;
}

/**
 * The employee marks their own visit done; it must be due and they must be logged in, so work ties to the logged day.
 * Proof of work is required: the phone's location and a photo taken there.
 */
export function completeVisit(db: Db, role: Role, id: string, fix: GeoFix, outcome: string, photo: string, at = new Date().toISOString()): Visit {
  const v = find(db.visits, id, 'Visit');
  check(v.status === 'Planned', `This visit is already ${v.status.toLowerCase()}`);
  check(v.date <= localDate(at), `This visit is planned for ${v.date}`);
  check(openEntry(db, v.employeeId), 'Log in first, then mark the visit done');
  check(/^data:image\//.test(photo), 'Take a photo at the place with the camera as proof of work');
  check(hasFix(fix), 'Your location is needed as proof of work. Allow location for this site and try again');
  Object.assign(v, { status: 'Done', doneAt: at, doneLoc: fix, photo, ...(outcome.trim() ? { outcome: outcome.trim() } : {}) });
  audit(db, role, 'visit', id, 'done', 'Planned', 'Done', outcome.trim() || undefined);
  return v;
}

export function cancelVisit(db: Db, role: Role, id: string, reason: string) {
  assertCan(db, role, 'hr.manage');
  const v = find(db.visits, id, 'Visit');
  check(v.status === 'Planned', 'Only a planned visit can be cancelled');
  check(reason.trim(), 'A reason is required');
  v.status = 'Cancelled';
  v.cancelReason = reason.trim();
  audit(db, role, 'visit', id, 'cancel', 'Planned', 'Cancelled', reason);
}

/** One employee's month (YYYY-MM) in numbers: days logged, minutes worked, visits done and missed (planned but past). */
export function monthStats(db: Db, employeeId: string, month: string, now = new Date().toISOString()) {
  const days = db.attendance.filter((a) => a.employeeId === employeeId && a.date.startsWith(month));
  const visits = db.visits.filter((v) => v.employeeId === employeeId && v.date.startsWith(month));
  return {
    days: new Set(days.map((a) => a.date)).size,
    // A past day never logged out has no end time, so it adds no hours.
    minutes: days.reduce((m, a) => m + (a.logoutAt || a.date === localDate(now) ? workedMinutes(a, now) : 0), 0),
    notLoggedOut: days.filter((a) => !a.logoutAt && a.date < localDate(now)).length,
    done: visits.filter((v) => v.status === 'Done').length,
    missed: visits.filter((v) => v.status === 'Planned' && v.date < localDate(now)).length,
  };
}

/** Minutes between log in and log out (or now, while still logged in). */
export const workedMinutes = (a: Attendance, now = new Date().toISOString()) =>
  Math.max(0, Math.round((new Date(a.logoutAt ?? now).getTime() - new Date(a.loginAt).getTime()) / 60000));

export const hoursText = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} m`;

export const hasFix = (f?: GeoFix): f is { lat: number; lng: number; accuracyM: number } => !!f && 'lat' in f;

// The business runs in India, so times and dates are shown in IST whatever the device's zone.
const IST = { timeZone: 'Asia/Kolkata' } as const;
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { ...IST, hour: '2-digit', minute: '2-digit', hour12: false });
/** The lines stamped on a proof photo: when (IST), where (GPS) and who. */
export const proofStamp = (at: string, fix: { lat: number; lng: number; accuracyM: number }, who: string) => [
  `${new Date(at).toLocaleString('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} IST`,
  `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)} ±${fix.accuracyM} m`,
  who,
];

export { localDate };
