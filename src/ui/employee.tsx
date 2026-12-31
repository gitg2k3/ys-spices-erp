import { defineComponent, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import { findCode } from '../domain/codes';
import { canView, roleLabel } from '../domain/permissions';
import { shiftOn } from '../domain/services/hr';
import { EXIT_STEPS, JOINING_STEPS, employeeStatus, finishExit, saveExit, setExitStep, setJoiningStep, withdrawExit } from '../domain/services/people';
import type { Db, Employee, EmployeeExit } from '../domain/types';
import { Block, Button, CheckField, CreateMenu, DateField, EditDialog, EmptyState, Facts, Page, SelectField, TextAreaField, TextField, useAction, useCan, useRole } from './shared';
import { DocHeader, OfficeAddress, PrintPage, longDate } from './printDoc';
import { Documents } from './documents';
import { LeaveBalances, MonthCalendar } from './attendance';

const LETTERS = {
  offer: 'Offer letter',
  appointment: 'Appointment letter',
  warning: 'Warning letter',
  relieving: 'Relieving letter',
  termination: 'Termination letter',
} as const;
type LetterKind = keyof typeof LETTERS;

/** The letters that make sense for someone: leaving letters only once an exit is recorded. */
const lettersFor = (e: Employee) =>
  (Object.keys(LETTERS) as LetterKind[]).filter((k) => (k === 'relieving' ? e.exit?.kind === 'Resigned' : k === 'termination' ? e.exit?.kind === 'Terminated' : true));

/** #/employees/:id: one employee's details, month, leave balance, joining steps, documents, letters and exit. */
export const EmployeeDetail = defineComponent(() => {
  const { run, alert } = useAction();
  const leaving = shallowRef<Omit<EmployeeExit, 'done'> | null>(null);
  return () => {
    const { id } = useRoute().params as Record<string, string>;
    const db = useDb();
    const canEdit = useCan('hr.manage');
    const e = db.employees.find((x) => x.id === id);
    if (!e) return <Page title="Employee not found"><EmptyState title="There is no such employee" /></Page>;
    const x = e.exit;
    const set = (patch: Partial<Omit<EmployeeExit, 'done'>>) => (leaving.value = leaving.value && { ...leaving.value, ...patch });
    const save = () => {
      const input = leaving.value;
      if (!input) return;
      const isSaved = run((d, role) => {
        saveExit(d, role, e.id, input);
        return true;
      });
      if (isSaved) leaving.value = null;
    };
    return (
      <Page
        title={e.name}
        status={employeeStatus(e)}
        actions={canEdit && <CreateMenu options={lettersFor(e).map((k) => ({ label: LETTERS[k], route: `/employees/${e.id}/letter/${k}/print` }))} />}>
        {!leaving.value && alert()}
        <Facts
          items={[
            ['Code', e.code],
            ['Designation', findCode(db, 'designations', e.designationCode)?.name ?? (e.designation || '—')],
            ['Department', findCode(db, 'departments', e.departmentCode)?.name ?? '—'],
            ['ERP role', e.role ? roleLabel(db, e.role) : '—'],
            ['Shift', String(shiftOn(db, e, today())?.name ?? '—')],
            ['Workplace', e.isField ? 'In the field' : (findCode(db, 'addresses', e.workplace)?.name ?? '—')],
            ['Reports to', db.employees.find((b) => b.id === e.reportsTo)?.name ?? '—'],
            ['Phone', e.phone || '—'],
            ['Joined on', e.joinedOn || '—'],
            ...(e.pastExits ?? []).map((p): [string, string] => ['Left and came back', `${p.lastDay} to ${p.backOn}`]),
            ['Emergency contact', [e.emergencyName, e.emergencyPhone].filter(Boolean).join(' · ') || '—'],
          ]}
        />
        {e.joining && e.active && (
          <Block title="Joining">
            <div class="flex flex-col gap-3">
              {JOINING_STEPS.map((step) => <CheckField key={step} label={step} isDisabled={!canEdit} value={e.joining!.includes(step)} onChange={(v) => run((d, role) => setJoiningStep(d, role, e.id, step, v))} />)}
            </div>
          </Block>
        )}
        <Block title="Month"><MonthCalendar emp={e} /></Block>
        <Block title={`Leave in ${today().slice(0, 4)}`}><LeaveBalances emp={e} /></Block>
        <Documents emp={e} />
        <Block
          title="Leaving"
          actions={
            canEdit && e.active && (
              <>
                {x && <Button label="Withdraw" tooltip="The employee is staying; clears the exit and its checklist" onClick={() => run((d, role) => withdrawExit(d, role, e.id))} theme="red" />}
                <Button label={x ? 'Edit' : 'Record exit'} tooltip="Resignation or termination, with the last working day" onClick={() => (leaving.value = x ? { kind: x.kind, lastDay: x.lastDay, reason: x.reason, canRehire: x.canRehire } : { kind: 'Resigned', lastDay: today(), reason: '', canRehire: true })} />
              </>
            )
          }>
          {!x ? (
            <span class="text-ink-gray-6">No resignation or termination recorded.</span>
          ) : (
            <>
              <Facts items={[['Type', x.kind], ['Last working day', x.lastDay], ['Reason', x.reason], ['Can be hired again', x.canRehire ? 'Yes' : 'No']]} />
              <div class="flex flex-col gap-3">
                {EXIT_STEPS.map((step) => <CheckField key={step} label={step} isDisabled={!canEdit || !e.active} value={x.done.includes(step)} onChange={(v) => run((d, role) => setExitStep(d, role, e.id, step, v))} />)}
              </div>
              {canEdit && e.active && <div><Button label="Finish exit" tooltip="Clearance is complete: the employee can no longer log in" disabled={x.done.length < EXIT_STEPS.length} onClick={() => run((d, role) => finishExit(d, role, e.id))} theme="red" /></div>}
            </>
          )}
        </Block>
        <EditDialog title={`${e.name} is leaving`} isOpen={leaving.value !== null} onClose={() => (leaving.value = null)} onSave={save} alert={alert()}>
          {leaving.value && (
            <>
              <div class="grid gap-4 sm:grid-cols-2">
                <SelectField label="Type" value={leaving.value.kind} onChange={(v) => set({ kind: v as EmployeeExit['kind'] })} options={['Resigned', 'Terminated']} />
                <DateField label="Last working day" value={leaving.value.lastDay} onChange={(v) => set({ lastDay: v })} />
              </div>
              <TextField label="Reason" isRequired value={leaving.value.reason} onChange={(v) => set({ reason: v })} />
              <CheckField label="Can be hired again" value={leaving.value.canRehire} onChange={(v) => set({ canRehire: v })} />
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});

/** The starting text of a letter. What the app does not know is left in [brackets] to fill in. */
function letterText(db: Db, e: Employee, kind: LetterKind): string {
  const job = findCode(db, 'designations', e.designationCode)?.name ?? e.designation;
  const dep = findCode(db, 'departments', e.departmentCode)?.name;
  const role = `${job}${dep ? ` in the ${dep} department` : ''}`;
  const joined = e.joinedOn ? longDate(e.joinedOn) : '[joining date]';
  const last = e.exit ? longDate(e.exit.lastDay) : '[last working day]';
  const shift = shiftOn(db, e, today());
  const us = db.company.name;
  const body: Record<LetterKind, string[]> = {
    offer: [
      `We are happy to offer you the position of ${role} at ${us}, starting on ${joined}.`,
      'Your gross salary will be ₹[amount] a month. The full terms will be in your appointment letter.',
      'Please sign and return a copy of this letter by [date] to accept.',
    ],
    appointment: [
      `You are appointed as ${role} at ${us} from ${joined}.`,
      `Place of work: ${e.isField ? `field work, based at ${e.baseCity || '[city]'}` : (findCode(db, 'addresses', e.workplace)?.name ?? '[workplace]')}.`,
      `Working hours: ${shift?.start ?? '[start]'} to ${shift?.end ?? '[end]'}. Weekly off: ${shift?.weekOff ?? '[day]'}.`,
      'Salary: ₹[amount] gross a month, with statutory deductions as they apply.',
      'Probation: [months] months. Notice period: [days] days from either side.',
      'Prices, suppliers, customers and other business information you learn here must be kept confidential, also after you leave.',
      'Please sign and return a copy to show that you accept these terms.',
    ],
    warning: [
      'This letter is a formal warning about the following: [what happened and when].',
      'This does not meet what we expect from our staff. We ask you to [what must change] from today.',
      'If it happens again, further action may follow, up to the end of your employment. If you see this differently, please reply in writing within [days] days.',
    ],
    relieving: [
      `We accept your resignation. You are relieved from your duties as ${role} at the close of work on ${last}.`,
      `You worked with ${us} from ${joined} to ${last}.`,
      'Thank you for your work. We wish you well.',
    ],
    termination: [
      `Your employment as ${role} at ${us} ends on ${last}.`,
      `Reason: ${e.exit?.reason ?? '[reason]'}.`,
      'Please return all company property and complete the clearance steps by that day. Your final salary will be paid after clearance.',
    ],
  };
  return [`Dear ${e.name},`, ...body[kind], `For ${us},`, '[Name and position]'].join('\n\n');
}

/** An HR letter to check, edit and print. The text is not saved: keep the printed copy or PDF. */
export const LetterPrint = defineComponent(() => {
  const db = useDb();
  const { id, kind } = useRoute().params as { id: string; kind: LetterKind };
  const e = db.employees.find((x) => x.id === id);
  const isKnown = e && kind in LETTERS;
  const text = shallowRef(isKnown ? letterText(db, e, kind) : '');
  return () => {
    if (!canView(useDb(), useRole(), 'hr.manage')) return <EmptyState title="Not available for your role" description="Only people who manage employees can write letters." />;
    if (!isKnown) return <EmptyState title="Letter not found" />;
    return (
      <PrintPage
        backLabel={`Back to ${e.name}`}
        backRoute={`/employees/${e.id}`}
        fileName={`${LETTERS[kind]} ${e.code}`}
        notice={<TextAreaField label="Letter text" description="Fill in what is in [brackets] and change anything else. The text is not saved, so print it or save it as PDF." rows={12} value={text.value} onChange={(v) => (text.value = v)} />}>
        <DocHeader title={LETTERS[kind].toUpperCase()} date={today()} />
        <OfficeAddress c={db.company} />
        <p class="whitespace-pre-line leading-relaxed">{text.value}</p>
        {(kind === 'offer' || kind === 'appointment') && <p class="pt-6">Accepted by {e.name}: ______________________ Date: ______________</p>}
      </PrintPage>
    );
  };
});
