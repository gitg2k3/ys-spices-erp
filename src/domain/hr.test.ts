import { describe, expect, it } from 'vitest';
import type { Db } from './types';
import { backfillMasters, emptyDb } from './seed';
import { findCode } from './codes';
import { addDays, today } from './core';
import { completeVisit, correctEntry, distanceM, logIn, logOut, openEntry, overdueLogouts, removeEntry, saveEmployee, saveVisit, shiftOn } from './services/hr';
import { importRows } from './services/imports';
import { parseCsv, toCsv } from './csv';
import { pendingTasks } from './services/tasks';
import { inbox } from './services/notifications';
import { alertMissedLogouts, cancelRequest, dayOf, dayOff, decideRequest, leaveBalance, monthSummary, submitRequest, type RequestInput } from './services/attendance';
import { dayRoute } from './services/travel';
import { EXIT_STEPS, JOINING_STEPS, addDocument, decideDocument, employeeStatus, expiringDocuments, finishExit, removeDocument, saveExit, setExitStep, setJoiningStep } from './services/people';
import { saveCode } from './services/masters';

const o = 'owner' as const;
const guntur = { lat: 16.3067, lng: 80.4365, accuracyM: 10 };
const LATER = '2026-12-15T06:00:00.000Z';

/** Demo staff with no attendance or requests. November 2026: 30 days, Sundays on 1, 8, 15, 22 and 29, no holidays. */
function clean() {
  const db = emptyDb();
  db.attendance = [];
  db.requests = [];
  db.visits = [];
  const emp = db.employees.find((e) => e.id === 'emp-ravi')!;
  return { db, emp };
}
/** Logs a day in and out at IST times. */
function work(db: Db, date: string, from = '09:00', to = '18:00', id = 'emp-ravi') {
  logIn(db, 'qc', id, guntur, new Date(`${date}T${from}:00+05:30`).toISOString());
  if (to) logOut(db, 'qc', id, guntur, new Date(`${date}T${to}:00+05:30`).toISOString());
}
const openOf = (db: Db, id: string) => db.attendance.find((a) => a.employeeId === id && !a.logoutAt)!.id;
const ask = (db: Db, input: Partial<RequestInput> & Pick<RequestInput, 'from'>) => submitRequest(db, 'qc', input.employeeId ?? 'emp-ravi', { employeeId: 'emp-ravi', to: input.from, leaveType: 'CL', reason: 'Test', ...input });
const approved = (db: Db, input: Parameters<typeof ask>[1]) => {
  const r = ask(db, input);
  decideRequest(db, o, 'emp-selvi', r.id, true);
  return r;
};

describe('missed log outs', () => {
  const at = (t: string) => new Date(`${t}:00+05:30`).toISOString();

  it('HR and the Owner are told once, 30 minutes after the shift', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03', '09:00', '');
    work(db, '2026-11-03', '09:00', '18:00', 'emp-selvi');
    alertMissedLogouts(db, at('2026-11-03T18:29'));
    expect(db.notifications).toHaveLength(0);
    alertMissedLogouts(db, at('2026-11-03T18:30'));
    alertMissedLogouts(db, at('2026-11-03T18:31'));
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0]).toMatchObject({ toRoles: ['owner', 'hr'], message: 'Ravi Kumar has not logged out. Logged in at 09:00 on 2026-11-03, shift ended at 18:00', link: '/team' });
    const waiting = () => pendingTasks(db).filter((t) => t.module === '/team').map((t) => t.label);
    expect(waiting()).toEqual(['Set the log out of Ravi Kumar for 2026-11-03']);
    correctEntry(db, 'hr', 'emp-priya', openOf(db, emp.id), { date: '2026-11-03', login: '09:00', logout: '18:00' }, 'Forgot');
    expect(waiting()).toEqual([]);
  });

  it('a night shift, and a log in after the shift, get their own 30 minutes', () => {
    const { db, emp } = clean();
    emp.shiftCode = 'NGT';
    work(db, '2026-11-03', '21:00', '');
    work(db, '2026-11-03', '20:00', '', 'emp-selvi');
    const overdue = (t: string) => overdueLogouts(db, at(t)).map((a) => a.employeeId);
    expect(overdue('2026-11-03T20:29')).toEqual([]);
    expect(overdue('2026-11-04T06:29')).toEqual(['emp-selvi']);
    expect(overdue('2026-11-04T06:30')).toEqual(['emp-ravi', 'emp-selvi']);
  });
});

