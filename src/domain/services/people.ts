import type { Announcement, Db, Employee, EmployeeDocument, EmployeeExit, Role } from '../types';
import { assertCan, assertDecider, assertFor, can, rolesWith } from '../permissions';
import { addDays, audit, check, find, notify, today, uid } from '../core';
import { isLastOwner } from './hr';

export const JOINING_STEPS = ['Offer letter signed', 'ID and address proof collected', 'Bank and PAN details collected', 'Phone, SIM and ID card given', 'Food safety induction done'];
export const isJoining = (e: Employee) => e.active && !!e.joining && JOINING_STEPS.some((s) => !e.joining!.includes(s));
export const employeeStatus = (e: Employee) => (!e.active ? 'Inactive' : (e.exit?.kind ?? (isJoining(e) ? 'Joining' : 'Active')));

export function setJoiningStep(db: Db, role: Role, employeeId: string, step: string, isDone: boolean) {
  assertCan(db, role, 'hr.manage');
  const e = find(db.employees, employeeId, 'Employee');
  check(e.joining && e.active && JOINING_STEPS.includes(step), 'There is no joining checklist to change');
  e.joining = JOINING_STEPS.filter((s) => (s === step ? isDone : e.joining!.includes(s)));
  audit(db, role, 'employee', employeeId, isDone ? 'joining step done' : 'joining step undone', undefined, step);
}

export const DOCUMENT_KINDS = ['ID proof', 'Address proof', 'PAN card', 'Bank passbook', 'Driving licence', 'Certificate', 'Other'];
const EXPIRY_NOTICE_DAYS = 30;

