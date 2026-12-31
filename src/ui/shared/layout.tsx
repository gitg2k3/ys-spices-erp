import { computed, defineComponent, inject, isVNode, provide, shallowRef, type InjectionKey, type VNodeChild } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { Badge, Dialog, Dropdown, PageHeader, Select, TextInput, Tooltip } from 'frappe-ui';
import { useDb } from '../../domain/store';
import { byDate } from '../../domain/core';
import { findCode } from '../../domain/codes';
import { ROLES, can, canView, roleLabel, type Action } from '../../domain/permissions';
import { parentModule } from '../nav';
import { ACTION_HELP, COLUMN_HELP } from '../help';
import { useRole } from './state';
import { Button } from './button';
import { DownloadButton } from './download';
import { isAmount, kg } from './format';
import { NumberField, TextField } from './fields';
import { TopControls } from './topbar';

export const EmptyState = defineComponent((props: { title: string; description?: string }) => () => (
  <div class="flex flex-col items-center gap-1 p-6 text-center">
    <p class="font-medium text-ink-gray-7">{props.title}</p>
    {props.description && <p class="text-ink-gray-6">{props.description}</p>}
  </div>
));

/** Page frame: title row with status, primary actions, notifications and the role menu, pinned above scrolling content. */
export const Page = defineComponent((props: { title: string; subtitle?: VNodeChild; status?: string; actions?: VNodeChild; width?: number }, { slots }) => {
  const route = useRoute();
  return () => {
    // Below a module's own page (a detail, form or report), a breadcrumb leads back to it.
    const parent = parentModule(route.path);
    return (
      <>
        <PageHeader>
          <div class="flex w-full items-start gap-3 py-2">
            <div class="flex min-h-7 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div class="flex min-w-0 items-center gap-2 text-base">
                {parent && (
                  // On a phone the name becomes an arrow, so the document number still fits.
                  <RouterLink to={parent[0]} aria-label={parent[1]} class="flex shrink-0 items-center rounded-3 text-ink-gray-6 hover:text-ink-gray-9">
                    <span class="lucide-arrow-left size-4 sm:hidden" aria-hidden="true" />
                    <span class="hidden sm:inline">{parent[1]}</span>
                  </RouterLink>
                )}
                {parent && <span class="hidden text-ink-gray-4 sm:inline" aria-hidden="true">/</span>}
                <h1 class="min-w-0 text-xl font-semibold text-ink-gray-9 sm:truncate">{props.title}</h1>
                {props.status && <StatusLabel status={props.status} />}
              </div>
              {props.actions && <div class="flex flex-wrap items-center gap-2">{props.actions}</div>}
            </div>
            <TopControls />
          </div>
        </PageHeader>
        <div class="flex flex-col gap-5 p-3 sm:p-5" style={props.width ? { maxWidth: `${props.width}px` } : undefined}>
          {props.subtitle && <p class="text-p-base text-ink-gray-6">{props.subtitle}</p>}
          {slots.default?.()}
        </div>
      </>
    );
  };
});

/** Shows a page only to roles that may view it; others get a short explanation instead. */
export const RequireView = defineComponent((props: { action: Action | Action[] }, { slots }) => () => {
  const actions = [props.action].flat();
  const db = useDb();
  const role = useRole();
  if (canView(db, role, ...actions)) return slots.default?.();
  const keepers = ROLES.filter((r) => r !== 'auditor' && actions.some((a) => can(db, r, a))).map((r) => roleLabel(db, r)).join(', ');
  return (
    <Page title="Not available for your role" actions={<Button label="Go to dashboard" variant="solid" route="/" />}>
      <p>{roleLabel(db, role)} doesn't maintain this data, so the page is hidden. It is kept up to date by {keepers}.</p>
    </Page>
  );
});

// Content inside a Block is already on a card, so tables and facts there don't draw their own.
const InCard: InjectionKey<boolean> = Symbol('in-card');
export const CARD = 'rounded-6 border border-outline-gray-2 bg-surface-base';

/** A titled section on a card, the same card the dashboard uses. */
export const Block = defineComponent((props: { title: string; actions?: VNodeChild }, { slots }) => {
  provide(InCard, true);
  return () => (
    <section class={`${CARD} flex min-w-0 flex-col gap-4 p-4`}>
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-lg font-semibold text-ink-gray-9">{props.title}</h2>
        {props.actions && <div class="flex items-center gap-2">{props.actions}</div>}
      </div>
      {slots.default?.()}
    </section>
  );
});

