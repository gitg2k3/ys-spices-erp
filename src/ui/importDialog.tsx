import { defineComponent, shallowRef } from 'vue';
import { toast } from 'frappe-ui';
import { useDb } from '../domain/store';
import { can } from '../domain/permissions';
import { parseCsv } from '../domain/csv';
import { IMPORTS, importRows, type ImportKind } from '../domain/services/imports';
import { Button, EditDialog, saveCsv, useAction, useRole } from './shared';

const MAX_BYTES = 1_000_000;

/** The text of a CSV file. Excel's plain "CSV" is not UTF-8, so that is read as Windows text. */
async function readCsv(file: File): Promise<string[][]> {
  if (file.size > MAX_BYTES) throw new Error('This file is too big. Upload at most 1 MB at a time.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.includes(0) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new Error('This is not a CSV file. In Excel, use Save As and pick "CSV UTF-8".');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  return parseCsv(text);
}

/** A button and dialog to add many rows from a CSV file; shown only to roles that may add them one by one. */
export const ImportButton = defineComponent((props: { kind: ImportKind }) => {
  const { run, alert } = useAction();
  const isOpen = shallowRef(false);
  const sheet = shallowRef<string[][] | null>(null);
  const fileError = shallowRef('');
  const open = () => {
    [sheet.value, fileError.value, isOpen.value] = [null, '', true];
  };
  const pick = async (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    [sheet.value, fileError.value] = [null, ''];
    if (!file) return;
    try {
      sheet.value = await readCsv(file);
    } catch (err) {
      fileError.value = err instanceof Error ? err.message : 'This file could not be read';
    }
  };
  const save = () => {
    const rows = sheet.value;
    if (!rows) return void (fileError.value ||= 'Choose a file first');
    const count = run((d, role) => importRows(d, role, props.kind, rows));
    if (!count) return;
    isOpen.value = false;
    toast.success(`${count} row${count === 1 ? '' : 's'} added`);
  };
  return () => {
    const spec = IMPORTS[props.kind];
    if (!can(useDb(), useRole(), spec.needs)) return null;
    const count = sheet.value?.slice(1).filter((r) => r.length).length;
    return (
      <>
        <Button label="Upload" iconLeft="lucide-upload" tooltip={spec.hint} onClick={open} />
        <EditDialog title={spec.title} isOpen={isOpen.value} onClose={() => (isOpen.value = false)} onSave={save} alert={alert()}>
          <p class="text-p-base text-ink-gray-6">{spec.hint}</p>
          <p class="text-p-base text-ink-gray-6">
            Columns: {spec.columns.map(([name, , isRequired]) => (isRequired ? `${name}*` : name)).join(', ')}. Those with * are required. In Excel, save the sheet as “CSV UTF-8”.
          </p>
          <div>
            <Button label="Download template" iconLeft="lucide-download" tooltip="A file with the right columns and one example row; replace that row with your own" onClick={() => saveCsv(`${spec.title} template`, [spec.columns.map(([name]) => name), spec.columns.map(([, example]) => example)])} />
          </div>
          <label class="flex flex-col gap-1.5 text-sm text-ink-gray-6">
            File to upload
            <input type="file" accept=".csv,text/csv" class="text-base text-ink-gray-8 file:mr-2 file:h-7 file:cursor-pointer file:rounded-4 file:border-0 file:bg-surface-gray-3 file:px-2 file:text-base file:text-ink-gray-8" onChange={pick} />
          </label>
          {fileError.value && <p role="alert" class="text-ink-red-7">{fileError.value}</p>}
          {count !== undefined && <p role="status">{count} row{count === 1 ? '' : 's'} found. Save adds them all, or none if one is wrong.</p>}
        </EditDialog>
      </>
    );
  };
});
