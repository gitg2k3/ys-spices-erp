import { defineComponent, shallowRef, type VNodeChild } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MobileNav, MobileNavItem, MobileShell } from 'frappe-ui';
import { useDb } from '../domain/store';
import { addDays, today } from '../domain/core';
import { activeCodes, findCode } from '../domain/codes';
import { cancelVisit, completeVisit, hoursText, monthStats, openEntry, saveVisit, timeOf, type VisitInput } from '../domain/services/hr';
import { inbox, isUnread, markRead } from '../domain/services/notifications';
import { roleLabel } from '../domain/permissions';
import type { GeoFix, Visit } from '../domain/types';
import { Button, Block, DataTable, DateField, Page, StatusLabel, partyLabel, signIn, useAction, useCan, useMe, useReasonDialog, useRole, SelectField, ItemRow, ItemList, TextField, EditDialog } from './shared';
import { ACTION_HELP } from './help';
import { CameraCapture, PhotoProof } from './camera';
import { DayCard, Place, rows } from './hr';
import { Documents } from './documents';
import { Announcements, MonthField, MyMonth, MyRequests, monthName } from './attendance';
import { Logo, PhoneSignIn } from './signIn';

const TABS = [
  ['home', 'Home', 'lucide-house'],
  ['current', 'Current', 'lucide-list-checks'],
  ['upcoming', 'Upcoming', 'lucide-calendar-days'],
  ['history', 'History', 'lucide-history'],
  ['logs', 'Logs', 'lucide-clock'],
  ['profile', 'Profile', 'lucide-user-round'],
] as const;
type TabKey = (typeof TABS)[number][0];
const VISIT_TABS: TabKey[] = ['current', 'upcoming', 'history'];
/** Office staff have no visits, so they get no visit tabs. */
const tabsFor = (isField: boolean) => TABS.filter(([k]) => isField || !VISIT_TABS.includes(k));

const IST = { timeZone: 'Asia/Kolkata' } as const;
const dayName = (date: string) => new Date(`${date}T00:00:00+05:30`).toLocaleDateString('en-IN', { ...IST, weekday: 'short', day: 'numeric', month: 'short' });

/** #/field: the phone screen for all staff, behind a mobile number sign-in. No ERP menus: a dock of tabs for their day, logs and profile, and visits for field staff. */
export const FieldScreen = defineComponent(() => {
  const route = useRoute();
  const router = useRouter();
  return () => {
    const db = useDb();
    const setTab = (t: TabKey) => void router.push(t === 'home' ? '/field' : `/field/${t}`);
    const emp = useMe();
    if (!emp) return <PhoneSignIn />;
    const designation = findCode(db, 'designations', emp.designationCode)?.name ?? emp.designation;
    const tab: TabKey = tabsFor(emp.isField).find(([k]) => k === route.params.tab)?.[0] ?? 'home';
    return (
      <Shell title={emp.name} subtitle={`${emp.code} · ${designation}`} tab={tab} isField={emp.isField}>
        {tab === 'home' && <HomeTab empId={emp.id} goTo={setTab} />}
        {tab === 'current' && <CurrentTab empId={emp.id} />}
        {tab === 'upcoming' && <UpcomingTab empId={emp.id} />}
        {tab === 'history' && <HistoryTab empId={emp.id} />}
        {tab === 'logs' && <LogsTab empId={emp.id} />}
        {tab === 'profile' && <ProfileTab empId={emp.id} onSignOut={() => signIn('')} />}
      </Shell>
    );
  };
});

/** Phone frame without the ERP's menu; a dock of tabs sits at the bottom. */
const Shell = defineComponent((props: { title: string; subtitle?: string; tab?: TabKey; isField?: boolean }, { slots }) => () => (
  <MobileShell>
    {{
      default: () => (
        <div class="mx-auto flex max-w-2xl flex-col gap-4 p-4">
          <div class="flex flex-col gap-2">
            <Logo />
            <h1 class="text-2xl font-semibold text-ink-gray-9">{props.title}</h1>
            {props.subtitle && <span class="text-ink-gray-6">{props.subtitle}</span>}
          </div>
          {slots.default?.()}
        </div>
      ),
      nav: () =>
        props.tab && (
          <MobileNav>
            {tabsFor(!!props.isField).map(([k, label, icon]) => (
              <MobileNavItem key={k} label={label} icon={icon} route={k === 'home' ? '/field' : `/field/${k}`} active={k === props.tab} />
            ))}
          </MobileNav>
        ),
    }}
  </MobileShell>
));

