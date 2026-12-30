import { createContext, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Banner } from '@astryxdesign/core/Banner';
import { BreadcrumbItem, Breadcrumbs } from '@astryxdesign/core/Breadcrumbs';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter, LayoutHeader } from '@astryxdesign/core/Layout';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { StatusDot, type StatusDotVariant } from '@astryxdesign/core/StatusDot';
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { useToast } from '@astryxdesign/core/Toast';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { CURRENCIES, PACKAGE_TYPES, type Db, type Item, type Notification, type Role, type TradeTerms, type Unit } from '../domain/types';
import { transact, useDb } from '../domain/store';
import { ROLES, can, canView, roleLabel, type Action } from '../domain/permissions';
import { activeCodes, findCode } from '../domain/codes';
import { lineTaxable, toKg, type LineInput } from '../domain/core';
import { parentModule } from './nav';
import { ACTION_HELP, COLUMN_HELP, FIELD_HELP } from './help';

export const RoleCtx = createContext<{ role: Role; setRole: (r: Role) => void }>({ role: 'owner', setRole: () => {} });
export const useRole = () => useContext(RoleCtx).role;
export function useCan(action: Action) {
  return can(useDb(), useRole(), action);
}

/** Role names as set in the Roles & permissions master. */
export function useRoleLabel() {
  const db = useDb();
  return (r: Role) => roleLabel(db, r);
}

/** Shows a page only to roles that may view it; others get a short explanation instead. */
export function RequireView({ action, children }: { action: Action | Action[]; children: ReactNode }) {
  const actions = [action].flat();
  const db = useDb();
  const role = useRole();
  if (canView(db, role, ...actions)) return children;
  const keepers = ROLES.filter((r) => r !== 'auditor' && actions.some((a) => can(db, r, a))).map((r) => roleLabel(db, r)).join(', ');
  return (
    <Page title="Not available for your role" actions={<Button label="Go to dashboard" variant="primary" href="#/" />}>
      <Text>{roleLabel(db, role)} doesn't maintain this data, so the page is hidden. It is kept up to date by {keepers}.</Text>
    </Page>
  );
}

export const roleNames = (db: Db, roles: Role[]) => roles.map((r) => roleLabel(db, r)).join(' / ');

/**
 * Runs a service in a transaction as the current role; a thrown error is kept for display and nothing is saved.
 * Hand-offs the action created are shown as a toast saying who is next.
 */
export function useAction() {
  const role = useRole();
  const showToast = useToast();
  const [error, setError] = useState('');
  function run<T>(fn: (db: Db, role: Role) => T): T | undefined {
    try {
      let handoffs: Notification[] = [];
      let names = (_: Role[]) => '';
      const r = transact((d) => {
        const before = d.notifications.length;
        const out = fn(d, role);
        handoffs = d.notifications.slice(before);
        names = (roles) => roleNames(d, roles);
        return out;
      });
      handoffs.forEach((n) =>
        showToast({
          body: `Next: ${names(n.toRoles)} (notified). ${n.message}`,
          endContent: <Button label="Open" variant="ghost" size="sm" href={`#${n.link}`} />,
          autoHideDuration: 8000,
          uniqueID: n.id,
        }),
      );
      setError('');
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }
  const alert = error ? <Banner status="error" title={error} isDismissable onDismiss={() => setError('')} /> : null;
  return { run, alert };
}

export const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "CFR (C&F) Hyderabad" */
export const incotermText = (s: TradeTerms) => [s.incoterm === 'CFR' ? 'CFR (C&F)' : s.incoterm, s.fob].filter(Boolean).join(' ');
/** "Bag 90 × 60 × 15 cm, 50 kg each" */
export const packingText = ({ type, lengthCm, widthCm, heightCm, kgPerPackage }: TradeTerms['packing']) =>
  `${type}${lengthCm || widthCm || heightCm ? ` ${lengthCm} × ${widthCm} × ${heightCm} cm` : ''}${kgPerPackage ? `, ${kgPerPackage} kg each` : ''}`;
export const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 }) + ' kg';

export function usePartyName() {
  const db = useDb();
  return (id: string) => db.parties.find((p) => p.id === id)?.name ?? '?';
}

