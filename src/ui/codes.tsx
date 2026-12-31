import { defineComponent, shallowRef } from 'vue';
import { useRoute } from 'vue-router';
import { useDb } from '../domain/store';
import { CODE_LISTS, activeCodes, findCode } from '../domain/codes';
import { ACTIONS, ROLE_LABELS, ROLES, can, canView } from '../domain/permissions';
import { saveCode, savePermissions, saveRoles } from '../domain/services/masters';
import type { CodeEntry, CodeListKey, Role } from '../domain/types';
import { Button, Block, DataTable, Page, StatusLabel, useAction, useCan, useRole, ItemList, ItemRow, TextField, NumberField, SelectField, CheckField, EditDialog } from './shared';
import { ACTION_HELP } from './help';

const GROUPS = [...new Set(CODE_LISTS.map((l) => l.group))];

/** #/masters: every master, grouped by what it serves. */
export const MastersHub = defineComponent(() => () => {
  const db = useDb();
  const role = useRole();
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  return (
    <Page title="All masters" subtitle="Reference data the documents pick from. Entries are switched off, never deleted, so old documents keep their values.">
      <div class="grid gap-5 sm:grid-cols-2">
        <Block title="Parties & products">
          <ItemList>
            <ItemRow label="Suppliers" description={count(db.parties.filter((p) => p.kind === 'supplier').length, 'supplier')} route="/suppliers" />
            <ItemRow label="Customers" description={count(db.parties.filter((p) => p.kind === 'customer').length, 'customer')} route="/customers" />
            <ItemRow label="Products" description={`${count(db.items.length, 'item')}, ${count(db.grades.length, 'grade')}`} route="/items" />
            <ItemRow label="Price lists" description={count(db.prices.length, 'price')} route="/prices" />
          </ItemList>
        </Block>
        {GROUPS.map((g) => (
          <Block key={g} title={g}>
            <ItemList>
              {CODE_LISTS.filter((l) => l.group === g).map((l) => (
                <ItemRow key={l.key} label={l.label} description={`${`${db.codes[l.key].filter((c) => c.active).length} active`} · ${l.description}`} route={`/masters/${l.key}`} />
              ))}
              {g === 'People' && canView(db, role, 'hr.manage') && (
                <ItemRow label="Employees" description={`${db.employees.filter((e) => e.active).length} active · Staff, their codes, departments and designations.`} route="/employees" />
              )}
              {g === 'System' && canView(db, role, 'settings.edit') && <ItemRow label="Roles & permissions" description="Role names and what each role is allowed to do." route="/masters/roles" />}
            </ItemList>
          </Block>
        ))}
      </div>
    </Page>
  );
});

const show = (v: string | number | boolean | undefined) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v === undefined || v === '' ? '—' : String(v));

/** #/masters/:list: one code list, with add and edit built from its schema. */
export const CodeListPage = defineComponent(() => {
  const { run, alert } = useAction();
  const editing = shallowRef<{ id?: string; form: Omit<CodeEntry, 'id'> } | null>(null);
  return () => {
    const { list: key } = useRoute().params as Record<string, string | undefined> as { list: CodeListKey };
    const db = useDb();
    const canEdit = useCan('master.edit');
    const list = CODE_LISTS.find((l) => l.key === key);
    if (!list)
      return (
        <Page title="Not found">
          <span>There is no master called {key}.</span>
        </Page>
      );
    const blank = (): Omit<CodeEntry, 'id'> => ({
      code: '',
      name: '',
      description: '',
      active: true,
      ...Object.fromEntries(
        list.fields.map((f) => [
          f.key,
          f.type === 'number' ? 0 : f.type === 'yesno' ? false : f.type === 'select' ? f.options![0] : f.type === 'code' ? (activeCodes(db, f.list!)[0]?.code ?? '') : '',
        ]),
      ),
    });
    const set = (patch: Record<string, string | number | boolean>) => (editing.value = editing.value && { ...editing.value, form: { ...editing.value.form, ...patch } });
    const save = () => {
      const e = editing.value;
      if (e && run((d, role) => saveCode(d, role, key, e.form, e.id))) editing.value = null;
    };
    const f = editing.value?.form;
    return (
      <Page
        title={list.label}
        subtitle={list.isFixed ? `${list.description} The workflow relies on these codes, so you can rename them but not add or switch them off.` : list.description}
        actions={canEdit && !list.isFixed && <Button label={`New ${list.singular}`} tooltip={`Add a ${list.singular}`} onClick={() => (editing.value = { form: blank() })} variant="solid" />}>
        <DataTable
          columns={['Code', 'Name', ...list.fields.map((x) => (x.unit ? `${x.label} (${x.unit})` : x.label)), 'Description', 'Status', '']}
          emptyHint={`Add the first ${list.singular} with New ${list.singular}.`}
          rows={db.codes[key].map((c) => ({
            key: c.id,
            cells: [
              <span class="font-medium">{c.code}</span>,
              c.name,
              ...list.fields.map((x) => (x.type === 'code' ? (findCode(db, x.list!, String(c[x.key]))?.name ?? show(c[x.key])) : show(c[x.key]))),
              c.description || '—',
              <StatusLabel status={c.active ? 'Active' : 'Inactive'} />,
              canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} onClick={() => (editing.value = { id: c.id, form: { ...c } })} variant="ghost" /> : null,
            ],
          }))}
        />
        <EditDialog title={editing.value?.id ? `Edit ${f?.code}` : `New ${list.singular}`} isOpen={editing.value !== null} onClose={() => (editing.value = null)} onSave={save} alert={alert()}>
          {f && (
            <>
              <TextField label="Code" isRequired isDisabled={list.isFixed} value={String(f.code)} onChange={(v) => set({ code: v })} />
              <TextField label="Name" isRequired value={String(f.name)} onChange={(v) => set({ name: v })} />
              {list.fields.map((x) =>
                x.type === 'number' ? (
                  <NumberField key={x.key} label={x.label} units={x.unit} min={x.min} max={x.max} step={0.01} value={Number(f[x.key] ?? 0)} onChange={(v) => set({ [x.key]: v })} />
                ) : x.type === 'select' ? (
                  <SelectField key={x.key} label={x.label} value={String(f[x.key] ?? '')} onChange={(v) => set({ [x.key]: v ?? x.options![0] })} options={x.options!} />
                ) : x.type === 'code' ? (
                  <SelectField
                    key={x.key}
                    label={x.label}
                    value={String(f[x.key] ?? '')}
                    onChange={(v) => set({ [x.key]: v ?? '' })}
                    options={activeCodes(db, x.list!).map((o) => ({ value: o.code, label: o.name, description: o.code }))}
                  />
                ) : x.type === 'yesno' ? (
                  <CheckField key={x.key} label={x.label} value={!!f[x.key]} onChange={(v) => set({ [x.key]: v })} />
                ) : (
                  <TextField key={x.key} label={x.label} description={x.hint} isOptional value={String(f[x.key] ?? '')} onChange={(v) => set({ [x.key]: v })} />
                ),
              )}
              <TextField label="Description" isOptional value={String(f.description)} onChange={(v) => set({ description: v })} />
              {!list.isFixed && <CheckField label="Active" description="Inactive entries are hidden from new documents" value={!!f.active} onChange={(v) => set({ active: v })} />}
            </>
          )}
        </EditDialog>
      </Page>
    );
  };
});

