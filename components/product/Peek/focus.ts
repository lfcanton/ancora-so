/**
 * Where focus goes after the peek closes (R11, backlog 81).
 *
 * Prefer the row link we opened from; when it is gone (for example a filter
 * change unmounted it), land on the list's current/active row link, then on
 * its first row link. Never focus the list container (which paints the
 * browser's default ring around the whole list) or `document.body` (a no-op).
 */
export function focusAfterPeek(preferred: HTMLElement | null): boolean {
  if (
    preferred?.isConnected &&
    typeof preferred.focus === 'function'
  ) {
    preferred.focus();
    return true;
  }
  const lists = Array.from(
    document.querySelectorAll<HTMLElement>('[data-row-list]'),
  );
  for (const list of lists) {
    const active = list.querySelector<HTMLElement>(
      '[data-row][aria-current="true"] a[data-row-link]',
    );
    const first = list.querySelector<HTMLElement>('a[data-row-link]');
    const target = active ?? first;
    if (target?.isConnected) {
      target.focus();
      return true;
    }
  }
  const mainFallback = document.querySelector<HTMLElement>(
    '[data-roles-list] a[data-row-link], [data-roles-list] a[href], main a[href], main button',
  );
  if (mainFallback?.isConnected) {
    mainFallback.focus();
    return true;
  }
  return false;
}
