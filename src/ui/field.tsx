import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Clock, History, House, ListChecks, UserRound } from 'lucide-react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Banner } from '@astryxdesign/core/Banner';
import { Heading } from '@astryxdesign/core/Heading';
import { Layout, LayoutContent, LayoutFooter, LayoutHeader } from '@astryxdesign/core/Layout';
import { Link } from '@astryxdesign/core/Link';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Button } from '@astryxdesign/core/Button';
import { Grid } from '@astryxdesign/core/Grid';
import { HStack } from '@astryxdesign/core/HStack';
import { Item } from '@astryxdesign/core/Item';
import { List } from '@astryxdesign/core/List';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { addDays, today } from '../domain/core';
import { activeCodes, findCode } from '../domain/codes';
import { cancelVisit, completeVisit, hasFix, hoursText, monthStats, openEntry, proofStamp, saveVisit, timeOf, type VisitInput } from '../domain/services/hr';
import type { GeoFix, Visit } from '../domain/types';
import { Block, DataTable, DateField, Page, StatusLabel, useAction, useCan, useReasonDialog } from './shared';
import { ACTION_HELP } from './help';
import { DayCard, Place, getFix, rows } from './hr';
import { EditDialog } from './masters';
import logo from '../assets/ys-spices-logo.webp';
import logoWhite from '../assets/ys-spices-logo-white.webp';

const TABS = [
  ['home', 'Home', House],
  ['current', 'Current', ListChecks],
  ['upcoming', 'Upcoming', CalendarDays],
  ['history', 'History', History],
  ['logs', 'Logs', Clock],
  ['profile', 'Profile', UserRound],
] as const;
type TabKey = (typeof TABS)[number][0];

const IST = { timeZone: 'Asia/Kolkata' } as const;
const dayName = (date: string) => new Date(`${date}T00:00:00+05:30`).toLocaleDateString('en-IN', { ...IST, weekday: 'short', day: 'numeric', month: 'short' });
const monthName = (month: string) => new Date(`${month}-01T00:00:00+05:30`).toLocaleDateString('en-IN', { ...IST, month: 'long', year: 'numeric' });

/** #/field: the phone screen for field staff. No ERP menus: a dock of six tabs for their day, work, logs and profile. */
export function FieldScreen() {
  const db = useDb();
  const [params, setParams] = useSearchParams();
  const tab: TabKey = TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'home';
  const setTab = (t: string) => setParams(t === 'home' ? {} : { tab: t });
  const [me, setMeState] = useState(() => localStorage.getItem('ys-employee') ?? '');
  const setMe = (id: string) => {
    if (id) localStorage.setItem('ys-employee', id);
    else localStorage.removeItem('ys-employee');
    setMeState(id);
  };
  const fieldStaff = db.employees.filter((e) => e.active && e.isField);
  const emp = fieldStaff.find((e) => e.id === me);

  if (!emp)
    return (
      <Shell title="Field staff">
        <Block title="Who are you?">
          <Selector
            label="I am"
            hasSearch
            value={undefined}
            onChange={(v) => setMe(v ?? '')}
            options={fieldStaff.map((e) => ({ value: e.id, label: e.name, description: `${e.code} · ${findCode(db, 'designations', e.designationCode)?.name ?? e.designation}` }))}
          />
          <Text color="secondary">This phone remembers your choice. Ask your manager if your name is missing.</Text>
        </Block>
      </Shell>
    );

  const dock = (
    <TabList value={tab} onChange={setTab} layout="fill" size="sm">
      {TABS.map(([k, label, Icon]) => (
        <Tab key={k} value={k} label={label} icon={<Icon size={18} aria-hidden />} />
      ))}
    </TabList>
  );
  const designation = findCode(db, 'designations', emp.designationCode)?.name ?? emp.designation;
  return (
    <Shell title={emp.name} subtitle={`${emp.code} · ${designation}`} dock={dock}>
      {tab === 'home' && <HomeTab empId={emp.id} goTo={setTab} />}
      {tab === 'current' && <CurrentTab empId={emp.id} />}
      {tab === 'upcoming' && <UpcomingTab empId={emp.id} />}
      {tab === 'history' && <HistoryTab empId={emp.id} />}
      {tab === 'logs' && <LogsTab empId={emp.id} />}
      {tab === 'profile' && <ProfileTab empId={emp.id} onSwitch={() => setMe('')} />}
    </Shell>
  );
}

