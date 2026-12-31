import type { Attendance, Db, Role } from '../types';
import { assertCan, type Action } from '../permissions';
import { activeCodes } from '../codes';
import { BizError, addDays, audit, check, uid } from '../core';
import { checkOnStaff, saveEmployee, workDate, workTypeOf } from './hr';

const MAX_ROWS = 2000;

type Row = (column: string) => string;
interface Import {
  title: string;
  needs: Action;
  hint: string;
  columns: [name: string, example: string, isRequired?: boolean][];
  add: (db: Db, role: Role, row: Row) => void;
}

const isDate = (s: string) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** YYYY-MM-DD or, as Excel writes it in India, DD-MM-YYYY or DD/MM/YYYY. */
function dateOf(text: string, column: string): string {
  if (!text) return '';
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  const s = dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : text;
  check(/^\d{4}-\d{2}-\d{2}$/.test(s) && isDate(s), `${column} "${text}" is not a date; write it as DD-MM-YYYY`);
  return s;
}

/** 09:05, 9:05, 09:05:00 or 9:05 PM, as HH:MM. */
function timeOf(text: string, column: string): string {
  if (!text) return '';
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(text);
  const hour = m ? (m[3] ? (Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0) : Number(m[1])) : 99;
  check(m && hour < 24 && Number(m[2]) < 60 && (!m[3] || (Number(m[1]) >= 1 && Number(m[1]) <= 12)), `${column} "${text}" is not a time; write it as HH:MM`);
  return `${String(hour).padStart(2, '0')}:${m[2]}`;
}

const same = (a: unknown, b: string) => String(a).trim().toLowerCase() === b.trim().toLowerCase();

/** A master's entry by its code or name; blank stays unset. */
function codeOf(db: Db, list: 'designations' | 'shifts', text: string, column: string) {
  if (!text) return undefined;
  const hit = activeCodes(db, list).find((c) => same(c.code, text) || same(c.name, text));
  check(hit, `${column} "${text}" is not in its master`);
  return hit;
}

function yesNo(text: string, column: string) {
  check(!text || /^(yes|no|y|n)$/i.test(text), `${column} must be Yes or No`);
  return text ? /^y/i.test(text) : undefined;
}

export const IMPORTS: Record<'employees' | 'attendance', Import> = {
  employees: {
    title: 'Upload employees',
    needs: 'hr.manage',
    hint: 'Adds new employees; codes are given automatically. Someone whose phone number is already in the list stops the upload.',
    columns: [['Name', 'Anil Kumar', true], ['Phone', '9000012345'], ['Designation', 'FB-CHILLI'], ['Field', 'Yes'], ['Joined on', '01-04-2024'], ['Base city', 'Guntur'], ['Shift', 'GEN'], ['Emergency contact', 'Sunita Kumar'], ['Emergency phone', '9000054321']],
    add(db, role, row) {
      const [name, phone] = [row('Name'), row('Phone')];
      const twin = db.employees.find((e) => (phone ? e.phone === phone : same(e.name, name)));
      check(!twin, `${twin?.name} (${twin?.code}) is already in the list`);
      const job = codeOf(db, 'designations', row('Designation'), 'Designation');
      saveEmployee(db, role, {
        name, phone, designation: '', designationCode: job?.code, isField: yesNo(row('Field'), 'Field') ?? !!job?.isField, active: true,
        joinedOn: dateOf(row('Joined on'), 'Joined on'), baseCity: row('Base city'), reportsTo: '', shiftCode: codeOf(db, 'shifts', row('Shift'), 'Shift')?.code,
        emergencyName: row('Emergency contact'), emergencyPhone: row('Emergency phone'),
      });
    },
  },
  attendance: {
    title: 'Upload attendance',
    needs: 'hr.manage',
    hint: 'Adds log-ins, e.g. from a fingerprint machine. A log out earlier than the log in means the next morning. Days that already have a log in stop the upload.',
    columns: [['Employee code', 'E001', true], ['Date', '02-11-2026', true], ['Log in', '09:00', true], ['Log out', '18:00'], ['Note', '']],
    add(db, _role, row) {
      const emp = db.employees.find((e) => same(e.code, row('Employee code')));
      check(emp, `There is no employee ${row('Employee code')}`);
      check(emp.active, `${emp.name} is inactive`);
      const punchedOn = dateOf(row('Date'), 'Date');
      const [start, end] = [timeOf(row('Log in'), 'Log in'), timeOf(row('Log out'), 'Log out')];
      check(end !== start, 'Log in and log out are at the same time');
      const at = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();
      const now = new Date().toISOString();
      const loginAt = at(punchedOn, start);
      const logoutAt = end && at(end > start ? punchedOn : addDays(punchedOn, 1), end);
      check(loginAt <= now && logoutAt <= now, 'The time is in the future');
      const date = workDate(db, emp, loginAt);
      checkOnStaff(emp, date);
      check(!db.attendance.some((a) => a.employeeId === emp.id && a.date === date), `${emp.name} already has a log in on ${date}`);
      const noFix = { error: 'Added from a file' };
      const a: Attendance = { id: uid(), employeeId: emp.id, date, loginAt, loginLoc: noFix, workType: workTypeOf(emp), ...(logoutAt ? { logoutAt, logoutLoc: noFix } : {}), ...(row('Note') ? { note: row('Note') } : {}) };
      db.attendance.push(a);
    },
  },
};
export type ImportKind = keyof typeof IMPORTS;

/** Adds every row of an uploaded sheet; the first wrong one throws with its row number, and the transaction then saves nothing. */
export function importRows(db: Db, role: Role, kind: ImportKind, sheet: string[][]): number {
  const spec = IMPORTS[kind];
  assertCan(db, role, spec.needs);
  const head = sheet[0] ?? [];
  const names = spec.columns.map(([name]) => name);
  const unknown = head.filter((h) => h && !names.some((n) => same(n, h)));
  check(!unknown.length, `Unknown column "${unknown[0]}". Use the columns of the template: ${names.join(', ')}`);
  const missing = spec.columns.find(([n, , isRequired]) => isRequired && !head.some((h) => same(n, h)));
  check(!missing, `The column "${missing?.[0]}" is missing in the first row`);
  const body = sheet.map((cells, i) => ({ cells, rowNo: i + 1 })).slice(1).filter((r) => r.cells.length);
  check(body.length, 'The file has no rows below the column names');
  check(body.length <= MAX_ROWS, `Upload at most ${MAX_ROWS} rows at a time; this file has ${body.length}`);
  for (const { cells, rowNo } of body) {
    const row: Row = (column) => cells[head.findIndex((h) => same(h, column))] ?? '';
    try {
      for (const [n, , isRequired] of spec.columns) check(!isRequired || row(n), `${n} is empty`);
      spec.add(db, role, row);
    } catch (e) {
      if (e instanceof BizError) throw new BizError(`Row ${rowNo}: ${e.message}. Nothing was saved.`);
      throw e;
    }
  }
  audit(db, role, 'upload', kind, 'upload', undefined, { rows: body.length });
  return body.length;
}