/** A profile detail: the value sits under its label, so long values never cut the label short. */
const Detail = defineComponent((props: { label: string; value: VNodeChild }) => () => {
  const { label, value } = props;
  return <ItemRow label={label} description={value || '—'} />;
});

/** A row of label and number. */
const Fact = defineComponent((props: { label: string; value: VNodeChild }) => () => {
  const { label, value } = props;
  return <ItemRow label={label} endContent={typeof value === 'string' || typeof value === 'number' ? <span class="font-medium">{value || '—'}</span> : value} />;
});

function useMine(empId: string) {
  const db = useDb();
  const now = today();
  const visits = db.visits.filter((v) => v.employeeId === empId);
  const todays = visits.filter((v) => (v.date === now && v.status !== 'Cancelled') || (v.status === 'Planned' && v.date < now)).sort((a, b) => a.date.localeCompare(b.date));
  return { db, now, visits, todays };
}

/** Unread messages to this person, e.g. a decision on their leave. Role hand-offs stay in the ERP, where they are acted on. */
const Messages = defineComponent((props: { empId: string; onOpen: () => void }) => {
  const { run, alert } = useAction();
  return () => {
    const role = useRole();
    const mine = inbox(useDb(), role, props.empId).filter((n) => n.toEmployeeId && isUnread(n, role));
    if (!mine.length) return null;
    return (
      <Block title="Messages">
        {alert()}
        <ItemList>
          {mine.map((n) => (
            <ItemRow
              key={n.id}
              label={n.message}
              description="Tap to see your leave"
              onClick={() => {
                run((d, r) => markRead(d, r, [n.id]));
                props.onOpen();
              }}
            />
          ))}
        </ItemList>
      </Block>
    );
  };
});

const HomeTab = defineComponent((props: { empId: string; goTo: (t: TabKey) => void }) => () => {
  const { empId, goTo } = props;
  const { db, now, visits, todays } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  const hour = Number(new Date().toLocaleString('en-IN', { ...IST, hour: 'numeric', hour12: false }));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const next = [...todays.filter((v) => v.status === 'Planned'), ...visits.filter((v) => v.status === 'Planned' && v.date > now).sort((a, b) => a.date.localeCompare(b.date))][0];
  const month = monthStats(db, empId, now.slice(0, 7));
  const party = next && db.parties.find((p) => p.id === next.partyId)?.name;
  return (
    <>
      <Messages empId={empId} onOpen={() => goTo('logs')} />
      <Announcements />
      <Block title={`${greeting}, ${emp.name.split(' ')[0]}`}>
        <span class="text-ink-gray-6">{dayName(now)}</span>
        <DayCard emp={emp} />
      </Block>
      {emp.isField && (
        <Block title="Next visit" actions={next && <Button label={next.date <= now ? 'Open Current' : 'Open Upcoming'} onClick={() => goTo(next.date <= now ? 'current' : 'upcoming')} />}>
          {next ? (
            <div class="flex flex-col gap-1">
              <span class="font-medium">{next.purpose}</span>
              <span class="text-ink-gray-6">
                {[next.date === now ? 'Today' : next.date < now ? `Overdue since ${dayName(next.date)}` : dayName(next.date), next.place, party].filter(Boolean).join(' · ')}
              </span>
            </div>
          ) : (
            <span class="text-ink-gray-6">Nothing planned. Your manager assigns visits.</span>
          )}
        </Block>
      )}
      <Block title="At a glance">
        <ItemList>
          {emp.isField && (
            <>
              <Fact label="Planned today" value={String(todays.filter((v) => v.status === 'Planned' && v.date === now).length)} />
              <Fact label="Done today" value={String(todays.filter((v) => v.status === 'Done').length)} />
              <Fact label="Overdue" value={String(todays.filter((v) => v.status === 'Planned' && v.date < now).length)} />
            </>
          )}
          <Fact label={`Days worked in ${monthName(now.slice(0, 7))}`} value={String(month.days)} />
          <Fact label="Hours this month" value={hoursText(month.minutes)} />
          {emp.isField && <Fact label="Visits done this month" value={String(month.done)} />}
        </ItemList>
      </Block>
    </>
  );
});

