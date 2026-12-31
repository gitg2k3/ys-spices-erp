import { defineComponent, shallowRef } from 'vue';
import { Tabs } from 'frappe-ui';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import type { ItemPrice } from '../domain/types';
import { savePrice } from '../domain/services/pricing';
import { Button, DataTable, DateField, EditDialog, NumberField, Page, SelectField, StatusLabel, inr, partyLabel, useAction, useCan, useItemGrade, usePartyName } from './shared';
import { ACTION_HELP, FIELD_HELP } from './help';

const KINDS = [{ value: 'selling', label: 'Selling' }, { value: 'buying', label: 'Buying' }];

export const PricesPage = defineComponent(() => {
  const { run, alert } = useAction();
  const kind = shallowRef<ItemPrice['kind']>('selling');
  const editing = shallowRef<{ id?: string; form: Omit<ItemPrice, 'id'> } | null>(null);
  const set = (patch: Partial<ItemPrice>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
  const save = () => {
    const e = editing.value;
    if (e && run((d, role) => savePrice(d, role, e.form, e.id))) editing.value = null;
  };
  return () => {
    const db = useDb();
    const party = usePartyName();
    const ig = useItemGrade();
    const canEdit = useCan('master.edit');
    const gradeName = (id: string) => ig(db.grades.find((g) => g.id === id)?.itemId ?? '', id);
    const who = kind.value === 'buying' ? 'supplier' : 'customer';
    const form = editing.value?.form;
    const isCurrent = (p: ItemPrice) => p.validFrom <= today() && (!p.validTo || p.validTo >= today());
    return (
      <Page
        title="Price lists"
        subtitle="Picking a grade on an order or quotation fills in its price from here; it can still be changed there."
        actions={canEdit && <Button label="New price" tooltip={ACTION_HELP['New price']} onClick={() => (editing.value = { form: { kind: kind.value, gradeId: '', rate: 0, validFrom: today() } })} variant="solid" />}>
        <Tabs tabs={KINDS} modelValue={kind.value} onUpdate:modelValue={(v: unknown) => (kind.value = v as ItemPrice['kind'])} />
        <DataTable
          key={kind.value}
          hasSearch
          columns={['Item / grade', 'For', 'Rate ₹/kg', 'From', 'To', 'Status', '']}
          empty="No prices yet"
          rows={db.prices
            .filter((p) => p.kind === kind.value)
            .sort((a, b) => gradeName(a.gradeId).localeCompare(gradeName(b.gradeId)) || (a.partyId ?? '').localeCompare(b.partyId ?? '') || b.validFrom.localeCompare(a.validFrom))
            .map((p) => ({
              key: p.id,
              cells: [
                gradeName(p.gradeId),
                p.partyId ? party(p.partyId) : `Every ${who}`,
                inr(p.rate),
                p.validFrom,
                p.validTo || 'Until changed',
                <StatusLabel status={isCurrent(p) ? 'Active' : 'Inactive'} />,
                canEdit && <Button label="Edit" tooltip={ACTION_HELP['Edit']} onClick={() => (editing.value = { id: p.id, form: { ...p } })} variant="ghost" />,
              ],
            }))}
        />
        <EditDialog title={`${editing.value?.id ? 'Edit' : 'New'} ${kind.value} price`} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={save} alert={alert()}>
          {form && (
            <>
              <SelectField label="Item / grade" isRequired hasSearch value={form.gradeId || null} onChange={(v) => set({ gradeId: v ?? '' })} options={db.grades.map((g) => ({ value: g.id, label: gradeName(g.id) }))} />
              <SelectField
                label={who === 'supplier' ? 'Supplier' : 'Customer'}
                labelTooltip={FIELD_HELP['Price party']}
                isOptional
                hasClear
                description={`Leave empty for every ${who}`}
                value={form.partyId ?? null}
                onChange={(v) => set({ partyId: v ?? undefined })}
                options={db.parties.filter((p) => p.kind === who && p.active).map((p) => ({ value: p.id, label: partyLabel(p) }))}
              />
              <NumberField label="Rate" isRequired units="₹/kg" min={0} step={0.01} value={form.rate} onChange={(v) => set({ rate: v })} />
              <div class="grid gap-4 sm:grid-cols-2">
                <DateField label="Valid from" value={form.validFrom} onChange={(v) => set({ validFrom: v })} />
                <DateField label="Valid to (optional)" labelTooltip={FIELD_HELP['Price valid to']} value={form.validTo ?? ''} onChange={(v) => set({ validTo: v || undefined })} />
              </div>
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});
