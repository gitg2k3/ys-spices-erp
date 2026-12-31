import type { Db, ItemPrice, Role } from '../types';
import { assertCan } from '../permissions';
import { check, find, r2, today } from '../core';
import { upsert } from './masters';

export function savePrice(db: Db, role: Role, input: Omit<ItemPrice, 'id'>, id?: string): ItemPrice {
  assertCan(db, role, 'master.edit');
  find(db.grades, input.gradeId, 'Grade');
  if (input.partyId) {
    const p = find(db.parties, input.partyId, 'Party');
    check(p.kind === (input.kind === 'buying' ? 'supplier' : 'customer'), input.kind === 'buying' ? 'A buying price is agreed with a supplier' : 'A selling price is agreed with a customer');
  }
  check(input.rate > 0, 'Rate must be more than 0');
  check(input.validFrom, 'Enter the date the price starts');
  check(!input.validTo || input.validTo >= input.validFrom, 'The end date cannot be before the start date');
  const isSame = (p: ItemPrice) => p.kind === input.kind && p.gradeId === input.gradeId && p.partyId === input.partyId && p.validFrom === input.validFrom;
  check(!db.prices.some((p) => p.id !== id && isSame(p)), 'There is already a price starting on that date. Edit that one');
  return upsert(db, role, db.prices, 'price', { ...input, rate: r2(input.rate) }, id);
}

/** The price to offer: the party's own before the general one, then the one that started last. */
export function priceFor(db: Db, kind: ItemPrice['kind'], gradeId: string, partyId = '', date = today()): number | undefined {
  return db.prices
    .filter((p) => p.kind === kind && p.gradeId === gradeId && (!p.partyId || p.partyId === partyId) && p.validFrom <= date && (!p.validTo || p.validTo >= date))
    .sort((a, b) => Number(!!b.partyId) - Number(!!a.partyId) || b.validFrom.localeCompare(a.validFrom))[0]?.rate;
}
