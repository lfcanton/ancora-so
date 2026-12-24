/**
 * The provider's charge period of an attempt (contract C5 2): the UTC month of the moment the request was SENT, as `YYYY-MM`. Every attempt, retries included, gets the period of ITS OWN send time:
 * a retry after midnight UTC on the last day of a month is reserved and billed in the next month, never in the first attempt's.
 */
export const PERIOD_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

export function providerPeriod(sentAt: Date): string {
  if (!(sentAt instanceof Date) || Number.isNaN(sentAt.getTime())) throw new RangeError('providerPeriod needs a valid Date');
  const year = sentAt.getUTCFullYear();
  if (year < 1000 || year > 9999) throw new RangeError('providerPeriod needs a year with four digits');
  return `${year}-${String(sentAt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isProviderPeriod(value: unknown): value is string {
  return typeof value === 'string' && PERIOD_PATTERN.test(value);
}
