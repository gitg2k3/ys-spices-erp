import { defineComponent, shallowRef } from 'vue';
import { Dialog } from 'frappe-ui';
import { useDb } from '../domain/store';
import { addDays, today } from '../domain/core';
import { dateRange } from '../domain/services/attendance';
import { hoursText, timeOf } from '../domain/services/hr';
import { dayRoute, type Stop } from '../domain/services/travel';
import { Button, DataTable, DateField, Page, SelectField } from './shared';

const mapUrl = (stops: Stop[]) => `https://www.google.com/maps/dir/${stops.map((s) => `${s.lat},${s.lng}`).join('/')}`;

/** #/visits/travel: where each field employee's phone was during a day. */
export const TravelPage = defineComponent(() => {
  const from = shallowRef(addDays(today(), -7));
  const to = shallowRef(today());
  const who = shallowRef('');
  const open = shallowRef<{ employeeId: string; date: string } | null>(null);
  return () => {
    const db = useDb();
    const staff = db.employees.filter((e) => e.isField && (!who.value || e.id === who.value));
    const dates = from.value && to.value ? dateRange(from.value, to.value).slice(-92).reverse() : [];
    const list = dates.flatMap((date) => staff.map((emp) => ({ date, emp, ...dayRoute(db, emp.id, date) }))).filter((r) => r.stops.length);
    const o = open.value;
    const stops = o ? dayRoute(db, o.employeeId, o.date).stops : [];
    return (
      <Page title="Routes & travel" subtitle="Places the phone reported at log in, at each visit and at log out. Straight lines are shorter than roads.">
        <div class="grid gap-4 sm:grid-cols-3 xl:grid-cols-4">
          <DateField label="From" value={from.value} onChange={(v) => (from.value = v)} />
          <DateField label="To" value={to.value} onChange={(v) => (to.value = v)} />
          <SelectField hasClear label="Employee" value={who.value || null} onChange={(v) => (who.value = v ?? '')} options={db.employees.filter((e) => e.isField).map((e) => ({ value: e.id, label: e.name, description: e.code }))} />
        </div>
        <DataTable
          downloadName="Routes and travel"
          columns={['Date', 'Employee', 'First', 'Last', 'Stops', 'Straight-line km', '']}
          empty="No travel in these dates"
          rows={list.map((r) => ({
            key: `${r.emp.id}-${r.date}`,
            cells: [
              r.date, r.emp.name, timeOf(r.stops[0].at), timeOf(r.stops.at(-1)!.at), String(r.stops.length), r.km.toFixed(2),
              <Button label="View route" tooltip="See the stops of this day" onClick={() => (open.value = { employeeId: r.emp.id, date: r.date })} variant="ghost" />,
            ],
          }))}
        />
        <Dialog title={o ? `${db.employees.find((e) => e.id === o.employeeId)?.name}, ${o.date}` : ''} open={o !== null} onUpdate:open={(isOpen: boolean) => { if (!isOpen) open.value = null; }} size="lg">
          {o && (
            <div class="flex flex-col gap-4">
              <DataTable columns={['Time', 'Stop', 'Km', 'After']} rows={stops.map((s) => ({ key: s.at + s.label, cells: [timeOf(s.at), s.label, s.km.toFixed(2), s.minutes ? hoursText(s.minutes) : '—'] }))} />
              {stops.length > 1 && <a class="w-fit text-ink-blue-link hover:underline" href={mapUrl(stops)} target="_blank" rel="noreferrer">Open the route in Google Maps for road km</a>}
            </div>
          )}
        </Dialog>
      </Page>
    );
  };
});
