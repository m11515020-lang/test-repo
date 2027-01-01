/**
 * Display helpers. Amounts arrive as integer strings in the smallest unit —
 * they are only ever converted to a string here, never to a float.
 */
export function formatMinor(amountMinor: string, minorUnit = 2): string {
  const negative = amountMinor.startsWith('-');
  const digits = (negative ? amountMinor.slice(1) : amountMinor).padStart(minorUnit + 1, '0');
  const cut = digits.length - minorUnit;
  const body = minorUnit === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  const withSeparators = body.replace(/\B(?=(\d{3})+(?!\d)(?=\.\d+))/g, ',');
  return `${negative ? '-' : ''}${withSeparators}`;
}

export function money(amountMinor: string, currencyCode?: string, minorUnit = 2): string {
  const value = formatMinor(amountMinor, minorUnit);
  return currencyCode ? `${value} ${currencyCode}` : value;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

/** Convert a user-typed decimal string ("15.00") into integer minor units. */
export function toMinor(input: string, minorUnit = 2): string {
  const cleaned = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d*)?$/.test(cleaned)) {
    throw new Error('أدخل مبلغاً رقمياً صحيحاً');
  }
  const [whole, fraction = ''] = cleaned.split('.');
  if (fraction.length > minorUnit) {
    throw new Error(`الحد الأقصى ${minorUnit} منازل عشرية لهذه العملة`);
  }
  const padded = fraction.padEnd(minorUnit, '0');
  return `${BigInt(whole || '0')}${padded}`.replace(/^0+(?=\d)/, '');
}

/** Basis points (500 = 5%) to a human percentage string. */
export function bpToPercent(bp: number): string {
  const sign = bp < 0 ? '-' : '';
  const abs = Math.abs(bp);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0').replace(/0+$/, '');
  return `${sign}${whole}${frac ? `.${frac}` : ''}%`;
}

export function percentToBp(input: string): number {
  const cleaned = input.trim().replace('%', '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(cleaned)) throw new Error('أدخل نسبة صحيحة');
  const value = Number(cleaned);
  return Math.round(value * 100);
}

export function microRateToDisplay(rateMicro: string): string {
  return formatMinor(rateMicro, 6);
}