describe('what a day counts as', () => {
  it('present, half day, absent, offs and holidays', () => {
    const { db, emp } = clean();
    const status = (d: string) => dayOf(db, emp, d, LATER).status;
    work(db, '2026-11-03');
    work(db, '2026-11-04', '09:00', '12:00');
    work(db, '2026-11-08');
    expect(['03', '04', '05', '08', '15'].map((d) => status(`2026-11-${d}`))).toEqual(['Present', 'Half day', 'Absent', 'Week-off present', 'Week off']);
    expect(dayOf(db, emp, '2026-12-25', '2026-12-28T06:00:00.000Z').status).toBe('Holiday');
    expect([status('2026-12-15'), status('2026-12-16')]).toEqual(['', '']); // today not logged in yet, and tomorrow
    expect(status('2021-05-31')).toBe(''); // before joining
  });

  it('late after the grace time; leaving early', () => {
    const { db, emp } = clean();
    const day = (d: string) => dayOf(db, emp, d, LATER);
    work(db, '2026-11-03', '09:15');
    work(db, '2026-11-04', '09:40', '17:30');
    expect(day('2026-11-03').lateMin).toBe(0);
    expect(day('2026-11-04')).toMatchObject({ lateMin: 40, earlyMin: 30 });
  });

  it('a night shift ends the next morning', () => {
    const { db, emp } = clean();
    emp.shiftCode = 'NGT';
    logIn(db, 'qc', emp.id, guntur, new Date('2026-11-03T21:00:00+05:30').toISOString());
    logOut(db, 'qc', emp.id, guntur, new Date('2026-11-04T06:00:00+05:30').toISOString());
    expect(dayOf(db, emp, '2026-11-03', LATER)).toMatchObject({ status: 'Present', lateMin: 0, earlyMin: 0, minutes: 540 });
  });
});

describe('leave', () => {
  it('leave skips offs, uses the balance once, and cannot overlap', () => {
    const { db, emp } = clean();
    const cl = findCode(db, 'leaveTypes', 'CL')!;
    const r = ask(db, { from: '2026-11-07', to: '2026-11-09', leaveType: 'CL' }); // Sat to Mon
    expect(leaveBalance(db, emp, cl, '2026')).toEqual({ entitled: 12, used: 2, left: 10 });
    expect(() => ask(db, { from: '2026-11-09', leaveType: 'SL' })).toThrow(/already a leave request for 2026-11-09/);
    expect(() => ask(db, { from: '2026-11-08', leaveType: 'SL' })).toThrow(/already/);
    expect(() => ask(db, { from: '2026-11-15', leaveType: 'SL' })).toThrow(/already off/);
    expect(() => ask(db, { from: '2026-11-10', to: '2026-11-30', leaveType: 'CL' })).toThrow(/Only 10 days/);
    decideRequest(db, 'hr', 'emp-selvi', r.id, true);
    expect(dayOf(db, emp, '2026-11-09', LATER)).toMatchObject({ status: 'Leave' });
    cancelRequest(db, o, '', r.id);
    expect(leaveBalance(db, emp, cl, '2026').left).toBe(12);
  });

  it('two half days fill a day: morning worked, afternoon on leave', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03', '09:00', '13:00');
    approved(db, { from: '2026-11-03', isHalf: true, leaveType: 'CL' });
    expect(dayOf(db, emp, '2026-11-03', LATER)).toMatchObject({ status: 'Half day' });
  });

  it('a comp off is earned by working on an off day', () => {
    const { db, emp } = clean();
    expect(() => ask(db, { from: '2026-11-10', leaveType: 'CO' })).toThrow(/Only 0 days/);
    work(db, '2026-11-08');
    expect(leaveBalance(db, emp, findCode(db, 'leaveTypes', 'CO')!, '2026', LATER).entitled).toBe(1);
    ask(db, { from: '2026-11-10', leaveType: 'CO' });
  });

  it('only a manager decides, once, and a rejection needs a reason', () => {
    const { db } = clean();
    const r = ask(db, { from: '2026-11-03' });
    expect(db.notifications.at(-1)).toMatchObject({ toRoles: ['hr'], link: '/requests' });
    expect(() => decideRequest(db, 'sales_exec', 'emp-selvi', r.id, true)).toThrow(/not allowed/);
    expect(() => decideRequest(db, o, 'emp-selvi', r.id, false)).toThrow(/reason/);
    decideRequest(db, o, 'emp-selvi', r.id, false, 'Busy day');
    expect(() => decideRequest(db, o, 'emp-selvi', r.id, true)).toThrow(/already rejected/);
  });

  it('tells only the person whose leave was decided or taken back', () => {
    const { db } = clean();
    const mine = () => inbox(db, 'purchase_exec', 'emp-ravi').map((n) => n.message);
    approved(db, { from: '2026-11-03' });
    const no = ask(db, { from: '2026-11-04' });
    decideRequest(db, 'hr', 'emp-priya', no.id, false, 'Stock count that day');
    cancelRequest(db, 'hr', 'emp-priya', db.requests[0].id);
    expect(mine()).toEqual([
      'Your leave was taken back: Casual leave, 1 day, 2026-11-03',
      'Your leave was rejected: Casual leave, 1 day, 2026-11-04. Stock count that day',
      'Your leave was approved: Casual leave, 1 day, 2026-11-03',
    ]);
    expect(inbox(db, 'purchase_exec', 'emp-selvi')).toEqual([]); // same role
    expect(inbox(db, o, 'emp-suresh').some((n) => n.message.startsWith('Your leave'))).toBe(false);
  });

});

