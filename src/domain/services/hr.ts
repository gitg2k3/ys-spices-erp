import type { Attendance, CodeEntry, Db, Employee, GeoFix, Role, Visit, WorkType } from '../types';
import { ROLES, actor, actorText, assertCan, assertDecider, assertFor, can } from '../permissions';
import { addDays, audit, check, find, localDate, today, uid } from '../core';
import { activeCodes, findCode } from '../codes';

const isOwnerLogin = (e: Employee) => e.active && e.role === 'owner' && !!e.phone && !e.isField;
/** The only Owner who can sign in to the ERP: without them nobody could change roles again. */
export const isLastOwner = (db: Db, e: Employee) => isOwnerLogin(e) && !db.employees.some((x) => x.id !== e.id && isOwnerLogin(x));

/** Codes are assigned automatically: a new employee gets the next free code, and an existing code never changes. */
export function saveEmployee(db: Db, role: Role, input: Omit<Employee, 'id' | 'code'>, id?: string): Employee {
  assertCan(db, role, 'hr.manage');
  check(input.name.trim(), 'Name is required');
  const old = id ? find(db.employees, id, 'Employee') : undefined;
  const code = old?.code ?? nextEmployeeCode(db);
  // Otherwise whoever manages employees could give themselves any right.
  check(!('role' in input) || input.role === old?.role || can(db, role, 'settings.edit'), 'Only the Owner can change the ERP role');
  check(!input.role || ROLES.includes(input.role), 'Pick a role from the list');
  check(!input.phone || /^[0-9]{10}$/.test(input.phone), 'Phone must be 10 digits');
  const twin = input.active && input.phone ? db.employees.find((e) => e.id !== id && e.active && e.phone === input.phone) : undefined;
  check(!twin, `${twin?.name} already has this phone number. Everyone signs in with their own`);
  // The number is the way in, so changing the Owner's would hand over their role.
  check(old?.role !== 'owner' || input.phone === old.phone || can(db, role, 'settings.edit'), "Only the Owner can change an Owner's phone number");
  check(!old || !isLastOwner(db, old) || isOwnerLogin({ ...old, ...input }), `${old?.name} is the only Owner who can sign in to the ERP. Give someone else the Owner role first`);
  check(!input.emergencyPhone || /^[0-9]{10}$/.test(input.emergencyPhone), 'Emergency phone must be 10 digits');
  check(!input.joinedOn || input.joinedOn <= today() || !id || input.joining, 'Joining date cannot be in the future');
  check(!input.reportsTo || input.reportsTo !== id, 'An employee cannot report to themself');
  check(!input.reportsTo || db.employees.some((x) => x.id === input.reportsTo && x.active), 'Reports to must be an active employee');
  const des = input.designationCode ? findCode(db, 'designations', input.designationCode) : undefined;
  check(!input.designationCode || des, `Designation ${input.designationCode} is not in the Designations master`);
  // The department defaults from the designation when none is picked.
  const departmentCode = input.departmentCode || (des ? String(des.department) : undefined);
  check(!departmentCode || findCode(db, 'departments', departmentCode), `Department ${departmentCode} is not in the Departments master`);
  check(!input.shiftCode || findCode(db, 'shifts', input.shiftCode), `Shift ${input.shiftCode} is not in the Shifts master`);
  check(!input.workplace || findCode(db, 'addresses', input.workplace), `Workplace ${input.workplace} is not in the Address codes master`);
  const shiftCode = input.shiftCode ?? activeCodes(db, 'shifts')[0]?.code;
  const clean = { ...input, code, shiftCode, name: input.name.trim(), designation: des ? des.name : input.designation, departmentCode };
  if (id) {
    const e = find(db.employees, id, 'Employee');
    const before = { ...e };
    // A new shift counts from today; the days before keep the old one.
    const yesterday = addDays(today(), -1);
    // Someone taken back after leaving starts again today.
    const back = input.active && !e.active && e.exit ? { exit: undefined, pastExits: [...(e.pastExits ?? []), { ...e.exit, backOn: today() }] } : {};
    const isMoved = e.shiftCode && e.shiftCode !== shiftCode && e.pastShifts?.at(-1)?.until !== yesterday;
    Object.assign(e, clean, { pastShifts: isMoved ? [...(before.pastShifts ?? []), { until: yesterday, shiftCode: e.shiftCode }] : before.pastShifts, ...back });
    audit(db, role, 'employee', id, 'update', before, { ...e });
    return e;
  }
  // Someone who joined long ago is only being entered late, so there is nothing left to prepare.
  const isNew = !input.joinedOn || input.joinedOn >= addDays(today(), -30);
  const e: Employee = { id: uid(), ...clean, ...(isNew ? { joining: [] } : {}) };
  db.employees.push(e);
  audit(db, role, 'employee', e.id, 'create', undefined, { ...e });
  return e;
}

