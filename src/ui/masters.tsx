import { useState, type ReactNode } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { HStack } from '@astryxdesign/core/HStack';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { useDb } from '../domain/store';
import { approveParty, rejectParty, saveCompany, saveGrade, saveItem, saveParty, saveSettings, type CompanyContact } from '../domain/services/masters';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import type { Item, Party, QualityParam } from '../domain/types';
import { activeCodes, findCode } from '../domain/codes';
import { Block, DataTable, Facts, Page, StatusLabel, inr, useAction, useCan, useReasonDialog } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

/** Edit form in a dialog with Save / Cancel; the form's error shows inside the dialog. */
export function EditDialog({ title, isOpen, onClose, onSave, alert, children }: { title: string; isOpen: boolean; onClose: () => void; onSave: () => void; alert: ReactNode; children: ReactNode }) {
  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && onClose()} purpose="form" width={520}>
      <Layout
        header={<DialogHeader title={title} onOpenChange={(o) => !o && onClose()} />}
        content={
          <LayoutContent padding={4}>
            <VStack gap={4}>
              {alert}
              <FormLayout>{children}</FormLayout>
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider padding={4}>
            <HStack gap={2} hAlign="end">
              <Button label="Cancel" tooltip={ACTION_HELP['Cancel']} variant="ghost" onClick={onClose} />
              <Button label="Save" tooltip={ACTION_HELP['Save']} variant="primary" onClick={onSave} />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

const blankParty = (kind: Party['kind']): Omit<Party, 'id'> => ({ kind, name: '', gstin: '', state: '', city: '', creditLimit: 0, termsDays: 30, active: true, approval: 'Pending approval' });

export function PartiesPage({ kind }: { kind: Party['kind'] }) {
  const db = useDb();
  const canEdit = useCan('master.edit');
  const canApprove = useCan('party.approve');
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const [editing, setEditing] = useState<{ id?: string; form: Omit<Party, 'id'> } | null>(null);
  const form = editing?.form ?? blankParty(kind);
  const setForm = (patch: Partial<Omit<Party, 'id'>>) => setEditing((e) => e && { ...e, form: { ...e.form, ...patch } });
  const save = () => {
    if (editing && run((d, role) => saveParty(d, role, editing.form, editing.id))) setEditing(null);
  };
  const noun = kind === 'supplier' ? 'supplier' : 'customer';
  return (
    <Page
      title={kind === 'supplier' ? 'Suppliers' : 'Customers'}
      subtitle={`A new or changed ${noun} needs approval before it can be used on orders.`}
      actions={canEdit && <Button label={`New ${noun}`} tooltip={`Add a ${noun}`} variant="primary" onClick={() => setEditing({ form: blankParty(kind) })} />}>
      {alert}
      <DataTable
        columns={['Name', 'GSTIN', 'City', 'State', 'Credit limit', 'Terms', 'Approval', 'Status', '']}
        rows={db.parties.filter((p) => p.kind === kind).map((p) => ({
          key: p.id,
          cells: [
            p.name, p.gstin || '—', p.city, p.state,
            p.creditLimit ? inr(p.creditLimit) : 'Not set',
            findCode(db, 'paymentTerms', p.paymentTerm)?.name ?? `${p.termsDays} days`,
            p.approval === 'Rejected' ? <Tooltip content={p.rejectReason}><StatusLabel status="Rejected" /></Tooltip> : <StatusLabel status={p.approval} />,
            <StatusLabel status={p.active ? 'Active' : 'Inactive'} />,
            <HStack gap={1}>
              {canApprove && p.approval === 'Pending approval' && (
                <>
                  <Button label="Approve" tooltip={`Approve ${p.name} so it can be used on orders`} size="sm" onClick={() => run((d, r) => approveParty(d, r, p.id))} />
                  <Button label="Reject" tooltip={`Turn down ${p.name}; it can't be used until it is edited and approved`} variant="ghost" size="sm" onClick={() => reason.ask(`Reject ${p.name}`, (why) => run((d, r) => rejectParty(d, r, p.id, why)))} />
                </>
              )}
              {canEdit && <Button label="Edit" tooltip={ACTION_HELP['Edit']} variant="ghost" size="sm" onClick={() => setEditing({ id: p.id, form: { ...p } })} />}
            </HStack>,
          ],
        }))}
      />
      <EditDialog title={editing?.id ? `Edit ${form.name}` : `New ${noun}`} isOpen={editing !== null} onClose={() => setEditing(null)} onSave={save} alert={alert}>
        <TextInput label="Name" isRequired value={form.name} onChange={(v) => setForm({ name: v })} />
        <TextInput label="GSTIN" labelTooltip={FIELD_HELP['GSTIN']} isOptional value={form.gstin} onChange={(v) => setForm({ gstin: v.toUpperCase() })} />
        <TextInput label="Contact person" labelTooltip={FIELD_HELP['Contact person']} isOptional value={form.contactName ?? ''} onChange={(v) => setForm({ contactName: v })} />
        <TextInput label="Address" labelTooltip={FIELD_HELP['Address']} isOptional value={form.address ?? ''} onChange={(v) => setForm({ address: v })} />
        <TextInput label="City" value={form.city} onChange={(v) => setForm({ city: v })} />
        <TextInput label="Pincode" labelTooltip={FIELD_HELP['Pincode']} isOptional value={form.pincode ?? ''} onChange={(v) => setForm({ pincode: v })} />
        <TextInput label="Phone" isOptional value={form.phone ?? ''} onChange={(v) => setForm({ phone: v })} />
        <TextInput label="Email" isOptional value={form.email ?? ''} onChange={(v) => setForm({ email: v })} />
        <TextInput label="State" labelTooltip={FIELD_HELP['State']} isRequired description="Same state as the company means CGST + SGST, otherwise IGST" value={form.state} onChange={(v) => setForm({ state: v })} />
        <NumberInput label="Credit limit" labelTooltip={kind === 'supplier' ? FIELD_HELP['Supplier credit limit'] : FIELD_HELP['Credit limit']} isRequired units="₹" min={0} value={form.creditLimit} onChange={(v) => setForm({ creditLimit: v })} />
        <Selector
          label="Payment terms"
          labelTooltip={FIELD_HELP['Payment terms']}
          value={form.paymentTerm ?? null}
          hasClear
          onChange={(v) => setForm({ paymentTerm: v ?? undefined })}
          options={activeCodes(db, 'paymentTerms').map((t) => ({ value: t.code, label: t.name, description: `${t.days} credit days${t.advancePct ? `, ${t.advancePct}% advance` : ''}` }))}
        />
        {!form.paymentTerm && <NumberInput label="Credit days" labelTooltip={FIELD_HELP['Payment terms']} units="days" min={0} isIntegerOnly value={form.termsDays} onChange={(v) => setForm({ termsDays: v })} />}
        <CheckboxInput label="Active" value={form.active} onChange={(v) => setForm({ active: v })} />
        <Text color="secondary">Saving sends this {noun} for approval. It can't be used on orders until it is approved.</Text>
      </EditDialog>
      {reason.element}
    </Page>
  );
}

const paramsToText = (ps: QualityParam[]) => ps.map((p) => `${p.name} | ${p.min ?? ''} | ${p.max ?? ''}`).join('\n');
const textToParams = (t: string): QualityParam[] =>
  t.split('\n').map((line) => line.split('|').map((s) => s.trim())).filter(([name]) => name).map(([name, min, max]) => ({ name, min: min ? Number(min) : undefined, max: max ? Number(max) : undefined }));

const blankItem = (): Omit<Item, 'id'> => ({ sku: '', name: '', hsn: '', gstPct: 5, gstCode: 'GST5', bagSizesKg: [], qualityParams: [], active: true });

export function ItemsPage() {
  const db = useDb();
  const canEdit = useCan('master.edit');
  const itemAction = useAction();
  const gradeAction = useAction();
  const [editing, setEditing] = useState<{ id?: string; form: Omit<Item, 'id'>; bags: string; params: string } | null>(null);
  const [grade, setGrade] = useState<{ itemId: string; code: string; name: string } | null>(null);
  const startEdit = (i?: Item) =>
    setEditing({ id: i?.id, form: i ? { ...i } : blankItem(), bags: i?.bagSizesKg.join(', ') ?? '', params: paramsToText(i?.qualityParams ?? []) });
  const set = (patch: Partial<NonNullable<typeof editing>>) => setEditing((e) => e && { ...e, ...patch });
  const setForm = (patch: Partial<Omit<Item, 'id'>>) => setEditing((e) => e && { ...e, form: { ...e.form, ...patch } });
  const save = () => {
    if (!editing) return;
    const input = { ...editing.form, bagSizesKg: editing.bags.split(',').map((b) => b.trim()).filter(Boolean).map(Number), qualityParams: textToParams(editing.params) };
    if (itemAction.run((d, role) => saveItem(d, role, input, editing.id))) setEditing(null);
  };
  const saveNewGrade = () => {
    if (grade && gradeAction.run((d, role) => saveGrade(d, role, grade))) setGrade(null);
  };
  return (
    <Page
      title="Products"
      subtitle="Items, their grades, GST code and quality parameters. GST rates must be validated by the company's CA."
      actions={canEdit && <><Button label="New grade" tooltip={ACTION_HELP['New grade']} onClick={() => setGrade({ itemId: '', code: '', name: '' })} /><Button label="New item" tooltip={ACTION_HELP['New item']} variant="primary" onClick={() => startEdit()} /></>}>
      <DataTable
        columns={['SKU', 'Item', 'HSN', 'GST', 'Bag sizes', 'Quality parameters', 'Grades', '']}
        rows={db.items.map((i) => ({
          key: i.id,
          cells: [
            i.sku,
            <Text weight="medium">{i.name}{i.active ? '' : ' (inactive)'}</Text>,
            i.hsn, `${i.gstCode ?? ''} ${i.gstPct}%`.trim(),
            i.bagSizesKg.map((b) => `${b} kg`).join(', ') || '—',
            i.qualityParams.map((p) => `${p.name}${p.min !== undefined ? ` ≥${p.min}` : ''}${p.max !== undefined ? ` ≤${p.max}` : ''}`).join('; '),
            db.grades.filter((g) => g.itemId === i.id).map((g) => g.code).join(', '),
            canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} variant="ghost" size="sm" onClick={() => startEdit(i)} /> : null,
          ],
        }))}
      />
      <EditDialog title={editing?.id ? `Edit ${editing.form.name}` : 'New item'} isOpen={editing !== null} onClose={() => setEditing(null)} onSave={save} alert={itemAction.alert}>
        {editing && (
          <>
            <TextInput label="SKU" labelTooltip={FIELD_HELP['SKU']} isRequired value={editing.form.sku} onChange={(v) => setForm({ sku: v })} />
            <TextInput label="Name" isRequired value={editing.form.name} onChange={(v) => setForm({ name: v })} />
            <TextInput label="HSN" labelTooltip={FIELD_HELP['HSN']} value={editing.form.hsn} onChange={(v) => setForm({ hsn: v })} />
            <Selector
              label="GST code"
              labelTooltip={FIELD_HELP['GST']}
              value={editing.form.gstCode ?? null}
              hasClear
              onChange={(v) => setForm({ gstCode: v ?? undefined })}
              options={activeCodes(db, 'gst').map((g) => ({ value: g.code, label: `${g.code} – ${g.rate}%`, description: g.name }))}
            />
            <TextInput label="Bag sizes (kg)" labelTooltip={FIELD_HELP['Bag sizes (kg)']} description="Comma separated, e.g. 25, 50" value={editing.bags} onChange={(v) => set({ bags: v })} />
            <TextArea label="Quality parameters" labelTooltip={FIELD_HELP['Quality parameters']} description={`One per line: name | min | max. Names come from Attribute categories: ${activeCodes(db, 'attributes').filter((a) => a.kind === 'Quality').map((a) => a.name).join(', ')}`} rows={4} value={editing.params} onChange={(v) => set({ params: v })} />
            <CheckboxInput label="Active" value={editing.form.active} onChange={(v) => setForm({ active: v })} />
          </>
        )}
      </EditDialog>
      <EditDialog title="New grade" isOpen={grade !== null} onClose={() => setGrade(null)} onSave={saveNewGrade} alert={gradeAction.alert}>
        {grade && (
          <>
            <Selector label="Item" value={grade.itemId || undefined} onChange={(v) => setGrade({ ...grade, itemId: v ?? '' })} options={db.items.map((i) => ({ value: i.id, label: i.name }))} />
            <TextInput label="Code" labelTooltip={FIELD_HELP['Code']} isRequired value={grade.code} onChange={(v) => setGrade({ ...grade, code: v })} />
            <TextInput label="Name" isRequired value={grade.name} onChange={(v) => setGrade({ ...grade, name: v })} />
          </>
        )}
      </EditDialog>
    </Page>
  );
}