describe('logging in at the workplace', () => {
  const office = { lat: 17.3117, lng: 78.4344, accuracyM: 10 };
  it('stops office staff who are too far away, unless they have no workplace', () => {
    const { db } = clean();
    const at = '2026-11-03T03:30:00.000Z';
    expect(distanceM(office, { lat: 17.3126, lng: 78.4344 })).toBe(100);
    expect(() => logIn(db, 'qc', 'emp-meena', guntur, at)).toThrow(/m from YS Spices – Hyderabad Main Godown/);
    expect(() => logIn(db, 'qc', 'emp-meena', { error: 'Location was not shared' }, at)).toThrow(/location is needed/);
    logIn(db, 'qc', 'emp-meena', office, at);
    expect(() => logOut(db, 'qc', 'emp-meena', guntur, '2026-11-03T12:30:00.000Z')).toThrow(/m from/);
    logOut(db, 'qc', 'emp-meena', office, '2026-11-03T12:30:00.000Z');
    delete db.employees.find((e) => e.id === 'emp-meena')!.workplace;
    expect(logIn(db, 'qc', 'emp-meena', guntur, '2026-11-04T03:30:00.000Z').workType).toBe('Office');
  });
});

describe('travel', () => {
  it('adds up the legs of a day', () => {
    const { db } = clean();
    logIn(db, 'qc', 'emp-ravi', guntur, '2026-11-03T03:30:00.000Z');
    logOut(db, 'qc', 'emp-ravi', { ...guntur, lat: guntur.lat + 0.09 }, '2026-11-03T12:30:00.000Z');
    expect(dayRoute(db, 'emp-ravi', '2026-11-03')).toMatchObject({ km: 10.01, stops: [{ label: 'Log in', km: 0 }, { label: 'Log out', minutes: 540 }] });
  });
});

describe('leaving', () => {
  it('needs every clearance step and the last day to pass, then stops log ins', () => {
    const { db, emp } = clean();
    const exit = { kind: 'Resigned' as const, reason: 'Moving home', canRehire: true };
    saveExit(db, o, emp.id, { ...exit, lastDay: addDays(today(), 5) });
    expect(() => finishExit(db, o, emp.id)).toThrow(/works until/);
    saveExit(db, o, emp.id, { ...exit, lastDay: '2026-11-20' });
    expect(() => finishExit(db, o, emp.id)).toThrow(/Still to do: Work handed over/);
    for (const s of EXIT_STEPS) setExitStep(db, o, emp.id, s, true);
    finishExit(db, o, emp.id);
    expect(() => logIn(db, 'qc', emp.id, guntur)).toThrow(/inactive/);
    expect(dayOf(db, emp, '2026-11-21', LATER).status).toBe('');
  });
});

describe('joining', () => {
  const input = { name: 'New Person', phone: '9000088888', designation: '', isField: true, active: true };

  it('waits for the joining day and the checklist', () => {
    const { db } = clean();
    const e = saveEmployee(db, o, { ...input, joinedOn: addDays(today(), 3) });
    expect(() => logIn(db, 'qc', e.id, guntur)).toThrow(/joins on/);
    expect(employeeStatus(e)).toBe('Joining');
    expect(pendingTasks(db).map((t) => t.label)).toContain('Finish the joining steps of New Person');
    expect(() => setJoiningStep(db, 'qc', e.id, JOINING_STEPS[0], true)).toThrow(/not allowed/);
    for (const s of JOINING_STEPS) setJoiningStep(db, o, e.id, s, true);
    expect(employeeStatus(e)).toBe('Active');
  });

  it('leaves present staff alone', () => {
    const { db, emp } = clean();
    expect(employeeStatus(emp)).toBe('Active');
    expect(() => saveEmployee(db, o, { ...emp, joinedOn: addDays(today(), 3) }, emp.id)).toThrow(/future/);
    expect(saveEmployee(db, o, { ...input, joinedOn: '2020-01-01' }).joining).toBeUndefined();
  });
});

describe('documents', () => {
  const photo = 'data:image/jpeg;base64,SECRETPHOTO';

  it('from staff wait for a manager, never reach the audit log, and warn before they expire', () => {
    const { db } = clean();
    const base = { employeeId: 'emp-ravi', kind: 'Driving licence', photo, expiresOn: addDays(today(), 10) };
    expect(() => addDocument(db, 'qc', 'emp-ravi', { ...base, photo: 'data:application/pdf;base64,AA' })).toThrow(/photo/);
    expect(() => addDocument(db, 'qc', 'emp-ravi', { ...base, expiresOn: addDays(today(), -1) })).toThrow(/expired/);
    const doc = addDocument(db, 'qc', 'emp-ravi', base);
    expect(doc.status).toBe('Pending approval');
    expect(expiringDocuments(db)).toEqual([]);
    expect(() => decideDocument(db, 'qc', 'emp-selvi', doc.id, true)).toThrow(/not allowed/);
    expect(() => decideDocument(db, o, 'emp-selvi', doc.id, false)).toThrow(/reason/);
    decideDocument(db, o, 'emp-selvi', doc.id, true);
    expect(expiringDocuments(db)).toEqual([doc]);
    expect(() => removeDocument(db, 'qc', 'emp-selvi', doc.id)).toThrow(/not allowed/);
    const newer = addDocument(db, 'hr', 'emp-selvi', { ...base, expiresOn: '' });
    newer.at = addDays(today(), 1);
    expect(newer.status).toBe('Approved');
    expect(expiringDocuments(db)).toEqual([]);
    removeDocument(db, o, 'emp-selvi', doc.id);
    expect(db.documents).toEqual([newer]);
    expect(JSON.stringify(db.audit)).not.toContain('SECRETPHOTO');
  });
});