/** Next free code in the E001 series, suggested for a new employee. */
export function nextEmployeeCode(db: Db) {
  const n = Math.max(0, ...db.employees.map((e) => Number(/^E(\d+)$/i.exec(e.code)?.[1] ?? 0)));
  return `E${String(n + 1).padStart(3, '0')}`;
}

/** The shift worked on a date, with the hours it had then. */
export function shiftOn(db: Db, emp: Employee, date: string): CodeEntry | undefined {
  const code = emp.pastShifts?.find((p) => date <= p.until)?.shiftCode ?? emp.shiftCode;
  return db.shiftHistory.find((h) => h.code === code && date <= h.until) ?? findCode(db, 'shifts', code) ?? activeCodes(db, 'shifts')[0];
}

/** When the shift of a date starts and ends; a night shift ends the next morning. */
export function shiftTimes(shift: CodeEntry, date: string) {
  const at = (d: string, time: unknown) => new Date(`${d}T${time}:00+05:30`).getTime();
  return { start: at(date, shift.start), end: at(String(shift.end) <= String(shift.start) ? addDays(date, 1) : date, shift.end) };
}

/** Whether they had joined and not left on a date. */
export const isOnStaff = (emp: Employee, date: string) =>
  !(emp.joinedOn && date < emp.joinedOn) && !(emp.exit && date > emp.exit.lastDay) && !emp.pastExits?.some((x) => date > x.lastDay && date < x.backOn);

export function checkOnStaff(emp: Employee, date: string) {
  check(!emp.joinedOn || date >= emp.joinedOn, `${emp.name} joins on ${emp.joinedOn}`);
  check(isOnStaff(emp, date), `${emp.name} had left by ${date}. If they stayed, a manager can withdraw the exit on their page`);
}

/** The day a log in belongs to: on a night shift, a log in after midnight is still for the shift that started the evening before. */
export function workDate(db: Db, emp: Employee, at: string) {
  const date = localDate(at);
  const before = addDays(date, -1);
  const shift = shiftOn(db, emp, before);
  const isLastNight = shift && String(shift.end) <= String(shift.start) && Date.parse(at) < shiftTimes(shift, before).end;
  return isLastNight && isOnStaff(emp, before) ? before : date;
}

const LONGEST_DAY_H = 16;

/** Never logged out: nobody works this long, so a log out now would record the wrong time. It stays flagged, with no hours, until a manager corrects it. */
export const isForgotten = (a: Attendance, now = new Date().toISOString()) => !a.logoutAt && Date.parse(now) - Date.parse(a.loginAt) > LONGEST_DAY_H * 3600e3;

const LOGOUT_GRACE_MIN = 30;

/** Log ins still without a log out 30 minutes after the shift ended, or after the log in when that came later. */
export const overdueLogouts = (db: Db, now = new Date().toISOString()) =>
  db.attendance.filter((a) => {
    if (a.logoutAt) return false;
    if (isForgotten(a, now)) return true;
    const emp = db.employees.find((e) => e.id === a.employeeId);
    const shift = emp && shiftOn(db, emp, a.date);
    return !!shift && Date.parse(now) >= Math.max(shiftTimes(shift, a.date).end, Date.parse(a.loginAt)) + LOGOUT_GRACE_MIN * 60000;
  });

/** The log in someone is working on now. */
export const openEntry = (db: Db, employeeId: string, now = new Date().toISOString()) => db.attendance.find((a) => a.employeeId === employeeId && !a.logoutAt && !isForgotten(a, now));