const CurrentTab = defineComponent((props: { empId: string }) => () => {
  const { empId } = props;
  const { db, todays } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  return (
    <>
      <Block title="Today">
        <DayCard emp={emp} />
      </Block>
      <Block title="Today's work">
        <VisitList visits={todays} canMark isLoggedIn={!!openEntry(db, empId)} empty="Nothing assigned for today." />
      </Block>
    </>
  );
});

const UpcomingTab = defineComponent((props: { empId: string }) => () => {
  const { empId } = props;
  const { now, visits } = useMine(empId);
  const coming = visits.filter((v) => v.status === 'Planned' && v.date > now).sort((a, b) => a.date.localeCompare(b.date));
  const dates = [...new Set(coming.map((v) => v.date))];
  if (!dates.length)
    return (
      <Block title="Upcoming">
        <span class="text-ink-gray-6">Nothing planned yet. Your manager assigns visits.</span>
      </Block>
    );
  return dates.map((d) => (
    <Block key={d} title={d === addDays(now, 1) ? `Tomorrow · ${dayName(d)}` : dayName(d)}>
      <VisitList visits={coming.filter((v) => v.date === d)} empty="" />
    </Block>
  ));
});

const HistoryTab = defineComponent((props: { empId: string }) => {
  const { now } = useMine(props.empId);
  const from = shallowRef(addDays(now, -30));
  const to = shallowRef(now);
  return () => {
    const { empId } = props;
    const { now, visits } = useMine(empId);
    const past = visits
      .filter((v) => v.date >= from.value && v.date <= to.value && (v.status !== 'Planned' || v.date < now))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
    return (
      <Block title="Work history">
        <div class="grid gap-3 sm:grid-cols-2">
          <DateField label="From" value={from.value} onChange={(v) => (from.value = v)} />
          <DateField label="To" value={to.value} onChange={(v) => (to.value = v)} />
        </div>
        <span class="text-ink-gray-6">
          {past.filter((v) => v.status === 'Done').length} done · {past.filter((v) => v.status === 'Planned').length} missed · {past.filter((v) => v.status === 'Cancelled').length} cancelled
        </span>
        <VisitList visits={past} empty="No visits in these dates." />
      </Block>
    );
  };
});

const LogsTab = defineComponent((props: { empId: string }) => {
  const { now } = useMine(props.empId);
  const month = shallowRef(now.slice(0, 7));
  return () => {
    const { empId } = props;
    const { db } = useMine(empId);
    const s = monthStats(db, empId, month.value);
    const emp = db.employees.find((e) => e.id === empId)!;
    return (
      <>
      <MyMonth emp={emp} />
      <MyRequests emp={emp} />
      <Block title="Log in and log out">
        <MonthField value={month.value} onChange={(v) => (month.value = v)} />
        <span class="font-medium">
          {s.days} days · {hoursText(s.minutes)}
          {s.notLoggedOut ? ` · ${s.notLoggedOut} not logged out` : ''}
        </span>
        <DataTable
          columns={['Date', 'Log in', 'Log in location', 'Log out', 'Log out location', 'Hours', 'Note']}
          rows={rows(
            db.attendance.filter((a) => a.employeeId === empId && a.date.startsWith(month.value)),
            () => emp.name,
            false,
          )}
          empty="No days logged this month"
        />
      </Block>
      </>
    );
  };
});