describe('files for Excel', () => {
  it('keeps commas, quotes and line breaks, and never lets text run as a formula', () => {
    const rows = [['Name', 'Note'], ['Rao, "Meena"', 'line 1\nline 2'], ['=HYPERLINK("x")', '+91 90000'], ['0012345', '123456789012345678']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
    expect(toCsv([['=1+1', '@x', '-5', '₹1,234.50', '-₹20.00', '—', '1,20,000']]).slice(1)).toBe("'=1+1,'@x,-5,1234.50,-20.00,,120000");
    expect(parseCsv('\uFEFFa,b\r\n\r\n1,\r\n')).toEqual([['a', 'b'], [], ['1', '']]);
  });

  const head = ['Employee code', 'date', 'Log in', 'Log out'];

  it('uploads attendance, with Indian dates and night shifts', () => {
    const { db, emp } = clean();
    expect(importRows(db, o, 'attendance', [head, ['E001', '03/11/2026', '9:00', '6:00 PM'], [], ['e001', '2026-11-04', '21:00:00', '06:00'], ['E001', '05-11-2026', '09:00', '']])).toBe(3);
    expect(dayOf(db, emp, '2026-11-03', LATER)).toMatchObject({ status: 'Present', minutes: 540 });
    expect(dayOf(db, emp, '2026-11-04', LATER).minutes).toBe(540);
    expect(dayOf(db, emp, '2026-11-05', LATER).isMissedPunch).toBe(true);
    logIn(db, 'qc', emp.id, guntur); // a row without a log out does not block the next one
  });

  it('names the row that is wrong', () => {
    const { db } = clean();
    const up = (...rows: string[][]) => () => importRows(db, o, 'attendance', [head, ...rows]);
    const ok = ['E001', '03-11-2026', '09:00', '18:00'];
    expect(up(ok, ok)).toThrow('Row 3: Ravi Kumar already has a log in on 2026-11-03. Nothing was saved.');
    db.attendance = [];
    expect(up(['E999', '03-11-2026', '09:00', ''])).toThrow(/Row 2: There is no employee E999/);
    expect(up(['E001', '31-02-2026', '09:00', ''])).toThrow(/not a date/);
    expect(up(['E001', '03-11-2026', '25:00', ''])).toThrow(/not a time/);
    expect(up(['E001', addDays(today(), 1), '09:00', ''])).toThrow(/future/);
    expect(up(['E001', '03-11-2026', '', ''])).toThrow(/Log in is empty/);
    expect(() => importRows(db, o, 'attendance', [['Employee code', 'Date', 'Log on'], ok])).toThrow(/Unknown column "Log on"/);
    expect(() => importRows(db, o, 'attendance', [head.slice(0, 2), ok])).toThrow(/"Log in" is missing/);
    expect(() => importRows(db, 'accounts', 'attendance', [head, ok])).toThrow(/not allowed/);
  });

  it('uploads employees by the same rules as their form', () => {
    const { db } = clean();
    const staff = [['Name', 'Phone', 'Designation', 'Joined on', 'Shift'], ['Anil Kumar', '9000012345', db.employees[0].designationCode!, '01-04-2024', 'gen']];
    importRows(db, o, 'employees', staff);
    expect(db.employees.at(-1)).toMatchObject({ code: 'E013', isField: true, joinedOn: '2024-04-01', shiftCode: 'GEN' });
    expect(() => importRows(db, o, 'employees', staff)).toThrow(/already in the list/);
    expect(() => importRows(db, o, 'employees', [staff[0], ['B', '12', '', '', '']])).toThrow(/Row 2: Phone must be 10 digits/);
  });
});

describe('HR masters and saved data', () => {
  it('checks times and dates against their format', () => {
    const { db } = clean();
    const shift = { code: 'X', name: 'X', description: '', active: true, start: '9am', end: '18:00', graceMin: 0, fullDayHours: 5, weekOff: 'None' };
    expect(() => saveCode(db, o, 'shifts', shift)).toThrow(/Starts must be HH:MM/);
    saveCode(db, o, 'shifts', { ...shift, start: '09:00' });
    expect(() => saveCode(db, o, 'holidays', { code: 'H', name: 'H', description: '', active: true, date: '25-12' })).toThrow(/Date must be/);
  });

  it('leads saved before they were removed stay in the data, without their reminders and statuses', () => {
    const db = emptyDb();
    const leads = [{ id: 'lead-1', name: 'Nizam Biryani House' }];
    Object.assign(db, { leads });
    const note = { id: 'n1', at: '', toRoles: [], message: '', readBy: [] };
    db.notifications = [{ ...note, link: '/leads/lead-1' }, { ...note, id: 'n2', link: '/sales/x' }] as unknown as Db['notifications'];
    db.codes.statuses.push({ id: 'st-won', code: 'Won', name: 'Won', description: '', active: true, usedBy: 'Lead' });
    backfillMasters(db);
    expect((db as unknown as { leads: unknown }).leads).toEqual(leads);
    expect(db.notifications.map((n) => n.link)).toEqual(['/sales/x']);
    expect(db.codes.statuses.some((c) => c.code === 'Won')).toBe(false);
  });

  it('data saved before these features loads with the new lists and masters', () => {
    const db = emptyDb();
    for (const k of ['requests', 'documents', 'announcements'] as const) delete (db as Partial<Db>)[k];
    for (const k of ['shifts', 'holidays', 'leaveTypes'] as const) delete (db.codes as Partial<Db['codes']>)[k];
    for (const a of db.codes.addresses) for (const k of ['lat', 'lng', 'radiusM']) delete (a as Record<string, unknown>)[k];
    backfillMasters(db);
    expect(db.requests.length && db.codes.shifts.length).toBeGreaterThan(0);
    expect(db.documents).toEqual([]);
    expect(db.codes.addresses.map((a) => [a.code, a.lat, a.radiusM])).toContainEqual(['HYD-GDN', 17.3117, 100]);
  });
});

describe('who is acting', () => {
  const photo = 'data:image/jpeg;base64,AAAA';
  const leave = { employeeId: 'emp-ravi', from: '2026-11-10', to: '2026-11-10', leaveType: 'CL', reason: 'Test' };

  it('staff act only for themselves, and the Auditor not at all', () => {
    const { db } = clean();
    expect(() => submitRequest(db, 'qc', 'emp-meena', leave)).toThrow(/only do this for yourself/);
    expect(() => submitRequest(db, 'qc', '', leave)).toThrow(/only do this for yourself/);
    const r = submitRequest(db, 'qc', 'emp-ravi', leave);
    expect(() => cancelRequest(db, 'qc', 'emp-meena', r.id)).toThrow(/only do this for yourself/);
    const paper = { employeeId: 'emp-ravi', kind: 'PAN card', photo, expiresOn: '' };
    expect(() => addDocument(db, 'qc', 'emp-meena', paper)).toThrow(/only do this for yourself/);
    const v = saveVisit(db, o, { employeeId: 'emp-ravi', date: '2026-11-10', place: 'Guntur', purpose: 'Lots' });
    expect(() => completeVisit(db, o, 'emp-selvi', v.id, guntur, '', photo)).toThrow(/Only the person/);
    expect(() => logIn(db, 'auditor', 'emp-ravi', guntur)).toThrow(/not allowed/);
    expect(() => submitRequest(db, 'auditor', 'emp-ravi', leave)).toThrow(/not allowed/);
    expect(() => cancelRequest(db, 'auditor', 'emp-ravi', r.id)).toThrow(/not allowed/);
  });

  it('nobody decides about themselves, and decisions carry a name', () => {
    const { db } = clean();
    const r = submitRequest(db, 'hr', 'emp-ravi', leave);
    for (const role of ['hr', o] as const) expect(() => decideRequest(db, role, 'emp-ravi', r.id, true)).toThrow(/about yourself/);
    expect(() => decideRequest(db, 'hr', '', r.id, true)).toThrow(/Sign in with your mobile number/);
    decideRequest(db, 'hr', 'emp-meena', r.id, true);
    expect(r).toMatchObject({ sentBy: { role: 'hr', employeeId: 'emp-ravi' }, decidedBy: { role: 'hr', employeeId: 'emp-meena' } });
    const own = addDocument(db, 'hr', 'emp-ravi', { employeeId: 'emp-ravi', kind: 'PAN card', photo, expiresOn: '' });
    expect(own.status).toBe('Pending approval');
    expect(() => decideDocument(db, 'hr', 'emp-ravi', own.id, true)).toThrow(/about yourself/);
  });

  it('only HR logs someone else in or out, with a reason and without a location', () => {
    const { db } = clean();
    const [inAt, outAt] = ['2026-11-04T03:30:00.000Z', '2026-11-04T12:30:00.000Z'];
    // Meena is far from her workplace here, which would stop her own log in.
    const logFor = (role: Parameters<typeof logIn>[1], me: string, reason = 'Phone broken') => logIn(db, role, me, guntur, inAt, reason, '', 'emp-meena');
    for (const role of ['sales_mgr', 'qc'] as const) expect(() => logFor(role, 'emp-anita')).toThrow(/only do this for yourself/);
    expect(() => logFor('hr', '')).toThrow(/Sign in with your mobile number/);
    expect(() => logFor('hr', 'emp-priya', ' ')).toThrow(/reason/);
    const a = logFor('hr', 'emp-priya');
    expect(a).toMatchObject({ employeeId: 'emp-meena', loginLoc: { error: 'Done by HR' }, note: 'Done by Priya Sharma (HR Manager): Phone broken' });
    logOut(db, o, '', guntur, outAt, 'No signal', 'emp-meena');
    expect(a).toMatchObject({ logoutAt: outAt, logoutLoc: { error: 'Done by HR' } });
    expect(a.note).toMatch(/Done by Owner \/ Director: No signal$/);
  });

  it('saved data gets the new permission for everyone but the Auditor', () => {
    const db = emptyDb();
    for (const list of Object.values(db.permissions)) list.splice(0, list.length, ...list.filter((a) => a !== 'staff.self'));
    delete (db as Partial<Db>).shiftHistory;
    for (const e of db.employees) delete e.shiftCode;
    backfillMasters(db);
    expect(db.permissions.qc).toContain('staff.self');
    expect(db.permissions.auditor).not.toContain('staff.self');
    expect(db.shiftHistory).toEqual([]);
    expect(db.employees.every((e) => e.shiftCode === 'GEN')).toBe(true);
  });
});

describe('a forgotten log out', () => {
  const ist = (t: string) => new Date(`${t}:00+05:30`).toISOString();

  it('stays open and flagged, and the next morning starts a new day', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03', '09:00', '');
    const next = ist('2026-11-04T09:05');
    expect(() => logOut(db, 'qc', emp.id, guntur, next)).toThrow(/not logged in/);
    logIn(db, 'qc', emp.id, guntur, next);
    expect(dayOf(db, emp, '2026-11-03', next)).toMatchObject({ isMissedPunch: true, minutes: 0 });
    expect(openEntry(db, emp.id, next)?.date).toBe('2026-11-04');
  });

  it('is set by another manager, with a time that fits the day and a reason', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03', '09:00', '');
    const day = db.attendance[0];
    const set = (logout: string, reason = 'Phone was off', role: Parameters<typeof logIn>[1] = 'hr', me = 'emp-meena') => correctEntry(db, role, me, day.id, { date: '2026-11-03', login: '09:00', logout }, reason);
    expect(() => set('18:00', 'x', 'qc')).toThrow(/not allowed/);
    expect(() => set('18:00', 'x', 'hr', emp.id)).toThrow(/about yourself/);
    expect(() => set('18:00', 'x', 'hr', '')).toThrow(/Sign in with your mobile number/);
    expect(() => set('6 pm')).toThrow(/HH:MM/);
    expect(() => set('18:00', ' ')).toThrow(/reason/);
    expect(() => set('')).toThrow(/Enter when they logged out/);
    expect(() => set('08:00')).toThrow(/more than 16 hours/); // would be the next morning
    set('18:00');
    expect(dayOf(db, emp, '2026-11-03', LATER)).toMatchObject({ status: 'Present', isMissedPunch: false, minutes: 540 });
    expect(day.note).toBe('Corrected by Meena Rao (HR Manager): Phone was off');
  });

  it('is not a night worker still on shift after midnight', () => {
    const { db, emp } = clean();
    logIn(db, 'qc', emp.id, guntur, ist('2026-11-03T21:00'));
    expect(dayOf(db, emp, '2026-11-03', ist('2026-11-04T01:00'))).toMatchObject({ isMissedPunch: false, minutes: 240 });
    logOut(db, 'qc', emp.id, guntur, ist('2026-11-04T06:00'));
    expect(dayOf(db, emp, '2026-11-03', LATER).minutes).toBe(540);
  });
});

