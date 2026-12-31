import { defineComponent } from 'vue';
import { toCsv } from '../../domain/csv';
import { today } from '../../domain/core';
import { Button } from './button';

export function saveCsv(fileName: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName}.csv`;
  a.click();
  // The browser reads the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Saves a list as a CSV file, which Excel opens. The rows are worked out only when it is pressed. */
export const DownloadButton = defineComponent((props: { name: string; columns: string[]; rows: () => unknown[][] }) => () => (
  <Button label="Download" iconLeft="lucide-download" tooltip="Save this list as a file for Excel" onClick={() => saveCsv(`${props.name} ${today()}`, [props.columns, ...props.rows()])} variant="ghost" />
));