export function useItemGrade() {
  const db = useDb();
  return (itemId: string, gradeId: string) =>
    `${db.items.find((i) => i.id === itemId)?.name ?? '?'} / ${db.grades.find((g) => g.id === gradeId)?.code ?? '?'}`;
}

/** Page frame: title row with status and primary actions pinned above scrolling content. */
export function Page({ title, subtitle, status, actions, width, children }: { title: string; subtitle?: ReactNode; status?: string; actions?: ReactNode; width?: number; children: ReactNode }) {
  // Below a module's own page (a detail, form or report), a breadcrumb leads back to it.
  const parent = parentModule(useLocation().pathname);
  return (
    <Layout
      contentWidth={width}
      header={
        <LayoutHeader hasDivider padding={4}>
          <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
            <VStack gap={1}>
              {parent && (
                <Breadcrumbs variant="supporting">
                  <BreadcrumbItem href={`#${parent[0]}`}>{parent[1]}</BreadcrumbItem>
                  <BreadcrumbItem>{title}</BreadcrumbItem>
                </Breadcrumbs>
              )}
              <Heading level={1}>{title}</Heading>
              {(status || subtitle) && (
                <HStack gap={3} vAlign="center">
                  {status && <StatusLabel status={status} />}
                  {subtitle && <Text color="secondary">{subtitle}</Text>}
                </HStack>
              )}
            </VStack>
            {actions && <HStack gap={2} wrap="wrap">{actions}</HStack>}
          </HStack>
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={4}>
          <VStack gap={6}>{children}</VStack>
        </LayoutContent>
      }
    />
  );
}

/** A titled block of page content. */
// Content inside a Block is already on a card, so tables and facts there don't draw their own.
const InCard = createContext(false);
const CARD = 'rounded-ys border border-ys-border bg-ys-surface shadow-ys';

