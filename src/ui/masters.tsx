import { defineComponent, shallowRef } from 'vue';
import { Tooltip } from 'frappe-ui';
import { useDb } from '../domain/store';
import { approveParty, nextPartyCode, rejectParty, saveCompany, saveGrade, saveItem, saveParty, saveSettings, type CompanyContact } from '../domain/services/masters';

import type { Item, Party, QualityParam } from '../domain/types';
import { activeCodes, findCode } from '../domain/codes';
import { Button, Block, DataTable, Facts, Page, StatusLabel, inr, useAction, useCan, useReasonDialog, TextField, NumberField, SelectField, CheckField, TextAreaField , EditDialog } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

type PartyForm = Omit<Party, 'id' | 'code'>;
const blankParty = (kind: Party['kind']): PartyForm => ({ kind, name: '', gstin: '', state: '', city: '', creditLimit: 0, termsDays: 30, active: true, approval: 'Pending approval' });

export const PartiesPage = defineComponent((props: { kind: Party['kind'] }) => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const editing = shallowRef<{ id?: string; form: PartyForm } | null>(null);
  return () => {
    const { kind } = props;
    const db = useDb();
    const canEdit = useCan('master.edit');
    const canApprove = useCan('party.approve');
    const form = editing.value?.form ?? blankParty(kind);
    const setForm = (patch: Partial<PartyForm>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
    const save = () => {
      const e = editing.value;
      if (!e || !run((d, role) => saveParty(d, role, e.form, e.id))) return;
      editing.value = null;
    };
    const noun = kind === 'supplier' ? 'supplier' : 'customer';
    return (
      <Page
        title={kind === 'supplier' ? 'Suppliers' : 'Customers'}
        subtitle={`A new or changed ${noun} needs approval before it can be used on orders.`}
        actions={canEdit && <Button label={`New ${noun}`} tooltip={`Add a ${noun}`} onClick={() => (editing.value = { form: blankParty(kind) })} variant="solid" />}>
        {alert()}
        <DataTable
          hasSearch
          columns={['Code', 'Name', 'GSTIN', 'City', 'State', 'Credit limit', 'Terms', 'Approval', 'Status', '']}
          rows={db.parties
            .filter((p) => p.kind === kind)
            .map((p) => ({
              key: p.id,
              cells: [
                <span class="font-medium">{p.code}</span>,
                p.name,
                p.gstin || '—',
                p.city,
                p.state,
                p.creditLimit ? inr(p.creditLimit) : 'Not set',
                findCode(db, 'paymentTerms', p.paymentTerm)?.name ?? `${p.termsDays} days`,
                p.approval === 'Rejected' ? (
                  <Tooltip text={p.rejectReason}>
                    <StatusLabel status="Rejected" />
                  </Tooltip>
                ) : (
                  <StatusLabel status={p.approval} />
                ),
                <StatusLabel status={p.active ? 'Active' : 'Inactive'} />,
                <div class="flex gap-1 items-center">
                  <Button label="Ledger" tooltip={ACTION_HELP['Ledger']} route={`/reports/ledger/${p.id}`} variant="ghost" />
                  {canApprove && p.approval === 'Pending approval' && (
                    <>
                      <Button label="Approve" tooltip={`Approve ${p.name} so it can be used on orders`} onClick={() => run((d, r) => approveParty(d, r, p.id))} />
                      <Button
                        label="Reject"
                        tooltip={`Turn down ${p.name}; it can't be used until it is edited and approved`}
                        onClick={() => reason.ask(`Reject ${p.name}`, (why) => run((d, r) => rejectParty(d, r, p.id, why)))}
                        theme="red"
                        variant="ghost"
                      />
                    </>
                  )}
                  {canEdit && <Button label="Edit" tooltip={ACTION_HELP['Edit']} onClick={() => (editing.value = { id: p.id, form: { ...p } })} variant="ghost" />}
                </div>,
              ],
            }))}
        />
        <EditDialog title={editing.value?.id ? `Edit ${form.name}` : `New ${noun}`} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={save} alert={alert()}>
          <span class="text-ink-gray-6">Code: {db.parties.find((p) => p.id === editing.value?.id)?.code ?? `${nextPartyCode(db, kind)}, given automatically`}</span>
          <TextField label="Name" isRequired value={form.name} onChange={(v) => setForm({ name: v })} />
          <div class="grid gap-4 sm:grid-cols-2">
            <TextField label="GSTIN" labelTooltip={FIELD_HELP['GSTIN']} isOptional value={form.gstin} onChange={(v) => setForm({ gstin: v.toUpperCase() })} />
            <TextField label="Contact person" labelTooltip={FIELD_HELP['Contact person']} isOptional value={form.contactName ?? ''} onChange={(v) => setForm({ contactName: v })} />
          </div>
          <TextField label="Address" labelTooltip={FIELD_HELP['Address']} isOptional value={form.address ?? ''} onChange={(v) => setForm({ address: v })} />
          <div class="grid gap-4 sm:grid-cols-2">
            <TextField label="City" value={form.city} onChange={(v) => setForm({ city: v })} />
            <TextField label="Pincode" labelTooltip={FIELD_HELP['Pincode']} isOptional value={form.pincode ?? ''} onChange={(v) => setForm({ pincode: v })} />
            <TextField label="Phone" isOptional value={form.phone ?? ''} onChange={(v) => setForm({ phone: v })} />
            <TextField label="Email" isOptional value={form.email ?? ''} onChange={(v) => setForm({ email: v })} />
          </div>
          <TextField
            label="State"
            labelTooltip={FIELD_HELP['State']}
            isRequired
            description="Same state as the company means CGST + SGST, otherwise IGST"
            value={form.state}
            onChange={(v) => setForm({ state: v })}
          />
          <NumberField
            label="Credit limit"
            labelTooltip={kind === 'supplier' ? FIELD_HELP['Supplier credit limit'] : FIELD_HELP['Credit limit']}
            isRequired
            units="₹"
            min={0}
            value={form.creditLimit}
            onChange={(v) => setForm({ creditLimit: v })}
          />
          <SelectField
            label="Payment terms"
            labelTooltip={FIELD_HELP['Payment terms']}
            value={form.paymentTerm ?? null}
            hasClear
            onChange={(v) => setForm({ paymentTerm: v ?? undefined })}
            options={activeCodes(db, 'paymentTerms').map((t) => ({ value: t.code, label: t.name, description: `${t.days} credit days${t.advancePct ? `, ${t.advancePct}% advance` : ''}` }))}
          />
          {!form.paymentTerm && (
            <NumberField label="Credit days" labelTooltip={FIELD_HELP['Payment terms']} units="days" min={0} isIntegerOnly value={form.termsDays} onChange={(v) => setForm({ termsDays: v })} />
          )}
          <CheckField label="Active" value={form.active} onChange={(v) => setForm({ active: v })} />
          <span class="text-p-base text-ink-gray-6">Saving sends this {noun} for approval. It can't be used on orders until it is approved.</span>
        </EditDialog>
        {reason.element()}
      </Page>
    );
  };
});

