// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { resolveRoute } from '@/lib/filters';
import {
  FIXTURE_NOW,
  FIXTURE_SOURCE,
} from '@/lib/data/fixture';
import { createRolesState } from '@/lib/roles-page/controller';
import {
  ageMinutesAt,
  checkedFallbackLabel,
  loadResults,
} from '@/lib/roles-page/load';
import { RolesList } from './RolesList';

afterEach(() => {
  cleanup();
});

const OFFSETS = [
  { label: '+4:59', seconds: 4 * 60 + 59, fresh: true },
  { label: '+5:00', seconds: 5 * 60, fresh: true },
  { label: '+5:01', seconds: 5 * 60 + 1, fresh: false },
  { label: '+6 min', seconds: 6 * 60, fresh: false },
  { label: '+1 day', seconds: 24 * 60 * 60, fresh: false },
] as const;

function stateForHome() {
  const route = resolveRoute({
    pathname: '/',
    params: new URLSearchParams(),
    regionFromLocation: 'Europe',
  });
  return createRolesState(route, { regionFromLocation: 'Europe' });
}

function sourceWithFutureReceipt(verifiedAt: string) {
  const source = structuredClone(FIXTURE_SOURCE);
  source.receipts.members.p5 = {
    verified_at: verifiedAt,
    expires_at: new Date(
      Date.parse(verifiedAt) + 8 * 60 * 60 * 1000,
    ).toISOString(),
  };
  return source;
}

describe('W11-2 rendered roles row with a future verified_at', () => {
  test.each(OFFSETS)(
    'W11-2 rendered row $label: fresh row shows 1 min up to +5:00; beyond the row is absent (no fresh, no "1 min")',
    ({ seconds, fresh }) => {
      const nowMs = Date.parse(FIXTURE_NOW);
      const verifiedAt = new Date(nowMs + seconds * 1000).toISOString();
      const view = loadResults(stateForHome(), {
        now: FIXTURE_NOW,
        source: sourceWithFutureReceipt(verifiedAt),
      });
      const rows = view.rows.map((row) => ({
        ...row,
        checkedAgeMinutes: ageMinutesAt(row.verifiedAt, nowMs),
        checkedFallback: checkedFallbackLabel(row.verifiedAt),
      }));
      const { container } = render(
        <RolesList rows={rows} now={FIXTURE_NOW} />,
      );
      const title = 'Senior UX Researcher';
      if (fresh) {
        const link = screen.getByRole('link', { name: title });
        const row = link.closest('[data-row]') as HTMLElement;
        expect(row).not.toBeNull();
        const checked = row.querySelector(
          '[data-job-col="checked"]',
        ) as HTMLElement;
        expect(checked.textContent).toBe('Checked: 1 min ago');
        expect(checked.querySelector('[data-fuse-tone="best"]')).not.toBeNull();
      } else {
        expect(screen.queryByRole('link', { name: title })).toBeNull();
        expect(container.textContent).not.toContain(title);
        expect(container.textContent).not.toContain('1 min');
      }
    },
  );
});
