import { defineComponent, shallowRef } from 'vue';
import { Alert } from 'frappe-ui';
import { useDb } from '../domain/store';
import { hasFix, hoursText, isForgotten, localDate, logIn, logOut, nextEmployeeCode, openEntry, saveEmployee, timeOf, workedMinutes } from '../domain/services/hr';
import { activeCodes, findCode } from '../domain/codes';
import { ROLES, roleLabel } from '../domain/permissions';
import type { Attendance, Employee, GeoFix, Role } from '../domain/types';
import { Button, DataTable, DateField, Page, StatusLabel, docLink, useAction, useCan, SelectField, TextField, CheckField, EditDialog } from './shared';
import { CameraCapture, PhotoProof, getFix } from './camera';
import { ACTION_HELP, FIELD_HELP } from './help';
import { ImportButton } from './importDialog';
import { employeeStatus } from '../domain/services/people';

const POOR_ACCURACY_M = 200;

export const Place = defineComponent((props: { fix?: GeoFix }) => () => {
  const { fix } = props;
  if (!fix) return <span class="text-ink-gray-6">—</span>;
  if (!hasFix(fix)) return <StatusLabel status="No location" />;
  return (
    <div class="flex gap-2 items-center">
      <a class="text-ink-blue-link hover:underline" href={`https://www.openstreetmap.org/?mlat=${fix.lat}&mlon=${fix.lng}#map=17/${fix.lat}/${fix.lng}`} target="_blank" rel="noreferrer">
        {fix.lat.toFixed(4)}, {fix.lng.toFixed(4)}
      </a>
      <span class="text-ink-gray-6">±{fix.accuracyM} m</span>
      {fix.accuracyM > POOR_ACCURACY_M && <StatusLabel status="Poor accuracy" />}
    </div>
  );
});

export function rows(list: Attendance[], name: (id: string) => string, withEmployee: boolean) {
  const now = new Date().toISOString();
  return [...list]
    .sort((a, b) => b.loginAt.localeCompare(a.loginAt))
    .map((a) => ({
      key: a.id,
      cells: [
        a.date,
        ...(withEmployee ? [name(a.employeeId)] : []),
        timeOf(a.loginAt),
        <Place fix={a.loginLoc} />,
        a.logoutAt ? timeOf(a.logoutAt) : isForgotten(a, now) ? <StatusLabel status="Not logged out" /> : <StatusLabel status="Logged in" />,
        <Place fix={a.logoutLoc} />,
        a.logoutAt ? hoursText(workedMinutes(a)) : '—',
        a.note ?? '',
        ...(withEmployee ? [a.workType ?? '—', a.selfie ? <PhotoProof photo={a.selfie} title={`${name(a.employeeId)}, ${a.date}`} /> : '—'] : []),
      ],
    }));
}

/** Today's status and the Log in / Log out button, which records the phone's location. Shared by Attendance and the phone screen. */
export const DayCard = defineComponent((props: { emp: Employee; note?: string; onPunched?: () => void }) => {
  const { run, alert } = useAction();
  const busy = shallowRef(false);
  const selfie = shallowRef<string | null>(null); // null = the camera is closed; '' = open, no photo yet
  return () => {
    const { emp, note = '', onPunched } = props;
    const db = useDb();
    if (!useCan('staff.self')) return <span class="text-ink-gray-6">Your role can look at attendance but not log in.</span>;
    const open = openEntry(db, emp.id);
    const doneToday = !open && db.attendance.filter((a) => a.employeeId === emp.id && a.date === localDate(new Date().toISOString())).at(-1);
    const last = db.attendance.filter((a) => a.employeeId === emp.id).sort((a, b) => b.loginAt.localeCompare(a.loginAt))[0];
    const lastFix = last && (last.logoutLoc ?? last.loginLoc);
    const punch = async () => {
      busy.value = true;
      const fix = await getFix();
      busy.value = false;
      if (run((d, r, me) => (open ? logOut(d, r, me, fix, undefined, note) : logIn(d, r, me, fix, undefined, note, selfie.value ?? '')))) {
        selfie.value = null;
        onPunched?.();
      }
    };
    return (
      <div class="flex flex-col gap-3">
        {alert()}
        <span class="text-lg font-medium">
          {open
            ? `Logged in since ${timeOf(open.loginAt)} · ${hoursText(workedMinutes(open))} so far`
            : doneToday
              ? `Done for today · ${hoursText(workedMinutes(doneToday))}`
              : 'Not logged in yet today'}
        </span>
        {last && isForgotten(last) && (
          <Alert theme="amber" title={`You did not log out on ${last.date}`} description="You can log in again now. Tell your manager when you left that day, so they can set the time." />
        )}
        {!open && selfie.value !== null && <CameraCapture isSelfie photo={selfie.value} who={emp.name} onPhoto={(p) => (selfie.value = p)} />}
        <div class="flex flex-col gap-2 items-start">
          {!open && (
            <Button
              label={selfie.value === null ? 'Add a selfie' : 'No selfie'}
              tooltip="Optional: a small photo of you, kept with this log in for your manager"
              onClick={() => (selfie.value = selfie.value === null ? '' : null)}
              variant="ghost"
            />
          )}
          <Button
            label={busy.value ? 'Getting your location…' : open ? 'Log out' : 'Log in'}
            tooltip={open ? ACTION_HELP['Log out'] : ACTION_HELP['Log in']}
            disabled={busy.value}
            onClick={punch}
            size="lg"
            variant={open ? 'subtle' : 'solid'}
          />
          {lastFix && (
            <div class="flex gap-2 items-center">
              <span class="text-ink-gray-6">Last location:</span>
              <Place fix={lastFix} />
            </div>
          )}
        </div>
        {lastFix && !hasFix(lastFix) && (
          <Alert theme="amber" title="Your location was not recorded" description="Allow location for this site in the browser. On a phone the app must be opened over https." />
        )}
      </div>
    );
  };
});

