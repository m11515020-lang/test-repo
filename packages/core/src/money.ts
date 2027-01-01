/**
 * Money helpers. Every amount is an integer in the smallest currency unit (BigInt).
 * No floating point is used anywhere in this file.
 */

export const MICRO = 1_000_000n;
export const BASE_RATE_MICRO = MICRO; // 1 unit of base currency = 1,000,000 micro

export function parseMinor(value: string | bigint): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new Error('المبلغ لا يمكن أن يكون سالباً');
    return value;
  }
  if (!/^\d{1,18}$/.test(value)) {
    throw new Error(`مبلغ غير صالح: ${value}`);
  }
  return BigInt(value);
}

export function toMinorString(value: bigint): string {
  return value.toString();
}

/** Round half-up: (a * mul) / div with no float. */
export function mulDiv(a: bigint, mul: bigint, div: bigint): bigint {
  if (div === 0n) throw new Error('قسمة على صفر');
  const neg = a < 0n;
  const abs = neg ? -a : a;
  const q = (abs * mul + div / 2n) / div;
  return neg ? -q : q;
}

/** amount + percentage expressed in basis points (1000 bp = 10%). */
export function applyBasisPoints(amount: bigint, bp: number): bigint {
  return mulDiv(amount, 10000n + BigInt(bp), 10000n);
}

/** Percentage of an amount in basis points (e.g. tax = 500bp of subtotal). */
export function percentOf(amount: bigint, bp: number): bigint {
  return mulDiv(amount, BigInt(bp), 10000n);
}

const POW10 = (n: number): bigint => 10n ** BigInt(n);

/**
 * Convert an amount from one currency to another using rates to the base currency.
 * rateMicro = value of 1 major unit of that currency measured in base currency × 1e6.
 */
export function convertMinor(
  amount: bigint,
  fromMinorUnit: number,
  fromRateMicro: bigint,
  toMinorUnit: number,
  toRateMicro: bigint,
): bigint {
  if (fromRateMicro <= 0n || toRateMicro <= 0n) {
    throw new Error('سعر الصرف يجب أن يكون أكبر من صفر');
  }
  // amount * fromRate * 10^toMinor / (10^fromMinor * toRate)
  return mulDiv(
    amount * fromRateMicro,
    POW10(toMinorUnit),
    POW10(fromMinorUnit) * toRateMicro,
  );
}

/** Format a minor amount for display: 12345 (minorUnit 2) -> "123.45". */
export function formatMinor(amount: bigint, minorUnit: number): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  if (minorUnit === 0) return `${neg ? '-' : ''}${abs}`;
  const s = abs.toString().padStart(minorUnit + 1, '0');
  const cut = s.length - minorUnit;
  return `${neg ? '-' : ''}${s.slice(0, cut)}.${s.slice(cut)}`;
}