/** A titled section on a card, the same card the dashboard uses. */
export function Block({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${CARD} flex flex-col gap-4 p-6`}>
      <HStack hAlign="between" vAlign="center" gap={2}>
        <Heading level={2}>{title}</Heading>
        {actions && <HStack gap={2}>{actions}</HStack>}
      </HStack>
      <InCard.Provider value={true}>{children}</InCard.Provider>
    </section>
  );
}

/** Puts content on a card unless it already sits on one. */
export function OnCard({ children, padding }: { children: ReactNode; padding: string }) {
  return useContext(InCard) ? children : <section className={`${CARD} ${padding}`}>{children}</section>;
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <OnCard padding="p-6">
      <MetadataList columns="multi">
        {items.map(([label, value]) => <MetadataListItem key={label} label={label}>{value}</MetadataListItem>)}
      </MetadataList>
    </OnCard>
  );
}

/** Values (numbers, dates, names) stay on one line, and the table scrolls sideways instead; only long text wraps. */
const keepWhole = (c: ReactNode) => typeof c !== 'string' || c.length <= 40;

/** Rows of data; `cells` line up with `columns`. */
export function DataTable({ columns, rows, empty = 'Nothing here yet', emptyHint }: { columns: string[]; rows: { key: string; cells: ReactNode[] }[]; empty?: string; emptyHint?: string }) {
  return (
    <OnCard padding="overflow-hidden p-2">
    <Table hasHover density="compact">
      <TableHeader>
        <TableRow isHeaderRow>{columns.map((c, i) => (
          <TableHeaderCell key={i}>{COLUMN_HELP[c] ? <Tooltip content={COLUMN_HELP[c]}><Text>{c}</Text></Tooltip> : c}</TableHeaderCell>
        ))}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow><TableCell colSpan={columns.length}><EmptyState title={empty} description={emptyHint} isCompact /></TableCell></TableRow>
        ) : (
          rows.map((r) => <TableRow key={r.key}>{r.cells.map((c, i) => <TableCell key={i}>{keepWhole(c) ? <span className="whitespace-nowrap">{c}</span> : c}</TableCell>)}</TableRow>)
        )}
      </TableBody>
    </Table>
    </OnCard>
  );
}

// The Status codes master stores semantic colours; info is drawn with the theme's blue accent dot.
const DOT: Record<string, StatusDotVariant> = { neutral: 'neutral', info: 'accent', success: 'success', warning: 'warning', error: 'error' };

export function StatusLabel({ status }: { status: string }) {
  // Name, colour and explanation come from the Status codes master; the status itself stays the workflow's code.
  const entry = findCode(useDb(), 'statuses', status);
  return (
    <Tooltip content={entry?.description} isEnabled={!!entry?.description}>
      <HStack gap={1.5} vAlign="center">
        <StatusDot variant={DOT[String(entry?.colour)] ?? 'neutral'} label={entry?.name ?? status} />
        <Text>{entry?.name ?? status}</Text>
      </HStack>
    </Tooltip>
  );
}

type IsoDate = NonNullable<ComponentProps<typeof DateInput>['value']>;

/** DateInput over the plain 'YYYY-MM-DD' strings the domain stores. */
export function DateField({ label, labelTooltip, value, onChange }: { label: string; labelTooltip?: string; value: string; onChange: (v: string) => void }) {
  return <DateInput label={label} labelTooltip={labelTooltip} value={value as IsoDate} onChange={(v) => onChange(v ?? '')} />;
}

export function PartySelect({ kind, value, onChange }: { kind: 'supplier' | 'customer'; value: string; onChange: (id: string) => void }) {
  const db = useDb();
  return (
    <Selector
      label={kind === 'supplier' ? 'Supplier' : 'Customer'}
      hasSearch
      value={value || undefined}
      onChange={(v) => onChange(v ?? '')}
      options={db.parties.filter((p) => p.kind === kind && p.active && p.approval === 'Approved').map((p) => ({ value: p.id, label: p.name, description: p.state }))}
    />
  );
}

/** Asks for a reason (and optionally a quantity) before an override, rejection or cancellation. */
export function useReasonDialog() {
  const [req, setReq] = useState<{ title: string; maxQty?: number; onSubmit: (reason: string, qty: number) => void } | null>(null);
  const [reason, setReason] = useState('');
  const [qty, setQty] = useState(0);
  const ask = (title: string, onSubmit: (reason: string, qty: number) => void, maxQty?: number) => {
    setReason('');
    setQty(maxQty ?? 0);
    setReq({ title, onSubmit, maxQty });
  };
  const close = () => setReq(null);
  const element = (
    <Dialog isOpen={req !== null} onOpenChange={(o) => !o && close()} purpose="form" width={440}>
      <Layout
        header={<DialogHeader title={req?.title ?? ''} onOpenChange={(o) => !o && close()} />}
        content={
          <LayoutContent padding={4}>
            <FormLayout>
              {req?.maxQty !== undefined && <NumberInput label="Quantity (kg)" description={`Up to ${kg(req.maxQty)}`} value={qty} onChange={setQty} min={0} max={req.maxQty} step={0.001} />}
              <TextInput label="Reason" value={reason} onChange={setReason} isRequired hasAutoFocus />
            </FormLayout>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider padding={4}>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={close} />
              <Button label="Confirm" tooltip={ACTION_HELP['Confirm']} variant="primary" isDisabled={!reason.trim()} onClick={() => { req?.onSubmit(reason, qty); close(); }} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
  return { ask, element };
}

export const blankLine = (): LineInput => ({ itemId: '', gradeId: '', qty: 0, unit: 'kg', rate: 0, discountPct: 0 });

function previewKg(item: Item | undefined, l: LineInput) {
  try {
    return item ? toKg(l.qty, l.unit, item, l.bagKg) : 0;
  } catch {
    return 0;
  }
}

const UNITS: Unit[] = ['kg', 'quintal', 'tonne', 'bag'];

/** PO/SO line entry: item, grade, qty in kg/quintal/tonne/bag, ₹/kg rate, discount. */
export function LineEditor({ lines, onChange }: { lines: LineInput[]; onChange: (l: LineInput[]) => void }) {
  const db = useDb();
  const set = (i: number, patch: Partial<LineInput>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <VStack gap={2}>
      <DataTable
        columns={['Item', 'Grade', 'Qty', 'Unit', 'Bag size', '= kg', 'Rate ₹/kg', 'Disc %', 'Taxable', '']}
        empty="No lines yet"
        rows={lines.map((l, i) => {
          const item = db.items.find((it) => it.id === l.itemId);
          const baseKg = previewKg(item, l);
          return {
            key: String(i),
            cells: [
              <Selector label="Item" isLabelHidden size="sm" width={180} value={l.itemId || undefined} onChange={(v) => set(i, { itemId: v ?? '', gradeId: '', bagKg: undefined })} options={db.items.filter((it) => it.active).map((it) => ({ value: it.id, label: it.name }))} />,
              <Selector label="Grade" isLabelHidden size="sm" width={150} value={l.gradeId || undefined} onChange={(v) => set(i, { gradeId: v ?? '' })} options={db.grades.filter((g) => g.itemId === l.itemId).map((g) => ({ value: g.id, label: g.code, description: g.name }))} />,
              <NumberInput label="Quantity" isLabelHidden size="sm" width={100} value={l.qty} min={0} step={0.001} onChange={(v) => set(i, { qty: v })} />,
              <Selector label="Unit" isLabelHidden size="sm" width={110} value={l.unit} onChange={(v) => set(i, { unit: (v ?? 'kg') as Unit, bagKg: v === 'bag' ? item?.bagSizesKg[0] : undefined })} options={UNITS} />,
              l.unit === 'bag' ? (
                <Selector label="Bag size" isLabelHidden size="sm" width={100} value={l.bagKg ? String(l.bagKg) : undefined} onChange={(v) => set(i, { bagKg: Number(v) })} options={(item?.bagSizesKg ?? []).map((b) => ({ value: String(b), label: `${b} kg` }))} />
              ) : (
                <Text color="secondary">—</Text>
              ),
              <Text hasTabularNumbers>{kg(baseKg)}</Text>,
              <NumberInput label="Rate" isLabelHidden size="sm" width={110} value={l.rate} min={0} step={0.01} onChange={(v) => set(i, { rate: v })} />,
              <NumberInput label="Discount" isLabelHidden size="sm" width={80} value={l.discountPct} min={0} max={99} step={0.5} onChange={(v) => set(i, { discountPct: v })} />,
              <Text hasTabularNumbers>{inr(lineTaxable(baseKg, l.rate, l.discountPct))}</Text>,
              <Button label="Remove" tooltip={ACTION_HELP['Remove']} variant="ghost" size="sm" onClick={() => onChange(lines.filter((_, j) => j !== i))} />,
            ],
          };
        })}
      />
      <HStack>
        <Button label="Add line" tooltip={ACTION_HELP['Add line']} size="sm"onClick={() => onChange([...lines, blankLine()])} />
      </HStack>
    </VStack>
  );
}

/** The trade and shipment terms of an order (PO or SO): dates, payment, route, transport, insurance, marks and packing. */
/** Options from a master, keeping the current value even if it isn't (or is no longer) in the list. */
const withCurrent = (names: string[], current: string) => [...new Set(current ? [...names, current] : names)];

export function TradeTermsFields<T extends TradeTerms>({ value, onChange, dates }: { value: T; onChange: (v: T) => void; dates: ReactNode }) {
  const db = useDb();
  const set = (patch: Partial<TradeTerms>) => onChange({ ...value, ...patch });
  const places = activeCodes(db, 'addresses').map((a) => a.name);
  const terms = activeCodes(db, 'terms');
  const pack = (patch: Partial<TradeTerms['packing']>) => set({ packing: { ...value.packing, ...patch } });
  return (
    <>
      <Block title="Dates & payment">
        <Grid columns={{ minWidth: 200, max: 5 }} gap={4}>
          {dates}
          <DateField label="Shipment date" labelTooltip={FIELD_HELP['Shipment date']} value={value.shipmentDate} onChange={(v) => set({ shipmentDate: v })} />
          <Selector label="Payment currency" labelTooltip={FIELD_HELP['Payment currency']} value={value.currency} onChange={(v) => set({ currency: (v ?? 'INR') as TradeTerms['currency'] })} options={[...CURRENCIES]} />
          <Selector hasClear label="Payment terms" labelTooltip={FIELD_HELP['Order payment terms']} value={value.terms || null} onChange={(v) => set({ terms: v ?? '' })} options={withCurrent(activeCodes(db, 'paymentTerms').map((t) => t.name), value.terms)} />
        </Grid>
      </Block>
      <Block title="Shipment">
        <Grid columns={{ minWidth: 200, max: 4 }} gap={4}>
          <Selector hasClear label="Ship from" labelTooltip={FIELD_HELP['Ship from']} value={value.shipFrom || null} onChange={(v) => set({ shipFrom: v ?? '' })} options={withCurrent(places, value.shipFrom)} />
          <Selector hasClear label="Ship to" labelTooltip={FIELD_HELP['Ship to']} value={value.shipTo || null} onChange={(v) => set({ shipTo: v ?? '' })} options={withCurrent(places, value.shipTo)} />
          <TextInput label="Transport method" labelTooltip={FIELD_HELP['Ship via']} isOptional value={value.shipVia} onChange={(v) => set({ shipVia: v })} />
          <Selector label="Insurance borne by" labelTooltip={FIELD_HELP['Insurance borne by']} value={value.insuranceBy} onChange={(v) => set({ insuranceBy: (v ?? 'Seller') as TradeTerms['insuranceBy'] })} options={['Buyer', 'Seller']} />
          <Selector
            label="Transport terms"
            labelTooltip={FIELD_HELP['Transport terms']}
            value={value.incoterm}
            // Picking a term also sets who usually insures under it.
            onChange={(v) => {
              const t = terms.find((x) => x.code === v);
              set({ incoterm: v ?? 'DAP', ...(t ? { insuranceBy: t.insuranceBy as TradeTerms['insuranceBy'] } : {}) });
            }}
            options={[...terms.map((t) => ({ value: t.code, label: `${t.code} – ${t.name}`, description: t.description })), ...(terms.some((t) => t.code === value.incoterm) ? [] : [{ value: value.incoterm, label: value.incoterm, description: '' }])]}
          />
          <TextInput label="Named place" labelTooltip={FIELD_HELP['F.O.B.']} isOptional value={value.fob} onChange={(v) => set({ fob: v })} />
          <TextInput label="Shipping marks" labelTooltip={FIELD_HELP['Shipping marks']} isOptional value={value.shippingMarks} onChange={(v) => set({ shippingMarks: v })} />
        </Grid>
        <Grid columns={{ minWidth: 160, max: 5 }} gap={4}>
          <Selector label="Package" labelTooltip={FIELD_HELP['Package']} value={value.packing.type} onChange={(v) => pack({ type: (v ?? 'Bag') as TradeTerms['packing']['type'] })} options={[...PACKAGE_TYPES]} />
          <NumberInput label="Length" units="cm" min={0} value={value.packing.lengthCm} onChange={(v) => pack({ lengthCm: v })} />
          <NumberInput label="Width" units="cm" min={0} value={value.packing.widthCm} onChange={(v) => pack({ widthCm: v })} />
          <NumberInput label="Height" units="cm" min={0} value={value.packing.heightCm} onChange={(v) => pack({ heightCm: v })} />
          <NumberInput label="Weight per package" units="kg" min={0} step={0.001} value={value.packing.kgPerPackage} onChange={(v) => pack({ kgPerPackage: v })} />
        </Grid>
      </Block>
    </>
  );
}

/** The terms as label/value rows for a detail page's Facts. */
export const termsFacts = (t: TradeTerms): [string, string][] => [
  ['Shipment date', t.shipmentDate || '—'],
  ['Payment', `${t.currency} · ${t.terms || '—'}`],
  ['Ship from → to', `${t.shipFrom || '—'} → ${t.shipTo || '—'}`],
  ['Transport', [t.shipVia, incotermText(t)].filter(Boolean).join(' · ') || '—'],
  ['Insurance', `Borne by ${t.insuranceBy.toLowerCase()}`],
  ['Packing', packingText(t.packing)],
  ['Shipping marks', t.shippingMarks || '—'],
];
