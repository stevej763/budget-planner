import type { Pence } from './types';

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, decimals: boolean): Intl.NumberFormat {
  const key = `${currency}|${decimals}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals ? 2 : 0,
      maximumFractionDigits: decimals ? 2 : 0,
    });
    formatters.set(key, f);
  }
  return f;
}

/** Formats pence as currency, dropping the decimals for whole amounts unless `decimals` is forced. */
export function formatMoney(pence: Pence, currency: string, decimals?: boolean): string {
  const showDecimals = decimals ?? pence % 100 !== 0;
  return formatter(currency, showDecimals).format(pence / 100);
}

/** Parses user input like "£1,250.50", "1250" or "-20" into pence. Returns null if it isn't a number. */
export function parseMoney(input: string): Pence | null {
  const cleaned = input.replace(/[^0-9.\-]/g, '');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  const pence = Math.round(value * 100);
  // Too large to hold exactly as whole pence; the server would refuse to save it.
  return Number.isSafeInteger(pence) ? pence : null;
}

/** Plain editable form of an amount, e.g. 125050 → "1250.50". */
export function penceToInput(pence: Pence): string {
  return pence % 100 === 0 ? String(pence / 100) : (pence / 100).toFixed(2);
}

const plain0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const plain2 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Amount without a currency symbol, for dense grids: 110000 → "1,100", 4550 → "45.50". */
export function formatAmount(pence: Pence): string {
  return (pence % 100 === 0 ? plain0 : plain2).format(pence / 100);
}