/** Phone-width frame without the ERP's sidebar or top bar; the dock sits at the bottom. */
function Shell({ title, subtitle, dock, children }: { title: string; subtitle?: string; dock?: ReactNode; children: ReactNode }) {
  const isDark = localStorage.getItem('ys-mode') === 'dark';
  return (
    <main className="h-dvh bg-ys-body">
      <Layout
        contentWidth={640}
        header={
          <LayoutHeader hasDivider padding={4}>
            <VStack gap={2}>
              <img src={isDark ? logoWhite : logo} alt="YS Spices" width={96} height={37} className="h-auto w-[96px]" />
              <Heading level={1}>{title}</Heading>
              {subtitle && <Text color="secondary">{subtitle}</Text>}
            </VStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={4}>
            <VStack gap={4}>{children}</VStack>
          </LayoutContent>
        }
        footer={dock && <LayoutFooter hasDivider padding={2}>{dock}</LayoutFooter>}
      />
    </main>
  );
}

/** A profile detail: the value sits under its label, so long values never cut the label short. */
function Detail({ label, value }: { label: string; value: ReactNode }) {
  return <Item label={label} description={value || '—'} />;
}

/** A row of label and number. */
function Fact({ label, value }: { label: string; value: ReactNode }) {
  return <Item label={label} endContent={typeof value === 'string' || typeof value === 'number' ? <Text weight="medium">{value || '—'}</Text> : value} />;
}

function useMine(empId: string) {
  const db = useDb();
  const now = today();
  const visits = db.visits.filter((v) => v.employeeId === empId);
  const todays = visits.filter((v) => (v.date === now && v.status !== 'Cancelled') || (v.status === 'Planned' && v.date < now)).sort((a, b) => a.date.localeCompare(b.date));
  return { db, now, visits, todays };
}

function HomeTab({ empId, goTo }: { empId: string; goTo: (t: TabKey) => void }) {
  const { db, now, visits, todays } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  const hour = Number(new Date().toLocaleString('en-IN', { ...IST, hour: 'numeric', hour12: false }));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const next = [...todays.filter((v) => v.status === 'Planned'), ...visits.filter((v) => v.status === 'Planned' && v.date > now).sort((a, b) => a.date.localeCompare(b.date))][0];
  const month = monthStats(db, empId, now.slice(0, 7));
  const party = next && db.parties.find((p) => p.id === next.partyId)?.name;
  return (
    <>
      <Block title={`${greeting}, ${emp.name.split(' ')[0]}`}>
        <Text color="secondary">{dayName(now)}</Text>
        <DayCard emp={emp} />
      </Block>
      <Block title="Next visit" actions={next && <Button label={next.date <= now ? 'Open Current' : 'Open Upcoming'} variant="secondary" size="sm" onClick={() => goTo(next.date <= now ? 'current' : 'upcoming')} />}>
        {next ? (
          <VStack gap={1}>
            <Text weight="medium">{next.purpose}</Text>
            <Text color="secondary">{[next.date === now ? 'Today' : next.date < now ? `Overdue since ${dayName(next.date)}` : dayName(next.date), next.place, party].filter(Boolean).join(' · ')}</Text>
          </VStack>
        ) : (
          <Text color="secondary">Nothing planned. Your manager assigns visits.</Text>
        )}
      </Block>
      <Block title="At a glance">
        <List hasDividers>
          <Fact label="Planned today" value={String(todays.filter((v) => v.status === 'Planned' && v.date === now).length)} />
          <Fact label="Done today" value={String(todays.filter((v) => v.status === 'Done').length)} />
          <Fact label="Overdue" value={String(todays.filter((v) => v.status === 'Planned' && v.date < now).length)} />
          <Fact label={`Days worked in ${monthName(now.slice(0, 7))}`} value={String(month.days)} />
          <Fact label="Hours this month" value={hoursText(month.minutes)} />
          <Fact label="Visits done this month" value={String(month.done)} />
        </List>
      </Block>
    </>
  );
}

