import { expect, test } from 'vitest';
import { inr, isAmount, kg } from './format';

test('amounts line up on the right; codes, phones and dates do not', () => {
  for (const t of [inr(0), inr(-1250.5), inr(12345678), kg(0), kg(1250.125), '5%', '18', '0', '12.5 %', '251 h 50 m', '0 h 00 m']) expect(isAmount(t), t).toBe(true);
  for (const t of ['', '—', '0904', '583101', '9000011005', '2026-12-31', 'PO-26-27-00005', '10 bags', '1,000 kg / 2,000 kg']) expect(isAmount(t), t).toBe(false);
});
