import type { Attendance, CodeEntry, Db, Employee, HrRequest, Role, WorkType } from '../types';
import { actor, assertCan, assertDecider, assertFor, rolesWith } from '../permissions';
import { findCode } from '../codes';
import { addDays, audit, check, find, localDate, notify, notifyPerson, sum, uid } from '../core';
import { checkOnStaff, isForgotten, isOnStaff, overdueLogouts, shiftOn, shiftTimes, timeOf, workTypeOf, workedMinutes } from './hr';

// shortcut: one limit for everyone; move it to the Shifts master when shifts need their own.
const LEAST_WORK_MIN = 30;

/** Every date from one to the other, both included. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export const monthDates = (month: string) => dateRange(`${month}-01`, `${month}-31`).filter((d) => d.startsWith(month));

const covers = (r: HrRequest, date: string) => r.from <= date && r.to >= date;
const isLive = (r: HrRequest) => r.status === 'Approved' || r.status === 'Pending approval';
const share = (r: HrRequest) => (r.isHalf ? 0.5 : 1);

export const isYearly = (h: Omit<CodeEntry, 'id'>) => String(h.date).length === 5;

/** A yearly holiday (MM-DD) counts from the day it was added until the day it was switched off, so past days stay as they were. */
const isHolidayOn = (h: CodeEntry, date: string) =>
  isYearly(h) ? date.endsWith(`-${h.date}`) && date >= String(h.from ?? '') && (h.active || date < String(h.until ?? '')) : h.active && h.date === date;

export function dayOff(db: Db, emp: Employee, date: string): 'Holiday' | 'Week off' | undefined {
  if (db.codes.holidays.some((h) => isHolidayOn(h, date))) return 'Holiday';
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekOff = shiftOn(db, emp, date)?.weekOff;
  return (weekday === 0 && weekOff !== 'None') || (weekday === 6 && weekOff === 'Saturday and Sunday') ? 'Week off' : undefined;
}

export interface Day {
  date: string;
  status: '' | 'Present' | 'Half day' | 'Absent' | 'Leave' | 'Loss of pay' | 'Holiday' | 'Week off' | 'Holiday present' | 'Week-off present';
  minutes: number;
  lateMin: number; // 0 when within the grace time
  earlyMin: number;
  isMissedPunch: boolean;
  isTooShort: boolean; // logged in for less than counts as work
  workType?: WorkType; // set when they worked
  entries: Attendance[];
}

/** What one employee's day counts as, from their log-ins, approved leave, shift, weekly offs and holidays. */
export function dayOf(db: Db, emp: Employee, date: string, now = new Date().toISOString()): Day {
  const now_ = localDate(now);
  const entries = db.attendance.filter((a) => a.employeeId === emp.id && a.date === date).sort((a, b) => a.loginAt.localeCompare(b.loginAt));
  const day: Day = { date, status: '', minutes: 0, lateMin: 0, earlyMin: 0, isMissedPunch: false, isTooShort: false, entries };
  if (!isOnStaff(emp, date)) return day;

  const onLeave = db.requests.filter((r) => r.employeeId === emp.id && r.status === 'Approved' && covers(r, date));
  const leave = sum(onLeave.map(share));
  const shift = shiftOn(db, emp, date);

  day.isMissedPunch = entries.some((a) => isForgotten(a, now));
  // A day never logged out has no end time, so it adds no hours; it still counts as a day worked.
  day.minutes = sum(entries.map((a) => (isForgotten(a, now) ? 0 : workedMinutes(a, now))));
  const isClosed = entries.length > 0 && entries.every((a) => a.logoutAt);
  day.isTooShort = isClosed && day.minutes < LEAST_WORK_MIN;
  const isShort = isClosed && day.minutes < Number(shift?.fullDayHours ?? 0) * 60;
  const worked = entries.length === 0 || day.isTooShort ? 0 : isShort ? 0.5 : 1;
  if (worked) day.workType = entries[0].workType ?? workTypeOf(emp);

  const off = dayOff(db, emp, date);
  if (off) {
    day.status = worked ? (off === 'Holiday' ? 'Holiday present' : 'Week-off present') : off;
    return day;
  }
  if (!worked && leave >= 1) day.status = onLeave.some((r) => findCode(db, 'leaveTypes', r.leaveType)?.isPaid) ? 'Leave' : 'Loss of pay';
  else if (worked >= 1) day.status = 'Present';
  else if (worked + leave > 0) day.status = 'Half day';
  else if (date < now_) day.status = 'Absent';

  if (shift && worked && !leave) {
    const { start, end } = shiftTimes(shift, date);
    const late = Math.max(0, Math.round((Date.parse(entries[0].loginAt) - start) / 60000));
    day.lateMin = late > Number(shift.graceMin) ? late : 0;
    const out = entries.at(-1)!.logoutAt;
    if (out) day.earlyMin = Math.max(0, Math.round((end - Date.parse(out)) / 60000));
  }
  return day;
}