const paramsToText = (ps: QualityParam[]) => ps.map((p) => `${p.name} | ${p.min ?? ''} | ${p.max ?? ''}`).join('\n');
const textToParams = (t: string): QualityParam[] =>
  t
    .split('\n')
    .map((line) => line.split('|').map((s) => s.trim()))
    .filter(([name]) => name)
    .map(([name, min, max]) => ({ name, min: min ? Number(min) : undefined, max: max ? Number(max) : undefined }));

const blankItem = (): Omit<Item, 'id'> => ({ sku: '', name: '', hsn: '', gstPct: 5, gstCode: 'GST5', bagSizesKg: [], qualityParams: [], active: true });

export const ItemsPage = defineComponent(() => {
  const itemAction = useAction();
  const gradeAction = useAction();
  const editing = shallowRef<{ id?: string; form: Omit<Item, 'id'>; bags: string; params: string } | null>(null);
  const grade = shallowRef<{ itemId: string; code: string; name: string } | null>(null);
  return () => {
    const db = useDb();
    const canEdit = useCan('master.edit');
    const startEdit = (i?: Item) => (editing.value = { id: i?.id, form: i ? { ...i } : blankItem(), bags: i?.bagSizesKg.join(', ') ?? '', params: paramsToText(i?.qualityParams ?? []) });
    const set = (patch: Partial<NonNullable<typeof editing.value>>) => (editing.value = editing.value && { ...editing.value, ...patch });
    const setForm = (patch: Partial<Omit<Item, 'id'>>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
    const save = () => {
      const e = editing.value;
      if (!e) return;
      const input = {
        ...e.form,
        bagSizesKg: e.bags
          .split(',')
          .map((b) => b.trim())
          .filter(Boolean)
          .map(Number),
        qualityParams: textToParams(e.params),
      };
      if (itemAction.run((d, role) => saveItem(d, role, input, e.id))) editing.value = null;
    };
    const setGrade = (patch: Partial<NonNullable<typeof grade.value>>) => (grade.value = grade.value && { ...grade.value, ...patch });
    const saveNewGrade = () => {
      const g = grade.value;
      if (g && gradeAction.run((d, role) => saveGrade(d, role, g))) grade.value = null;
    };
    return (
      <Page
        title="Products"
        subtitle="Items, their grades, GST code and quality parameters. GST rates must be validated by the company's CA."
        actions={
          canEdit && (
            <>
              <Button label="New grade" tooltip={ACTION_HELP['New grade']} onClick={() => (grade.value = { itemId: '', code: '', name: '' })} />
              <Button label="New item" tooltip={ACTION_HELP['New item']} onClick={() => startEdit()} variant="solid" />
            </>
          )
        }>
        <DataTable
          hasSearch
          columns={['SKU', 'Item', 'HSN', 'GST', 'Bag sizes', 'Quality parameters', 'Grades', '']}
          rows={db.items.map((i) => ({
            key: i.id,
            cells: [
              i.sku,
              <span class="font-medium">
                {i.name}
                {i.active ? '' : ' (inactive)'}
              </span>,
              i.hsn,
              `${i.gstCode ?? ''} ${i.gstPct}%`.trim(),
              i.bagSizesKg.map((b) => `${b} kg`).join(', ') || '—',
              i.qualityParams.map((p) => `${p.name}${p.min !== undefined ? ` ≥${p.min}` : ''}${p.max !== undefined ? ` ≤${p.max}` : ''}`).join('; '),
              db.grades
                .filter((g) => g.itemId === i.id)
                .map((g) => g.code)
                .join(', '),
              canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} onClick={() => startEdit(i)} variant="ghost" /> : null,
            ],
          }))}
        />
        <EditDialog
          title={editing.value?.id ? `Edit ${editing.value.form.name}` : 'New item'}
          isOpen={editing.value !== null}
          onClose={() => (editing.value = null)}
          onSave={save}
          alert={itemAction.alert()}>
          {editing.value && (
            <>
              <div class="grid gap-4 sm:grid-cols-2">
                <TextField label="SKU" labelTooltip={FIELD_HELP['SKU']} isRequired value={editing.value.form.sku} onChange={(v) => setForm({ sku: v })} />
                <TextField label="Name" isRequired value={editing.value.form.name} onChange={(v) => setForm({ name: v })} />
                <TextField label="HSN" labelTooltip={FIELD_HELP['HSN']} value={editing.value.form.hsn} onChange={(v) => setForm({ hsn: v })} />
                <SelectField
                  label="GST code"
                  labelTooltip={FIELD_HELP['GST']}
                  value={editing.value.form.gstCode ?? null}
                  hasClear
                  onChange={(v) => setForm({ gstCode: v ?? undefined })}
                  options={activeCodes(db, 'gst').map((g) => ({ value: g.code, label: `${g.code} – ${g.rate}%`, description: g.name }))}
                />
              </div>
              <TextField label="Bag sizes (kg)" labelTooltip={FIELD_HELP['Bag sizes (kg)']} description="Comma separated, e.g. 25, 50" value={editing.value.bags} onChange={(v) => set({ bags: v })} />
              <TextAreaField
                label="Quality parameters"
                labelTooltip={FIELD_HELP['Quality parameters']}
                description={`One per line: name | min | max. Names come from Attribute categories: ${activeCodes(db, 'attributes')
                  .filter((a) => a.kind === 'Quality')
                  .map((a) => a.name)
                  .join(', ')}`}
                rows={4}
                value={editing.value.params}
                onChange={(v) => set({ params: v })}
              />
              <CheckField label="Active" value={editing.value.form.active} onChange={(v) => setForm({ active: v })} />
            </>
          )}
        </EditDialog>
        <EditDialog title="New grade" isOpen={grade.value !== null} onClose={() => (grade.value = null)} onSave={saveNewGrade} alert={gradeAction.alert()}>
          {grade.value && (
            <>
              <SelectField
                label="Item"
                value={grade.value.itemId || undefined}
                onChange={(v) => setGrade({ itemId: v ?? '' })}
                options={db.items.map((i) => ({ value: i.id, label: i.name }))}
              />
              <div class="grid gap-4 sm:grid-cols-2">
                <TextField label="Code" labelTooltip={FIELD_HELP['Code']} isRequired value={grade.value.code} onChange={(v) => setGrade({ code: v })} />
                <TextField label="Name" isRequired value={grade.value.name} onChange={(v) => setGrade({ name: v })} />
              </div>
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});

export const SettingsPage = defineComponent(() => {
  const db = useDb();
  const c = db.company;
  const { run, alert } = useAction();
  const s = shallowRef(db.settings);
  const company = useAction();
  const contact = shallowRef<CompanyContact>({ address: c.address, city: c.city, pincode: c.pincode, phone: c.phone, email: c.email, warehouseAddress: c.warehouseAddress });
  return () => {
    const db = useDb();
    const canEdit = useCan('settings.edit');
    const c = db.company;
    const field = (label: string, key: keyof CompanyContact, tip?: string) => (
      <TextField label={label} labelTooltip={tip} isOptional isDisabled={!canEdit} value={contact.value[key] ?? ''} onChange={(v) => (contact.value = { ...contact.value, [key]: v })} />
    );
    return (
      <Page title="Company & Settings" width={640}>
        {!canEdit && <span class="text-ink-gray-6">Only the Owner can change these.</span>}
        <Facts
          items={[
            ['Company', c.name],
            ['GSTIN', c.gstin],
            ['Branch', `${c.branchCode} (${c.state})`],
            ['Warehouse', c.warehouse],
            ['Base unit / currency', 'kg / INR'],
          ]}
        />
        <Block
          title="Company details on documents"
          actions={
            canEdit && (
              <Button label="Save details" tooltip="Save the address and contact details printed on purchase orders." onClick={() => company.run((d, role) => saveCompany(d, role, contact.value))} />
            )
          }>
          {company.alert()}
          <div class="grid gap-4 sm:grid-cols-2">
            <div class="sm:col-span-2">{field('Address', 'address', FIELD_HELP['Address'])}</div>
            {field('City', 'city')}
            {field('Pincode', 'pincode', FIELD_HELP['Pincode'])}
            {field('Phone', 'phone')}
            {field('Email', 'email')}
            <div class="sm:col-span-2">{field('Godown address', 'warehouseAddress', FIELD_HELP['Godown address'])}</div>
          </div>
        </Block>
        {/* Each section saves on its own, with its button beside the fields it saves. */}
        <Block
          title="Approval thresholds and tolerances"
          actions={canEdit && <Button label="Save thresholds" tooltip={ACTION_HELP['Save settings']} onClick={() => run((d, role) => saveSettings(d, role, s.value))} />}>
          {alert()}
          <div class="grid gap-4 sm:grid-cols-2">
            <NumberField
              label="PO approval needed above"
              labelTooltip={FIELD_HELP['PO approval needed above']}
              units="₹"
              min={0}
              isDisabled={!canEdit}
              value={s.value.poApprovalLimit}
              onChange={(v) => (s.value = { ...s.value, poApprovalLimit: v })}
            />
            <NumberField
              label="SO line discount needing approval above"
              labelTooltip={FIELD_HELP['SO line discount needing approval above']}
              units="%"
              min={0}
              isDisabled={!canEdit}
              value={s.value.soDiscountLimitPct}
              onChange={(v) => (s.value = { ...s.value, soDiscountLimitPct: v })}
            />
            <NumberField
              label="Over-receipt tolerance"
              labelTooltip={FIELD_HELP['Over-receipt tolerance']}
              units="%"
              min={0}
              isDisabled={!canEdit}
              value={s.value.overReceiptTolerancePct}
              onChange={(v) => (s.value = { ...s.value, overReceiptTolerancePct: v })}
            />
          </div>
        </Block>
      </Page>
    );
  };
});
