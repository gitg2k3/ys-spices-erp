import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Grid } from '@astryxdesign/core/Grid';
import { Item } from '@astryxdesign/core/Item';
import { List } from '@astryxdesign/core/List';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useDb } from '../domain/store';
import { CODE_LISTS, activeCodes, findCode } from '../domain/codes';
import { ACTIONS, ROLE_LABELS, ROLES, can, canView } from '../domain/permissions';
import { saveCode, savePermissions, saveRoles } from '../domain/services/masters';
import type { CodeEntry, CodeListKey, Role } from '../domain/types';
import { Block, DataTable, OnCard, Page, StatusLabel, useAction, useCan, useRole } from './shared';
import { EditDialog } from './masters';
import { ACTION_HELP } from './help';

const GROUPS = [...new Set(CODE_LISTS.map((l) => l.group))];

/** #/masters: every master, grouped by what it serves. */
export function MastersHub() {
  const db = useDb();
  const role = useRole();
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  return (
    <Page title="All masters" subtitle="Reference data the documents pick from. Entries are switched off, never deleted, so old documents keep their values.">
      <Grid columns={{ minWidth: 320, max: 2 }} gap={4}>
        <Block title="Parties & products">
          <List hasDividers>
            <Item label="Suppliers" description={count(db.parties.filter((p) => p.kind === 'supplier').length, 'supplier')} href="#/suppliers" />
            <Item label="Customers" description={count(db.parties.filter((p) => p.kind === 'customer').length, 'customer')} href="#/customers" />
            <Item label="Products" description={`${count(db.items.length, 'item')}, ${count(db.grades.length, 'grade')}`} href="#/items" />
          </List>
        </Block>
        {GROUPS.map((g) => (
          <Block key={g} title={g}>
            <List hasDividers>
              {CODE_LISTS.filter((l) => l.group === g).map((l) => (
                <Item key={l.key} label={l.label} description={`${`${db.codes[l.key].filter((c) => c.active).length} active`} · ${l.description}`} href={`#/masters/${l.key}`} />
              ))}
              {g === 'People' && canView(db, role, 'hr.manage') && <Item label="Employees" description={`${db.employees.filter((e) => e.active).length} active · Staff, their codes, departments and designations.`} href="#/employees" />}
              {g === 'System' && canView(db, role, 'settings.edit') && <Item label="Roles & permissions" description="Role names and what each role is allowed to do." href="#/masters/roles" />}
            </List>
          </Block>
        ))}
      </Grid>
    </Page>
  );
}

const show = (v: string | number | boolean | undefined) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : v === undefined || v === '' ? '—' : String(v));

/** #/masters/:list: one code list, with add and edit built from its schema. */
export function CodeListPage() {
  const { list: key } = useParams() as { list: CodeListKey };
  const db = useDb();
  const canEdit = useCan('master.edit');
  const { run, alert } = useAction();
  const list = CODE_LISTS.find((l) => l.key === key);
  const [editing, setEditing] = useState<{ id?: string; form: Omit<CodeEntry, 'id'> } | null>(null);
  if (!list) return <Page title="Not found"><Text>There is no master called {key}.</Text></Page>;
  const blank = (): Omit<CodeEntry, 'id'> => ({
    code: '', name: '', description: '', active: true,
    ...Object.fromEntries(list.fields.map((f) => [f.key, f.type === 'number' ? 0 : f.type === 'yesno' ? false : f.type === 'select' ? f.options![0] : f.type === 'code' ? (activeCodes(db, f.list!)[0]?.code ?? '') : ''])),
  });
  const set = (patch: Record<string, string | number | boolean>) => setEditing((e) => e && { ...e, form: { ...e.form, ...patch } });
  const save = () => {
    if (editing && run((d, role) => saveCode(d, role, key, editing.form, editing.id))) setEditing(null);
  };
  const f = editing?.form;
  return (
    <Page
      title={list.label}
      subtitle={list.isFixed ? `${list.description} The workflow relies on these codes, so you can rename them but not add or switch them off.` : list.description}
      actions={canEdit && !list.isFixed && <Button label={`New ${list.singular}`} tooltip={`Add a ${list.singular}`} variant="primary" onClick={() => setEditing({ form: blank() })} />}>
      <DataTable
        columns={['Code', 'Name', ...list.fields.map((x) => (x.unit ? `${x.label} (${x.unit})` : x.label)), 'Description', 'Status', '']}
        emptyHint={`Add the first ${list.singular} with New ${list.singular}.`}
        rows={db.codes[key].map((c) => ({
          key: c.id,
          cells: [
            <Text weight="medium">{c.code}</Text>, c.name,
            ...list.fields.map((x) => (x.type === 'code' ? (findCode(db, x.list!, String(c[x.key]))?.name ?? show(c[x.key])) : show(c[x.key]))),
            c.description || '—',
            <StatusLabel status={c.active ? 'Active' : 'Inactive'} />,
            canEdit ? <Button label="Edit" tooltip={ACTION_HELP['Edit']} variant="ghost" size="sm" onClick={() => setEditing({ id: c.id, form: { ...c } })} /> : null,
          ],
        }))}
      />
      <EditDialog title={editing?.id ? `Edit ${f?.code}` : `New ${list.singular}`} isOpen={editing !== null} onClose={() => setEditing(null)} onSave={save} alert={alert}>
        {f && (
          <>
            <TextInput label="Code" isRequired isDisabled={list.isFixed} value={String(f.code)} onChange={(v) => set({ code: v })} />
            <TextInput label="Name" isRequired value={String(f.name)} onChange={(v) => set({ name: v })} />
            {list.fields.map((x) =>
              x.type === 'number' ? (
                <NumberInput key={x.key} label={x.label} units={x.unit} min={x.min} max={x.max} step={0.01} value={Number(f[x.key] ?? 0)} onChange={(v) => set({ [x.key]: v })} />
              ) : x.type === 'select' ? (
                <Selector key={x.key} label={x.label} value={String(f[x.key] ?? '')} onChange={(v) => set({ [x.key]: v ?? x.options![0] })} options={x.options!} />
              ) : x.type === 'code' ? (
                <Selector
                  key={x.key}
                  label={x.label}
                  value={String(f[x.key] ?? '')}
                  onChange={(v) => set({ [x.key]: v ?? '' })}
                  options={activeCodes(db, x.list!).map((o) => ({ value: o.code, label: o.name, description: o.code }))}
                />
              ) : x.type === 'yesno' ? (
                <CheckboxInput key={x.key} label={x.label} value={!!f[x.key]} onChange={(v) => set({ [x.key]: v })} />
              ) : (
                <TextInput key={x.key} label={x.label} description={x.hint} isOptional value={String(f[x.key] ?? '')} onChange={(v) => set({ [x.key]: v })} />
              ),
            )}
            <TextInput label="Description" isOptional value={String(f.description)} onChange={(v) => set({ description: v })} />
            {!list.isFixed && <CheckboxInput label="Active" description="Inactive entries are hidden from new documents" value={!!f.active} onChange={(v) => set({ active: v })} />}
          </>
        )}
      </EditDialog>
    </Page>
  );
}

