import { useState } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { addDays, today } from '../domain/core';
import { hasFix, hoursText, localDate, logIn, logOut, nextEmployeeCode, openEntry, saveEmployee, timeOf, workedMinutes } from '../domain/services/hr';
import { activeCodes, findCode } from '../domain/codes';
import type { Attendance, Employee, GeoFix } from '../domain/types';
import { Block, DataTable, DateField, Page, StatusLabel, useAction, useCan, useRole } from './shared';
import { canView } from '../domain/permissions';
import { EditDialog } from './masters';
import { ACTION_HELP, FIELD_HELP } from './help';

/** Asks the browser for one GPS fix; a refusal or timeout comes back as { error } instead of failing. */
export function getFix(): Promise<GeoFix> {
  if (!('geolocation' in navigator)) return Promise.resolve({ error: 'This browser cannot share location' });
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: Math.round(p.coords.latitude * 1e6) / 1e6, lng: Math.round(p.coords.longitude * 1e6) / 1e6, accuracyM: Math.round(p.coords.accuracy) }),
      (e) => resolve({ error: e.code === e.PERMISSION_DENIED ? 'Location was not shared' : e.code === e.TIMEOUT ? 'Location timed out' : 'Location unavailable' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    ),
  );
}

const POOR_ACCURACY_M = 200;

export function Place({ fix }: { fix?: GeoFix }) {
  if (!fix) return <Text color="secondary">—</Text>;
  if (!hasFix(fix)) return <StatusLabel status="No location" />;
  return (
    <HStack gap={2} vAlign="center">
      <Link href={`https://www.openstreetmap.org/?mlat=${fix.lat}&mlon=${fix.lng}#map=17/${fix.lat}/${fix.lng}`} target="_blank" rel="noreferrer">
        {fix.lat.toFixed(4)}, {fix.lng.toFixed(4)}
      </Link>
      <Text color="secondary">±{fix.accuracyM} m</Text>
      {fix.accuracyM > POOR_ACCURACY_M && <StatusLabel status="Poor accuracy" />}
    </HStack>
  );
}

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
        a.logoutAt ? timeOf(a.logoutAt) : a.date < localDate(now) ? <StatusLabel status="Not logged out" /> : <StatusLabel status="Logged in" />,
        <Place fix={a.logoutLoc} />,
        a.logoutAt ? hoursText(workedMinutes(a)) : '—',
        a.note ?? '',
      ],
    }));
}

/** Today's status and the Log in / Log out button, which records the phone's location. Shared by Attendance and the field screen. */
export function DayCard({ emp, note = '', onPunched }: { emp: Employee; note?: string; onPunched?: () => void }) {
  const db = useDb();
  const { run, alert } = useAction();
  const [busy, setBusy] = useState(false);
  const open = openEntry(db, emp.id);
  const doneToday = !open && db.attendance.filter((a) => a.employeeId === emp.id && a.date === localDate(new Date().toISOString())).at(-1);
  const last = db.attendance.filter((a) => a.employeeId === emp.id).sort((a, b) => b.loginAt.localeCompare(a.loginAt))[0];
  const lastFix = last && (last.logoutLoc ?? last.loginLoc);
  const punch = async () => {
    setBusy(true);
    const fix = await getFix();
    setBusy(false);
    if (run((d, r) => (open ? logOut : logIn)(d, r, emp.id, fix, new Date().toISOString(), note))) onPunched?.();
  };
  return (
    <VStack gap={3}>
      {alert}
      <Text size="lg" weight="medium">
        {open ? `Logged in since ${timeOf(open.loginAt)} · ${hoursText(workedMinutes(open))} so far` : doneToday ? `Done for today · ${hoursText(workedMinutes(doneToday))}` : 'Not logged in yet today'}
      </Text>
      <VStack gap={2} hAlign="start">
        <Button
          label={busy ? 'Getting your location…' : open ? 'Log out' : 'Log in'}
          tooltip={open ? ACTION_HELP['Log out'] : ACTION_HELP['Log in']}
          variant={open ? 'secondary' : 'primary'}
          size="lg"
          isDisabled={busy}
          onClick={punch}
        />
        {lastFix && (
          <HStack gap={2} vAlign="center">
            <Text color="secondary">Last location:</Text>
            <Place fix={lastFix} />
          </HStack>
        )}
      </VStack>
      {lastFix && !hasFix(lastFix) && (
        <Banner status="warning" title="Your location was not recorded" description="Allow location for this site in the browser. On a phone the app must be opened over https." />
      )}
    </VStack>
  );
}