describe('past days stay as they were', () => {
  const past = addDays(today(), -40);
  const statuses = (db: Db, emp: Parameters<typeof dayOf>[1]) => monthSummary(db, emp, past.slice(0, 7)).days.map((d) => [d.status, d.earlyMin]);
  const gen = (db: Db) => findCode(db, 'shifts', 'GEN')!;

  it('when someone moves to another shift', () => {
    const { db, emp } = clean();
    work(db, past);
    saveCode(db, o, 'shifts', { ...gen(db), code: 'ALL', name: 'Every day', weekOff: 'None' });
    const before = statuses(db, emp);
    saveEmployee(db, o, { ...emp, shiftCode: 'NGT' }, emp.id);
    saveEmployee(db, o, { ...emp, shiftCode: 'ALL' }, emp.id);
    expect(statuses(db, emp)).toEqual(before);
    expect(emp.pastShifts).toEqual([{ until: addDays(today(), -1), shiftCode: 'GEN' }]);
    // The new shift has no weekly off from today on.
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => dayOff(db, emp, addDays('2027-03-01', n)))).not.toContain('Week off');
  });

  it("when a shift's own hours or weekly off change", () => {
    const { db, emp } = clean();
    work(db, past);
    const before = statuses(db, emp);
    saveCode(db, o, 'shifts', { ...gen(db), end: '20:00' }, gen(db).id);
    saveCode(db, o, 'shifts', { ...gen(db), weekOff: 'None' }, gen(db).id);
    expect(statuses(db, emp)).toEqual(before);
    expect(shiftOn(db, emp, today())).toMatchObject({ end: '20:00', weekOff: 'None' });
    expect(() => saveCode(db, o, 'shifts', { ...gen(db), code: 'GEN2' }, gen(db).id)).toThrow(/in use/);
  });

  it('when a yearly holiday is added, moved or switched off', () => {
    const { db, emp } = clean();
    const row = (code: string) => findCode(db, 'holidays', code)!;
    const add = (code: string, date: string) => saveCode(db, o, 'holidays', { code, name: code, description: '', active: true, date });
    add('LOCAL', past.slice(5));
    expect(dayOff(db, emp, past)).not.toBe('Holiday');
    expect(dayOff(db, emp, `${Number(past.slice(0, 4)) + 2}${past.slice(4)}`)).toBe('Holiday');
    expect(() => saveCode(db, o, 'holidays', { ...row('CHRISTMAS'), date: '12-24' }, row('CHRISTMAS').id)).toThrow(/Switch this holiday off/);
    saveCode(db, o, 'holidays', { ...row('CHRISTMAS'), active: false }, row('CHRISTMAS').id);
    expect([dayOff(db, emp, '2025-12-25'), dayOff(db, emp, '2099-12-25')]).toEqual(['Holiday', undefined]);
    add('ONCE', past); // entered with its year on purpose, for a day that is over
    expect(dayOff(db, emp, past)).toBe('Holiday');
  });

  it('and a used leave type refuses the change', () => {
    const { db } = clean();
    ask(db, { from: '2026-12-10', leaveType: 'CL' });
    const cl = findCode(db, 'leaveTypes', 'CL')!;
    expect(() => saveCode(db, o, 'leaveTypes', { ...cl, isPaid: false }, cl.id)).toThrow(/already used/);
    saveCode(db, o, 'leaveTypes', { ...cl, days: 15 }, cl.id);
  });
});

