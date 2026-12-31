import { defineComponent, shallowRef, useId, watch } from 'vue';
import { Checkbox, Combobox, DatePicker, Select, TextInput, Textarea, Tooltip } from 'frappe-ui';

/** Label (with an optional explanation on hover), the control, and a hint under it. */
const Field = defineComponent(
  (props: { id: string; label: string; labelTooltip?: string; description?: string; isRequired?: boolean; isOptional?: boolean; isLabelHidden?: boolean; width?: number }, { slots }) =>
    () => (
      <div class="flex min-w-0 flex-col gap-1.5" style={props.width ? { width: `${props.width}px` } : undefined}>
        {!props.isLabelHidden && (
          <Tooltip text={props.labelTooltip} disabled={!props.labelTooltip}>
            <label for={props.id} class={['block w-fit text-sm leading-tighter text-ink-gray-6', props.labelTooltip && 'cursor-help underline decoration-dotted underline-offset-4']}>
              {props.label}
              {props.isRequired && <span class="text-ink-red-6"> *</span>}
              {props.isOptional && <span class="text-ink-gray-5"> (optional)</span>}
            </label>
          </Tooltip>
        )}
        {slots.default?.()}
        {props.description && <p class="text-p-sm text-ink-gray-6">{props.description}</p>}
      </div>
    ),
  // The controls spread their own props here. Without this, their onChange would land on the div and catch the browser's change events.
  { inheritAttrs: false },
);

export const TextField = defineComponent(
  (props: { label: string; labelTooltip?: string; description?: string; isRequired?: boolean; isOptional?: boolean; isDisabled?: boolean; isLabelHidden?: boolean; width?: number; placeholder?: string; inputAttrs?: object; value: string; onChange: (v: string) => void }) => {
    const id = useId();
    return () => (
      <Field {...props} id={id}>
        <TextInput {...props.inputAttrs} id={id} aria-label={props.label} aria-required={props.isRequired} placeholder={props.placeholder} disabled={props.isDisabled} modelValue={props.value} onUpdate:modelValue={(v) => props.onChange(v)} />
      </Field>
    );
  },
);

export const TextAreaField = defineComponent(
  (props: { label: string; labelTooltip?: string; description?: string; isOptional?: boolean; isDisabled?: boolean; rows?: number; value: string; onChange: (v: string) => void }) => {
    const id = useId();
    return () => (
      <Field {...props} id={id}>
        <Textarea id={id} aria-label={props.label} rows={props.rows ?? 3} disabled={props.isDisabled} modelValue={props.value} onUpdate:modelValue={(v) => props.onChange(v)} />
      </Field>
    );
  },
);

export const NumberField = defineComponent(
  (props: {
    label: string; labelTooltip?: string; description?: string; isRequired?: boolean; isOptional?: boolean; isDisabled?: boolean; isLabelHidden?: boolean; isIntegerOnly?: boolean;
    units?: string; width?: number; min?: number; max?: number; step?: number; warning?: string; value: number | undefined; onChange: (v: number) => void;
  }) => {
    const id = useId();
    // The typed text is kept as is, so "1.0" on the way to "1.05" is not rewritten to "1".
    const text = shallowRef(String(props.value ?? ''));
    watch(() => props.value, (v) => { if (Number(text.value) !== (v ?? 0)) text.value = String(v ?? ''); });
    return () => (
      <Field {...props} id={id}>
        <TextInput
          id={id}
          type="number"
          {...({ 'aria-label': props.label, 'aria-required': props.isRequired, min: props.min, max: props.max, step: props.isIntegerOnly ? 1 : (props.step ?? 'any') } as object)}
          disabled={props.isDisabled}
          modelValue={text.value}
          onUpdate:modelValue={(v) => {
            text.value = v;
            props.onChange(Number(v) || 0);
          }}>
          {{ suffix: () => props.units && <span class="text-sm text-ink-gray-5">{props.units}</span> }}
        </TextInput>
        {props.warning && <p class="text-p-sm text-ink-amber-7">{props.warning}</p>}
      </Field>
    );
  },
);

type Option = { value: string; label: string; description?: string };

/** Pick one of a list. hasSearch makes it typeable; hasClear lets it go back to empty (null). */
export const SelectField = defineComponent(
  (props: {
    label: string; labelTooltip?: string; description?: string; isRequired?: boolean; isOptional?: boolean; isDisabled?: boolean; isLabelHidden?: boolean; hasSearch?: boolean; hasClear?: boolean;
    width?: number; placeholder?: string; value: string | null | undefined; onChange: (v: string | null) => void; options: (string | Option)[];
  }) => {
    const id = useId();
    const pick = (v: unknown) => props.onChange(v === '' || v === null || v === undefined ? null : String(v));
    return () => {
      const options: Option[] = props.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
      const common = { id, 'aria-label': props.label, disabled: props.isDisabled, placeholder: props.placeholder ?? 'Select…' };
      return (
        <Field {...props} id={id}>
          {props.hasSearch ? (
            <Combobox {...common} options={options} modelValue={props.value ?? null} onUpdate:modelValue={pick} />
          ) : (
            <Select {...common} options={props.hasClear ? [{ value: '', label: '—' }, ...options] : options} modelValue={props.value ?? ''} onUpdate:modelValue={pick} />
          )}
        </Field>
      );
    };
  },
);

export const CheckField = defineComponent(
  (props: { label: string; description?: string; isDisabled?: boolean; isLabelHidden?: boolean; value: boolean; onChange: (v: boolean) => void }) => () => (
    <Checkbox label={props.isLabelHidden ? undefined : props.label} aria-label={props.label} description={props.description} disabled={props.isDisabled} modelValue={props.value} onUpdate:modelValue={(v: unknown) => props.onChange(!!v)} />
  ),
);

/** A date as the plain 'YYYY-MM-DD' string the domain stores. */
export const DateField = defineComponent((props: { label: string; labelTooltip?: string; value: string; onChange: (v: string) => void }) => {
  const id = useId();
  return () => (
    <Field {...props} id={id}>
      <DatePicker id={id} aria-label={props.label} modelValue={props.value} onUpdate:modelValue={(v: string) => props.onChange(v ?? '')} />
    </Field>
  );
});

