import { defineComponent, shallowRef } from 'vue';
import { useDb } from '../domain/store';
import { today } from '../domain/core';
import { DOCUMENT_KINDS, addDocument, decideDocument, removeDocument } from '../domain/services/people';
import type { Employee } from '../domain/types';
import { Block, Button, DataTable, DateField, EditDialog, SelectField, StatusLabel, useAction, useCan, useReasonDialog } from './shared';
import { PhotoField, PhotoProof } from './camera';

/** An employee's papers. Staff send their own (isOwn); on the employee's page a manager checks, adds and deletes them. */
export const Documents = defineComponent((props: { emp: Employee; isOwn?: boolean }) => {
  const { run, alert } = useAction();
  const reason = useReasonDialog();
  const form = shallowRef<{ kind: string; photo: string; expiresOn: string } | null>(null);
  return () => {
    const { emp, isOwn } = props;
    const db = useDb();
    const canDecide = useCan('hr.manage') && !isOwn;
    const canAdd = isOwn ? useCan('staff.self') : canDecide;
    const list = db.documents.filter((x) => x.employeeId === emp.id).reverse();
    const f = form.value;
    const set = (patch: Partial<NonNullable<typeof f>>) => (form.value = form.value && { ...form.value, ...patch });
    const save = () => {
      if (f && run((d, role, me) => addDocument(d, role, me, { ...f, employeeId: emp.id }))) form.value = null;
    };
    return (
      <Block title={isOwn ? 'My documents' : 'Documents'} actions={emp.active && canAdd && <Button label="Add document" tooltip="A photo of an ID, address proof, licence or other paper" onClick={() => (form.value = { kind: '', photo: '', expiresOn: '' })} />}>
        {!f && alert()}
        <DataTable
          columns={['Document', 'Status', 'Photo', '']}
          empty="No documents yet"
          rows={list.map((x) => ({
            key: x.id,
            cells: [
              <div class="flex flex-col items-start gap-0.5">{x.kind}{x.expiresOn && <span class={['text-sm', x.expiresOn < today() ? 'text-ink-red-7' : 'text-ink-gray-6']}>{x.expiresOn < today() ? 'Expired' : 'Expires'} {x.expiresOn}</span>}</div>,
              <div class="flex flex-col items-start gap-0.5"><StatusLabel status={x.status} />{x.decisionNote && <span class="text-sm text-ink-gray-6">{x.decisionNote}</span>}</div>,
              <PhotoProof photo={x.photo} title={`${x.kind}, ${emp.name}`} />,
              <div class="flex items-center gap-1">
                {canDecide && x.status === 'Pending approval' && (
                  <>
                    <Button label="Approve" tooltip="The photo is readable and belongs to this person" onClick={() => run((d, role, me) => decideDocument(d, role, me, x.id, true))} />
                    <Button label="Reject" tooltip="Ask for a better or different photo" onClick={() => reason.ask(`Reject the ${x.kind} of ${emp.name}`, (why) => run((d, role, me) => decideDocument(d, role, me, x.id, false, why)))} variant="ghost" theme="red" />
                  </>
                )}
                {isOwn && canAdd && x.status === 'Pending approval' && <Button label="Take back" tooltip="Remove this photo before it is checked" onClick={() => run((d, role, me) => removeDocument(d, role, me, x.id))} variant="ghost" />}
                {canDecide && x.status !== 'Pending approval' && <Button label="Delete" tooltip="Delete the photo for good" onClick={() => reason.ask(`Delete the ${x.kind} of ${emp.name} for good`, (why) => run((d, role, me) => removeDocument(d, role, me, x.id, why)))} variant="ghost" theme="red" />}
              </div>,
            ],
          }))}
        />
        <EditDialog title={`Add a document of ${emp.name}`} isOpen={f !== null} onClose={() => (form.value = null)} onSave={save} alert={alert()}>
          {f && (
            <>
              <SelectField label="Document" isRequired value={f.kind} onChange={(v) => set({ kind: v ?? '' })} options={DOCUMENT_KINDS} />
              <PhotoField label="Photo of the document" photo={f.photo} onPhoto={(photo) => set({ photo })} />
              <DateField label="Expires on (leave empty if it never does)" value={f.expiresOn} onChange={(v) => set({ expiresOn: v })} />
            </>
          )}
        </EditDialog>
        {reason.element()}
      </Block>
    );
  };
});