function CurrentTab({ empId }: { empId: string }) {
  const { db, todays } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  return (
    <>
      <Block title="Today">
        <DayCard emp={emp} />
      </Block>
      <Block title="Today's work">
        <VisitList visits={todays} isLoggedIn={!!openEntry(db, empId)} empty="Nothing assigned for today." />
      </Block>
    </>
  );
}

function UpcomingTab({ empId }: { empId: string }) {
  const { now, visits } = useMine(empId);
  const coming = visits.filter((v) => v.status === 'Planned' && v.date > now).sort((a, b) => a.date.localeCompare(b.date));
  const dates = [...new Set(coming.map((v) => v.date))];
  if (!dates.length)
    return (
      <Block title="Upcoming">
        <Text color="secondary">Nothing planned yet. Your manager assigns visits.</Text>
      </Block>
    );
  return dates.map((d) => (
    <Block key={d} title={d === addDays(now, 1) ? `Tomorrow · ${dayName(d)}` : dayName(d)}>
      <VisitList visits={coming.filter((v) => v.date === d)} empty="" />
    </Block>
  ));
}

function HistoryTab({ empId }: { empId: string }) {
  const { now, visits } = useMine(empId);
  const [from, setFrom] = useState(addDays(now, -30));
  const [to, setTo] = useState(now);
  const past = visits
    .filter((v) => v.date >= from && v.date <= to && (v.status !== 'Planned' || v.date < now))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  return (
    <Block title="Work history">
      <Grid columns={{ minWidth: 220, max: 2 }} gap={3}>
        <DateField label="From" value={from} onChange={setFrom} />
        <DateField label="To" value={to} onChange={setTo} />
      </Grid>
      <Text color="secondary">
        {past.filter((v) => v.status === 'Done').length} done · {past.filter((v) => v.status === 'Planned').length} missed · {past.filter((v) => v.status === 'Cancelled').length} cancelled
      </Text>
      <VisitList visits={past} empty="No visits in these dates." />
    </Block>
  );
}

function LogsTab({ empId }: { empId: string }) {
  const { db, now } = useMine(empId);
  const [month, setMonth] = useState(now.slice(0, 7));
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${now.slice(0, 7)}-15T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
  const s = monthStats(db, empId, month);
  const emp = db.employees.find((e) => e.id === empId)!;
  return (
    <Block title="Log in and log out">
      <Selector label="Month" value={month} onChange={(v) => setMonth(v ?? month)} options={months.map((m) => ({ value: m, label: monthName(m) }))} />
      <Text weight="medium">
        {s.days} days · {hoursText(s.minutes)}
        {s.notLoggedOut ? ` · ${s.notLoggedOut} not logged out` : ''}
      </Text>
      <DataTable
        columns={['Date', 'Log in', 'Log in location', 'Log out', 'Log out location', 'Hours', 'Note']}
        rows={rows(db.attendance.filter((a) => a.employeeId === empId && a.date.startsWith(month)), () => emp.name, false)}
        empty="No days logged this month"
      />
    </Block>
  );
}