/** Puts content on a card unless it already sits on one. */
export const OnCard = defineComponent((props: { padding: string }, { slots }) => {
  const isOnCard = inject(InCard, false);
  return () => (isOnCard ? slots.default?.() : <section class={`${CARD} ${props.padding}`}>{slots.default?.()}</section>);
});

export const Facts = defineComponent((props: { items: [string, VNodeChild][] }) => () => (
  <OnCard padding="p-4">
    <dl class={['grid gap-x-6 gap-y-3 sm:grid-cols-2', props.items.length === 4 ? 'xl:grid-cols-4' : 'xl:grid-cols-3']}>
      {props.items.map(([label, value]) => (
        <div key={label} class="flex min-w-0 flex-col gap-1">
          <dt class="text-sm text-ink-gray-5">{label}</dt>
          <dd class="break-words tabular-nums text-ink-gray-9">{value}</dd>
        </div>
      ))}
    </dl>
  </OnCard>
));

// The Status codes master stores semantic colours.
const THEME: Record<string, 'gray' | 'blue' | 'green' | 'amber' | 'red'> = { neutral: 'gray', info: 'blue', success: 'green', warning: 'amber', error: 'red' };

export const StatusLabel = defineComponent((props: { status: string }) => () => {
  // Name, colour and explanation come from the Status codes master; the status itself stays the workflow's code.
  const entry = findCode(useDb(), 'statuses', props.status);
  return (
    <Tooltip text={entry?.description} disabled={!entry?.description}>
      <Badge class="shrink-0" theme={THEME[String(entry?.colour)] ?? 'gray'} label={entry?.name ?? props.status} />
    </Tooltip>
  );
});

/** Values (numbers, dates, names) stay on one line, and the table scrolls sideways instead; only long text wraps. */
const keepWhole = (c: VNodeChild) => typeof c !== 'string' || c.length <= 40;

/** The statuses shown in a cell, and all its text, so a list can be searched and filtered by what is on screen. */
function read(c: VNodeChild, statuses: string[] = []): { text: string; statuses: string[] } {
  if (Array.isArray(c)) return { text: c.map((x) => read(x as VNodeChild, statuses).text).join(' '), statuses };
  if (!isVNode(c)) return { text: typeof c === 'string' || typeof c === 'number' ? String(c) : '', statuses };
  if (c.type === StatusLabel) {
    statuses.push(c.props!.status);
    return { text: c.props!.status, statuses };
  }
  const kids = c.children;
  const inner = kids && typeof kids === 'object' && !Array.isArray(kids) ? (kids.default as undefined | (() => VNodeChild))?.() : (kids as VNodeChild);
  return read(inner, statuses);
}

/**
 * Rows of data; `cells` line up with `columns`. hasSearch adds a search box and, when rows show a status, a status filter.
 * downloadName adds a button that saves the rows on show as a file, without the columns that have no name.
 * dateColumn names a column of plain date text and adds a choice of latest or oldest first; pass the rows in the order they were entered.
 * A plain table rather than frappe-ui's List, whose rows can't size their columns to the content.
 */