const ProfileTab = defineComponent((props: { empId: string; onSignOut: () => void }) => () => {
  const { empId, onSignOut } = props;
  const { db, now } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  const dep = findCode(db, 'departments', emp.departmentCode);
  const boss = db.employees.find((e) => e.id === emp.reportsTo);
  const phone = (p?: string) =>
    p ? (
      <a class="text-ink-blue-link hover:underline" href={`tel:${p}`}>
        {p}
      </a>
    ) : (
      <span class="text-ink-gray-6">—</span>
    );
  const s = monthStats(db, empId, now.slice(0, 7));
  return (
    <>
      <Block title="My details">
        <ItemList>
          <Detail label="Employee code" value={emp.code} />
          <Detail label="Phone" value={phone(emp.phone)} />
          <Detail label="Designation" value={findCode(db, 'designations', emp.designationCode)?.name ?? emp.designation} />
          <Detail label="ERP role" value={emp.role && roleLabel(db, emp.role)} />
          <Detail label="Department" value={dep?.name ?? ''} />
          <Detail label="Department head" value={String(dep?.head ?? '')} />
          <Detail label="Base city" value={emp.baseCity ?? ''} />
          <Detail
            label="Reports to"
            value={
              boss ? (
                <div class="flex flex-col gap-0">
                  <span class="font-medium">{boss.name}</span>
                  {phone(boss.phone)}
                </div>
              ) : (
                ''
              )
            }
          />
          <Detail label="Joined on" value={emp.joinedOn ? new Date(`${emp.joinedOn}T00:00:00+05:30`).toLocaleDateString('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric' }) : ''} />
          <Detail
            label="Emergency contact"
            value={
              emp.emergencyName ? (
                <div class="flex flex-col gap-0">
                  <span class="font-medium">{emp.emergencyName}</span>
                  {phone(emp.emergencyPhone)}
                </div>
              ) : (
                ''
              )
            }
          />
        </ItemList>
        <span class="text-ink-gray-6">Something wrong? Ask your manager to correct it in Employees.</span>
      </Block>
      <Block title={monthName(now.slice(0, 7))}>
        <ItemList>
          <Fact label="Days worked" value={String(s.days)} />
          <Fact label="Hours" value={hoursText(s.minutes)} />
          {emp.isField && <Fact label="Visits done" value={String(s.done)} />}
          {emp.isField && <Fact label="Visits missed" value={String(s.missed)} />}
        </ItemList>
      </Block>
      <Documents emp={emp} isOwn />
      {!emp.isField && <Button label="Open the ERP" tooltip="Purchase, sales, stock and the other pages your role may use" route="/" />}
      <Button label="Sign out" tooltip="Leave this phone. It does not log you out for the day" onClick={onSignOut} />
    </>
  );
});

