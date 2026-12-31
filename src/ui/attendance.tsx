import { defineComponent, shallowRef, watch, type VNodeChild } from 'vue';
import { useDb } from '../domain/store';
import { addDays, localDate, today } from '../domain/core';
import { NO_FIX, correctEntry, hasFix, hoursText, logIn, logOut, openEntry, overdueLogouts, removeEntry, shiftOn, timeOf, workedMinutes, type EntryTimes } from '../domain/services/hr';
import { cancelRequest, dayOf, decideRequest, leaveBalance, leaveDays, monthSummary, requestDates, requestText, submitRequest, type Day, type RequestInput } from '../domain/services/attendance';
import { postAnnouncement, removeAnnouncement } from '../domain/services/people';
import { activeCodes, findCode } from '../domain/codes';
import { actorText } from '../domain/permissions';
import { WORK_TYPES, type Db, type Attendance, type Employee, type GeoFix, type HrRequest } from '../domain/types';
import {
  Block, Button, DataTable, DateField, CheckField, DownloadButton, EditDialog, Facts, ItemList, ItemRow, Page, SelectField, StatusLabel, TextAreaField, TextField, docLink, useAction, useCan, useMe, useReasonDialog,
} from './shared';
import { Documents } from './documents';
import { ImportButton } from './importDialog';
import { DayCard, rows } from './hr';

