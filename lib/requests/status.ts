/** Response status union shared by both request routes and their client hooks. */
export type RequestStatus =
  | 'sent'
  | 'limited'
  | 'ignored'
  | 'unavailable'
  | 'error';

export const REQUEST_STATUSES: readonly RequestStatus[] = [
  'sent',
  'limited',
  'ignored',
  'unavailable',
  'error',
];

export function isRequestStatus(value: unknown): value is RequestStatus {
  return (
    typeof value === 'string' &&
    (REQUEST_STATUSES as readonly string[]).includes(value)
  );
}