/** #/attendance: log your own day in and out; managers also see the register for everyone. */
export function AttendancePage() {
  const db = useDb();
  const role = useRole();
  const [me, setMeState] = useState(() => localStorage.getItem('ys-employee') ?? '');
  const [note, setNote] = useState('');
  const setMe = (id: string) => {
    localStorage.setItem('ys-employee', id);
    setMeState(id);
  };
  const emp = db.employees.find((e) => e.id === me && e.active);
  const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? '—';

  const isManager = canView(db, role, 'hr.manage');
  const [from, setFrom] = useState(addDays(today(), -7));
  const [to, setTo] = useState(today());
  const [who, setWho] = useState('');
  const register = db.attendance.filter((a) => a.date >= from && a.date <= to && (!who || a.employeeId === who));
  const columns = (withEmployee: boolean) => ['Date', ...(withEmployee ? ['Employee'] : []), 'Log in', 'Log in location', 'Log out', 'Log out location', 'Hours', 'Note'];

  return (
    <Page
      title="Attendance"
      subtitle="Field staff log in when they start work and log out when they finish. The phone's location is recorded at both points."
      actions={<Button label="Open field screen" tooltip="The phone screen for field staff: log in and out, and today's visits" variant="secondary" href="#/field" />}>
      <Block title="My day">
        <Grid columns={{ minWidth: 260, max: 3 }} gap={4}>
          <Selector
            label="I am"
            labelTooltip={FIELD_HELP['I am']}
            hasSearch
            value={emp?.id}
            onChange={(v) => setMe(v ?? '')}
            options={db.employees.filter((e) => e.active).map((e) => ({ value: e.id, label: e.name, description: `${e.code} · ${findCode(db, 'designations', e.designationCode)?.name ?? e.designation}` }))}
          />
          <TextInput label="Note" isOptional description="e.g. at Guntur yard, shop 14" value={note} onChange={setNote} />
        </Grid>
        {emp ? (
          <DayCard emp={emp} note={note} onPunched={() => setNote('')} />
        ) : (
          <Text color="secondary">Pick your name to log in. This device remembers it.</Text>
        )}
      </Block>

      {emp && (
        <Block title="My recent days">
          <DataTable columns={columns(false)} rows={rows(db.attendance.filter((a) => a.employeeId === emp.id).slice(-14), name, false)} empty="No days logged yet" />
        </Block>
      )}

      {isManager && (
        <Block title="Register">
          <Grid columns={{ minWidth: 200, max: 3 }} gap={4}>
            <DateField label="From" value={from} onChange={setFrom} />
            <DateField label="To" value={to} onChange={setTo} />
            <Selector hasClear label="Employee" value={who || null} onChange={(v) => setWho(v ?? '')} options={db.employees.map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
          </Grid>
          <DataTable columns={columns(true)} rows={rows(register, name, true)} empty="Nobody logged in during these dates" />
        </Block>
      )}
    </Page>
  );
}

// Profile fields start blank (not missing), so the sample-data backfill never refills a field someone cleared.
const PROFILE_BLANKS = { joinedOn: '', baseCity: '', reportsTo: '', emergencyName: '', emergencyPhone: '' };
const blankEmployee = (): Omit<Employee, 'id' | 'code'> => ({ name: '', phone: '', designation: '', isField: true, active: true, ...PROFILE_BLANKS });

/** #/employees: the staff list. */
export function EmployeesPage() {
  const db = useDb();
  const canEdit = useCan('hr.manage');
  const { run, alert } = useAction();
  const [editing, setEditing] = useState<{ id?: string; code?: string; form: Omit<Employee, 'id' | 'code'> } | null>(null);
  const set = (patch: Partial<Omit<Employee, 'id' | 'code'>>) => setEditing((e) => e && { ...e, form: { ...e.form, ...patch } });
  const save = () => {
    if (editing && run((d, role) => saveEmployee(d, role, editing.form, editing.id))) setEditing(null);
  };
  const name = (id?: string) => db.employees.find((x) => x.id === id)?.name;
  const lastDay = (id: string) => db.attendance.filter((a) => a.employeeId === id).map((a) => a.date).sort().at(-1) ?? '—';
  const f = editing?.form;
  return (
    <Page title="Employees" subtitle="Staff who log their working day. Field employees record their location at log in and log out." actions={canEdit && <Button label="New employee" tooltip="Add an employee" variant="primary" onClick={() => setEditing({ form: blankEmployee() })} />}>
      <DataTable
        columns={['Code', 'Name', 'Designation', 'Department', 'Base city', 'Reports to', 'Phone', 'Field', 'Last logged day', 'Status', '']}
        emptyHint="Add the first employee with New employee."
        rows={db.employees.map((e) => ({
          key: e.id,
          cells: [
            <Text weight="medium">{e.code}</Text>, e.name, findCode(db, 'designations', e.designationCode)?.name ?? (e.designation || '—'), findCode(db, 'departments', e.departmentCode)?.name ?? '—', e.baseCity || '—', name(e.reportsTo) ?? '—', e.phone || '—', e.isField ? 'Yes' : 'No', lastDay(e.id),
            <StatusLabel status={e.active ? 'Active' : 'Inactive'} />,
            canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} variant="ghost" size="sm" onClick={() => setEditing({ id: e.id, code: e.code, form: { ...PROFILE_BLANKS, ...e } })} /> : null,
          ],
        }))}
      />
      <EditDialog title={editing?.id ? `Edit ${f?.name}` : 'New employee'} isOpen={editing !== null} onClose={() => setEditing(null)} onSave={save} alert={alert}>
        {f && (
          <>
            <TextInput label="Employee code" isDisabled description={editing?.id ? 'Assigned automatically; it never changes' : 'Assigned automatically when you save'} value={editing?.code ?? nextEmployeeCode(db)} onChange={() => {}} />
            <TextInput label="Name" isRequired value={f.name} onChange={(v) => set({ name: v })} />
            <Selector
              label="Designation"
              hasClear
              value={f.designationCode ?? null}
              // Picking a designation also sets whether the employee works in the field.
              onChange={(v) => {
                const d = activeCodes(db, 'designations').find((x) => x.code === v);
                set({ designationCode: v ?? undefined, ...(d ? { isField: !!d.isField, departmentCode: String(d.department) } : {}) });
              }}
              options={activeCodes(db, 'designations').map((d) => ({ value: d.code, label: d.name, description: `${d.code} · ${findCode(db, 'departments', String(d.department))?.name ?? d.department}` }))}
            />
            <Selector
              label="Department"
              description="Filled in from the designation; change it if needed"
              hasClear
              value={f.departmentCode ?? null}
              onChange={(v) => set({ departmentCode: v ?? undefined })}
              options={activeCodes(db, 'departments').map((d) => ({ value: d.code, label: d.name, description: d.code }))}
            />
            <TextInput label="Phone" isOptional description="10 digits" value={f.phone} onChange={(v) => set({ phone: v })} />
            <TextInput label="Base city" labelTooltip={FIELD_HELP['Base city']} isOptional description="Where they work from, e.g. Guntur" value={f.baseCity ?? ''} onChange={(v) => set({ baseCity: v })} />
            <Selector
              label="Reports to"
              labelTooltip={FIELD_HELP['Reports to']}
              hasClear
              value={f.reportsTo || null}
              onChange={(v) => set({ reportsTo: v ?? '' })}
              options={db.employees.filter((x) => x.active && x.id !== editing?.id).map((x) => ({ value: x.id, label: x.name, description: findCode(db, 'designations', x.designationCode)?.name ?? x.designation }))}
            />
            <DateField label="Joined on" value={f.joinedOn ?? ''} onChange={(v) => set({ joinedOn: v })} />
            <TextInput label="Emergency contact" isOptional description="Name of a family member or friend" value={f.emergencyName ?? ''} onChange={(v) => set({ emergencyName: v })} />
            <TextInput label="Emergency phone" labelTooltip={FIELD_HELP['Emergency phone']} isOptional description="10 digits" value={f.emergencyPhone ?? ''} onChange={(v) => set({ emergencyPhone: v })} />
            <CheckboxInput label="Field employee" description="Works away from the office and logs location" value={f.isField} onChange={(v) => set({ isField: v })} />
            <CheckboxInput label="Active" description="Inactive employees can't log in" value={f.active} onChange={(v) => set({ active: v })} />
          </>
        )}
      </EditDialog>
    </Page>
  );
}