describe('data saved before payroll and the other requests were removed', () => {
  it('keeps leave, sets the rest aside without deleting it, and still finishes joining', () => {
    const db = emptyDb();
    const old = [{ id: 'a', kind: 'leave' }, { id: 'b', kind: 'claim', amount: 850 }, { id: 'c', kind: 'attendance' }];
    Object.assign(db, { requests: [...db.requests, ...old], salaries: [{ id: 'emp-ravi', basic: 12000 }] });
    const count = db.requests.length;
    backfillMasters(db);
    backfillMasters(db); // every page load runs it
    expect(db.requests).toHaveLength(count - 2);
    expect(db).toMatchObject({ removedRequests: old.slice(1), salaries: [{ basic: 12000 }] });
    expect(pendingTasks(db).some((t) => t.module === '/requests')).toBe(true);
    const e = saveEmployee(db, o, { name: 'New Person', phone: '', designation: '', isField: true, active: true });
    e.joining = [...JOINING_STEPS.slice(1), 'Salary set in Payroll'];
    expect(employeeStatus(e)).toBe('Joining');
    setJoiningStep(db, o, e.id, JOINING_STEPS[0], true);
    expect(employeeStatus(e)).toBe('Active');
  });
});

describe('correcting log-ins', () => {
  const ist = (t: string) => new Date(`${t}:00+05:30`).toISOString();

  it('changes wrong times, keeps the old ones in the log, and allows no overlap or future', () => {
    const { db, emp } = clean();
    logIn(db, 'qc', emp.id, guntur, '2026-11-03T03:30:42.000Z');
    logOut(db, 'qc', emp.id, guntur, ist('2026-11-03T12:00'));
    work(db, '2026-11-03', '13:00', '18:00');
    const [a, b] = db.attendance;
    const fix = (id: string, date: string, login: string, logout: string) => correctEntry(db, o, '', id, { date, login, logout }, 'Wrong time');
    expect(() => fix(a.id, '2026-11-03', '09:00', '13:30')).toThrow(/overlaps their log in at 13:00 on 2026-11-03/);
    expect(() => fix(b.id, '2026-11-03', '11:00', '18:00')).toThrow(/overlaps/);
    expect(() => fix(a.id, addDays(today(), 1), '09:00', '10:00')).toThrow(/future/);
    expect(() => fix(a.id, '2020-01-01', '09:00', '10:00')).toThrow(/joins on/);
    fix(a.id, '2026-11-03', '09:00', '12:30');
    expect(a).toMatchObject({ loginAt: '2026-11-03T03:30:42.000Z', logoutAt: ist('2026-11-03T12:30') });
    expect(db.audit.at(-1)).toMatchObject({ action: 'correct', reason: 'Wrong time', before: { logoutAt: ist('2026-11-03T12:00') }, after: { logoutAt: ist('2026-11-03T12:30') } });
    fix(b.id, '2026-11-04', '09:00', '18:00');
    expect(['03', '04'].map((d) => dayOf(db, emp, `2026-11-${d}`, LATER).status)).toEqual(['Half day', 'Present']);
  });

  it('can move the log in of someone still working, who then logs out as usual', () => {
    const { db, emp } = clean();
    const at = new Date(Date.now() - 3600e3).toISOString();
    const a = logIn(db, 'qc', emp.id, guntur, at);
    const earlier = new Date(Date.now() - 2 * 3600e3 + 5.5 * 3600e3).toISOString();
    correctEntry(db, o, '', a.id, { date: earlier.slice(0, 10), login: earlier.slice(11, 16), logout: '' }, 'Came earlier');
    expect(a.logoutAt).toBeUndefined();
    logOut(db, 'qc', emp.id, guntur);
    expect(a.logoutAt).toBeTruthy();
  });

  it('removes one made by mistake, but never your own', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03');
    const { id, loginAt } = db.attendance[0];
    expect(() => removeEntry(db, 'qc', 'emp-meena', id, 'x')).toThrow(/not allowed/);
    expect(() => removeEntry(db, 'hr', emp.id, id, 'x')).toThrow(/about yourself/);
    expect(() => removeEntry(db, 'hr', 'emp-meena', id, '')).toThrow(/reason/);
    removeEntry(db, 'hr', 'emp-meena', id, 'Wrong name');
    expect(db.attendance).toEqual([]);
    expect(db.audit.at(-1)).toMatchObject({ action: 'remove', reason: 'Wrong name', before: { employee: 'E001', loginAt } });
    expect(dayOf(db, emp, '2026-11-03', LATER).status).toBe('Absent');
  });
});

