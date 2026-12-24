/**
 * Salary (row D10b): the VALIDATION and normalisation of the STRUCTURED pay only. Pure and total. The text pay (`salaryRaw`) is never parsed (OTE and multi-tier text stay text:
 * backlog 214), nothing is converted between periods or currencies (backlog 217), a period is never inferred from the size of a number and a currency never from a country.
 *
 * A pay is kept ONLY when ALL hold: the currency is a code of the closed ISO 4217 table (`currencies.ts`, capitals); the period is `year`, `month`, `week`, `day` or `hour`
 * (`week` is real: migration 0008); at least one of `min` and `max` is present; every present amount is a positive WHOLE number that fits the integer columns
 * (`salary_min` and `salary_max` are `integer`: a fractional amount, a zero, a negative one or one above 2,147,483,647 drops the WHOLE salary, never rounded); and `min <= max`.
 */
import { CURRENCY_CODES } from './currencies.ts';
import { SALARY_PERIODS, type Salary, type SalaryPeriod } from './types.ts';

const CURRENCIES = new Set(CURRENCY_CODES);
const PERIODS = new Set<string>(SALARY_PERIODS);
/** The largest value of a PostgreSQL `integer` column. */
export const MAX_AMOUNT = 2_147_483_647;

export interface SalaryResult {
  readonly salary: Salary | null;
  /** The rule id: `salary.structured` when kept, `salary.rejected.<reason>` when a structured pay was given and dropped, empty when there was none. */
  readonly rules: readonly string[];
}

const read = (value: object, key: string): unknown => (Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined);

/** One amount: `null` for absent, `false` for an amount the rules refuse, else a positive whole number. */
function amountOf(value: unknown): number | null | false {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false;
  return value > 0 && value <= MAX_AMOUNT ? value : false;
}

export function classifySalary(value: unknown): SalaryResult {
  if (value === null || value === undefined) return { salary: null, rules: [] };
  const reject = (reason: string): SalaryResult => ({ salary: null, rules: [`salary.rejected.${reason}`] });
  if (typeof value !== 'object' || Array.isArray(value)) return reject('shape');
  const currency = read(value, 'currency');
  if (typeof currency !== 'string' || !CURRENCIES.has(currency)) return reject('currency');
  const period = read(value, 'period');
  if (typeof period !== 'string' || !PERIODS.has(period)) return reject('period');
  const min = amountOf(read(value, 'min'));
  const max = amountOf(read(value, 'max'));
  if (min === false || max === false) return reject('amount');
  if (min === null && max === null) return reject('empty');
  if (min !== null && max !== null && min > max) return reject('order');
  return { salary: { min, max, currency, period: period as SalaryPeriod }, rules: ['salary.structured'] };
}