function ProfileTab({ empId, onSwitch }: { empId: string; onSwitch: () => void }) {
  const { db, now } = useMine(empId);
  const emp = db.employees.find((e) => e.id === empId)!;
  const dep = findCode(db, 'departments', emp.departmentCode);
  const boss = db.employees.find((e) => e.id === emp.reportsTo);
  const phone = (p?: string) => (p ? <Link href={`tel:${p}`}>{p}</Link> : <Text color="secondary">—</Text>);
  const s = monthStats(db, empId, now.slice(0, 7));
  return (
    <>
      <Block title="My details">
        <List hasDividers>
          <Detail label="Employee code" value={emp.code} />
          <Detail label="Phone" value={phone(emp.phone)} />
          <Detail label="Designation" value={findCode(db, 'designations', emp.designationCode)?.name ?? emp.designation} />
          <Detail label="Department" value={dep?.name ?? ''} />
          <Detail label="Department head" value={String(dep?.head ?? '')} />
          <Detail label="Base city" value={emp.baseCity ?? ''} />
          <Detail label="Reports to" value={boss ? <VStack gap={0}><Text weight="medium">{boss.name}</Text>{phone(boss.phone)}</VStack> : ''} />
          <Detail label="Joined on" value={emp.joinedOn ? new Date(`${emp.joinedOn}T00:00:00+05:30`).toLocaleDateString('en-IN', { ...IST, day: 'numeric', month: 'short', year: 'numeric' }) : ''} />
          <Detail label="Emergency contact" value={emp.emergencyName ? <VStack gap={0}><Text weight="medium">{emp.emergencyName}</Text>{phone(emp.emergencyPhone)}</VStack> : ''} />
        </List>
        <Text color="secondary">Something wrong? Ask your manager to correct it in Employees.</Text>
      </Block>
      <Block title={monthName(now.slice(0, 7))}>
        <List hasDividers>
          <Fact label="Days worked" value={String(s.days)} />
          <Fact label="Hours" value={hoursText(s.minutes)} />
          <Fact label="Visits done" value={String(s.done)} />
          <Fact label="Visits missed" value={String(s.missed)} />
        </List>
      </Block>
      <Button label="Not you? Switch person" variant="secondary" onClick={onSwitch} />
    </>
  );
}

/** Draws the stamp lines in a dark band across the bottom of the photo, sized to the photo's width. */
function drawStamp(canvas: HTMLCanvasElement, lines: string[]) {
  const g = canvas.getContext('2d')!;
  const size = Math.max(12, Math.round(canvas.width / 36));
  const pad = Math.round(size * 0.6);
  const band = lines.length * size * 1.3 + pad * 2;
  g.fillStyle = 'rgba(0, 0, 0, 0.6)';
  g.fillRect(0, canvas.height - band, canvas.width, band);
  g.fillStyle = 'white';
  g.font = `600 ${size}px sans-serif`;
  g.textBaseline = 'top';
  lines.forEach((line, i) => g.fillText(line, pad, canvas.height - band + pad + i * size * 1.3, canvas.width - pad * 2));
}

/**
 * Live camera for proof photos. The photo is taken from the camera's own picture, so the gallery can't be used,
 * and the time, GPS position and employee are stamped onto it the moment it is taken.
 * Saved as a small JPEG data: URL (longest side 800 px) so it fits in the browser's storage.
 * shortcut: photos live in localStorage (about 5 MB, roughly 60–100 photos); move them to a server or IndexedDB before real use.
 */
