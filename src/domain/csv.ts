/** One value as Excel should read it: amounts as plain numbers, long digit strings kept whole, and never a formula. */
function cell(value: unknown): string {
  let s = String(value ?? '').trim();
  if (s === '—') s = '';
  if (/^-?₹?-?\d[\d,]*(\.\d+)?$/.test(s) && /[₹,]/.test(s)) s = s.replace(/[₹,]/g, '');
  // Excel drops leading zeros and rounds past 15 digits, which would ruin account numbers.
  if (/^(0\d+|\d{12,})$/.test(s)) s = `="${s}"`;
  // Text typed by a user must not run as a formula when someone opens the file.
  else if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The byte order mark at the start tells Excel the file is UTF-8, so ₹ and names show correctly. */
export const toCsv = (rows: unknown[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n');

/** Rows of a CSV file; blank rows are kept as empty lists so row numbers match the sheet. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let value = '';
  let isQuoted = false;
  const endCell = () => {
    const v = value.trim();
    rows.at(-1)!.push(/^="\d*"$/.test(v) ? v.slice(2, -1) : /^'[=+\-@]/.test(v) ? v.slice(1) : v);
    value = '';
  };
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (isQuoted) {
      if (c !== '"') value += c;
      else if (s[i + 1] === '"') value += s[++i];
      else isQuoted = false;
    } else if (c === '"' && !value.trim()) {
      value = '';
      isQuoted = true;
    } else if (c === ',') endCell();
    else if (c === '\n') {
      endCell();
      rows.push([]);
    } else value += c;
  }
  endCell();
  return rows.map((r) => (r.every((v) => !v) ? [] : r));
}
