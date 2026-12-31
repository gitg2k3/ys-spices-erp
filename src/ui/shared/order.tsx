import { defineComponent, type VNodeChild } from 'vue';
import { Button } from './button';
import { CURRENCIES, PACKAGE_TYPES, type Item, type Party, type TradeTerms, type Unit } from '../../domain/types';
import { useDb } from '../../domain/store';
import { activeCodes } from '../../domain/codes';
import { lineTaxable, toKg, type LineInput } from '../../domain/core';
import { priceFor } from '../../domain/services/pricing';
import { ACTION_HELP, FIELD_HELP } from '../help';
import { inr, kg } from './format';
import { DateField, NumberField, SelectField, TextField } from './fields';
import { Block, DataTable } from './layout';

/** "SUP-004 · Unjha Spice Traders": lists and pickers can be searched by code or name. */
export const partyLabel = (p: Party) => `${p.code} · ${p.name}`;

export function usePartyName() {
  const db = useDb();
  return (id: string) => {
    const p = db.parties.find((x) => x.id === id);
    return p ? partyLabel(p) : '?';
  };
}

export function useItemGrade() {
  const db = useDb();
  return (itemId: string, gradeId: string) => `${db.items.find((i) => i.id === itemId)?.name ?? '?'} / ${db.grades.find((g) => g.id === gradeId)?.code ?? '?'}`;
}

export const PartySelect = defineComponent((props: { kind: 'supplier' | 'customer'; value: string; onChange: (id: string) => void }) => () => {
  const { kind, value, onChange } = props;
  const db = useDb();
  return (
    <SelectField
      label={kind === 'supplier' ? 'Supplier' : 'Customer'}
      hasSearch
      value={value || undefined}
      onChange={(v) => onChange(v ?? '')}
      options={db.parties.filter((p) => p.kind === kind && p.active && p.approval === 'Approved').map((p) => ({ value: p.id, label: partyLabel(p), description: p.state }))}
    />
  );
});

export const blankLine = (): LineInput => ({ itemId: '', gradeId: '', qty: 0, unit: 'kg', rate: 0, discountPct: 0 });

function previewKg(item: Item | undefined, l: LineInput) {
  try {
    return item ? toKg(l.qty, l.unit, item, l.bagKg) : 0;
  } catch {
    return 0;
  }
}

const UNITS: Unit[] = ['kg', 'quintal', 'tonne', 'bag'];

/**
 * Line entry for orders and quotations: item, grade, qty in kg/quintal/tonne/bag, ₹/kg rate, discount.
 * With priceKind, picking a grade fills its rate from the price list; isQtyOnly (enquiries) leaves the prices out.
 */
export const LineEditor = defineComponent((props: { lines: LineInput[]; onChange: (l: LineInput[]) => void; priceKind?: 'buying' | 'selling'; partyId?: string; isQtyOnly?: boolean }) => () => {
  const { lines, onChange } = props;
  const db = useDb();
  const set = (i: number, patch: Partial<LineInput>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div class="flex flex-col gap-2">
      <DataTable
        columns={['Item', 'Grade', 'Qty', 'Unit', 'Bag size', '= kg', ...(props.isQtyOnly ? [] : ['Rate ₹/kg', 'Disc %', 'Taxable']), '']}
        empty="No lines yet"
        rows={lines.map((l, i) => {
          const item = db.items.find((it) => it.id === l.itemId);
          const baseKg = previewKg(item, l);
          return {
            key: String(i),
            cells: [
              <SelectField
                label="Item"
                isLabelHidden
                width={170}
                value={l.itemId || undefined}
                onChange={(v) => set(i, { itemId: v ?? '', gradeId: '', bagKg: undefined })}
                options={db.items.filter((it) => it.active).map((it) => ({ value: it.id, label: it.name }))}
              />,
              <SelectField
                label="Grade"
                isLabelHidden
                width={130}
                value={l.gradeId || undefined}
                onChange={(v) => set(i, { gradeId: v ?? '', rate: (v && props.priceKind && priceFor(db, props.priceKind, v, props.partyId)) || l.rate })}
                options={db.grades.filter((g) => g.itemId === l.itemId).map((g) => ({ value: g.id, label: g.code, description: g.name }))}
              />,
              <NumberField label="Quantity" isLabelHidden width={90} value={l.qty} min={0} step={0.001} onChange={(v) => set(i, { qty: v })} />,
              <SelectField
                label="Unit"
                isLabelHidden
                width={100}
                value={l.unit}
                onChange={(v) => set(i, { unit: (v ?? 'kg') as Unit, bagKg: v === 'bag' ? item?.bagSizesKg[0] : undefined })}
                options={UNITS}
              />,
              l.unit === 'bag' ? (
                <SelectField
                  label="Bag size"
                  isLabelHidden
                  width={90}
                  value={l.bagKg ? String(l.bagKg) : undefined}
                  onChange={(v) => set(i, { bagKg: Number(v) })}
                  options={(item?.bagSizesKg ?? []).map((b) => ({ value: String(b), label: `${b} kg` }))}
                />
              ) : (
                <span class="text-ink-gray-6">—</span>
              ),
              <span class="tabular-nums">{kg(baseKg)}</span>,
              ...(props.isQtyOnly ? [] : [
              <NumberField label="Rate" isLabelHidden width={100} value={l.rate} min={0} step={0.01} onChange={(v) => set(i, { rate: v })} />,
              <NumberField label="Discount" isLabelHidden width={70} value={l.discountPct} min={0} max={99} step={0.5} onChange={(v) => set(i, { discountPct: v })} />,
              <span class="tabular-nums">{inr(lineTaxable(baseKg, l.rate, l.discountPct))}</span>,
              ]),
              <Button label="Remove" tooltip={ACTION_HELP['Remove']} onClick={() => onChange(lines.filter((_, j) => j !== i))} variant="ghost" />,
            ],
          };
        })}
      />
      <div class="flex items-center">
        <Button label="Add line" tooltip={ACTION_HELP['Add line']} onClick={() => onChange([...lines, blankLine()])} />
      </div>
    </div>
  );
});