/** Visits with their place, purpose and party; with canMark, planned ones can be marked done. */
const VisitList = defineComponent((props: { visits: Visit[]; canMark?: boolean; isLoggedIn?: boolean; empty: string }) => {
  const { run, alert } = useAction();
  const doing = shallowRef<Visit | null>(null);
  const outcome = shallowRef('');
  const photo = shallowRef('');
  const fix = shallowRef<GeoFix>({ error: 'No photo yet' });
  return () => {
    const { visits, canMark, isLoggedIn, empty } = props;
    const db = useDb();
    const party = (id?: string) => db.parties.find((p) => p.id === id)?.name;
    const employee = (id: string) => db.employees.find((e) => e.id === id);
    const finish = () => {
      const v = doing.value;
      if (v && run((d, r, me) => completeVisit(d, r, me, v.id, fix.value, outcome.value, photo.value))) doing.value = null;
    };
    if (!visits.length) return <span class="text-ink-gray-6">{empty}</span>;
    return (
      <div class="flex flex-col gap-2">
        {!doing.value && alert()}
        <ItemList>
          {visits.map((v) => (
            <ItemRow
              key={v.id}
              label={v.purpose}
              description={
                <div class="flex flex-col gap-1">
                  <span class="text-ink-gray-6">{[v.date === today() ? 'Today' : v.date, v.place, party(v.partyId)].filter(Boolean).join(' · ')}</span>
                  {v.status === 'Done' && (
                    <span class="text-ink-gray-6">
                      Done {v.doneAt ? timeOf(v.doneAt) : ''}
                      {v.outcome ? ` · ${v.outcome}` : ''}
                    </span>
                  )}
                  {v.status === 'Done' && <Place fix={v.doneLoc} />}
                  {v.status === 'Done' && v.photo && <PhotoProof photo={v.photo} title={v.purpose} />}
                  {v.status === 'Cancelled' && v.cancelReason && <span class="text-ink-gray-6">Cancelled: {v.cancelReason}</span>}
                </div>
              }
              endContent={
                v.status === 'Planned' && canMark ? (
                  <Button
                    label={isLoggedIn ? 'Mark done' : 'Log in first'}
                    tooltip={isLoggedIn ? 'Record that this visit is done, with a photo and your location as proof' : 'Log in for the day before marking visits done'}
                    disabled={!isLoggedIn}
                    onClick={() => {
                      outcome.value = '';
                      photo.value = '';
                      fix.value = { error: 'No photo yet' };
                      doing.value = v;
                    }}
                  />
                ) : (
                  <StatusLabel status={v.status === 'Planned' && v.date < today() ? 'Missed' : v.status} />
                )
              }
            />
          ))}
        </ItemList>
        <EditDialog title={`Done: ${doing.value?.purpose ?? ''}`} isOpen={doing.value !== null} onClose={() => (doing.value = null)} onSave={finish} alert={doing.value && alert()}>
          {doing.value && (
            <CameraCapture
              photo={photo.value}
              who={[employee(doing.value.employeeId)?.name, employee(doing.value.employeeId)?.code, doing.value.place].filter(Boolean).join(' · ')}
              onPhoto={(p, f) => {
                photo.value = p;
                fix.value = f ?? { error: 'No photo yet' };
              }}
            />
          )}
          <TextField label="Outcome" isOptional description="What happened, e.g. bought 40 bags at ₹182/kg" value={outcome.value} onChange={(v) => (outcome.value = v)} />
        </EditDialog>
      </div>
    );
  };
});

const blankVisit = (): VisitInput => ({ employeeId: '', date: today(), place: '', purpose: '' });