/** #/masters/roles: role names and the permission matrix. The Owner column is locked on. */
export function RolesPage() {
  const db = useDb();
  const canEdit = useCan('settings.edit');
  const { run, alert } = useAction();
  const [grants, setGrants] = useState(db.permissions);
  const [roles, setRoles] = useState(db.roles);
  const dirty = JSON.stringify(grants) !== JSON.stringify(db.permissions) || JSON.stringify(roles) !== JSON.stringify(db.roles);
  const toggle = (r: Role, action: string, on: boolean) =>
    setGrants((g) => ({ ...g, [r]: on ? [...g[r], action] : g[r].filter((a) => a !== action) }));
  const save = () =>
    run((d, role) => {
      saveRoles(d, role, roles);
      savePermissions(d, role, grants);
    });
  const matrixDb = { ...db, permissions: grants };
  return (
    <Page
      title="Roles & permissions"
      subtitle="What each role may do. Tasks and hand-offs go to every role allowed to do the work. The Owner can always do everything."
      actions={canEdit && <><Button label="Undo changes" variant="ghost" isDisabled={!dirty} onClick={() => { setGrants(db.permissions); setRoles(db.roles); }} /><Button label="Save" tooltip={ACTION_HELP['Save']} variant="primary" isDisabled={!dirty} onClick={save} /></>}>
      {alert}
      <Block title="Permissions">
        <OnCard padding="overflow-x-auto p-2">
          <Table hasHover density="compact">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Module</TableHeaderCell>
                <TableHeaderCell>Action</TableHeaderCell>
                {ROLES.map((r) => <TableHeaderCell key={r}>{roles[r].label}</TableHeaderCell>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {ACTIONS.map(([module, action, label], i) => (
                <TableRow key={action}>
                  <TableCell>{ACTIONS[i - 1]?.[0] === module ? '' : <Text weight="medium">{module}</Text>}</TableCell>
                  <TableCell>{label}</TableCell>
                  {ROLES.map((r) => (
                    <TableCell key={r}>
                      <CheckboxInput
                        label={`${roles[r].label}: ${label}`}
                        isLabelHidden
                        isDisabled={!canEdit || r === 'owner'}
                        value={can(matrixDb, r, action)}
                        onChange={(v) => toggle(r, action, v)}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </OnCard>
      </Block>
      <Block title="Role names">
        <Grid columns={{ minWidth: 260, max: 3 }} gap={4}>
          {ROLES.map((r) => (
            <TextInput
              key={r}
              label={ROLE_LABELS[r]}
              description={roles[r].description}
              isDisabled={!canEdit}
              value={roles[r].label}
              onChange={(v) => setRoles((x) => ({ ...x, [r]: { ...x[r], label: v } }))}
            />
          ))}
        </Grid>
      </Block>
    </Page>
  );
}