describe('days that were counted wrongly', () => {
  const ist = (t: string) => new Date(`${t}:00+05:30`).toISOString();
  const exit = { kind: 'Resigned' as const, reason: 'Moving', canRehire: true };

  it('a night worker who logs in after midnight is late for that shift, not absent', () => {
    const { db, emp } = clean();
    emp.shiftCode = 'NGT';
    const night = (day: string, from: string, next: string) => {
      logIn(db, 'qc', emp.id, guntur, ist(from));
      logOut(db, 'qc', emp.id, guntur, ist(`${next}T06:00`));
      return dayOf(db, emp, day, LATER);
    };
    expect(night('2026-11-03', '2026-11-04T00:30', '2026-11-04')).toMatchObject({ status: 'Present', lateMin: 210, earlyMin: 0, minutes: 330 });
    expect(night('2026-11-04', '2026-11-04T21:00', '2026-11-05')).toMatchObject({ status: 'Present', lateMin: 0, minutes: 540 });
    importRows(db, o, 'attendance', [['Employee code', 'Date', 'Log in', 'Log out'], ['E001', '2026-11-06', '00:10', '06:00']]);
    expect(dayOf(db, emp, '2026-11-05', LATER).status).toBe('Present');
    correctEntry(db, o, '', db.attendance[2].id, { date: '2026-11-06', login: '00:20', logout: '06:00' }, 'Clock was wrong');
    expect(db.attendance[2]).toMatchObject({ date: '2026-11-05', loginAt: ist('2026-11-06T00:20') });
    // Their first night: there is no shift the evening before to belong to.
    emp.joinedOn = '2026-11-10';
    expect(logIn(db, 'qc', emp.id, guntur, ist('2026-11-10T00:30')).date).toBe('2026-11-10');
  });

  it('a day shift worker after midnight stays on that date', () => {
    const { db, emp } = clean();
    expect(logIn(db, 'qc', emp.id, guntur, ist('2026-11-04T00:30')).date).toBe('2026-11-04');
  });

  it('under half an hour is no attendance, and earns no comp off', () => {
    const { db, emp } = clean();
    work(db, '2026-11-03', '09:00', '09:29');
    work(db, '2026-11-04', '09:00', '09:30');
    work(db, '2026-11-08', '09:00', '09:01');
    const day = (d: string) => dayOf(db, emp, `2026-11-${d}`, LATER);
    expect(day('03')).toMatchObject({ status: 'Absent', isTooShort: true, lateMin: 0, earlyMin: 0 });
    expect(day('04')).toMatchObject({ status: 'Half day', isTooShort: false });
    expect(day('08').status).toBe('Week off');
    expect(leaveBalance(db, emp, findCode(db, 'leaveTypes', 'CO')!, '2026', LATER).entitled).toBe(0);
    work(db, '2026-11-03', '10:00', '10:05');
    expect(day('03').status).toBe('Half day'); // the two add up
  });

  it('nobody logs in or takes leave after their last day', () => {
    const { db, emp } = clean();
    saveExit(db, o, emp.id, { ...exit, lastDay: '2026-11-20' });
    logIn(db, 'qc', emp.id, guntur, ist('2026-11-20T09:00'));
    logOut(db, 'qc', emp.id, guntur, ist('2026-11-20T18:00'));
    expect(() => logIn(db, 'qc', emp.id, guntur, ist('2026-11-21T09:00'))).toThrow(/had left by 2026-11-21/);
    expect(() => ask(db, { from: '2026-11-19', to: '2026-11-21' })).toThrow(/had left/);
    expect(() => importRows(db, o, 'attendance', [['Employee code', 'Date', 'Log in'], ['E001', '2026-11-21', '09:00']])).toThrow(/had left/);
  });

  it('someone taken back works again from today, and the days away stay blank', () => {
    const { db, emp } = clean();
    const [last, away] = [addDays(today(), -5), addDays(today(), -2)];
    saveExit(db, o, emp.id, { ...exit, lastDay: last });
    for (const s of EXIT_STEPS) setExitStep(db, o, emp.id, s, true);
    finishExit(db, o, emp.id);
    saveEmployee(db, o, { ...emp, active: true }, emp.id);
    expect(emp).toMatchObject({ active: true, pastExits: [{ lastDay: last, backOn: today() }] });
    expect(employeeStatus(emp)).toBe('Active');
    logIn(db, 'qc', emp.id, guntur);
    expect(dayOf(db, emp, today())).toMatchObject({ entries: [{ employeeId: emp.id }] });
    expect(dayOf(db, emp, today()).status).not.toBe('');
    expect(dayOf(db, emp, away).status).toBe('');
    expect(() => ask(db, { from: away })).toThrow(/had left/);
  });
});