/** Options from a master, keeping the current value even if it isn't (or is no longer) in the list. */
const withCurrent = (names: string[], current: string) => [...new Set(current ? [...names, current] : names)];

/** The trade and shipment terms of an order (PO or SO): dates, payment, route, transport, insurance, marks and packing. */
export const TradeTermsFields = defineComponent(<T extends TradeTerms>(props: { value: T; onChange: (v: T) => void; dates: VNodeChild }) => () => {
  const { value, onChange, dates } = props;
  const db = useDb();
  const set = (patch: Partial<TradeTerms>) => onChange({ ...value, ...patch });
  const places = activeCodes(db, 'addresses').map((a) => a.name);
  const terms = activeCodes(db, 'terms');
  const pack = (patch: Partial<TradeTerms['packing']>) => set({ packing: { ...value.packing, ...patch } });
  return (
    <>
      <Block title="Dates & payment">
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {dates}
          <DateField label="Shipment date" labelTooltip={FIELD_HELP['Shipment date']} value={value.shipmentDate} onChange={(v) => set({ shipmentDate: v })} />
          <SelectField
            label="Payment currency"
            labelTooltip={FIELD_HELP['Payment currency']}
            value={value.currency}
            onChange={(v) => set({ currency: (v ?? 'INR') as TradeTerms['currency'] })}
            options={[...CURRENCIES]}
          />
          <SelectField
            hasClear
            label="Payment terms"
            labelTooltip={FIELD_HELP['Order payment terms']}
            value={value.terms || null}
            onChange={(v) => set({ terms: v ?? '' })}
            options={withCurrent(
              activeCodes(db, 'paymentTerms').map((t) => t.name),
              value.terms,
            )}
          />
        </div>
      </Block>
      <Block title="Shipment">
        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SelectField
            hasClear
            label="Ship from"
            labelTooltip={FIELD_HELP['Ship from']}
            value={value.shipFrom || null}
            onChange={(v) => set({ shipFrom: v ?? '' })}
            options={withCurrent(places, value.shipFrom)}
          />
          <SelectField
            hasClear
            label="Ship to"
            labelTooltip={FIELD_HELP['Ship to']}
            value={value.shipTo || null}
            onChange={(v) => set({ shipTo: v ?? '' })}
            options={withCurrent(places, value.shipTo)}
          />
          <TextField label="Transport method" labelTooltip={FIELD_HELP['Ship via']} isOptional value={value.shipVia} onChange={(v) => set({ shipVia: v })} />
          <SelectField
            label="Insurance borne by"
            labelTooltip={FIELD_HELP['Insurance borne by']}
            value={value.insuranceBy}
            onChange={(v) => set({ insuranceBy: (v ?? 'Seller') as TradeTerms['insuranceBy'] })}
            options={['Buyer', 'Seller']}
          />
          <SelectField
            label="Transport terms"
            labelTooltip={FIELD_HELP['Transport terms']}
            value={value.incoterm}
            // Picking a term also sets who usually insures under it.
            onChange={(v) => {
              const t = terms.find((x) => x.code === v);
              set({ incoterm: v ?? 'DAP', ...(t ? { insuranceBy: t.insuranceBy as TradeTerms['insuranceBy'] } : {}) });
            }}
            options={[
              ...terms.map((t) => ({ value: t.code, label: `${t.code} – ${t.name}`, description: t.description })),
              ...(terms.some((t) => t.code === value.incoterm) ? [] : [{ value: value.incoterm, label: value.incoterm, description: '' }]),
            ]}
          />
          <TextField label="Named place" labelTooltip={FIELD_HELP['F.O.B.']} isOptional value={value.fob} onChange={(v) => set({ fob: v })} />
          <TextField label="Shipping marks" labelTooltip={FIELD_HELP['Shipping marks']} isOptional value={value.shippingMarks} onChange={(v) => set({ shippingMarks: v })} />
          <SelectField
            label="Package"
            labelTooltip={FIELD_HELP['Package']}
            value={value.packing.type}
            onChange={(v) => pack({ type: (v ?? 'Bag') as TradeTerms['packing']['type'] })}
            options={[...PACKAGE_TYPES]}
          />
          <NumberField label="Length" units="cm" min={0} value={value.packing.lengthCm} onChange={(v) => pack({ lengthCm: v })} />
          <NumberField label="Width" units="cm" min={0} value={value.packing.widthCm} onChange={(v) => pack({ widthCm: v })} />
          <NumberField label="Height" units="cm" min={0} value={value.packing.heightCm} onChange={(v) => pack({ heightCm: v })} />
          <NumberField label="Weight per package" units="kg" min={0} step={0.001} value={value.packing.kgPerPackage} onChange={(v) => pack({ kgPerPackage: v })} />
        </div>
      </Block>
    </>
  );
});