function CameraCapture({ photo, who, onPhoto }: { photo: string; who: string; onPhoto: (photo: string, fix?: GeoFix) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [isLive, setIsLive] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locError, setLocError] = useState('');
  useEffect(() => {
    if (photo) return; // the camera is off while a taken photo is shown
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. On a phone the app must be opened over https.');
      return;
    }
    let stream: MediaStream | undefined;
    let isGone = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((s) => {
        if (isGone || !video.current) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        video.current.srcObject = s;
        setError('');
        setIsLive(true);
      })
      .catch((e: DOMException) => setError(e.name === 'NotAllowedError' ? 'The camera was not allowed. Allow the camera for this site and try again.' : 'No camera was found. Use a phone with a camera.'));
    return () => {
      isGone = true;
      stream?.getTracks().forEach((t) => t.stop());
      setIsLive(false);
    };
  }, [photo]);
  const snap = async () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    // Freeze the frame first, so the photo is the moment the button was pressed.
    const at = new Date().toISOString();
    const k = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * k);
    canvas.height = Math.round(v.videoHeight * k);
    canvas.getContext('2d')!.drawImage(v, 0, 0, canvas.width, canvas.height);
    setLocError('');
    setIsLocating(true);
    const fix = await getFix();
    setIsLocating(false);
    if (!hasFix(fix)) {
      setLocError(`${fix.error}. The photo needs your location stamped on it: allow location for this site and take it again.`);
      return;
    }
    drawStamp(canvas, proofStamp(at, fix, who));
    onPhoto(canvas.toDataURL('image/jpeg', 0.7), fix);
  };
  return (
    <VStack gap={2}>
      <Text weight="medium">Photo</Text>
      <Text color="secondary">Take a photo at the place with the camera as proof of work. The time and your location are stamped on it.</Text>
      {photo ? (
        <>
          <img src={photo} alt="Photo to be saved, stamped with time and location" className="max-h-56 w-auto self-start rounded-md" />
          <Button label="Retake" tooltip="Take the photo again" variant="secondary" onClick={() => onPhoto('')} />
        </>
      ) : error ? (
        <Banner status="error" title="Can't open the camera" description={error} />
      ) : (
        <>
          <video ref={video} autoPlay playsInline muted aria-label="Camera view" className="max-h-56 w-full rounded-md object-cover" />
          {locError && <Banner status="error" title="Location not found" description={locError} />}
          <Button
            label={isLocating ? 'Getting your location…' : isLive ? 'Take photo' : 'Opening camera…'}
            tooltip="Take the proof photo now; the time and your location are stamped on it"
            variant="secondary"
            isDisabled={!isLive || isLocating}
            onClick={snap}
          />
        </>
      )}
    </VStack>
  );
}

/** A thumbnail of the proof photo, with a button that opens it full size. */
export function PhotoProof({ photo, title }: { photo: string; title: string }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <VStack gap={1} hAlign="start">
        <img src={photo} alt={`Proof photo for ${title}`} className="h-16 w-auto rounded-md" />
        <Button label="View photo" tooltip="Open the proof photo full size" variant="ghost" size="sm" onClick={() => setIsOpen(true)} />
      </VStack>
      <Dialog isOpen={isOpen} onOpenChange={setIsOpen} width={640}>
        <Layout
          header={<DialogHeader title={`Proof: ${title}`} onOpenChange={setIsOpen} />}
          content={
            <LayoutContent padding={4}>
              <img src={photo} alt={`Proof photo for ${title}`} className="h-auto w-full rounded-md" />
            </LayoutContent>
          }
        />
      </Dialog>
    </>
  );
}