/** The employee who signs in with this mobile number; +91, a leading 0 and spaces are ignored. */
export function staffByPhone(db: Db, phone: string): Employee {
  const digits = phone.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  check(/^\d{10}$/.test(digits), 'Enter your 10-digit mobile number');
  const found = db.employees.filter((e) => e.active && e.phone === digits);
  check(found.length, 'No employee has this number. Ask your manager to check it in Employees.');
  check(found.length === 1, 'More than one employee has this number. Ask your manager to correct it in Employees.');
  check(found[0].role, `${found[0].name} has no ERP role yet. Ask the Owner to pick one in Employees.`);
  return found[0];
}

/** Metres between two points on the ground (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(h)));
}

/** Field staff work on duty, everyone else at the office. */
export const workTypeOf = (emp: Employee): WorkType => (emp.isField ? 'On duty' : 'Office');

/** Office staff log in and out at their workplace, when its position is in the Address codes master. */
function checkAtWorkplace(db: Db, emp: Employee, fix: GeoFix) {
  const place = findCode(db, 'addresses', emp.workplace);
  if (emp.isField || !place || !(place.lat || place.lng)) return;
  const elsewhere = 'If you work elsewhere, a manager can clear your workplace in Employees.';
  check(hasFix(fix), `Your location is needed to log in or out at ${place.name}. Allow location for this site. ${elsewhere}`);
  const away = distanceM(fix, { lat: Number(place.lat), lng: Number(place.lng) });
  check(away <= Number(place.radiusM), `You are ${away.toLocaleString('en-IN')} m from ${place.name}. Log in and out within ${place.radiusM} m of it. ${elsewhere}`);
}

/** The location kept when HR logs someone in or out: theirs is unknown, and HR's own would mislead. */
export const NO_FIX: GeoFix = { error: 'Done by HR' };

/** Staff log themselves in and out; HR may do it for someone who can't, with a reason. Returns the note to keep. */
function noteFor(db: Db, role: Role, me: string, employeeId: string, note: string) {
  assertFor(db, role, me, employeeId);
  if (me === employeeId) return note.trim();
  assertDecider(role, me, employeeId);
  check(note.trim(), 'A reason is required');
  return `Done by ${actorText(db, actor(role, me))}: ${note.trim()}`;
}