/** #/masters/roles: role names and the permission matrix. The Owner column is locked on. */
export const RolesPage = defineComponent(() => {
  const db = useDb();
  const { run, alert } = useAction();
  const grants = shallowRef(db.permissions);
  const roles = shallowRef(db.roles);
  return () => {
    const db = useDb();
    const canEdit = useCan('settings.edit');
    const dirty = JSON.stringify(grants.value) !== JSON.stringify(db.permissions) || JSON.stringify(roles.value) !== JSON.stringify(db.roles);
    const toggle = (r: Role, action: string, on: boolean) => (grants.value = { ...grants.value, [r]: on ? [...grants.value[r], action] : grants.value[r].filter((a) => a !== action) });
    const save = () =>
      run((d, role) => {
        saveRoles(d, role, roles.value);
        savePermissions(d, role, grants.value);
      });
    const matrixDb = { ...db, permissions: grants.value };
    return (
      <Page
        title="Roles & permissions"
        subtitle="What each role may do. Tasks and hand-offs go to every role allowed to do the work. The Owner can always do everything."
        actions={
          canEdit && (
            <>
              <Button
                label="Undo changes"
                disabled={!dirty}
                onClick={() => {
                  grants.value = db.permissions;
                  roles.value = db.roles;
                }}
              />
              <Button label="Save" tooltip={ACTION_HELP['Save']} disabled={!dirty} onClick={save} variant="solid" />
            </>
          )
        }>
        {alert()}
        <Block title="Permissions">
          <div class="overflow-x-auto">
            <table class="w-full text-base">
              <thead>
                <tr class="border-b border-outline-gray-2">
                  <th scope="col" class="px-2 py-2 text-left align-bottom text-xs font-semibold text-ink-gray-5">Module</th>
                  <th scope="col" class="px-2 py-2 text-left align-bottom text-xs font-semibold text-ink-gray-5">Action</th>
                  {ROLES.map((r) => (
                    <th scope="col" class="px-2 py-2 text-left align-bottom text-xs font-semibold text-ink-gray-5" key={r}>
                      {roles.value[r].label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody class="[&>tr:nth-child(even)]:bg-surface-gray-1">
                {ACTIONS.map(([module, action, label], i) => (
                  <tr key={action}>
                    <td class="px-2 py-2 align-top">{ACTIONS[i - 1]?.[0] === module ? '' : <span class="font-medium">{module}</span>}</td>
                    <td class="px-2 py-2 align-top">{label}</td>
                    {ROLES.map((r) => (
                      <td class="px-2 py-2 align-top" key={r}>
                        <CheckField
                          label={`${roles.value[r].label}: ${label}`}
                          isLabelHidden
                          isDisabled={!canEdit || r === 'owner'}
                          value={can(matrixDb, r, action)}
                          onChange={(v) => toggle(r, action, v)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
        <Block title="Role names">
          <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {ROLES.map((r) => (
              <TextField
                key={r}
                label={ROLE_LABELS[r]}
                description={roles.value[r].description}
                isDisabled={!canEdit}
                value={roles.value[r].label}
                onChange={(v) => (roles.value = { ...roles.value, [r]: { ...roles.value[r], label: v } })}
              />
            ))}
          </div>
        </Block>
      </Page>
    );
  };
});