export function SettingsPage() {
  const db = useDb();
  const canEdit = useCan('settings.edit');
  const { run, alert } = useAction();
  const [s, setS] = useState(db.settings);
  const c = db.company;
  const company = useAction();
  const [contact, setContact] = useState<CompanyContact>({ address: c.address, city: c.city, pincode: c.pincode, phone: c.phone, email: c.email, warehouseAddress: c.warehouseAddress });
  const field = (label: string, key: keyof CompanyContact, tip?: string) => (
    <TextInput label={label} labelTooltip={tip} isOptional isDisabled={!canEdit} value={contact[key] ?? ''} onChange={(v) => setContact({ ...contact, [key]: v })} />
  );
  return (
    <Page title="Company & Settings" width={640}>
      {!canEdit && <Text color="secondary">Only the Owner can change these.</Text>}
      <Facts items={[['Company', c.name], ['GSTIN', c.gstin], ['Branch', `${c.branchCode} (${c.state})`], ['Warehouse', c.warehouse], ['Base unit / currency', 'kg / INR']]} />
      <Block title="Company details on documents" actions={canEdit && <Button label="Save details" tooltip="Save the address and contact details printed on purchase orders." onClick={() => company.run((d, role) => saveCompany(d, role, contact))} />}>
        {company.alert}
        <FormLayout>
          {field('Address', 'address', FIELD_HELP['Address'])}
          {field('City', 'city')}
          {field('Pincode', 'pincode', FIELD_HELP['Pincode'])}
          {field('Phone', 'phone')}
          {field('Email', 'email')}
          {field('Godown address', 'warehouseAddress', FIELD_HELP['Godown address'])}
        </FormLayout>
      </Block>
      {/* Each section saves on its own, with its button beside the fields it saves. */}
      <Block title="Approval thresholds and tolerances" actions={canEdit && <Button label="Save thresholds" tooltip={ACTION_HELP['Save settings']} onClick={() => run((d, role) => saveSettings(d, role, s))} />}>
        {alert}
        <FormLayout>
          <NumberInput label="PO approval needed above" labelTooltip={FIELD_HELP['PO approval needed above']} units="₹" min={0} isDisabled={!canEdit} value={s.poApprovalLimit} onChange={(v) => setS({ ...s, poApprovalLimit: v })} />
          <NumberInput label="SO line discount needing approval above" labelTooltip={FIELD_HELP['SO line discount needing approval above']} units="%" min={0} isDisabled={!canEdit} value={s.soDiscountLimitPct} onChange={(v) => setS({ ...s, soDiscountLimitPct: v })} />
          <NumberInput label="Over-receipt tolerance" labelTooltip={FIELD_HELP['Over-receipt tolerance']} units="%" min={0} isDisabled={!canEdit} value={s.overReceiptTolerancePct} onChange={(v) => setS({ ...s, overReceiptTolerancePct: v })} />
        </FormLayout>
      </Block>
    </Page>
  );
}