// Profile fields start blank (not missing), so the sample-data backfill never refills a field someone cleared.
const PROFILE_BLANKS = { joinedOn: '', baseCity: '', reportsTo: '', emergencyName: '', emergencyPhone: '' };
const blankEmployee = (): Omit<Employee, 'id' | 'code'> => ({ name: '', phone: '', designation: '', isField: true, active: true, ...PROFILE_BLANKS });

/** #/employees: the staff list. */
export const EmployeesPage = defineComponent(() => {
  const { run, alert } = useAction();
  const editing = shallowRef<{ id?: string; code?: string; form: Omit<Employee, 'id' | 'code'> } | null>(null);
  return () => {
    const db = useDb();
    const canEdit = useCan('hr.manage');
    const canSetRole = useCan('settings.edit');
    const set = (patch: Partial<Omit<Employee, 'id' | 'code'>>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
    const save = () => {
      const e = editing.value;
      if (e && run((d, role) => saveEmployee(d, role, e.form, e.id))) editing.value = null;
    };
    const name = (id?: string) => db.employees.find((x) => x.id === id)?.name;
    const lastDay = (id: string) =>
      db.attendance
        .filter((a) => a.employeeId === id)
        .map((a) => a.date)
        .sort()
        .at(-1) ?? '—';
    const f = editing.value?.form;
    return (
      <Page
        title="Employees"
        subtitle="Staff who log their working day. Field employees record their location at log in and log out."
        actions={canEdit && <><ImportButton kind="employees" /><Button label="New employee" tooltip="Add an employee, also one who joins later" onClick={() => (editing.value = { form: blankEmployee() })} variant="solid" /></>}>
        <DataTable
          downloadName="Employees"
          columns={['Code', 'Name', 'Designation', 'Department', 'Base city', 'Reports to', 'Phone', 'Field', 'Last logged day', 'Status', '']}
          emptyHint="Add the first employee with New employee."
          rows={db.employees.map((e) => ({
            key: e.id,
            cells: [
              <span class="font-medium">{e.code}</span>,
              docLink(`/employees/${e.id}`, e.name),
              findCode(db, 'designations', e.designationCode)?.name ?? (e.designation || '—'),
              findCode(db, 'departments', e.departmentCode)?.name ?? '—',
              e.baseCity || '—',
              name(e.reportsTo) ?? '—',
              e.phone || '—',
              e.isField ? 'Yes' : 'No',
              lastDay(e.id),
              <StatusLabel status={employeeStatus(e)} />,
              canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} onClick={() => (editing.value = { id: e.id, code: e.code, form: { ...PROFILE_BLANKS, ...e } })} variant="ghost" /> : null,
            ],
          }))}
        />
        <EditDialog title={editing.value?.id ? `Edit ${f?.name}` : 'New employee'} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={save} alert={alert()}>
          {f && (
            <>
              <div class="grid gap-4 sm:grid-cols-2">
                <TextField
                  label="Employee code"
                  isDisabled
                  description={editing.value?.id ? 'Assigned automatically; it never changes' : 'Assigned automatically when you save'}
                  value={editing.value?.code ?? nextEmployeeCode(db)}
                  onChange={() => {}}
                />
                <TextField label="Name" isRequired value={f.name} onChange={(v) => set({ name: v })} />
                <SelectField
                  label="Designation"
                  hasClear
                  value={f.designationCode ?? null}
                  onChange={(v) => {
                    const d = activeCodes(db, 'designations').find((x) => x.code === v);
                    set({ designationCode: v ?? undefined, ...(d ? { isField: !!d.isField, departmentCode: String(d.department) } : {}) });
                  }}
                  options={activeCodes(db, 'designations').map((d) => ({
                    value: d.code,
                    label: d.name,
                    description: `${d.code} · ${findCode(db, 'departments', String(d.department))?.name ?? d.department}`,
                  }))}
                />
                <SelectField
                  label="Department"
                  description="Filled in from the designation; change it if needed"
                  hasClear
                  value={f.departmentCode ?? null}
                  onChange={(v) => set({ departmentCode: v ?? undefined })}
                  options={activeCodes(db, 'departments').map((d) => ({ value: d.code, label: d.name, description: d.code }))}
                />
                <SelectField
                  label="ERP role"
                  description={canSetRole ? 'What they may do once signed in. A change counts at once' : 'They need one to sign in. Only the Owner can change it'}
                  isDisabled={!canSetRole}
                  value={f.role}
                  onChange={(v) => set({ role: (v as Role) ?? undefined })}
                  options={ROLES.map((r) => ({ value: r, label: roleLabel(db, r), description: db.roles[r].description }))}
                />
                <TextField label="Phone" description="10 digits. They sign in with it, so nobody else can have it" value={f.phone} onChange={(v) => set({ phone: v })} />
                <TextField
                  label="Base city"
                  labelTooltip={FIELD_HELP['Base city']}
                  isOptional
                  description="Where they work from, e.g. Guntur"
                  value={f.baseCity ?? ''}
                  onChange={(v) => set({ baseCity: v })}
                />
                <SelectField
                  label="Reports to"
                  labelTooltip={FIELD_HELP['Reports to']}
                  hasClear
                  value={f.reportsTo || null}
                  onChange={(v) => set({ reportsTo: v ?? '' })}
                  options={db.employees
                    .filter((x) => x.active && x.id !== editing.value?.id)
                    .map((x) => ({ value: x.id, label: x.name, description: findCode(db, 'designations', x.designationCode)?.name ?? x.designation }))}
                />
              </div>
              <SelectField
                label="Shift"
                labelTooltip={FIELD_HELP['Shift']}
                hasClear
                value={f.shiftCode ?? null}
                onChange={(v) => set({ shiftCode: v ?? undefined })}
                options={activeCodes(db, 'shifts').map((s) => ({ value: s.code, label: s.name, description: `${s.start} to ${s.end}` }))}
              />
              {!f.isField && (
                <SelectField
                  label="Workplace"
                  labelTooltip={FIELD_HELP['Workplace']}
                  hasClear
                  value={f.workplace ?? null}
                  onChange={(v) => set({ workplace: v ?? undefined })}
                  options={activeCodes(db, 'addresses').map((a) => ({ value: a.code, label: a.name, description: a.lat || a.lng ? `Log in within ${a.radiusM} m` : 'No map position set, so log in is not limited' }))}
                />
              )}
              <DateField label="Joined on" value={f.joinedOn ?? ''} onChange={(v) => set({ joinedOn: v })} />
              <div class="grid gap-4 sm:grid-cols-2">
                <TextField label="Emergency contact" isOptional description="Name of a family member or friend" value={f.emergencyName ?? ''} onChange={(v) => set({ emergencyName: v })} />
                <TextField
                  label="Emergency phone"
                  labelTooltip={FIELD_HELP['Emergency phone']}
                  isOptional
                  description="10 digits"
                  value={f.emergencyPhone ?? ''}
                  onChange={(v) => set({ emergencyPhone: v })}
                />
              </div>
              <CheckField label="Field employee" description="Works away from the office, logs location and uses only the phone screen, not the ERP" value={f.isField} onChange={(v) => set({ isField: v })} />
              <CheckField label="Active" description="Inactive employees can't log in. When someone leaves, use Record exit on their page instead. Ticking it again takes them back from today" value={f.active} onChange={(v) => set({ active: v })} />
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});
