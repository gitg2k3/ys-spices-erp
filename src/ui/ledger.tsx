import { defineComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDb } from '../domain/store';
import { fiscalYear, today } from '../domain/core';
import type { Party } from '../domain/types';
import { partyLedger } from '../domain/services/reports';
import { Button, DataTable, DateField, EmptyState, Facts, Page, SelectField, docLink, inr } from './shared';
import { Block as DocBlock, DocHeader, End, Head, OfficeAddress, PrintPage, dash, longDate } from './printDoc';
import { ACTION_HELP } from './help';

/** The dates are kept in the address, so the printed statement and a shared link show the same period. */
function usePeriod() {
  const { from, to } = useRoute().query;
  return { from: String(from || `20${fiscalYear(today()).slice(0, 2)}-04-01`), to: String(to || today()) };
}

const balanceText = (p: Party, n: number) => {
  const [us, them] = p.kind === 'customer' ? ['Owed to us', 'In credit with us'] : ['We owe', 'In our favour'];
  return n === 0 ? 'Settled' : n > 0 ? us : them;
};

export const LedgerReport = defineComponent(() => {
  const router = useRouter();
  return () => {
    const { partyId } = useRoute().params as Record<string, string | undefined>;
    const db = useDb();
    const period = usePeriod();
    const party = db.parties.find((p) => p.id === partyId);
    const ledger = party && partyLedger(db, party.id, period.from, period.to);
    const go = (id: string | undefined, query: typeof period) => router.push({ path: `/reports/ledger${id ? `/${id}` : ''}`, query });
    return (
      <Page
        title="Party ledger"
        subtitle="Invoices, returns and payments of one supplier or customer, with a running balance."
        actions={party && <Button label="Print statement" tooltip={ACTION_HELP['Print statement']} route={`/reports/ledger/${party.id}/print?from=${period.from}&to=${period.to}`} />}>
        <div class="grid gap-4 sm:grid-cols-3">
          <SelectField
            label="Supplier or customer"
            hasSearch
            value={partyId}
            onChange={(v) => go(v ?? undefined, period)}
            options={db.parties.map((p) => ({ value: p.id, label: p.name, description: p.kind === 'customer' ? 'Customer' : 'Supplier' }))}
          />
          <DateField label="From" value={period.from} onChange={(v) => go(partyId, { ...period, from: v })} />
          <DateField label="To" value={period.to} onChange={(v) => go(partyId, { ...period, to: v })} />
        </div>
        {!party || !ledger ? (
          <EmptyState title="Pick a supplier or customer" />
        ) : (
          <>
            <Facts items={[['Opening balance', inr(ledger.opening)], ['Debit', inr(ledger.debit)], ['Credit', inr(ledger.credit)], [`Closing balance (${balanceText(party, ledger.closing).toLowerCase()})`, <span class="font-medium">{inr(ledger.closing)}</span>]]} />
            <DataTable
              columns={['Date', 'Entry', 'Number', 'Debit', 'Credit', 'Balance']}
              dateColumn="Date"
              empty="No entries in these dates"
              rows={ledger.rows.map((r) => ({ key: r.key, cells: [r.date, r.type, docLink(r.route, r.number), r.debit ? inr(r.debit) : '', r.credit ? inr(r.credit) : '', inr(r.balance)] }))}
            />
          </>
        )}
      </Page>
    );
  };
});

/** The ledger as a statement of account to send to the party. */
export const StatementPrint = defineComponent(() => () => {
  const { partyId } = useRoute().params as Record<string, string>;
  const db = useDb();
  const { from, to } = usePeriod();
  const p = db.parties.find((x) => x.id === partyId);
  if (!p) return <EmptyState title="Party not found" />;
  const ledger = partyLedger(db, p.id, from, to);
  const row = (key: string, cells: string[], isStrong = false) => (
    <tr key={key} class={['border-b border-outline-gray-1', isStrong && 'font-semibold']}>
      {cells.map((c, i) => <td key={i} class="py-2 align-top">{i < 3 ? c : <End>{c}</End>}</td>)}
    </tr>
  );
  return (
    <PrintPage backLabel="Back to ledger" backRoute={`/reports/ledger/${p.id}?from=${from}&to=${to}`} fileName={`Statement ${p.name} ${to}`}>
      <DocHeader title="STATEMENT OF ACCOUNT" date={to} />
      <div class="grid grid-cols-2 gap-8">
        <OfficeAddress c={db.company} />
        <DocBlock title="To :">
          <span class="font-semibold">{p.name}</span>
          <span>{dash(p.address)}</span>
          <span>{[p.city, p.state, p.pincode].filter(Boolean).join(', ')}</span>
          <span>GSTIN {dash(p.gstin)}</span>
        </DocBlock>
      </div>
      <div class="flex flex-col gap-0.5">
        <span class="font-semibold">{balanceText(p, ledger.closing)} :</span>
        <h2 class="text-lg font-bold">{inr(Math.abs(ledger.closing))}</h2>
        <span class="text-ink-gray-6">{longDate(from)} to {longDate(to)}</span>
      </div>
      <table class="w-full border-y-2 border-ys-red text-base">
        <thead>
          <tr class="border-b-2 border-ys-red">
            <Head>DATE</Head>
            <Head>ENTRY</Head>
            <Head>NUMBER</Head>
            <Head isEnd>DEBIT</Head>
            <Head isEnd>CREDIT</Head>
            <Head isEnd>BALANCE</Head>
          </tr>
        </thead>
        <tbody>
          {row('opening', [from, 'Opening balance', '', '', '', inr(ledger.opening)])}
          {ledger.rows.map((r) => row(r.key, [r.date, r.type, r.number, r.debit ? inr(r.debit) : '', r.credit ? inr(r.credit) : '', inr(r.balance)]))}
          {row('closing', [to, 'Closing balance', '', inr(ledger.debit), inr(ledger.credit), inr(ledger.closing)], true)}
        </tbody>
      </table>
      <span class="text-sm text-ink-gray-6">Please tell us about any difference. {[db.company.phone, db.company.email].filter(Boolean).join(' · ')}</span>
    </PrintPage>
  );
});
