import type { TradeTerms } from '../../domain/types';

export const inr = (n: number) => (n < 0 ? '-₹' : '₹') + Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const kg = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 }) + ' kg';
/** Whether a table cell holds an amount, so its column lines up on the right. Phone numbers, PIN and HSN codes and dates are names, not amounts. */
export const isAmount = (text: string) => /^(-?₹?(0|\d{1,3}(,\d{2,3})+|[1-9]\d{0,4})(\.\d+)?( ?(kg|%))?|\d+ h \d{2} m)$/.test(text.trim());
/** "CFR (C&F) Hyderabad" */
export const incotermText = (s: TradeTerms) => [s.incoterm === 'CFR' ? 'CFR (C&F)' : s.incoterm, s.fob].filter(Boolean).join(' ');
/** "Bag 90 × 60 × 15 cm, 50 kg each" */
export const packingText = ({ type, lengthCm, widthCm, heightCm, kgPerPackage }: TradeTerms['packing']) =>
  `${type}${lengthCm || widthCm || heightCm ? ` ${lengthCm} × ${widthCm} × ${heightCm} cm` : ''}${kgPerPackage ? `, ${kgPerPackage} kg each` : ''}`;

/** The terms as label/value rows for a detail page's Facts. */
export const termsFacts = (t: TradeTerms): [string, string][] => [
  ['Shipment date', t.shipmentDate || '—'],
  ['Payment', `${t.currency} · ${t.terms || '—'}`],
  ['Ship from → to', `${t.shipFrom || '—'} → ${t.shipTo || '—'}`],
  ['Transport', [t.shipVia, incotermText(t)].filter(Boolean).join(' · ') || '—'],
  ['Insurance', `Borne by ${t.insuranceBy.toLowerCase()}`],
  ['Packing', packingText(t.packing)],
  ['Shipping marks', t.shippingMarks || '—'],
];
