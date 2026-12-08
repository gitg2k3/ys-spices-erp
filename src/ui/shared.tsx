import { createContext, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { FormLayout } from '@astryxdesign/core/FormLayout';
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
import type { Db, Item, Notification, Role, Unit } from '../domain/types';
import { transact, useDb } from '../domain/store';
import { ROLE_LABELS, can, type Action } from '../domain/permissions';
import { lineTaxable, toKg, type LineInput } from '../domain/core';
import { ACTION_HELP, COLUMN_HELP, STATUS_HELP } from './help';

export const RoleCtx = createContext<{ role: Role; setRole: (r: Role) => void }>({ role: 'owner', setRole: () => {} });
export const useRole = () => useContext(RoleCtx).role;
export function useCan(action: Action) {
  return can(useRole(), action);
}

export const roleNames = (roles: Role[]) => roles.map((r) => ROLE_LABELS[r]).join(' / ');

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
      const r = transact((d) => {
        const before = d.notifications.length;
        const out = fn(d, role);
        handoffs = d.notifications.slice(before);
        return out;
      });
      handoffs.forEach((n) =>
        showToast({
          body: `Next: ${roleNames(n.toRoles)} (notified). ${n.message}`,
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
  return (
    <Layout
      contentWidth={width}
      header={
        <LayoutHeader hasDivider padding={4}>
          <HStack hAlign="between" vAlign="center" gap={4} wrap="wrap">
            <VStack gap={1}>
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
export function Block({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <VStack gap={2}>
      <HStack hAlign="between" vAlign="center" gap={2}>
        <Heading level={2}>{title}</Heading>
        {actions && <HStack gap={2}>{actions}</HStack>}
      </HStack>
      {children}
    </VStack>
  );
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <MetadataList columns="multi">
      {items.map(([label, value]) => <MetadataListItem key={label} label={label}>{value}</MetadataListItem>)}
    </MetadataList>
  );
}

/** Rows of data; `cells` line up with `columns`. */
export function DataTable({ columns, rows, empty = 'Nothing here yet' }: { columns: string[]; rows: { key: string; cells: ReactNode[] }[]; empty?: string }) {
  return (
    <Table hasHover density="compact">
      <TableHeader>
        <TableRow isHeaderRow>{columns.map((c, i) => (
          <TableHeaderCell key={i}>{COLUMN_HELP[c] ? <Tooltip content={COLUMN_HELP[c]}><Text>{c}</Text></Tooltip> : c}</TableHeaderCell>
        ))}</TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow><TableCell colSpan={columns.length}><EmptyState title={empty} isCompact /></TableCell></TableRow>
        ) : (
          rows.map((r) => <TableRow key={r.key}>{r.cells.map((c, i) => <TableCell key={i}>{c}</TableCell>)}</TableRow>)
        )}
      </TableBody>
    </Table>
  );
}

const STATUS_VARIANT: Record<string, StatusDotVariant> = {
  Draft: 'neutral', Closed: 'neutral',
  Submitted: 'warning', 'Inspection Pending': 'warning', Overdue: 'error',
  Approved: 'accent', Sent: 'accent', Confirmed: 'accent', Inspected: 'accent', 'Partially Received': 'accent', 'Partially Reserved': 'accent', Reserved: 'accent', 'Partially Dispatched': 'accent', 'Partially Paid': 'accent', active: 'accent',
  Received: 'success', Posted: 'success', Dispatched: 'success', Delivered: 'success', Paid: 'success', consumed: 'success',
  Rejected: 'error', Cancelled: 'error', released: 'neutral', Active: 'success', Inactive: 'neutral',
};

export function StatusLabel({ status }: { status: string }) {
  return (
    <Tooltip content={STATUS_HELP[status]} isEnabled={!!STATUS_HELP[status]}>
      <HStack gap={1.5} vAlign="center">
        <StatusDot variant={STATUS_VARIANT[status] ?? 'neutral'} label={status} />
        <Text>{status}</Text>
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
      options={db.parties.filter((p) => p.kind === kind && p.active).map((p) => ({ value: p.id, label: p.name, description: p.state }))}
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