/** One employee's month in numbers, for the summary report. */
export function monthSummary(db: Db, emp: Employee, month: string, now = new Date().toISOString()) {
  const days = monthDates(month).map((d) => dayOf(db, emp, d, now));
  const count = (...s: Day['status'][]) => days.filter((d) => s.includes(d.status)).length;
  return {
    days,
    present: count('Present', 'Holiday present', 'Week-off present'),
    half: count('Half day'),
    leave: count('Leave'),
    lossOfPay: count('Loss of pay'),
    absent: count('Absent'),
    off: count('Holiday', 'Week off'),
    late: days.filter((d) => d.lateMin).length,
    early: days.filter((d) => d.earlyMin).length,
    missed: days.filter((d) => d.isMissedPunch).length,
    minutes: sum(days.map((d) => d.minutes)),
  };
}

/** Days of leave a period uses up: weekly offs and holidays inside it are free. */
export const leaveDays = (db: Db, emp: Employee, r: Pick<HrRequest, 'from' | 'to' | 'isHalf'>) =>
  dateRange(r.from, r.to).filter((d) => !dayOff(db, emp, d)).length * (r.isHalf ? 0.5 : 1);

/**
 * Leave of one type in a calendar year. Pending requests count as used, so two of them can't share the same days.
 * shortcut: everyone gets the full year's days; pro-rate for mid-year joiners when HR asks for it.
 */
export function leaveBalance(db: Db, emp: Employee, type: CodeEntry, year: string, now = new Date().toISOString()) {
  let entitled = Number(type.days);
  if (type.isEarned) {
    entitled += [...new Set(db.attendance.filter((a) => a.employeeId === emp.id).map((a) => a.date))].filter((d) => d.startsWith(year) && dayOff(db, emp, d) && dayOf(db, emp, d, now).status.endsWith('present')).length;
  }
  const used = sum(db.requests.filter((r) => r.employeeId === emp.id && r.leaveType === type.code && isLive(r) && r.from.startsWith(year)).map((r) => leaveDays(db, emp, r)));
  return { entitled, used, left: entitled - used };
}

/** Leave in one line, e.g. "Casual leave, 2 days". The dates are shown beside it. */
export function requestText(db: Db, r: HrRequest): string {
  const n = leaveDays(db, find(db.employees, r.employeeId, 'Employee'), r);
  return `${findCode(db, 'leaveTypes', r.leaveType)?.name ?? r.leaveType}, ${n} day${n === 1 || n === 0.5 ? '' : 's'}`;
}

export const requestDates = (r: HrRequest) => (r.from === r.to ? r.from : `${r.from} to ${r.to}`);

export type RequestInput = Pick<HrRequest, 'employeeId' | 'from' | 'to' | 'isHalf' | 'leaveType' | 'reason'>;