/** Visits with their place, purpose and party; when isLoggedIn is given, planned ones can be marked done. */
function VisitList({ visits, isLoggedIn, empty }: { visits: Visit[]; isLoggedIn?: boolean; empty: string }) {
  const db = useDb();
  const { run, alert } = useAction();
  const [doing, setDoing] = useState<Visit | null>(null);
  const [outcome, setOutcome] = useState('');
  const [photo, setPhoto] = useState('');
  // The location stamped on the photo is the one recorded, so the two always match.
  const [fix, setFix] = useState<GeoFix>({ error: 'No photo yet' });
  const party = (id?: string) => db.parties.find((p) => p.id === id)?.name;
  const employee = (id: string) => db.employees.find((e) => e.id === id);
  const finish = () => {
    if (doing && run((d, r) => completeVisit(d, r, doing.id, fix, outcome, photo))) setDoing(null);
  };
  if (!visits.length) return <Text color="secondary">{empty}</Text>;
  const canMark = isLoggedIn !== undefined;
  return (
    <VStack gap={2}>
      {!doing && alert}
      <List hasDividers>
        {visits.map((v) => (
          <Item
            key={v.id}
            label={v.purpose}
            labelLines={3}
            description={
              <VStack gap={1}>
                <Text color="secondary">{[v.date === today() ? 'Today' : v.date, v.place, party(v.partyId)].filter(Boolean).join(' · ')}</Text>
                {v.status === 'Done' && (
                  <Text color="secondary">
                    Done {v.doneAt ? timeOf(v.doneAt) : ''}
                    {v.outcome ? ` · ${v.outcome}` : ''}
                  </Text>
                )}
                {v.status === 'Done' && <Place fix={v.doneLoc} />}
                {v.status === 'Done' && v.photo && <PhotoProof photo={v.photo} title={v.purpose} />}
                {v.status === 'Cancelled' && v.cancelReason && <Text color="secondary">Cancelled: {v.cancelReason}</Text>}
              </VStack>
            }
            endContent={
              v.status === 'Planned' && canMark ? (
                <Button
                  label={isLoggedIn ? 'Mark done' : 'Log in first'}
                  tooltip={isLoggedIn ? 'Record that this visit is done, with a photo and your location as proof' : 'Log in for the day before marking visits done'}
                  size="sm"
                  isDisabled={!isLoggedIn}
                  onClick={() => {
                    setOutcome('');
                    setPhoto('');
                    setFix({ error: 'No photo yet' });
                    setDoing(v);
                  }}
                />
              ) : (
                <StatusLabel status={v.status === 'Planned' && v.date < today() ? 'Missed' : v.status} />
              )
            }
          />
        ))}
      </List>
      <EditDialog title={`Done: ${doing?.purpose ?? ''}`} isOpen={doing !== null} onClose={() => setDoing(null)} onSave={finish} alert={doing && alert}>
        {doing && (
          <CameraCapture
            photo={photo}
            who={[employee(doing.employeeId)?.name, employee(doing.employeeId)?.code, doing.place].filter(Boolean).join(' · ')}
            onPhoto={(p, f) => {
              setPhoto(p);
              setFix(f ?? { error: 'No photo yet' });
            }}
          />
        )}
        <TextInput label="Outcome" isOptional description="What happened, e.g. bought 40 bags at ₹182/kg" value={outcome} onChange={setOutcome} />
      </EditDialog>
    </VStack>
  );
}

const blankVisit = (): VisitInput => ({ employeeId: '', date: today(), place: '', purpose: '' });