/** Files a photo of an employee's paper. Staff send their own; one that a manager adds for someone else needs no approval. */
export function addDocument(db: Db, role: Role, me: string, input: Pick<EmployeeDocument, 'employeeId' | 'kind' | 'photo' | 'expiresOn'>): EmployeeDocument {
  assertFor(db, role, me, input.employeeId);
  const e = find(db.employees, input.employeeId, 'Employee');
  check(e.active, `${e.name} is inactive`);
  check(DOCUMENT_KINDS.includes(input.kind), 'Pick what the document is');
  check(/^data:image\//.test(input.photo), 'Add a photo of the document');
  check(!input.expiresOn || input.expiresOn >= today(), 'This document has already expired');
  const isManager = can(db, role, 'hr.manage') && me !== e.id;
  const doc: EmployeeDocument = { id: uid(), ...input, status: isManager ? 'Approved' : 'Pending approval', at: new Date().toISOString() };
  db.documents.push(doc);
  audit(db, role, 'document', doc.id, 'add', undefined, { employee: e.code, kind: doc.kind, status: doc.status }); // never the photo: every role can read the log
  if (!isManager) notify(db, role, rolesWith(db, 'hr.manage'), `Check the ${doc.kind} of ${e.name}`, `/employees/${e.id}`);
  return doc;
}

export function decideDocument(db: Db, role: Role, me: string, id: string, isApproved: boolean, note = '') {
  assertCan(db, role, 'hr.manage');
  const doc = find(db.documents, id, 'Document');
  assertDecider(role, me, doc.employeeId);
  check(doc.status === 'Pending approval', `This document is already ${doc.status.toLowerCase()}`);
  check(isApproved || note.trim(), 'A reason is required');
  doc.status = isApproved ? 'Approved' : 'Rejected';
  if (note.trim()) doc.decisionNote = note.trim();
  audit(db, role, 'document', id, isApproved ? 'approve' : 'reject', 'Pending approval', doc.status, note.trim() || undefined);
}

/** Deletes the photo for good. Staff can take back one that nobody has checked yet. */
export function removeDocument(db: Db, role: Role, me: string, id: string, reason?: string) {
  const doc = find(db.documents, id, 'Document');
  if (doc.status !== 'Pending approval') assertCan(db, role, 'hr.manage');
  else assertFor(db, role, me, doc.employeeId);
  db.documents = db.documents.filter((x) => x !== doc);
  audit(db, role, 'document', id, 'remove', { kind: doc.kind, status: doc.status }, undefined, reason);
}

/** Approved documents of working staff that expire soon and have no newer one of the same kind. */
export const expiringDocuments = (db: Db) =>
  db.documents.filter(
    (x) =>
      x.status === 'Approved' && x.expiresOn && x.expiresOn <= addDays(today(), EXPIRY_NOTICE_DAYS) &&
      db.employees.some((e) => e.id === x.employeeId && e.active) &&
      !db.documents.some((y) => y.employeeId === x.employeeId && y.kind === x.kind && y.status === 'Approved' && y.at > x.at),
  );

export const EXIT_STEPS = ['Work handed over', 'Phone, SIM and ID card returned', 'Godown keys returned', 'Claims and advances settled', 'App and email access removed', 'Final salary paid'];

export function saveExit(db: Db, role: Role, employeeId: string, input: Omit<EmployeeExit, 'done'>) {
  assertCan(db, role, 'hr.manage');
  const e = find(db.employees, employeeId, 'Employee');
  check(e.active, `${e.name} has already left`);
  check(input.lastDay && (!e.joinedOn || input.lastDay >= e.joinedOn), 'Pick the last working day');
  check(input.reason.trim(), 'A reason is required');
  const before = e.exit;
  e.exit = { ...input, reason: input.reason.trim(), done: before?.done ?? [] };
  audit(db, role, 'employee', employeeId, 'exit', before, e.exit, e.exit.reason);
}

/** The employee stays after all. */
export function withdrawExit(db: Db, role: Role, employeeId: string) {
  assertCan(db, role, 'hr.manage');
  const e = find(db.employees, employeeId, 'Employee');
  check(e.exit && e.active, 'There is no exit to withdraw');
  audit(db, role, 'employee', employeeId, 'withdraw exit', e.exit, undefined);
  delete e.exit;
}

export function setExitStep(db: Db, role: Role, employeeId: string, step: string, isDone: boolean) {
  assertCan(db, role, 'hr.manage');
  const e = find(db.employees, employeeId, 'Employee');
  check(e.exit && e.active && EXIT_STEPS.includes(step), 'There is no clearance under way');
  e.exit.done = EXIT_STEPS.filter((s) => (s === step ? isDone : e.exit!.done.includes(s)));
  audit(db, role, 'employee', employeeId, isDone ? 'clearance done' : 'clearance undone', undefined, step);
}

/** Closes the exit: the employee can no longer log in, and their history stays. */
export function finishExit(db: Db, role: Role, employeeId: string) {
  assertCan(db, role, 'hr.manage');
  const e = find(db.employees, employeeId, 'Employee');
  check(e.exit && e.active, 'There is no clearance under way');
  check(e.exit.lastDay <= today(), `${e.name} works until ${e.exit.lastDay}`);
  const left = EXIT_STEPS.filter((s) => !e.exit!.done.includes(s));
  check(!isLastOwner(db, e), `${e.name} is the only Owner who can sign in to the ERP. Give someone else the Owner role first`);
  check(!left.length, `Still to do: ${left.join(', ')}`);
  e.active = false;
  audit(db, role, 'employee', employeeId, 'left', undefined, e.exit);
}

export function postAnnouncement(db: Db, role: Role, title: string, body: string): Announcement {
  assertCan(db, role, 'hr.manage');
  check(title.trim() && body.trim(), 'Write a title and a message');
  const a = { id: uid(), title: title.trim(), body: body.trim(), at: new Date().toISOString() };
  db.announcements.push(a);
  audit(db, role, 'announcement', a.id, 'post', undefined, a);
  return a;
}

export function removeAnnouncement(db: Db, role: Role, id: string) {
  assertCan(db, role, 'hr.manage');
  const a = find(db.announcements, id, 'Announcement');
  db.announcements = db.announcements.filter((x) => x !== a);
  audit(db, role, 'announcement', id, 'remove', a);
}