/** #/visits: managers assign field work and see what was done, when and where. */
export const VisitsPage = defineComponent(() => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const editing = shallowRef<{ id?: string; form: VisitInput } | null>(null);
  const from = shallowRef(addDays(today(), -7));
  const to = shallowRef(addDays(today(), 7));
  const who = shallowRef('');
  const status = shallowRef('');
  return () => {
    const db = useDb();
    const canEdit = useCan('hr.manage');
    const set = (patch: Partial<VisitInput>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
    const save = () => {
      const e = editing.value;
      if (e && run((d, r) => saveVisit(d, r, e.form, e.id))) editing.value = null;
    };
    const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? '—';
    const party = (id?: string) => db.parties.find((p) => p.id === id)?.name ?? '';
    const list = db.visits
      .filter((v) => v.date >= from.value && v.date <= to.value && (!who.value || v.employeeId === who.value) && (!status.value || v.status === status.value))
      .sort((a, b) => a.date.localeCompare(b.date) || name(a.employeeId).localeCompare(name(b.employeeId)));
    const f = editing.value?.form;
    return (
      <Page
        title="Field visits"
        subtitle="Work assigned to field staff. They see it on their phone screen and mark it done with a photo and their location as proof."
        actions={
          <>
            <Button label="Open phone screen" tooltip="The phone screen where staff sign in, log in and out, and see their visits" route="/field" />
            <Button label="Routes & travel" tooltip="Where each person went, and the km" route="/visits/travel" />
            {canEdit && <Button label="Assign visit" tooltip="Give a field employee a place to visit and what to do there" onClick={() => (editing.value = { form: blankVisit() })} variant="solid" />}
          </>
        }>
        {!editing.value && alert()}
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <DateField label="From" value={from.value} onChange={(v) => (from.value = v)} />
          <DateField label="To" value={to.value} onChange={(v) => (to.value = v)} />
          <SelectField
            hasClear
            label="Employee"
            value={who.value || null}
            onChange={(v) => (who.value = v ?? '')}
            options={db.employees.filter((e) => e.isField).map((e) => ({ value: e.id, label: e.name, description: e.code }))}
          />
          <SelectField hasClear label="Status" value={status.value || null} onChange={(v) => (status.value = v ?? '')} options={['Planned', 'Done', 'Cancelled']} />
        </div>
        <DataTable
          columns={['Date', 'Employee', 'Place', 'Supplier / customer', 'Purpose', 'Status', 'Done at', 'Location', 'Photo', 'Outcome', '']}
          empty="No visits in these dates"
          emptyHint={canEdit ? 'Assign one with Assign visit.' : undefined}
          rows={list.map((v) => ({
            key: v.id,
            cells: [
              v.date,
              name(v.employeeId),
              v.place,
              party(v.partyId) || '—',
              v.purpose,
              v.status === 'Planned' && v.date < today() ? <StatusLabel status="Overdue" /> : <StatusLabel status={v.status} />,
              v.doneAt ? timeOf(v.doneAt) : '—',
              v.status === 'Done' ? <Place fix={v.doneLoc} /> : '—',
              v.photo ? <PhotoProof photo={v.photo} title={v.purpose} /> : '—',
              v.outcome ?? v.cancelReason ?? '',
              canEdit && v.status === 'Planned' ? (
                <div class="flex gap-1 items-center">
                  <Button
                    label="Edit"
                    tooltip={ACTION_HELP['Edit']}
                    onClick={() => (editing.value = { id: v.id, form: { employeeId: v.employeeId, date: v.date, place: v.place, partyId: v.partyId, purpose: v.purpose } })}
                    variant="ghost"
                  />
                  <Button
                    label="Cancel"
                    tooltip="Cancel this visit; a reason is needed"
                    onClick={() => reason.ask(`Cancel visit: ${v.purpose}`, (why) => run((d, r) => cancelVisit(d, r, v.id, why)))}
                    theme="red"
                    variant="ghost"
                  />
                </div>
              ) : null,
            ],
          }))}
        />
        <EditDialog title={editing.value?.id ? 'Edit visit' : 'Assign visit'} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={save} alert={editing.value && alert()}>
          {f && (
            <>
              <div class="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Employee"
                  value={f.employeeId || undefined}
                  onChange={(v) => set({ employeeId: v ?? '' })}
                  options={db.employees
                    .filter((e) => e.active && e.isField)
                    .map((e) => ({ value: e.id, label: e.name, description: findCode(db, 'designations', e.designationCode)?.name ?? e.designation }))}
                />
                <DateField label="Date" value={f.date} onChange={(v) => set({ date: v })} />
              </div>
              <SelectField
                hasClear
                label="Supplier / customer"
                description="Optional; fills in the place with their city"
                value={f.partyId ?? null}
                onChange={(v) => {
                  const p = db.parties.find((x) => x.id === v);
                  set({ partyId: v ?? undefined, ...(p && !f.place ? { place: p.city } : {}) });
                }}
                options={db.parties.filter((p) => p.active).map((p) => ({ value: p.id, label: partyLabel(p), description: `${p.kind} · ${p.city}` }))}
              />
              <SelectField
                hasClear
                label="Known place"
                description="Optional; picks the place from Address codes"
                value={activeCodes(db, 'addresses').find((a) => a.name === f.place)?.code ?? null}
                onChange={(v) => set({ place: activeCodes(db, 'addresses').find((a) => a.code === v)?.name ?? f.place })}
                options={activeCodes(db, 'addresses').map((a) => ({ value: a.code, label: a.name, description: String(a.city) }))}
              />
              <TextField label="Place" isRequired value={f.place} onChange={(v) => set({ place: v })} />
              <TextField label="Purpose" isRequired description="What to do there, e.g. inspect Teja lots, collect payment" value={f.purpose} onChange={(v) => set({ purpose: v })} />
            </>
          )}
        </EditDialog>
        {reason.element()}
      </Page>
    );
  };
});