/** #/visits: managers assign field work and see what was done, when and where. */
export function VisitsPage() {
  const db = useDb();
  const canEdit = useCan('hr.manage');
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const [editing, setEditing] = useState<{ id?: string; form: VisitInput } | null>(null);
  const [from, setFrom] = useState(addDays(today(), -7));
  const [to, setTo] = useState(addDays(today(), 7));
  const [who, setWho] = useState('');
  const [status, setStatus] = useState('');
  const set = (patch: Partial<VisitInput>) => setEditing((e) => e && { ...e, form: { ...e.form, ...patch } });
  const save = () => {
    if (editing && run((d, r) => saveVisit(d, r, editing.form, editing.id))) setEditing(null);
  };
  const name = (id: string) => db.employees.find((e) => e.id === id)?.name ?? '—';
  const party = (id?: string) => db.parties.find((p) => p.id === id)?.name ?? '';
  const list = db.visits
    .filter((v) => v.date >= from && v.date <= to && (!who || v.employeeId === who) && (!status || v.status === status))
    .sort((a, b) => a.date.localeCompare(b.date) || name(a.employeeId).localeCompare(name(b.employeeId)));
  const f = editing?.form;
  return (
    <Page
      title="Field visits"
      subtitle="Work assigned to field staff. They see it on their phone screen and mark it done with a photo and their location as proof."
      actions={canEdit && <Button label="Assign visit" tooltip="Give a field employee a place to visit and what to do there" variant="primary" onClick={() => setEditing({ form: blankVisit() })} />}>
      {!editing && alert}
      <Grid columns={{ minWidth: 180, max: 4 }} gap={4}>
        <DateField label="From" value={from} onChange={setFrom} />
        <DateField label="To" value={to} onChange={setTo} />
        <Selector hasClear label="Employee" value={who || null} onChange={(v) => setWho(v ?? '')} options={db.employees.filter((e) => e.isField).map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
        <Selector hasClear label="Status" value={status || null} onChange={(v) => setStatus(v ?? '')} options={['Planned', 'Done', 'Cancelled']} />
      </Grid>
      <DataTable
        columns={['Date', 'Employee', 'Place', 'Supplier / customer', 'Purpose', 'Status', 'Done at', 'Location', 'Photo', 'Outcome', '']}
        empty="No visits in these dates"
        emptyHint={canEdit ? 'Assign one with Assign visit.' : undefined}
        rows={list.map((v) => ({
          key: v.id,
          cells: [
            v.date, name(v.employeeId), v.place, party(v.partyId) || '—', v.purpose,
            v.status === 'Planned' && v.date < today() ? <StatusLabel status="Overdue" /> : <StatusLabel status={v.status} />,
            v.doneAt ? timeOf(v.doneAt) : '—',
            v.status === 'Done' ? <Place fix={v.doneLoc} /> : '—',
            v.photo ? <PhotoProof photo={v.photo} title={v.purpose} /> : '—',
            v.outcome ?? v.cancelReason ?? '',
            canEdit && v.status === 'Planned' ? (
              <HStack gap={1}>
                <Button label="Edit" tooltip={ACTION_HELP['Edit']} variant="ghost" size="sm" onClick={() => setEditing({ id: v.id, form: { employeeId: v.employeeId, date: v.date, place: v.place, partyId: v.partyId, purpose: v.purpose } })} />
                <Button label="Cancel" tooltip="Cancel this visit; a reason is needed" variant="ghost" size="sm" onClick={() => reason.ask(`Cancel visit: ${v.purpose}`, (why) => run((d, r) => cancelVisit(d, r, v.id, why)))} />
              </HStack>
            ) : null,
          ],
        }))}
      />
      <EditDialog title={editing?.id ? 'Edit visit' : 'Assign visit'} isOpen={editing !== null} onClose={() => setEditing(null)} onSave={save} alert={editing && alert}>
        {f && (
          <>
            <Selector label="Employee" value={f.employeeId || undefined} onChange={(v) => set({ employeeId: v ?? '' })} options={db.employees.filter((e) => e.active && e.isField).map((e) => ({ value: e.id, label: e.name, description: findCode(db, 'designations', e.designationCode)?.name ?? e.designation }))} />
            <DateField label="Date" value={f.date} onChange={(v) => set({ date: v })} />
            <Selector
              hasClear
              label="Supplier / customer"
              description="Optional; fills in the place with their city"
              value={f.partyId ?? null}
              onChange={(v) => {
                const p = db.parties.find((x) => x.id === v);
                set({ partyId: v ?? undefined, ...(p && !f.place ? { place: p.city } : {}) });
              }}
              options={db.parties.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name, description: `${p.kind} · ${p.city}` }))}
            />
            <Selector
              hasClear
              label="Known place"
              description="Optional; picks the place from Address codes"
              value={activeCodes(db, 'addresses').find((a) => a.name === f.place)?.code ?? null}
              onChange={(v) => set({ place: activeCodes(db, 'addresses').find((a) => a.code === v)?.name ?? f.place })}
              options={activeCodes(db, 'addresses').map((a) => ({ value: a.code, label: a.name, description: String(a.city) }))}
            />
            <TextInput label="Place" isRequired value={f.place} onChange={(v) => set({ place: v })} />
            <TextInput label="Purpose" isRequired description="What to do there, e.g. inspect Teja lots, collect payment" value={f.purpose} onChange={(v) => set({ purpose: v })} />
          </>
        )}
      </EditDialog>
      {reason.element}
    </Page>
  );
}