export const DataTable = defineComponent((props: { columns: string[]; rows: { key: string; cells: VNodeChild[] }[]; empty?: string; emptyHint?: string; hasSearch?: boolean; downloadName?: string; dateColumn?: string }) => {
  const isOnCard = inject(InCard, false);
  const isLatestFirst = shallowRef(true);
  const query = shallowRef('');
  const status = shallowRef('');
  const list = computed(() => (props.hasSearch ? props.rows.map((row) => ({ row, ...read(row.cells) })) : []));
  return () => {
    const { columns, empty = 'Nothing here yet', emptyHint } = props;
    const statuses = [...new Set(list.value.flatMap((r) => r.statuses))].sort();
    const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
    const isFiltered = props.hasSearch && (words.length > 0 || status.value !== '');
    const found = isFiltered
      ? list.value.filter((r) => (!status.value || r.statuses.includes(status.value)) && words.every((w) => r.text.toLowerCase().includes(w))).map((r) => r.row)
      : props.rows;
    const dateAt = props.dateColumn ? columns.indexOf(props.dateColumn) : -1;
    const rows = dateAt < 0 ? found : byDate(found, (r) => String(r.cells[dateAt]), isLatestFirst.value);
    const canOrder = dateAt >= 0 && props.rows.length > 1;
    // A column of amounts lines up on the right, blanks and dashes aside. Judged on every row, so filtering doesn't move it.
    const isAmounts = columns.map((_, i) => {
      const texts = props.rows.map((r) => read(r.cells[i]).text.trim()).filter((t) => t && t !== '—');
      return texts.length > 0 && texts.every(isAmount);
    });
    // A column still empty in every row (an ageing bucket) lines up with the amounts beside it.
    const isEmpty = columns.map((_, i) => props.rows.every((r) => r.cells[i] === '' || r.cells[i] === '—'));
    for (let i = 1; i < columns.length; i++) if (isEmpty[i] && isAmounts[i - 1]) isAmounts[i] = true;
    for (let i = columns.length - 2; i >= 0; i--) if (isEmpty[i] && isAmounts[i + 1]) isAmounts[i] = true;
    // Wide tables get alternating rows to follow across; narrow ones a line between rows.
    const isWide = columns.length > 5;
    return (
      <>
        {(props.hasSearch || props.downloadName || canOrder) && props.rows.length > 0 && (
          <div class="flex flex-wrap items-center gap-2">
            {props.hasSearch && (
              <div class="w-64 max-w-full">
                <TextInput type="search" aria-label="Search this list" placeholder="Search" modelValue={query.value} onUpdate:modelValue={(v) => (query.value = v)}>
                  {{ prefix: () => <span class="lucide-search size-4 text-ink-gray-5" aria-hidden="true" /> }}
                </TextInput>
              </div>
            )}
            {statuses.length > 1 && (
              <div class="w-44">
                <Select aria-label="Filter by status" options={[{ value: '', label: 'All statuses' }, ...statuses]} modelValue={status.value} onUpdate:modelValue={(v) => (status.value = String(v ?? ''))} />
              </div>
            )}
            {canOrder && (
              <div class="w-44">
                <Select aria-label={`Order by ${props.dateColumn}`} options={[{ value: 'latest', label: 'Latest first' }, { value: 'oldest', label: 'Oldest first' }]} modelValue={isLatestFirst.value ? 'latest' : 'oldest'} onUpdate:modelValue={(v) => (isLatestFirst.value = v !== 'oldest')} />
              </div>
            )}
            {isFiltered && <span class="text-sm text-ink-gray-6" role="status">{rows.length} of {props.rows.length}</span>}
            {props.downloadName && (
              <div class="ml-auto">
                <DownloadButton name={props.downloadName} columns={columns.filter(Boolean)} rows={() => rows.map((r) => r.cells.filter((_, i) => columns[i]).map((c) => read(c).text))} />
              </div>
            )}
          </div>
        )}
        <OnCard padding="overflow-hidden">
          <div class="overflow-x-auto">
            <table class={['w-full text-base text-ink-gray-8', !isOnCard && '[&_:is(td,th):first-child]:pl-4 [&_:is(td,th):last-child]:pr-4']}>
              <thead>
                <tr class="border-b border-outline-gray-2">
                  {columns.map((c, i) => (
                    <th key={i} scope="col" class={['whitespace-nowrap px-2 py-2 text-xs font-semibold text-ink-gray-5', isAmounts[i] ? 'text-right' : 'text-left']}>
                      {COLUMN_HELP[c] ? <Tooltip text={COLUMN_HELP[c]}><span class="cursor-help">{c}</span></Tooltip> : c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody class={isWide ? '[&>tr:nth-child(even)]:bg-surface-gray-1' : 'divide-y divide-outline-gray-1'}>
                {rows.length === 0 ? (
                  <tr><td colspan={columns.length}>{isFiltered ? <EmptyState title="No matches" description="Try other words or another status." /> : <EmptyState title={empty} description={emptyHint} />}</td></tr>
                ) : (
                  rows.map((r) => (
                    <tr key={r.key} class="hover:!bg-surface-gray-3">
                      {r.cells.map((c, i) => <td key={i} class={['px-2 py-2', keepWhole(c) && 'whitespace-nowrap', isAmounts[i] && 'text-right tabular-nums']}>{c}</td>)}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </OnCard>
      </>
    );
  };
});

/** A plain list of rows with dividers. */
export const ItemList = defineComponent((_: {}, { slots }) => () => <ul class="flex flex-col divide-y divide-outline-gray-1">{slots.default?.()}</ul>);

/** One row: label over its description, with optional content on either side; a link or button when it leads somewhere. */
export const ItemRow = defineComponent((props: { label: string; description?: VNodeChild; startContent?: VNodeChild; endContent?: VNodeChild; route?: string; onClick?: () => void }) => () => {
  const body = (
    <>
      {props.startContent}
      <span class="flex min-w-0 flex-1 flex-col gap-1">
        <span class="font-medium text-ink-gray-9">{props.label}</span>
        {props.description && <span class="text-p-sm text-ink-gray-6">{props.description}</span>}
      </span>
      {props.endContent}
    </>
  );
  const row = 'flex w-full items-center gap-3 px-1 py-2.5 text-left';
  return (
    <li>
      {props.route ? (
        <RouterLink to={props.route} class={`${row} rounded-4 hover:bg-surface-gray-1`}>{body}</RouterLink>
      ) : props.onClick ? (
        <button type="button" class={`${row} rounded-4 hover:bg-surface-gray-1`} onClick={props.onClick}>{body}</button>
      ) : (
        <div class={row}>{body}</div>
      )}
    </li>
  );
});

/** Link to a document in a table cell. A function, not a component, so the table's search can read its text. */
export const docLink = (route: string, label: string) => (
  <a class="text-ink-blue-link hover:underline" href={`#${route}`}>
    {label}
  </a>
);

/** What a document can lead to next, as one Create menu; nothing when there is nothing to create. isSecondary when another button is the likelier next step. */
export const CreateMenu = defineComponent((props: { options: { label: string; route?: string; onClick?: () => void }[]; isSecondary?: boolean }) => () =>
  props.options.length ? <Dropdown align="end" options={props.options} button={{ label: 'Create', iconRight: 'lucide-chevron-down', variant: props.isSecondary ? 'subtle' : 'solid' }} /> : null,
);

export type Connection = { label: string; route: string; status?: string };

/** Related documents, grouped by kind, so any document can be followed back and forward. */
export const Connections = defineComponent((props: { groups: [kind: string, docs: Connection[]][] }) => () => {
  const groups = props.groups.filter(([, docs]) => docs.length);
  return (
    <Block title="Connections">
      {groups.length === 0 ? (
        <p class="text-ink-gray-6">No related documents yet.</p>
      ) : (
        <dl class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {groups.map(([kind, docs]) => (
            <div key={kind} class="flex min-w-0 flex-col gap-2">
              <dt class="text-sm text-ink-gray-5">{kind}</dt>
              {docs.map((d) => (
                <dd key={d.route + d.label} class="flex flex-wrap items-center gap-2">
                  <RouterLink to={d.route} class="text-ink-blue-link hover:underline">{d.label}</RouterLink>
                  {d.status && <StatusLabel status={d.status} />}
                </dd>
              ))}
            </div>
          ))}
        </dl>
      )}
    </Block>
  );
});

/** Edit form in a dialog with Save / Cancel; the form's error shows inside the dialog. */
export const EditDialog = defineComponent((props: { title: string; isOpen: boolean; onClose: () => void; onSave: () => void; alert?: VNodeChild }, { slots }) => () => (
  <Dialog open={props.isOpen} onUpdate:open={(o: boolean) => { if (!o) props.onClose(); }} title={props.title} size="lg">
    {{
      default: () => <div class="flex flex-col gap-4">{props.alert}{slots.default?.()}</div>,
      actions: () => (
        <div class="flex justify-end gap-2">
          <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={props.onClose} />
          <Button label="Save" tooltip={ACTION_HELP['Save']} variant="solid" onClick={props.onSave} />
        </div>
      ),
    }}
  </Dialog>
));

/** Asks for a reason (and optionally a quantity) before an override, rejection or cancellation. */
export function useReasonDialog() {
  const req = shallowRef<{ title: string; maxQty?: number; onSubmit: (reason: string, qty: number) => void } | null>(null);
  const reason = shallowRef('');
  const qty = shallowRef(0);
  const ask = (title: string, onSubmit: (reason: string, qty: number) => void, maxQty?: number) => {
    reason.value = '';
    qty.value = maxQty ?? 0;
    req.value = { title, onSubmit, maxQty };
  };
  const close = () => (req.value = null);
  const element = () => (
    <Dialog open={req.value !== null} onUpdate:open={(o: boolean) => { if (!o) close(); }} title={req.value?.title} size="md">
      {{
        default: () => (
          <div class="flex flex-col gap-4">
            {req.value?.maxQty !== undefined && <NumberField label="Quantity (kg)" description={`Up to ${kg(req.value.maxQty)}`} value={qty.value} onChange={(v) => (qty.value = v)} min={0} max={req.value.maxQty} step={0.001} />}
            <TextField label="Reason" isRequired value={reason.value} onChange={(v) => (reason.value = v)} />
          </div>
        ),
        actions: () => (
          <div class="flex justify-end gap-2">
            <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} onClick={close} />
            <Button label="Confirm" tooltip={ACTION_HELP['Confirm']} variant="solid" disabled={!reason.value.trim()} onClick={() => { req.value?.onSubmit(reason.value, qty.value); close(); }} />
          </div>
        ),
      }}
    </Dialog>
  );
  return { ask, element };
}