/** Starts an employee's day. For field staff a missing GPS fix is kept with its reason rather than blocking. */
export function logIn(db: Db, role: Role, me: string, fix: GeoFix, at = new Date().toISOString(), note = '', selfie = '', employeeId = me): Attendance {
  const text = noteFor(db, role, me, employeeId, note);
  const emp = find(db.employees, employeeId, 'Employee');
  check(emp.active, `${emp.name} is inactive`);
  const open = openEntry(db, employeeId, at);
  check(!open, `${emp.name} is already logged in since ${open ? timeOf(open.loginAt) : ''}`);
  check(!selfie || /^data:image\//.test(selfie), 'The selfie must be a photo');
  const date = workDate(db, emp, at);
  checkOnStaff(emp, date);
  if (me === employeeId) checkAtWorkplace(db, emp, fix);
  else fix = NO_FIX;
  const a: Attendance = { id: uid(), employeeId, date, loginAt: at, loginLoc: fix, workType: workTypeOf(emp), ...(text ? { note: text } : {}), ...(selfie ? { selfie } : {}) };
  db.attendance.push(a);
  audit(db, role, 'attendance', a.id, 'log in', undefined, { employee: emp.code, at, fix }, text || undefined);
  return a;
}

export function logOut(db: Db, role: Role, me: string, fix: GeoFix, at = new Date().toISOString(), note = '', employeeId = me): Attendance {
  const text = noteFor(db, role, me, employeeId, note);
  const emp = find(db.employees, employeeId, 'Employee');
  const a = openEntry(db, employeeId, at);
  check(a, `${emp.name} is not logged in`);
  check(at > a!.loginAt, 'Log out must be after log in');
  if (me === employeeId) checkAtWorkplace(db, emp, fix);
  else fix = NO_FIX;
  a!.logoutAt = at;
  a!.logoutLoc = fix;
  if (text) a!.note = [a!.note, text].filter(Boolean).join(' · ');
  audit(db, role, 'attendance', a!.id, 'log out', undefined, { employee: emp.code, at, fix }, text || undefined);
  return a!;
}

/** A log in that a manager may change: never their own. */
function entryToChange(db: Db, role: Role, me: string, id: string, reason: string) {
  assertCan(db, role, 'hr.manage');
  const a = find(db.attendance, id, 'Log in');
  assertDecider(role, me, a.employeeId);
  check(reason.trim(), 'A reason is required');
  const emp = find(db.employees, a.employeeId, 'Employee');
  return { a, emp, before: { employee: emp.code, date: a.date, loginAt: a.loginAt, logoutAt: a.logoutAt } };
}

/** The date and times of a log in as the clock showed them; a log out earlier than the log in is the next morning. */
export interface EntryTimes {
  date: string;
  login: string;
  logout: string; // blank only while they are still working
}

/** A manager corrects a wrong log in, or fills in a log out that was forgotten. The log keeps the old times. */
export function correctEntry(db: Db, role: Role, me: string, id: string, { date, login, logout }: EntryTimes, reason: string): Attendance {
  const { a, emp, before } = entryToChange(db, role, me, id, reason);
  const isTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  check(/^\d{4}-\d{2}-\d{2}$/.test(date), 'Pick the date');
  check(isTime(login) && (!logout || isTime(logout)), 'Enter the times as HH:MM, 24-hour');
  // A time left as it was keeps its seconds.
  const at = (day: string, time: string, old = '') => {
    const iso = new Date(`${day}T${time}:00+05:30`).toISOString();
    return iso.slice(0, 16) === old.slice(0, 16) ? old : iso;
  };
  const now = new Date().toISOString();
  const loginAt = at(date, login, a.loginAt);
  const logoutAt = logout ? at(logout > login ? date : addDays(date, 1), logout, a.logoutAt) : undefined;
  check(logoutAt || (!a.logoutAt && !isForgotten({ ...a, loginAt })), 'Enter when they logged out');
  const end = logoutAt ?? now;
  check(loginAt <= now && end <= now, 'The time is in the future');
  check(Date.parse(end) - Date.parse(loginAt) <= LONGEST_DAY_H * 3600e3, `That is more than ${LONGEST_DAY_H} hours of work`);
  const other = db.attendance.find((x) => x !== a && x.employeeId === emp.id && x.loginAt < end && (x.logoutAt ?? (isForgotten(x) ? x.loginAt : now)) > loginAt);
  check(!other, `This overlaps their log in at ${other ? `${timeOf(other.loginAt)} on ${localDate(other.loginAt)}` : ''}`);
  const day = workDate(db, emp, loginAt);
  checkOnStaff(emp, day);
  Object.assign(a, { date: day, loginAt }, logoutAt ? { logoutAt } : {});
  a.note = [a.note, `Corrected by ${actorText(db, actor(role, me))}: ${reason.trim()}`].filter(Boolean).join(' · ');
  audit(db, role, 'attendance', id, 'correct', before, { ...before, date: day, loginAt, logoutAt }, reason.trim());
  return a;
}

/** Takes out a log in that should not be there, e.g. made under the wrong name. The log keeps its times. */
export function removeEntry(db: Db, role: Role, me: string, id: string, reason: string) {
  const { a, before } = entryToChange(db, role, me, id, reason);
  db.attendance = db.attendance.filter((x) => x !== a);
  audit(db, role, 'attendance', id, 'remove', before, undefined, reason.trim());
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
export function completeVisit(db: Db, role: Role, me: string, id: string, fix: GeoFix, outcome: string, photo: string, at = new Date().toISOString()): Visit {
  const v = find(db.visits, id, 'Visit');
  assertCan(db, role, 'staff.self');
  check(me === v.employeeId, 'Only the person the visit is assigned to can mark it done');
  check(v.status === 'Planned', `This visit is already ${v.status.toLowerCase()}`);
  check(v.date <= localDate(at), `This visit is planned for ${v.date}`);
  check(openEntry(db, me, at), 'Log in first, then mark the visit done');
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
    // A day never logged out has no end time, so it adds no hours.
    minutes: days.reduce((m, a) => m + (isForgotten(a, now) ? 0 : workedMinutes(a, now)), 0),
    notLoggedOut: days.filter((a) => isForgotten(a, now)).length,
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
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { ...IST, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** The lines stamped on a proof photo: when (IST), where (GPS) and who. */
export const proofStamp = (at: string, fix: { lat: number; lng: number; accuracyM: number }, who: string) => [
  `${new Date(at).toLocaleString('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })} IST`,
  `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)} ±${fix.accuracyM} m`,
  who,
];

export { localDate };