/** Asks for leave: staff for themselves, or a manager for an employee. */
export function submitRequest(db: Db, role: Role, me: string, input: RequestInput): HrRequest {
  const { employeeId, from, isHalf } = input;
  assertFor(db, role, me, employeeId);
  const emp = find(db.employees, employeeId, 'Employee');
  check(emp.active, `${emp.name} is inactive`);
  const to = isHalf ? from : input.to;
  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  check(isDate(from) && isDate(to), 'Pick the dates');
  check(to >= from, 'The last day cannot be before the first');
  check(from.slice(0, 4) === to.slice(0, 4), 'Send one request for each year');
  checkOnStaff(emp, from);
  checkOnStaff(emp, to);
  check(input.reason.trim(), 'A reason is required');
  const type = findCode(db, 'leaveTypes', input.leaveType);
  check(type?.active, 'Pick a leave type');
  const r: HrRequest = { id: uid(), employeeId, from, to, ...(isHalf ? { isHalf } : {}), leaveType: type.code, reason: input.reason.trim(), status: 'Pending approval', at: new Date().toISOString(), sentBy: actor(role, me) };

  const others = db.requests.filter((x) => x.employeeId === employeeId && isLive(x) && x.from <= to && x.to >= from);
  const clash = others.length && dateRange(from, to).find((d) => sum(others.filter((x) => covers(x, d)).map(share)) + share(r) > 1);
  check(!clash, `There is already a leave request for ${clash}`);
  const days = leaveDays(db, emp, r);
  check(days > 0, 'Those days are already off');
  const { left } = leaveBalance(db, emp, type, from.slice(0, 4));
  check(!type.isPaid || days <= left, `Only ${left} days of ${type.name.toLowerCase()} left; this needs ${days}`);
  db.requests.push(r);
  audit(db, role, 'request', r.id, 'submit', undefined, { ...r });
  notify(db, role, rolesWith(db, 'hr.manage'), `${emp.name}: ${requestText(db, r)}, ${requestDates(r)}`, '/requests');
  return r;
}

const tellAboutLeave = (db: Db, role: Role, r: HrRequest, what: string, note = '') =>
  notifyPerson(db, role, r.employeeId, `Your leave was ${what}: ${requestText(db, r)}, ${requestDates(r)}${note.trim() ? `. ${note.trim()}` : ''}`, '/attendance');

export function decideRequest(db: Db, role: Role, me: string, id: string, isApproved: boolean, note = '') {
  assertCan(db, role, 'hr.manage');
  const r = find(db.requests, id, 'Request');
  assertDecider(role, me, r.employeeId);
  check(r.status === 'Pending approval', `This request is already ${r.status.toLowerCase()}`);
  check(isApproved || note.trim(), 'A reason is required');
  r.status = isApproved ? 'Approved' : 'Rejected';
  r.decidedAt = new Date().toISOString();
  r.decidedBy = actor(role, me);
  if (note.trim()) r.decisionNote = note.trim();
  audit(db, role, 'request', id, isApproved ? 'approve' : 'reject', 'Pending approval', r.status, note.trim() || undefined);
  tellAboutLeave(db, role, r, r.status.toLowerCase(), note);
}

/** Withdraws a request that is waiting; taking back an approved one is a manager's decision. */
export function cancelRequest(db: Db, role: Role, me: string, id: string) {
  const r = find(db.requests, id, 'Request');
  check(isLive(r), `This request is already ${r.status.toLowerCase()}`);
  if (r.status === 'Approved') assertCan(db, role, 'hr.manage');
  else assertFor(db, role, me, r.employeeId);
  audit(db, role, 'request', id, 'cancel', r.status, 'Cancelled');
  if (r.status === 'Approved' && me !== r.employeeId) tellAboutLeave(db, role, r, 'taken back');
  r.status = 'Cancelled';
}

/** Tells HR and the Owner, once for each log in, who has not logged out after their shift. */
export function alertMissedLogouts(db: Db, now = new Date().toISOString()) {
  for (const a of overdueLogouts(db, now)) {
    if (a.logoutAlertAt) continue;
    const emp = find(db.employees, a.employeeId, 'Employee');
    const end = shiftOn(db, emp, a.date)?.end;
    a.logoutAlertAt = now;
    notify(db, emp.role ?? 'auditor', ['owner', ...rolesWith(db, 'hr.manage')], `${emp.name} has not logged out. Logged in at ${timeOf(a.loginAt)} on ${localDate(a.loginAt)}${end ? `, shift ended at ${end}` : ''}`, '/team');
  }
}