export const monthName = (month: string) => new Date(`${month}-01T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric' });

/** The last 12 months, newest first. */
const recentMonths = () =>
  Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${today().slice(0, 7)}-15T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });

export const MonthField = defineComponent((props: { value: string; onChange: (v: string) => void }) => () => (
  <SelectField label="Month" width={200} value={props.value} onChange={(v) => props.onChange(v ?? props.value)} options={recentMonths().map((m) => ({ value: m, label: monthName(m) }))} />
));

const GREEN = 'bg-surface-green-2 text-ink-green-7';
// Whole class names, so Tailwind finds them.
const DAY_STYLE: Record<Exclude<Day['status'], ''>, [short: string, classes: string]> = {
  Present: ['P', GREEN],
  'Half day': ['HD', 'bg-surface-amber-2 text-ink-amber-7'],
  Absent: ['A', 'bg-surface-red-2 text-ink-red-7'],
  Leave: ['L', 'bg-surface-blue-2 text-ink-blue-7'],
  'Loss of pay': ['LP', 'bg-surface-orange-2 text-ink-orange-7'],
  Holiday: ['H', 'bg-surface-purple-2 text-ink-purple-7'],
  'Week off': ['WO', 'bg-surface-gray-2 text-ink-gray-7'],
  'Holiday present': ['HP', GREEN],
  'Week-off present': ['WP', GREEN],
};

const dayNotes = (d: Day) => [d.lateMin && `late by ${hoursText(d.lateMin)}`, d.earlyMin && `left ${hoursText(d.earlyMin)} early`, d.isMissedPunch && 'not logged out', d.isTooShort && 'under 30 minutes worked'].filter(Boolean).join(', ');

/** A month as a calendar of day statuses. */
export const Calendar = defineComponent((props: { days: Day[] }) => () => {
  const { days } = props;
  const blanks = new Date(`${days[0].date}T00:00:00Z`).getUTCDay();
  return (
    <div class="flex flex-col gap-3">
      <div class="grid grid-cols-7 gap-1">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <span key={d} class="text-center text-sm text-ink-gray-5" aria-hidden="true">{d}</span>)}
        {Array.from({ length: blanks }, (_, i) => <span key={`blank-${i}`} />)}
        {days.map((d) => {
          const [short, classes] = d.status ? DAY_STYLE[d.status] : ['', 'text-ink-gray-5'];
          const notes = dayNotes(d);
          const label = `${d.date}: ${[d.status || 'nothing yet', notes].filter(Boolean).join(', ')}`;
          return (
            <span key={d.date} title={label} role="img" aria-label={label} class={`flex h-12 flex-col items-center justify-center rounded-4 ${classes}`}>
              <span class="text-sm">{Number(d.date.slice(8))}</span>
              <span class="text-sm font-semibold">{short}{notes ? '*' : ''}</span>
            </span>
          );
        })}
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-2" aria-hidden="true">
        {Object.entries(DAY_STYLE).map(([status, [short, classes]]) => (
          <span key={status} class="flex items-center gap-1.5 text-sm text-ink-gray-6"><span class={`rounded-4 px-1 font-semibold ${classes}`}>{short}</span>{status}</span>
        ))}
        <span class="text-sm text-ink-gray-6">* late, left early, not logged out or under 30 minutes</span>
      </div>
    </div>
  );
});

/** One employee's calendar with a month picker. */
export const MonthCalendar = defineComponent((props: { emp: Employee }) => {
  const month = shallowRef(today().slice(0, 7));
  return () => {
    const s = monthSummary(useDb(), props.emp, month.value);
    return (
      <>
        <MonthField value={month.value} onChange={(v) => (month.value = v)} />
        <p class="font-medium">
          {[`${s.present} present`, s.half && `${s.half} half`, s.leave && `${s.leave} on leave`, s.lossOfPay && `${s.lossOfPay} unpaid leave`, `${s.absent} absent`, s.late && `${s.late} late`, hoursText(s.minutes)].filter(Boolean).join(' · ')}
        </p>
        <Calendar days={s.days} />
      </>
    );
  };
});

export const LeaveBalances = defineComponent((props: { emp: Employee }) => () => {
  const db = useDb();
  const year = today().slice(0, 4);
  return (
    <DataTable
      columns={['Leave type', 'For the year', 'Used', 'Left']}
      rows={activeCodes(db, 'leaveTypes').filter((t) => t.isPaid).map((t) => {
        const b = leaveBalance(db, props.emp, t, year);
        return { key: t.id, cells: [t.name, String(b.entitled), String(b.used), <span class="font-semibold">{b.left}</span>] };
      })}
    />
  );
});

/** The leave form. Without an employee, a manager picks who it is for. */
const RequestDialog = defineComponent((props: { isOpen: boolean; employeeId?: string; onClose: () => void }) => {
  const { run, alert } = useAction();
  const blank = (): RequestInput => ({ employeeId: props.employeeId ?? '', from: today(), to: today(), leaveType: '', reason: '' });
  const form = shallowRef(blank());
  watch(() => props.isOpen, (isOpen) => { if (isOpen) form.value = blank(); });
  const set = (patch: Partial<RequestInput>) => (form.value = { ...form.value, ...patch });
  const save = () => {
    if (run((d, role, me) => submitRequest(d, role, me, form.value))) props.onClose();
  };
  return () => {
    const db = useDb();
    const f = form.value;
    const emp = db.employees.find((e) => e.id === f.employeeId);
    const type = findCode(db, 'leaveTypes', f.leaveType);
    const needs = emp && f.from && f.to >= f.from && f.to <= addDays(f.from, 365) ? leaveDays(db, emp, f.isHalf ? { ...f, to: f.from } : f) : undefined;
    return (
      <EditDialog title="Ask for leave" isOpen={props.isOpen} onClose={props.onClose} onSave={save} alert={alert()}>
        {!props.employeeId && (
          <SelectField label="Employee" isRequired hasSearch value={f.employeeId || undefined} onChange={(v) => set({ employeeId: v ?? '' })} options={db.employees.filter((e) => e.active).map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
        )}
        <SelectField
          label="Leave type"
          description="Weekly offs and holidays in between are not counted."
          isRequired
          value={f.leaveType || undefined}
          onChange={(v) => set({ leaveType: v ?? '' })}
          options={activeCodes(db, 'leaveTypes').map((t) => ({ value: t.code, label: t.name, description: t.isPaid && emp ? `${leaveBalance(db, emp, t, f.from.slice(0, 4) || today().slice(0, 4)).left} days left` : t.description }))}
        />
        <CheckField label="Half a day" value={!!f.isHalf} onChange={(v) => set({ isHalf: v })} />
        <div class="grid gap-4 sm:grid-cols-2">
          <DateField label={f.isHalf ? 'Date' : 'From'} value={f.from} onChange={(v) => set({ from: v, ...(f.to < v ? { to: v } : {}) })} />
          {!f.isHalf && <DateField label="To" value={f.to} onChange={(v) => set({ to: v })} />}
        </div>
        {needs !== undefined && <p class="text-ink-gray-6">Uses {needs} day{needs === 1 ? '' : 's'}{type ? ` of ${type.name.toLowerCase()}` : ''}.</p>}
        <TextField label="Reason" isRequired value={f.reason} onChange={(v) => set({ reason: v })} />
      </EditDialog>
    );
  };
});

/** Newest first, with the ones waiting for a decision on top. */
const sorted = (list: HrRequest[]) =>
  [...list].sort((a, b) => Number(b.status === 'Pending approval') - Number(a.status === 'Pending approval') || b.from.localeCompare(a.from) || b.at.localeCompare(a.at));

/** An employee's own calendar. */
export const MyMonth = defineComponent((props: { emp: Employee }) => () => (
  <Block title="My month">
    <MonthCalendar emp={props.emp} />
    <span class="text-ink-gray-6">Forgot to log out, or worked on a day marked absent? Tell your manager; they can add it on the Team attendance page.</span>
  </Block>
));

/** A value with a quieter one below it, so the status and buttons stay in view without scrolling sideways. */
const stacked = (main: VNodeChild, below: VNodeChild) => (
  <div class="flex flex-col items-start gap-0.5">
    <div>{main}</div>
    {below && <div class="text-sm text-ink-gray-6">{below}</div>}
  </div>
);

/** Who sent it for them, who decided it and why. */
const requestNote = (db: Db, r: HrRequest) => [r.sentBy && r.sentBy.employeeId !== r.employeeId && `Sent by ${actorText(db, r.sentBy)}`, r.decidedBy && `${r.status === 'Rejected' ? 'Rejected' : 'Approved'} by ${actorText(db, r.decidedBy)}`, r.decisionNote].filter(Boolean).join('. ');

/** An employee's leave balance and requests. isSecondary where the page already has a primary button (Log in on the Attendance page). */
export const MyRequests = defineComponent((props: { emp: Employee; isSecondary?: boolean }) => {
  const { run, alert } = useAction();
  const isAsking = shallowRef(false);
  return () => {
    const db = useDb();
    const canAsk = useCan('staff.self');
    const mine = sorted(db.requests.filter((r) => r.employeeId === props.emp.id));
    return (
      <Block title="My leave" actions={canAsk && <Button label="Ask for leave" tooltip="Send a leave request to your manager" onClick={() => (isAsking.value = true)} variant={props.isSecondary ? 'subtle' : 'solid'} />}>
        {alert()}
        <LeaveBalances emp={props.emp} />
        <DataTable
          columns={['Leave', 'Reason', 'Status', '']}
          empty="No leave asked for yet"
          rows={mine.slice(0, 20).map((r) => ({
            key: r.id,
            cells: [
              stacked(requestText(db, r), requestDates(r)), r.reason, stacked(<StatusLabel status={r.status} />, requestNote(db, r)),
              canAsk && r.status === 'Pending approval' ? <Button label="Withdraw" tooltip="Take this request back before it is decided" onClick={() => run((d, role, me) => cancelRequest(d, role, me, r.id))} variant="ghost" /> : null,
            ],
          }))}
        />
        <RequestDialog isOpen={isAsking.value} employeeId={props.emp.id} onClose={() => (isAsking.value = false)} />
      </Block>
    );
  };
});

/** Company news; managers can post and remove it. Hidden when there is none and nothing to do. */
export const Announcements = defineComponent((props: { canPost?: boolean }) => {
  const { run, alert } = useAction();
  const draft = shallowRef<{ title: string; body: string } | null>(null);
  return () => {
    const db = useDb();
    const canPost = useCan('hr.manage') && props.canPost;
    const list = [...db.announcements].reverse().slice(0, 5);
    if (!list.length && !canPost) return null;
    const save = () => {
      const a = draft.value;
      if (a && run((d, role) => postAnnouncement(d, role, a.title, a.body))) draft.value = null;
    };
    return (
      <Block title="Announcements" actions={canPost && <Button label="Post" tooltip="Tell all staff something; it shows here and on the phone screen" onClick={() => (draft.value = { title: '', body: '' })} />}>
        {!draft.value && alert()}
        {list.length ? (
          <ItemList>
            {list.map((a) => (
              <ItemRow
                key={a.id}
                label={a.title}
                description={<><span class="block whitespace-pre-line">{a.body}</span><span class="block text-ink-gray-5">{a.at.slice(0, 10)}</span></>}
                endContent={canPost && <Button label="Remove" tooltip="Take this announcement down" onClick={() => run((d, role) => removeAnnouncement(d, role, a.id))} theme="red" variant="ghost" />}
              />
            ))}
          </ItemList>
        ) : (
          <span class="text-ink-gray-6">Nothing posted.</span>
        )}
        <EditDialog title="New announcement" isOpen={draft.value !== null} onClose={() => (draft.value = null)} onSave={save} alert={alert()}>
          {draft.value && (
            <>
              <TextField label="Title" isRequired value={draft.value.title} onChange={(v) => (draft.value = { ...draft.value!, title: v })} />
              <TextAreaField label="Message" value={draft.value.body} onChange={(v) => (draft.value = { ...draft.value!, body: v })} />
            </>
          )}
        </EditDialog>
      </Block>
    );
  };
});

const LOG_COLUMNS = ['Date', 'Log in', 'Log in location', 'Log out', 'Log out location', 'Hours', 'Note'];

/** #/attendance: an office employee's own day, month and leave. Field staff have #/field instead. */
export const AttendancePage = defineComponent(() => {
  const note = shallowRef('');
  return () => {
    const db = useDb();
    const emp = useMe();
    if (!emp) return null;
    return (
      <Page
        title="Attendance"
        subtitle="For office staff. Log in when you start work and log out when you finish. Your location is recorded at both points."
        actions={<Button label="Open phone screen" tooltip="The same on a phone: log in and out, and ask for leave" route="/field" />}>
        <Announcements canPost />
        <Block title="My day">
          <div class="max-w-sm"><TextField label="Note" isOptional description="e.g. left early for the bank" value={note.value} onChange={(v) => (note.value = v)} /></div>
          <DayCard key={emp.id} emp={emp} note={note.value} onPunched={() => (note.value = '')} />
        </Block>
        <MyMonth emp={emp} />
        <MyRequests emp={emp} isSecondary />
        <Documents key={`doc-${emp.id}`} emp={emp} isOwn />
        <Block title="My recent log-ins">
          <DataTable columns={LOG_COLUMNS} rows={rows(db.attendance.filter((a) => a.employeeId === emp.id), () => emp.name, false).slice(0, 14)} empty="No days logged yet" />
        </Block>
      </Page>
    );
  };
});

const placeText = (fix?: GeoFix) => (hasFix(fix) ? `${fix.lat}, ${fix.lng}` : fix?.error);

/** HR logs in or out an employee who can't do it themselves, e.g. because their phone is broken. */
const LogForEmployee = defineComponent(() => {
  const { run, alert } = useAction();
  const who = shallowRef('');
  const reason = shallowRef('');
  return () => {
    const db = useDb();
    const me = useMe();
    if (!useCan('hr.manage')) return null;
    const emp = db.employees.find((e) => e.id === who.value);
    const open = emp && openEntry(db, emp.id);
    const save = () => {
      const saved = run((d, role, by) => (open ? logOut(d, role, by, NO_FIX, undefined, reason.value, who.value) : logIn(d, role, by, NO_FIX, undefined, reason.value, '', who.value)));
      if (saved) reason.value = '';
    };
    return (
      <Block title="Log in for an employee">
        <span class="text-p-base text-ink-gray-6">For someone who can't do it themselves right now. It is saved with your name and no location. If they started earlier, set the right time afterwards with Correct in the list of log-ins.</span>
        {alert()}
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField label="Employee" hasSearch value={who.value || null} onChange={(v) => (who.value = v ?? '')} options={db.employees.filter((e) => e.active && e.id !== me?.id).map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
          <TextField label="Reason" isRequired description="e.g. phone broken, no signal" value={reason.value} onChange={(v) => (reason.value = v)} />
        </div>
        {emp && (
          <div class="flex flex-wrap items-center gap-3">
            <Button label={open ? `Log out ${emp.name}` : `Log in ${emp.name}`} onClick={save} variant="solid" />
            <span class="text-ink-gray-6">{open ? `Logged in since ${timeOf(open.loginAt)}` : 'Not logged in now'}</span>
          </div>
        )}
      </Block>
    );
  };
});

/** #/team: who is in on a day, the month's totals, days to look into, and every log-in. */
export const TeamPage = defineComponent(() => {
  const date = shallowRef(today());
  const month = shallowRef(today().slice(0, 7));
  const from = shallowRef(addDays(today(), -7));
  const to = shallowRef(today());
  const who = shallowRef('');
  const { run, alert } = useAction();
  const why = useReasonDialog();
  const fixing = shallowRef<(EntryTimes & { id: string; name: string; reason: string }) | null>(null);
  const set = (patch: Partial<EntryTimes & { reason: string }>) => (fixing.value = fixing.value && { ...fixing.value, ...patch });
  const save = () => {
    const f = fixing.value;
    if (f && run((d, role, me) => correctEntry(d, role, me, f.id, f, f.reason))) fixing.value = null;
  };
  return () => {
    const db = useDb();
    const me = useMe()?.id;
    const overdue = new Set(overdueLogouts(db));
    /** Opens the times of a log in. For a forgotten log out, the shift's end is only a suggestion. */
    const fixButton = (a: Attendance, label: string) => {
      const emp = db.employees.find((e) => e.id === a.employeeId)!;
      if (emp.id === me) return <span class="text-sm text-ink-gray-6">Another manager corrects this</span>;
      const logout = a.logoutAt ? timeOf(a.logoutAt) : overdue.has(a) ? String(shiftOn(db, emp, a.date)?.end ?? '') : '';
      return <Button label={label} tooltip={`Change when ${emp.name} logged in or out on ${a.date}`} onClick={() => (fixing.value = { id: a.id, name: emp.name, date: localDate(a.loginAt), login: timeOf(a.loginAt), logout, reason: '' })} variant="ghost" />;
    };
    const staff = db.employees.filter((e) => e.active);
    const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? '—';
    const link = (e: Employee) => docLink(`/employees/${e.id}`, e.name);
    const board = staff.filter((e) => !e.joinedOn || e.joinedOn <= (date.value || today())).map((emp) => ({ emp, day: dayOf(db, emp, date.value || today()) }));
    const count = (test: (d: Day) => boolean) => String(board.filter(({ day }) => test(day)).length);
    const summaries = staff.map((emp) => ({ emp, s: monthSummary(db, emp, month.value) }));
    const toCheck = summaries.flatMap(({ emp, s }) => s.days.filter((d) => dayNotes(d) || d.status === 'Absent' || d.entries.some((a) => overdue.has(a))).map((day) => ({ emp, day }))).sort((a, b) => b.day.date.localeCompare(a.day.date));
    const register = db.attendance.filter((a) => a.date >= from.value && a.date <= to.value && (!who.value || a.employeeId === who.value));
    // The buttons sit beside the name: this table is wide, and at its end they would be out of view.
    const registerRows = rows(register, name, true).map((r) => {
      const a = db.attendance.find((x) => x.id === r.key)!;
      return {
        ...r,
        cells: [...r.cells.slice(0, 2), <div class="flex items-center gap-1">
          {fixButton(a, 'Correct')}
          {a.employeeId !== me && <Button label="Remove" tooltip="Delete a log in that should not be there" onClick={() => why.ask(`Remove the log in of ${name(a.employeeId)} on ${a.date} at ${timeOf(a.loginAt)}? This cannot be undone`, (reason) => run((d, role, me) => removeEntry(d, role, me, a.id, reason)))} theme="red" variant="ghost" />}
        </div>, ...r.cells.slice(2)],
      };
    });
    return (
      <Page title="Team attendance" subtitle="Worked out from log-ins, approved leave, shifts, weekly offs and holidays." actions={<><ImportButton kind="attendance" /><Button label="Leave requests" tooltip="Approve or turn down leave" route="/requests" /></>}>
        {!fixing.value && alert()}
        <LogForEmployee />
        <Block title="Who is in" actions={<DateField label="Date" value={date.value} onChange={(v) => (date.value = v)} />}>
          <Facts
            items={[
              ...WORK_TYPES.map((w): [string, string] => [w, count((d) => d.workType === w)]),
              ['On leave', count((d) => d.status === 'Leave' || d.status === 'Loss of pay')],
              ['Not in', count((d) => d.status === 'Absent' || (d.status === '' && date.value <= today()))],
            ]}
          />
          <DataTable
            columns={['Employee', 'Department', 'Day', 'Works at', 'Log in', 'Log out', 'Hours', 'Remarks']}
            rows={board.map(({ emp, day }) => ({
              key: emp.id,
              cells: [
                link(emp),
                findCode(db, 'departments', emp.departmentCode)?.name ?? '—',
                day.status ? <StatusLabel status={day.status} /> : day.entries.length ? '—' : 'Not logged in yet',
                day.workType ?? '—',
                day.entries[0] ? timeOf(day.entries[0].loginAt) : '—',
                day.entries.at(-1)?.logoutAt ? timeOf(day.entries.at(-1)!.logoutAt!) : '—',
                day.minutes ? hoursText(day.minutes) : '—',
                dayNotes(day),
              ],
            }))}
          />
        </Block>

        <Block title="Month summary" actions={<MonthField value={month.value} onChange={(v) => (month.value = v)} />}>
          <DataTable
            downloadName={`Attendance summary ${month.value}`}
            columns={['Employee', 'Present', 'Half days', 'Leave', 'Unpaid leave', 'Absent', 'Offs', 'Late', 'Left early', 'Not logged out', 'Hours']}
            rows={summaries.map(({ emp, s }) => ({ key: emp.id, cells: [link(emp), ...[s.present, s.half, s.leave, s.lossOfPay, s.absent, s.off, s.late, s.early, s.missed].map(String), hoursText(s.minutes)] }))}
          />
        </Block>

        <Block title={`Days to look into, ${monthName(month.value)}`}>
          <DataTable
            hasSearch
            downloadName={`Days to look into ${month.value}`}
            columns={['Date', 'Employee', 'Day', 'Log in', 'Log out', 'Remarks', '']}
            empty="No absent, late or unfinished days"
            rows={toCheck.map(({ emp, day }) => ({
              key: `${emp.id}-${day.date}`,
              cells: [
                day.date, link(emp), <StatusLabel status={day.status} />,
                day.entries[0] ? timeOf(day.entries[0].loginAt) : '—',
                day.entries.at(-1)?.logoutAt ? timeOf(day.entries.at(-1)!.logoutAt!) : '—',
                dayNotes(day) || (day.entries.some((a) => overdue.has(a)) ? 'not logged out yet' : ''), day.entries.filter((a) => overdue.has(a)).map((a) => fixButton(a, 'Set log out')),
              ],
            }))}
          />
          <EditDialog title={`Correct log in: ${fixing.value?.name ?? ''}`} isOpen={fixing.value !== null} onClose={() => (fixing.value = null)} onSave={save} alert={alert()}>
            {fixing.value && (
              <>
                <DateField label="Date they logged in" value={fixing.value.date} onChange={(date) => set({ date })} />
                <div class="grid gap-4 sm:grid-cols-2">
                  <TextField label="Log in" isRequired description="HH:MM, 24-hour" value={fixing.value.login} onChange={(login) => set({ login })} />
                  <TextField label="Log out" description="Earlier than the log in means the next morning" value={fixing.value.logout} onChange={(logout) => set({ logout })} />
                </div>
                <TextField label="Reason" isRequired value={fixing.value.reason} onChange={(reason) => set({ reason })} />
              </>
            )}
          </EditDialog>
        </Block>

        <Block
          title="Register"
          actions={
            <DownloadButton
              name={`Attendance register ${from.value} to ${to.value}`}
              columns={['Date', 'Employee code', 'Employee', 'Log in', 'Log in place', 'Log out', 'Log out place', 'Hours', 'Works at', 'Note']}
              rows={() => register.map((a) => [a.date, db.employees.find((e) => e.id === a.employeeId)?.code, name(a.employeeId), timeOf(a.loginAt), placeText(a.loginLoc), a.logoutAt && timeOf(a.logoutAt), placeText(a.logoutLoc), a.logoutAt && (workedMinutes(a) / 60).toFixed(2), a.workType, a.note])}
            />
          }>
          <div class="grid gap-4 sm:grid-cols-3 xl:grid-cols-4">
            <DateField label="From" value={from.value} onChange={(v) => (from.value = v)} />
            <DateField label="To" value={to.value} onChange={(v) => (to.value = v)} />
            <SelectField hasClear label="Employee" value={who.value || null} onChange={(v) => (who.value = v ?? '')} options={db.employees.map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
          </div>
          <DataTable columns={['Date', 'Employee', '', ...LOG_COLUMNS.slice(1), 'Works at', 'Selfie']} rows={registerRows} empty="Nobody logged in during these dates" />
        </Block>
        {why.element()}
      </Page>
    );
  };
});

/** #/requests: the leave staff have asked for, for managers to decide. */
export const RequestsPage = defineComponent(() => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const isAsking = shallowRef(false);
  return () => {
    const db = useDb();
    const canDecide = useCan('hr.manage');
    const me = useMe()?.id;
    const list = sorted(db.requests);
    return (
      <Page
        title="Leave requests"
        subtitle="Leave staff have asked for. Approved leave counts in the attendance."
        actions={
          <>
            {list.length > 0 && (
              <DownloadButton
                name="Leave requests"
                columns={['Employee code', 'Employee', 'Leave', 'From', 'To', 'Reason', 'Status', 'Remarks']}
                rows={() => list.map((r) => [db.employees.find((e) => e.id === r.employeeId)?.code, db.employees.find((e) => e.id === r.employeeId)?.name, requestText(db, r), r.from, r.to, r.reason, r.status, requestNote(db, r)])}
              />
            )}
            {canDecide && <Button label="New for an employee" tooltip="Ask for leave on behalf of an employee" onClick={() => (isAsking.value = true)} />}
          </>
        }>
        {alert()}
        <DataTable
          hasSearch
          columns={['Employee', 'Leave', 'Reason', 'Status', '']}
          empty="No leave requests"
          rows={list.map((r) => {
            const who = db.employees.find((e) => e.id === r.employeeId)?.name ?? '—';
            const title = `${who}: ${requestText(db, r)}`;
            return {
              key: r.id,
              cells: [
                who,
                stacked(requestText(db, r), requestDates(r)),
                r.reason,
                stacked(<StatusLabel status={r.status} />, requestNote(db, r)),
                <div class="flex items-center gap-1">
                  {canDecide && r.status === 'Pending approval' && r.employeeId === me && <span class="text-sm text-ink-gray-6">Another manager decides this</span>}
                  {canDecide && r.status === 'Pending approval' && r.employeeId !== me && (
                    <>
                      <Button label="Approve" tooltip={`Approve ${title}`} onClick={() => run((d, role, me) => decideRequest(d, role, me, r.id, true))} />
                      <Button label="Reject" tooltip={`Turn down ${title}`} onClick={() => reason.ask(`Reject ${title}`, (why) => run((d, role, me) => decideRequest(d, role, me, r.id, false, why)))} theme="red" variant="ghost" />
                    </>
                  )}
                  {canDecide && r.status === 'Approved' && <Button label="Take back" tooltip="Cancel this approved leave; it no longer counts" onClick={() => run((d, role, me) => cancelRequest(d, role, me, r.id))} variant="ghost" />}
                </div>,
              ],
            };
          })}
        />
        <RequestDialog isOpen={isAsking.value} onClose={() => (isAsking.value = false)} />
        {reason.element()}
      </Page>
    );
  };
});
