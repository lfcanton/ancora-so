/**
 * Money of the spend guard (row D12, contract C5). Every amount is an INTEGER number of micro-USD (1 USD = 1,000,000), held as a `bigint`: never a float.
 * `numeric(12,6)` in the ledger maps to micro-USD exactly (six decimals), so the database text and the guard's arithmetic agree to the last digit.
 * Pure: no I/O, no clock, no environment.
 */
export const MICRO_PER_USD = BigInt(1_000_000);

/** The largest value `numeric(12,6)` holds (999,999.999999 USD), in micro-USD. */
export const MAX_LEDGER_MICRO = BigInt(999_999_999_999);

const USD_TEXT = /^(\d{1,6})(?:\.(\d{1,6}))?$/;

/** Exact decimal text (`'5'`, `'0.5'`, `'12.345600'`, what `numeric(12,6)::text` prints) to micro-USD. Anything else (negative, exponent, more than six decimals, a float) throws. */
export function usdToMicro(text: string): bigint {
  const match = USD_TEXT.exec(text);
  if (!match) throw new RangeError(`not an amount of USD with at most 6 decimals: ${JSON.stringify(text)}`);
  const whole = BigInt(match[1] as string);
  const fraction = BigInt((match[2] ?? '').padEnd(6, '0'));
  return whole * MICRO_PER_USD + fraction;
}

/** Micro-USD to the exact six-decimal text the ledger stores (`5_000_000n` -> `'5.000000'`). Negative or out-of-range amounts throw: the ledger never holds them. */
export function microToUsd(micro: bigint): string {
  if (micro < BigInt(0) || micro > MAX_LEDGER_MICRO) throw new RangeError(`amount outside the ledger range: ${micro} micro-USD`);
  const whole = micro / MICRO_PER_USD;
  const fraction = micro % MICRO_PER_USD;
  return `${whole}.${fraction.toString().padStart(6, '0')}`;
}

/** `ceil(numerator / denominator)` for a non-negative numerator and a positive denominator: the only rounding the guard uses (always UP: a reservation never under-states a cost). */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  if (numerator < BigInt(0) || denominator <= BigInt(0)) throw new RangeError('ceilDiv needs a non-negative numerator and a positive denominator');
  return (numerator + denominator - BigInt(1)) / denominator;
}

/** Display only (logs, reports): `1_234_500n` -> `'$1.2345'`. Never parsed back. */
export function formatUsd(micro: bigint): string {
  const text = microToUsd(micro);
  return `$${text.replace(/0+$/, '').replace(/\.$/, '.0')}`;
}
