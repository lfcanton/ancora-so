import { describe, expect, it } from 'vitest';
import { allRolesFilters, defaultFilters } from '../filters';
import { TAXONOMY } from '../taxonomy';
import { withFieldStatus } from '../../tests/fixtures/taxonomy';
import type { RoleRow } from '../../components/product/JobRow';
import {
  FIXTURE_CLOSED_ID,
  FIXTURE_EXPIRED_ID,
  FIXTURE_NOW,
  FIXTURE_PARTIAL_EXPIRY_CARD_ID,
  FIXTURE_REOPENED_ID,
  FIXTURE_SHARED_CARD_ID,
  FIXTURE_SOURCE,
  FIXTURE_UNAVAILABLE_ID,
  FIXTURE_UNKNOWN_ID,
} from './fixture';
import {
  deriveCompanyStatus,
  getCompanies,
  getJob,
  getResults,
  getTombstone,
  isExpired,
  resolveOut,
  type DataResult,
} from './index';
import { ageHours, ageMinutes } from './query';

const NOW_MS = Date.parse(FIXTURE_NOW);
const MINUTE_MS = 60 * 1000;
const ONE_MINUTE_BEFORE = new Date(NOW_MS - MINUTE_MS).toISOString();
const ONE_MINUTE_AFTER = new Date(NOW_MS + MINUTE_MS).toISOString();

function expectOk<T>(result: DataResult<T>): T {
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') {
    throw new Error(`Expected ok result, got ${result.status}`);
  }
  return result.data;
}

function facetCount(
  options: ReadonlyArray<{ value: string; count: number }>,
  value: string,
): number {
  const option = options.find((item) => item.value === value);
  if (!option) throw new Error(`Missing facet option ${value}`);
  return option.count;
}

describe('W11-2 / backlog 124: verified_at future skew', () => {
  const nowMs = Date.parse(FIXTURE_NOW);
  const HOUR_MS = 60 * 60 * 1000;
  const atSeconds = (seconds: number) =>
    new Date(nowMs + seconds * 1000).toISOString();
  const OFFSETS = [
    { label: '+4:59', seconds: 4 * 60 + 59, fresh: true },
    { label: '+5:00', seconds: 5 * 60, fresh: true },
    { label: '+5:01', seconds: 5 * 60 + 1, fresh: false },
    { label: '+6 min', seconds: 6 * 60, fresh: false },
    { label: '+1 day', seconds: 24 * 60 * 60, fresh: false },
  ] as const;

  function sourceWithBoardReceipt(verifiedAt: string) {
    const source = structuredClone(FIXTURE_SOURCE);
    source.receipts.boards['c2:ashby'] = {
      verified_at: verifiedAt,
      expires_at: new Date(Date.parse(verifiedAt) + 8 * HOUR_MS).toISOString(),
    };
    return source;
  }

  /** A member receipt verified at `verifiedAt`, still inside its 8 h window. */
  function sourceWithMemberReceipt(id: string, verifiedAt: string) {
    const source = structuredClone(FIXTURE_SOURCE);
    source.receipts.members[id] = {
      verified_at: verifiedAt,
      expires_at: new Date(Date.parse(verifiedAt) + 8 * HOUR_MS).toISOString(),
    };
    return source;
  }

  /** The same member expired at FIXTURE_NOW (verified at now - 8 h). */
  function sourceWithExpiredMember(id: string) {
    const source = structuredClone(FIXTURE_SOURCE);
    source.receipts.members[id] = {
      verified_at: new Date(nowMs - 8 * HOUR_MS).toISOString(),
      expires_at: FIXTURE_NOW,
    };
    return source;
  }

  const baselineResults = expectOk(getResults({}, { now: FIXTURE_NOW }));
  const baselineCompanies = expectOk(getCompanies({ now: FIXTURE_NOW }));
  const baselineCompany = baselineCompanies.companies.find((c) => c.id === 'c5');

  it.each(OFFSETS)(
    'age helpers at $label: +5:00 or less is 0, beyond is null/NaN',
    ({ seconds, fresh }) => {
      const verifiedAt = atSeconds(seconds);
      if (fresh) {
        expect(ageMinutes(verifiedAt, nowMs)).toBe(0);
        expect(ageHours(verifiedAt, nowMs)).toBe(0);
      } else {
        expect(ageMinutes(verifiedAt, nowMs)).toBeNull();
        expect(ageHours(verifiedAt, nowMs)).toBeNaN();
      }
    },
  );

  it.each(OFFSETS)(
    'getResults $label: fresh rows stay with age 0, beyond hides the row exactly like an expired member',
    ({ seconds, fresh }) => {
      const source = sourceWithMemberReceipt('p5', atSeconds(seconds));
      const result = expectOk(getResults({}, { now: FIXTURE_NOW, source }));
      const p5 = result.rows.find((row) => row.id === 'p5');
      if (fresh) {
        expect(p5).toBeDefined();
        expect(p5?.checked_age_minutes).toBe(0);
        expect(result.rows).toHaveLength(baselineResults.rows.length);
        expect(result.facets.total).toBe(baselineResults.facets.total);
        expect(result.facets.cities.map((o) => o.value)).toContain('Rotterdam');
      } else {
        expect(p5).toBeUndefined();
        expect(result.rows).toHaveLength(baselineResults.rows.length - 1);
        expect(result.facets.total).toBe(baselineResults.facets.total - 1);
        const expired = expectOk(
          getResults(
            {},
            {
              now: FIXTURE_NOW,
              source: sourceWithExpiredMember('p5'),
            },
          ),
        );
        expect(result).toEqual(expired);
      }
    },
  );

  it.each(OFFSETS)(
    'getJob $label: open with age 0 up to +5:00, unavailable with no time beyond, never ok',
    ({ seconds, fresh }) => {
      const source = sourceWithMemberReceipt('p5', atSeconds(seconds));
      const result = getJob('p5', { now: FIXTURE_NOW, source });
      if (fresh) {
        expect(result.status).toBe('ok');
        if (result.status !== 'ok') return;
        expect(result.data.receipt.checked_age_minutes).toBe(0);
      } else {
        expect(result.status).toBe('unavailable');
        if (result.status !== 'unavailable') return;
        expect(result.reason).toBe('expired');
        expect(result.last_checked_at).toBeNull();
        expect(result.verified_at).toBeNull();
        expect(result.expires_at).toBeNull();
        expect(result.checked_age_minutes).toBeNull();
        expect(result.title).toBe('Senior UX Researcher');
      }
    },
  );

  it.each(OFFSETS)(
    'resolveOut $label: ok up to +5:00, unavailable without a URL beyond',
    ({ seconds, fresh }) => {
      const source = sourceWithMemberReceipt('p5', atSeconds(seconds));
      const result = resolveOut('p5', 1, { now: FIXTURE_NOW, source });
      if (fresh) {
        expect(result.status).toBe('ok');
      } else {
        expect(result.status).toBe('unavailable');
        if (result.status !== 'unavailable') return;
        expect(result.reason).toBe('expired');
        expect(result.last_checked_at).toBeNull();
        expect(result.verified_at).toBeNull();
        expect(result.expires_at).toBeNull();
        expect(result.checked_age_minutes).toBeNull();
        expect(JSON.stringify(result)).not.toContain('https://');
        // Out-of-range still wins over an ahead receipt.
        expect(
          resolveOut('p5', 3, { now: FIXTURE_NOW, source }).status,
        ).toBe('notFound');
      }
    },
  );

  it.each(OFFSETS)(
    'getCompanies $label: board healthy up to +5:00, not stated beyond; member row hidden beyond',
    ({ seconds, fresh }) => {
      const verifiedAt = atSeconds(seconds);
      const boards = getCompanies({
        now: FIXTURE_NOW,
        source: sourceWithBoardReceipt(verifiedAt),
      });
      expect(boards.status).toBe('ok');
      if (boards.status === 'ok') {
        const c2 = boards.data.companies.find((item) => item.id === 'c2');
        if (fresh) {
          expect(c2?.status).toBe('active');
          expect(c2?.checked_age_hours).toBe(0);
          expect(c2?.checked_at).toBe(verifiedAt);
          expect(c2?.boards[0].verified_at).toBe(verifiedAt);
          expect(c2?.boards[0].checked_age_hours).toBe(0);
        } else {
          expect(c2?.status).toBe('unreachable');
          expect(c2?.checked_age_hours).toBeNull();
          expect(c2?.checked_at).toBeNull();
          expect(c2?.verified_at).toBeNull();
          expect(c2?.boards[0].verified_at).toBeNull();
          expect(c2?.boards[0].expires_at).toBeNull();
          expect(c2?.boards[0].checked_age_hours).toBeNull();
        }
      }

      const members = expectOk(
        getCompanies({
          now: FIXTURE_NOW,
          source: sourceWithMemberReceipt('p5', verifiedAt),
        }),
      );
      const c5 = members.companies.find((item) => item.id === 'c5');
      expect(baselineCompany?.open_roles).toBe(1);
      if (fresh) {
        expect(c5?.open_roles).toBe(1);
        expect(c5?.roles.map((role) => role.id)).toEqual(['p5']);
        expect(c5?.roles[0].checked_age_minutes).toBe(0);
      } else {
        expect(c5?.open_roles).toBe(0);
        expect(c5?.roles).toEqual([]);
      }
    },
  );
});

describe('getResults', () => {
  it('returns open rows with receipts and facets, excluding expired members', () => {
    const data = expectOk(getResults({}, { now: FIXTURE_NOW }));
    expect(data.rows.length).toBeGreaterThan(0);
    expect(data.rows.some((row) => row.id === FIXTURE_EXPIRED_ID)).toBe(false);
    expect(data.rows.some((row) => row.id === FIXTURE_CLOSED_ID)).toBe(false);
    expect(data.rows.some((row) => row.id === FIXTURE_UNAVAILABLE_ID)).toBe(
      false,
    );
    for (const row of data.rows) {
      expect(typeof row.verified_at).toBe('string');
      expect(typeof row.expires_at).toBe('string');
      expect(Date.parse(row.expires_at)).toBeGreaterThanOrEqual(NOW_MS);
      expect(Date.parse(row.expires_at) - Date.parse(row.verified_at)).toBe(
        8 * 60 * 60 * 1000,
      );
      expect(typeof row.checked_age_minutes).toBe('number');
    }
    expect(data.facets.total).toBe(data.rows.length);
    expect(data.generation).toBe(FIXTURE_SOURCE.manifest.generation);
    expect(data.cut_at).toBe(FIXTURE_SOURCE.manifest.cut_at);
  });

  it('filters by FilterState from lib/filters and free text', () => {
    const filters = {
      ...allRolesFilters(),
      roles: ['product'],
      sources: ['Lever'],
    };
    const data = expectOk(getResults({ filters }, { now: FIXTURE_NOW }));
    expect(data.rows.length).toBeGreaterThan(0);
    for (const row of data.rows) {
      expect(row.role).toBe('product');
      expect(row.source).toBe('Lever');
    }
    const text = expectOk(getResults({ q: 'diseñador' }, { now: FIXTURE_NOW }));
    expect(
      text.rows.some((row) => row.id === 'p10'),
      'accent-insensitive search finds Diseñador/a de Producto Senior',
    ).toBe(true);
  });

  it('error result for an invalid injected now', () => {
    const result = getResults({}, { now: 'not-a-date' });
    expect(result.status).toBe('error');
  });
});

describe('expiry boundary: expired at >= expires_at', () => {
  const receipt = { expires_at: FIXTURE_NOW };

  it('isExpired is false one minute before expires_at (8 h)', () => {
    expect(isExpired(receipt, ONE_MINUTE_BEFORE)).toBe(false);
  });

  it('isExpired is true at exactly expires_at (expired at >= 8 h)', () => {
    expect(isExpired(receipt, FIXTURE_NOW)).toBe(true);
  });

  it('isExpired is true one minute after expires_at', () => {
    expect(isExpired(receipt, ONE_MINUTE_AFTER)).toBe(true);
  });

  it('isExpired fails closed for a missing receipt or invalid now', () => {
    expect(isExpired(null, FIXTURE_NOW)).toBe(true);
    expect(isExpired(receipt, 'not-a-date')).toBe(true);
  });

  it('isExpired treats a verified_at more than 5 minutes ahead as expired, while +5:00 stays valid', () => {
    const nowMs = Date.parse(FIXTURE_NOW);
    const ahead = (seconds: number) => {
      const verified = new Date(nowMs + seconds * 1000).toISOString();
      return {
        verified_at: verified,
        expires_at: new Date(nowMs + (seconds + 8 * 3600) * 1000).toISOString(),
      };
    };
    expect(isExpired(ahead(4 * 60 + 59), FIXTURE_NOW)).toBe(false);
    expect(isExpired(ahead(5 * 60), FIXTURE_NOW)).toBe(false);
    expect(isExpired(ahead(5 * 60 + 1), FIXTURE_NOW)).toBe(true);
    expect(isExpired(ahead(6 * 60), FIXTURE_NOW)).toBe(true);
    expect(isExpired(ahead(24 * 60 * 60), FIXTURE_NOW)).toBe(true);
  });

  it('getJob is ok one minute before expiry and unavailable at exactly 8 h (>=)', () => {
    const before = getJob(FIXTURE_EXPIRED_ID, { now: ONE_MINUTE_BEFORE });
    expect(before.status).toBe('ok');
    const atBoundary = getJob(FIXTURE_EXPIRED_ID, { now: FIXTURE_NOW });
    expect(atBoundary.status).toBe('unavailable');
    if (atBoundary.status === 'unavailable') {
      expect(atBoundary.reason).toBe('expired');
      expect(atBoundary.last_checked_at).toBe(
        FIXTURE_SOURCE.receipts.members[FIXTURE_EXPIRED_ID].verified_at,
      );
    }
  });

  it('getJob is unavailable one minute after expiry', () => {
    const after = getJob(FIXTURE_EXPIRED_ID, { now: ONE_MINUTE_AFTER });
    expect(after.status).toBe('unavailable');
    if (after.status === 'unavailable') {
      expect(after.reason).toBe('expired');
    }
  });

  it('a card with one expired and one fresh member counts once and disappears only when both expire (boundary +-1 min)', () => {
    const cardId = FIXTURE_PARTIAL_EXPIRY_CARD_ID;
    const before = expectOk(getResults({}, { now: ONE_MINUTE_BEFORE }));
    const atBoundary = expectOk(getResults({}, { now: FIXTURE_NOW }));
    const after = expectOk(getResults({}, { now: ONE_MINUTE_AFTER }));
    for (const data of [before, atBoundary, after]) {
      const rows = data.rows.filter((row) => row.card_id === cardId);
      expect(rows).toHaveLength(1);
      // The fresh member p1 is the deterministic representative; the
      // expired-at-FIXTURE_NOW member p18 is never shown as the row.
      expect(rows[0].id).toBe('p1');
    }
    expect(before.rows.length).toBe(atBoundary.rows.length);
    expect(atBoundary.rows.length).toBe(after.rows.length);
    expect(before.facets.total).toBe(atBoundary.facets.total);

    const p1ExpiresAt = FIXTURE_SOURCE.receipts.members.p1.expires_at;
    const p1ExpiryMs = Date.parse(p1ExpiresAt);
    const justBefore = expectOk(
      getResults({}, { now: new Date(p1ExpiryMs - MINUTE_MS).toISOString() }),
    );
    const atExpiry = expectOk(getResults({}, { now: p1ExpiresAt }));
    const justAfter = expectOk(
      getResults({}, { now: new Date(p1ExpiryMs + MINUTE_MS).toISOString() }),
    );
    expect(justBefore.rows.some((row) => row.card_id === cardId)).toBe(true);
    expect(atExpiry.rows.some((row) => row.card_id === cardId)).toBe(false);
    expect(justAfter.rows.some((row) => row.card_id === cardId)).toBe(false);
  });
});

describe('expiry, everywhere', () => {
  it('counts and facets exclude expired members from members and project distinct cards', () => {
    const before = expectOk(getResults({}, { now: ONE_MINUTE_BEFORE }));
    const now = expectOk(getResults({}, { now: FIXTURE_NOW }));
    // p18 expired at FIXTURE_NOW, but its card still has fresh member p1.
    expect(before.rows.length).toBe(now.rows.length);
    expect(before.facets.total).toBe(now.facets.total);
    expect(facetCount(before.facets.roles, 'product')).toBe(
      facetCount(now.facets.roles, 'product'),
    );
    expect(facetCount(before.facets.fields, 'design')).toBe(
      facetCount(now.facets.fields, 'design'),
    );
    // p18 was the card's only Lever member and only remote member.
    expect(facetCount(before.facets.sources, 'Lever')).toBe(
      facetCount(now.facets.sources, 'Lever') + 1,
    );
    expect(facetCount(before.facets.modes, 'remote')).toBe(
      facetCount(now.facets.modes, 'remote') + 1,
    );
    // Both p1 and p18 carry a salary, so the card keeps its salary count.
    expect(before.facets.salary).toBe(now.facets.salary);
  });

  it('company role totals and status exclude expired members and agree with the card list', () => {
    const before = expectOk(getCompanies({ now: ONE_MINUTE_BEFORE }));
    const now = expectOk(getCompanies({ now: FIXTURE_NOW }));
    const beforeCompany = before.companies.find((company) => company.id === 'c20');
    const nowCompany = now.companies.find((company) => company.id === 'c20');
    expect(beforeCompany).toBeDefined();
    expect(nowCompany).toBeDefined();
    if (!beforeCompany || !nowCompany) return;
    expect(beforeCompany.open_roles).toBe(0);
    expect(beforeCompany.roles).toEqual([]);
    expect(nowCompany.open_roles).toBe(0);
    expect(nowCompany.roles).toEqual([]);
    expect(nowCompany.status).toBe('unreachable');

    const c1Before = before.companies.find((company) => company.id === 'c1');
    const c1Now = now.companies.find((company) => company.id === 'c1');
    expect(c1Before?.open_roles).toBe(c1Now?.open_roles);
    expect(
      new Set(c1Before?.roles.map((role) => role.card_id)).size,
    ).toBe(c1Before?.open_roles);
    expect(
      new Set(c1Now?.roles.map((role) => role.card_id)).size,
    ).toBe(c1Now?.open_roles);

    const totalRoles = now.companies.reduce(
      (total, company) => total + company.open_roles,
      0,
    );
    expect(totalRoles).toBe(expectOk(getResults({}, { now: FIXTURE_NOW })).rows.length);
  });

  it('company open_roles equals the list card count at every boundary the tests use', () => {
    const p1ExpiresAt = FIXTURE_SOURCE.receipts.members.p1.expires_at;
    const p1ExpiryMs = Date.parse(p1ExpiresAt);
    const moments = [
      ONE_MINUTE_BEFORE,
      FIXTURE_NOW,
      ONE_MINUTE_AFTER,
      new Date(p1ExpiryMs - MINUTE_MS).toISOString(),
      p1ExpiresAt,
      new Date(p1ExpiryMs + MINUTE_MS).toISOString(),
    ];
    for (const now of moments) {
      const list = expectOk(getResults({}, { now }));
      const companies = expectOk(getCompanies({ now }));
      const total = companies.companies.reduce(
        (sum, company) => sum + company.open_roles,
        0,
      );
      expect(total, now).toBe(list.rows.length);
      for (const company of companies.companies) {
        expect(company.open_roles, `${company.id} at ${now}`).toBe(
          new Set(company.roles.map((role) => role.card_id)).size,
        );
      }
    }
  });

  it('card-p1 members share one company', () => {
    const p1 = FIXTURE_SOURCE.results.rows.find((row) => row.id === 'p1');
    const p18 = FIXTURE_SOURCE.results.rows.find(
      (row) => row.id === FIXTURE_EXPIRED_ID,
    );
    expect(p1?.card_id).toBe(FIXTURE_PARTIAL_EXPIRY_CARD_ID);
    expect(p18?.card_id).toBe(FIXTURE_PARTIAL_EXPIRY_CARD_ID);
    expect(p1?.company_id).toBe(p18?.company_id);
  });

  it('closed similar roles exclude expired members', () => {
    const before = getJob(FIXTURE_CLOSED_ID, { now: ONE_MINUTE_BEFORE });
    const now = getJob(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(before.status).toBe('closed');
    expect(now.status).toBe('closed');
    if (before.status !== 'closed' || now.status !== 'closed') return;
    expect(
      before.similar_roles?.some((role) => role.id === FIXTURE_EXPIRED_ID),
    ).toBe(true);
    expect(
      now.similar_roles?.some((role) => role.id === FIXTURE_EXPIRED_ID),
    ).toBe(false);
    for (const role of now.similar_roles ?? []) {
      expect(Date.parse(role.expires_at)).toBeGreaterThan(NOW_MS);
    }
  });
});

describe('getJob states', () => {
  it('ok returns posting facts and receipt windows', () => {
    const data = expectOk(getJob('p1', { now: FIXTURE_NOW }));
    expect(data.job.id).toBe('p1');
    expect(data.job.title).toBe('Senior Product Designer');
    expect(data.company?.name).toBe('Lumen Health');
    expect(
      Date.parse(data.receipt.expires_at) - Date.parse(data.receipt.verified_at),
    ).toBe(8 * 60 * 60 * 1000);
    expect(data.receipt.checked_age_minutes).toBeCloseTo(72, 5);
  });

  it('unavailable for a known id that expired', () => {
    const result = getJob(FIXTURE_EXPIRED_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toBe('expired');
    expect(typeof result.last_checked_at).toBe('string');
  });

  it('unavailable for a known-ID index entry with state unavailable, carrying last checked', () => {
    const result = getJob(FIXTURE_UNAVAILABLE_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('unavailable');
    if (result.status !== 'unavailable') return;
    expect(result.reason).toBe('known_unavailable');
    const expected = new Date(NOW_MS - 10 * 60 * 60 * 1000).toISOString();
    expect(result.last_checked_at).toBe(expected);
    expect(result.checked_age_minutes).toBeCloseTo(600, 5);
  });

  it('closed for a confirmed closure tombstone', () => {
    const result = getJob(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('closed');
    if (result.status !== 'closed') return;
    expect(result.tombstone.id).toBe(FIXTURE_CLOSED_ID);
    expect(result.similar_roles?.length).toBeGreaterThan(0);
  });

  it('notFound for an id in neither the snapshot nor the known-ID index', () => {
    const result = getJob(FIXTURE_UNKNOWN_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('notFound');
  });

  it('error for an invalid injected now', () => {
    expect(getJob('p1', { now: 'not-a-date' }).status).toBe('error');
  });
});

describe('getTombstone and known-ID index', () => {
  it('returns closed for a tombstone id', () => {
    const result = getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(result.status).toBe('closed');
    if (result.status !== 'closed') return;
    expect(result.tombstone.id).toBe(FIXTURE_CLOSED_ID);
  });

  it('known-ID index closed state matches the tombstone', () => {
    const known = FIXTURE_SOURCE.manifest.known_ids.find(
      (entry) => entry.id === FIXTURE_CLOSED_ID,
    );
    expect(known?.state).toBe('closed');
    expect(
      FIXTURE_SOURCE.tombstones.entries.some(
        (entry) => entry.id === FIXTURE_CLOSED_ID,
      ),
    ).toBe(true);
  });

  it('returns notFound for an unavailable or unknown id', () => {
    expect(
      getTombstone(FIXTURE_UNAVAILABLE_ID, { now: FIXTURE_NOW }).status,
    ).toBe('notFound');
    expect(getTombstone(FIXTURE_UNKNOWN_ID, { now: FIXTURE_NOW }).status).toBe(
      'notFound',
    );
    expect(getTombstone('p1', { now: FIXTURE_NOW }).status).toBe('notFound');
  });

  it('requires now like every other function (missing, empty or undefined is an error)', () => {
    const call = getTombstone as unknown as (
      id: string,
      options?: unknown,
    ) => DataResult<never>;
    expect(call(FIXTURE_CLOSED_ID).status).toBe('error');
    expect(call(FIXTURE_CLOSED_ID, {}).status).toBe('error');
    expect(call(FIXTURE_CLOSED_ID, { now: undefined }).status).toBe('error');
    expect(
      getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW }).status,
    ).toBe('closed');
  });

  it('a reopened posting is open and not in the tombstone', () => {
    const job = getJob(FIXTURE_REOPENED_ID, { now: FIXTURE_NOW });
    expect(job.status).toBe('ok');
    expect(
      getTombstone(FIXTURE_REOPENED_ID, { now: FIXTURE_NOW }).status,
    ).toBe('notFound');
    expect(
      FIXTURE_SOURCE.tombstones.entries.some(
        (entry) => entry.id === FIXTURE_REOPENED_ID,
      ),
    ).toBe(false);
  });
});

describe('getCompanies states', () => {
  it('ok returns coverage rows with C7 statuses and receipts', () => {
    const before = expectOk(getCompanies({ now: ONE_MINUTE_BEFORE }));
    const data = expectOk(getCompanies({ now: FIXTURE_NOW }));
    expect(data.companies.length).toBe(20);
    const active = data.companies.find((company) => company.id === 'c1');
    const checking = data.companies.find((company) => company.id === 'c18');
    const unreachable = data.companies.find((company) => company.id === 'c17');
    expect(active?.status).toBe('active');
    expect(checking?.status).toBe('checking');
    expect(unreachable?.status).toBe('unreachable');
    for (const company of data.companies) {
      expect(typeof company.verified_at === 'string' || company.verified_at === null).toBe(
        true,
      );
      expect(
        typeof company.expires_at === 'string' || company.expires_at === null,
      ).toBe(true);
    }
    const c20Before = before.companies.find((company) => company.id === 'c20');
    const c20Now = data.companies.find((company) => company.id === 'c20');
    expect(c20Before?.status).toBe('active');
    expect(c20Before?.open_roles).toBe(0);
    expect(c20Now?.status).toBe('unreachable');
    expect(c20Now?.open_roles).toBe(0);
  });

  it('error for an invalid injected now', () => {
    expect(getCompanies({ now: 'not-a-date' }).status).toBe('error');
  });
});

describe('determinism and purity', () => {
  it('same input and injected now give the same output', () => {
    const filters = {
      ...defaultFilters('all'),
      roles: ['product'],
      levels: ['Senior'],
      salaryOnly: false,
    };
    const resultsA = getResults({ filters, q: 'design' }, { now: FIXTURE_NOW });
    const resultsB = getResults({ filters, q: 'design' }, { now: FIXTURE_NOW });
    expect(JSON.stringify(resultsB)).toBe(JSON.stringify(resultsA));

    const jobA = getJob('p1', { now: FIXTURE_NOW });
    const jobB = getJob('p1', { now: FIXTURE_NOW });
    expect(JSON.stringify(jobB)).toBe(JSON.stringify(jobA));

    const companiesA = getCompanies({ now: FIXTURE_NOW });
    const companiesB = getCompanies({ now: FIXTURE_NOW });
    expect(JSON.stringify(companiesB)).toBe(JSON.stringify(companiesA));

    const tombA = getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    const tombB = getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(JSON.stringify(tombB)).toBe(JSON.stringify(tombA));
  });

  it('does not mutate the input filter state', () => {
    const filters = defaultFilters('all');
    const snapshot = JSON.stringify(filters);
    getResults({ filters, q: 'designer' }, { now: FIXTURE_NOW });
    expect(JSON.stringify(filters)).toBe(snapshot);
  });
});

describe('row W1 fixes', () => {
  it('earliest_expires_at covers all active members even when the filter or search excludes them', () => {
    const p5Expires = FIXTURE_SOURCE.receipts.members.p5.expires_at;
    const filtered = expectOk(
      getResults(
        { filters: { ...allRolesFilters(), roles: ['uxui'] } },
        { now: FIXTURE_NOW },
      ),
    );
    expect(filtered.rows.some((row) => row.id === 'p5')).toBe(false);
    expect(filtered.earliest_expires_at).toBe(p5Expires);

    const none = expectOk(
      getResults({ q: 'no-such-role-xyz' }, { now: FIXTURE_NOW }),
    );
    expect(none.rows).toHaveLength(0);
    expect(none.earliest_expires_at).toBe(p5Expires);
  });

  it('now as ISO string, number ms, Date and offset string give identical results', () => {
    const ms = Date.parse(FIXTURE_NOW);
    const offset = '2026-12-20T14:00:00+02:00';
    for (const now of [ms, new Date(ms), offset] as const) {
      expect(
        JSON.stringify(getResults({}, { now })),
      ).toBe(JSON.stringify(getResults({}, { now: FIXTURE_NOW })));
      expect(JSON.stringify(getJob('p1', { now }))).toBe(
        JSON.stringify(getJob('p1', { now: FIXTURE_NOW })),
      );
      expect(JSON.stringify(getCompanies({ now }))).toBe(
        JSON.stringify(getCompanies({ now: FIXTURE_NOW })),
      );
      expect(JSON.stringify(resolveOut('p5', 1, { now }))).toBe(
        JSON.stringify(resolveOut('p5', 1, { now: FIXTURE_NOW })),
      );
    }
  });

  it('implausible now values are errors, never fresh results', () => {
    const invalid: unknown[] = [
      '1',
      '12',
      '2001',
      'not-a-date',
      '',
      0,
      -1,
      Math.floor(NOW_MS / 1000),
      NaN,
      Infinity,
      new Date(0),
      new Date('invalid'),
    ];
    for (const value of invalid) {
      const now = value as never;
      expect(
        getResults({}, { now }).status,
        `getResults now=${String(value)}`,
      ).toBe('error');
      expect(
        getJob('p1', { now }).status,
        `getJob now=${String(value)}`,
      ).toBe('error');
      expect(
        getCompanies({ now }).status,
        `getCompanies now=${String(value)}`,
      ).toBe('error');
      expect(
        resolveOut('p5', 0, { now }).status,
        `resolveOut now=${String(value)}`,
      ).toBe('error');
      expect(
        getTombstone(FIXTURE_CLOSED_ID, { now }).status,
        `getTombstone now=${String(value)}`,
      ).toBe('error');
    }
  });

  it('now before cut_at minus 5 minutes is an error for every now form', () => {
    const cutMs = Date.parse(FIXTURE_SOURCE.manifest.cut_at);
    const fiveMin = 5 * 60 * 1000;
    const earliestAllowed = cutMs - fiveMin;
    for (const now of [
      new Date(earliestAllowed).toISOString(),
      earliestAllowed,
      new Date(earliestAllowed),
    ] as const) {
      expect(getResults({}, { now }).status).toBe('ok');
    }
    const tooEarlyMs = earliestAllowed - 1;
    for (const now of [
      new Date(tooEarlyMs).toISOString(),
      tooEarlyMs,
      new Date(tooEarlyMs),
    ] as const) {
      expect(getResults({}, { now }).status).toBe('error');
      expect(getJob('p1', { now }).status).toBe('error');
      expect(getCompanies({ now }).status).toBe('error');
      expect(resolveOut('p5', 0, { now }).status).toBe('error');
    }
  });

  it('known-ID index entries expire after 7 days for unavailable and closed ids', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const p98 = FIXTURE_SOURCE.manifest.known_ids.find(
      (entry) => entry.id === FIXTURE_UNAVAILABLE_ID,
    );
    const p99 = FIXTURE_SOURCE.manifest.known_ids.find(
      (entry) => entry.id === FIXTURE_CLOSED_ID,
    );
    expect(p98).toBeDefined();
    expect(p99).toBeDefined();
    if (!p98 || !p99) return;
    const p98Left = Date.parse(p98.left_at);
    expect(getJob(FIXTURE_UNAVAILABLE_ID, { now: p98Left + 7 * DAY - MINUTE_MS }).status).toBe(
      'unavailable',
    );
    expect(getJob(FIXTURE_UNAVAILABLE_ID, { now: p98Left + 7 * DAY }).status).toBe(
      'unavailable',
    );
    expect(getJob(FIXTURE_UNAVAILABLE_ID, { now: p98Left + 7 * DAY + MINUTE_MS }).status).toBe(
      'notFound',
    );
    expect(
      resolveOut(FIXTURE_UNAVAILABLE_ID, 0, {
        now: p98Left + 7 * DAY + MINUTE_MS,
      }).status,
    ).toBe('notFound');

    const p99Closed = Date.parse(p99.left_at);
    expect(getJob(FIXTURE_CLOSED_ID, { now: p99Closed + 7 * DAY - MINUTE_MS }).status).toBe(
      'closed',
    );
    expect(getJob(FIXTURE_CLOSED_ID, { now: p99Closed + 7 * DAY }).status).toBe(
      'closed',
    );
    expect(getJob(FIXTURE_CLOSED_ID, { now: p99Closed + 7 * DAY + MINUTE_MS }).status).toBe(
      'notFound',
    );
    expect(
      getTombstone(FIXTURE_CLOSED_ID, { now: p99Closed + 7 * DAY }).status,
    ).toBe('closed');
    expect(
      getTombstone(FIXTURE_CLOSED_ID, {
        now: p99Closed + 7 * DAY + MINUTE_MS,
      }).status,
    ).toBe('notFound');
    expect(
      resolveOut(FIXTURE_CLOSED_ID, 0, {
        now: p99Closed + 7 * DAY + MINUTE_MS,
      }).status,
    ).toBe('notFound');

    const thirtyDaysLater = NOW_MS + 30 * DAY;
    expect(getJob(FIXTURE_UNAVAILABLE_ID, { now: thirtyDaysLater }).status).toBe(
      'notFound',
    );
    expect(getJob(FIXTURE_CLOSED_ID, { now: thirtyDaysLater }).status).toBe(
      'notFound',
    );
    expect(
      getTombstone(FIXTURE_CLOSED_ID, { now: thirtyDaysLater }).status,
    ).toBe('notFound');
    expect(
      resolveOut(FIXTURE_UNAVAILABLE_ID, 0, { now: thirtyDaysLater }).status,
    ).toBe('notFound');
    expect(
      resolveOut(FIXTURE_CLOSED_ID, 0, { now: thirtyDaysLater }).status,
    ).toBe('notFound');
  });

  it('resolveOut returns the applied location URL and never a URL for expired members', () => {
    const ok = resolveOut('p5', 1, { now: FIXTURE_NOW });
    expect(ok.status).toBe('ok');
    if (ok.status === 'ok') {
      expect(ok.data.url).toBe(FIXTURE_SOURCE.details.p5.apply_url);
      expect(ok.data.location_index).toBe(1);
      expect(ok.data.company).toBe('Orbit Freight');
      expect(ok.data.url.startsWith('https://careers.')).toBe(true);
      expect(ok.data.url).toContain('.example/');
    }

    const expired = resolveOut(FIXTURE_EXPIRED_ID, 0, { now: FIXTURE_NOW });
    expect(expired.status).toBe('unavailable');
    if (expired.status === 'unavailable') {
      expect(expired.reason).toBe('expired');
    }
    expect(JSON.stringify(expired)).not.toContain('https://');

    const expiredBefore = resolveOut(FIXTURE_EXPIRED_ID, 0, {
      now: ONE_MINUTE_BEFORE,
    });
    expect(expiredBefore.status).toBe('ok');

    const knownUnavailable = resolveOut(FIXTURE_UNAVAILABLE_ID, 0, {
      now: FIXTURE_NOW,
    });
    expect(knownUnavailable.status).toBe('unavailable');
    if (knownUnavailable.status === 'unavailable') {
      expect(knownUnavailable.reason).toBe('known_unavailable');
    }

    const closed = resolveOut(FIXTURE_CLOSED_ID, 0, { now: FIXTURE_NOW });
    expect(closed.status).toBe('closed');

    const unknown = resolveOut(FIXTURE_UNKNOWN_ID, 0, { now: FIXTURE_NOW });
    expect(unknown.status).toBe('notFound');

    expect(resolveOut('p5', 3, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', -1, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', NaN, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', '1abc', { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', 1.5, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', '0', { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p5', 0, { now: 'garbage' }).status).toBe('error');
  });

  it('resolveOut: posting-level apply_url; omitted loc for any posting and only for a no-location posting', () => {
    for (const id of ['p5', 'p22', 'p31']) {
      const result = resolveOut(id, undefined, { now: FIXTURE_NOW });
      expect(result.status, id).toBe('ok');
      if (result.status === 'ok') {
        expect(result.data.url, id).toBe(FIXTURE_SOURCE.details[id].apply_url);
      }
    }
    // Every in-range loc of a multi-location posting resolves to the same
    // posting apply_url.
    for (const index of [0, 1, 2]) {
      const result = resolveOut('p22', index, { now: FIXTURE_NOW });
      expect(result.status, `loc ${index}`).toBe('ok');
      if (result.status === 'ok') {
        expect(result.data.url, `loc ${index}`).toBe(
          FIXTURE_SOURCE.details.p22.apply_url,
        );
      }
    }
    // A posting with no location answers only the form without loc.
    expect(FIXTURE_SOURCE.details.p31.locations).toEqual([]);
    expect(resolveOut('p31', 0, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut('p31', 1, { now: FIXTURE_NOW }).status).toBe('notFound');
    // Fault cases: unknown id, expired member, out of range, closed.
    expect(resolveOut(FIXTURE_UNKNOWN_ID, undefined, { now: FIXTURE_NOW }).status).toBe(
      'notFound',
    );
    const expired = resolveOut(FIXTURE_EXPIRED_ID, undefined, {
      now: FIXTURE_NOW,
    });
    expect(expired.status).toBe('unavailable');
    if (expired.status === 'unavailable') expect(expired.reason).toBe('expired');
    expect(resolveOut('p22', 3, { now: FIXTURE_NOW }).status).toBe('notFound');
    expect(resolveOut(FIXTURE_CLOSED_ID, undefined, { now: FIXTURE_NOW }).status).toBe(
      'closed',
    );
  });

  it('returned data can be mutated without changing the next call', () => {
    const job = expectOk(getJob('p1', { now: FIXTURE_NOW }));
    job.job.title = 'Mutated';
    job.job.locations[0].city = 'Nowhere';
    job.job.apply_url = 'https://evil.example/';
    if (job.company) job.company.name = 'Mutated company';
    const jobAgain = expectOk(getJob('p1', { now: FIXTURE_NOW }));
    expect(jobAgain.job.title).toBe('Senior Product Designer');
    expect(jobAgain.job.locations[0].city).toBe('Berlin');
    expect(jobAgain.job.apply_url).toContain(
      'careers.lumenhealth.example',
    );
    expect(jobAgain.company?.name).toBe('Lumen Health');

    const results = expectOk(getResults({}, { now: FIXTURE_NOW }));
    results.rows[0].title = 'Mutated';
    results.rows[0].locations[0].city = 'Nowhere';
    results.facets.roles[0].label = 'Mutated';
    results.facets.roles.push({ value: 'x', label: 'X', count: 1 });
    const resultsAgain = expectOk(getResults({}, { now: FIXTURE_NOW }));
    expect(resultsAgain.rows[0].title).not.toBe('Mutated');
    expect(resultsAgain.rows[0].locations[0].city).not.toBe('Nowhere');
    expect(resultsAgain.facets.roles[0].label).not.toBe('Mutated');
    expect(resultsAgain.facets.roles.some((option) => option.value === 'x')).toBe(
      false,
    );

    const tomb = getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(tomb.status).toBe('closed');
    if (tomb.status === 'closed') {
      tomb.tombstone.title = 'Mutated';
      tomb.tombstone.similar_ids.push('p999');
    }
    const tombAgain = getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW });
    expect(tombAgain.status).toBe('closed');
    if (tombAgain.status === 'closed') {
      expect(tombAgain.tombstone.title).not.toBe('Mutated');
      expect(tombAgain.tombstone.similar_ids).not.toContain('p999');
    }

    const out = resolveOut('p5', 0, { now: FIXTURE_NOW });
    expect(out.status).toBe('ok');
    if (out.status === 'ok') out.data.url = 'https://evil.example/';
    const outAgain = resolveOut('p5', 0, { now: FIXTURE_NOW });
    expect(outAgain.status).toBe('ok');
    if (outAgain.status === 'ok') {
      expect(outAgain.data.url).toBe(FIXTURE_SOURCE.details.p5.apply_url);
    }
  });

  it('facet options come only from visible rows at the cut', () => {
    const now = expectOk(getResults({}, { now: FIXTURE_NOW }));
    expect(now.facets.cities.some((option) => option.value === 'Auckland')).toBe(
      false,
    );
    expect(now.facets.countries.some((option) => option.value === 'NZ')).toBe(
      false,
    );
    expect(
      now.facets.industries.some((option) => option.value === 'Gaming'),
    ).toBe(false);
    const before = expectOk(getResults({}, { now: ONE_MINUTE_BEFORE }));
    expect(
      before.facets.cities.some((option) => option.value === 'Auckland'),
    ).toBe(true);
    expect(
      FIXTURE_SOURCE.results.facets.industries.some(
        (option) => option.value === 'Gaming',
      ),
    ).toBe(false);
    expect(JSON.stringify(now)).not.toContain('apply_url');
  });

  it('distinct cards: a shared card appears once in rows and facets, representative freshest then id', () => {
    const data = expectOk(getResults({}, { now: FIXTURE_NOW }));
    const shared = data.rows.filter(
      (row) => row.card_id === FIXTURE_SHARED_CARD_ID,
    );
    expect(shared).toHaveLength(1);
    // p2 and p22 share the same receipt freshness; the smaller id wins.
    expect(shared[0].id).toBe('p2');
    expect(new Set(data.rows.map((row) => row.card_id)).size).toBe(
      data.rows.length,
    );
    expect(data.facets.total).toBe(data.rows.length);
    expect(facetCount(data.facets.fields, 'design')).toBe(data.rows.length);

    // Filtering to a location only p22 has selects p22 as representative.
    const stockholm = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), cities: ['Stockholm'] },
        },
        { now: FIXTURE_NOW },
      ),
    );
    expect(
      stockholm.rows.find((row) => row.card_id === FIXTURE_SHARED_CARD_ID)?.id,
    ).toBe('p22');

    // Feed and customer/product role facets still count the shared card once.
    const product = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), sources: ['Ashby'] },
        },
        { now: FIXTURE_NOW },
      ),
    );
    expect(
      product.rows.filter((row) => row.card_id === FIXTURE_SHARED_CARD_ID),
    ).toHaveLength(1);
  });

  it('getJob, resolveOut and company role rows expose field', () => {
    const job = expectOk(getJob('p1', { now: FIXTURE_NOW }));
    expect(job.job.field).toBe('design');

    const out = resolveOut('p5', 0, { now: FIXTURE_NOW });
    expect(out.status).toBe('ok');
    if (out.status === 'ok') expect(out.data.field).toBe('design');

    const companies = expectOk(getCompanies({ now: FIXTURE_NOW }));
    let rows = 0;
    for (const company of companies.companies) {
      for (const role of company.roles) {
        rows += 1;
        expect(role.field).toBe('design');
        expect(role.card_id.length).toBeGreaterThan(0);
      }
      expect(company.open_roles).toBe(company.roles.length);
    }
    expect(rows).toBeGreaterThan(0);
  });

  it('taxonomy revision mismatch makes every read an error, fail closed', () => {
    const source = structuredClone(FIXTURE_SOURCE);
    source.manifest.taxonomy_revision = 'not-the-active-revision';
    expect(getResults({}, { now: FIXTURE_NOW, source }).status).toBe('error');
    expect(getJob('p1', { now: FIXTURE_NOW, source }).status).toBe('error');
    expect(getCompanies({ now: FIXTURE_NOW, source }).status).toBe('error');
    expect(
      getTombstone(FIXTURE_CLOSED_ID, { now: FIXTURE_NOW, source }).status,
    ).toBe('error');
    expect(resolveOut('p5', 0, { now: FIXTURE_NOW, source }).status).toBe(
      'error',
    );
  });

  it('reconciles filters.roles with scope: scope wins, empty or equal roles ok, mismatch error', () => {
    const scope = { fields: ['design'], roles: ['product'] };
    const withScopeOnly = expectOk(
      getResults({ scope }, { now: FIXTURE_NOW }),
    );
    const withEqual = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), roles: ['product'] },
          scope,
        },
        { now: FIXTURE_NOW },
      ),
    );
    expect(JSON.stringify(withEqual)).toBe(JSON.stringify(withScopeOnly));
    expect(withScopeOnly.rows.length).toBeGreaterThan(0);
    for (const row of withScopeOnly.rows) expect(row.role).toBe('product');

    const mismatch = getResults(
      {
        filters: { ...allRolesFilters(), roles: ['ops'] },
        scope,
      },
      { now: FIXTURE_NOW },
    );
    expect(mismatch.status).toBe('error');

    const inputScope = { fields: ['design'], roles: ['product'] };
    const snapshot = JSON.stringify(inputScope);
    getResults({ scope: inputScope }, { now: FIXTURE_NOW });
    expect(JSON.stringify(inputScope)).toBe(snapshot);
  });

  it('getCompanies open-role totals take an optional scope and count distinct cards', () => {
    const all = expectOk(getCompanies({ now: FIXTURE_NOW }));
    const scoped = expectOk(
      getCompanies({
        now: FIXTURE_NOW,
        scope: { fields: ['design'], roles: ['product'] },
      }),
    );
    const allTotal = all.companies.reduce(
      (total, company) => total + company.open_roles,
      0,
    );
    expect(allTotal).toBe(
      expectOk(getResults({}, { now: FIXTURE_NOW })).rows.length,
    );
    let scopedTotal = 0;
    for (const company of scoped.companies) {
      expect(company.open_roles).toBe(company.roles.length);
      expect(new Set(company.roles.map((role) => role.card_id)).size).toBe(
        company.open_roles,
      );
      for (const role of company.roles) expect(role.role).toBe('product');
      scopedTotal += company.open_roles;
    }
    const expectedScoped = expectOk(
      getResults(
        {
          filters: { ...allRolesFilters(), roles: ['product'] },
        },
        { now: FIXTURE_NOW },
      ),
    );
    expect(scopedTotal).toBe(expectedScoped.rows.length);
    expect(scopedTotal).toBeLessThan(allTotal);

    const badScope = getCompanies({
      now: FIXTURE_NOW,
      scope: { fields: ['missing'], roles: [] },
    });
    expect(badScope.status).toBe('error');
  });

  it('result rows still map to the RoleRow shape the UI reads', () => {
    const data = expectOk(getResults({}, { now: FIXTURE_NOW }));
    const row = data.rows[0];
    const mapped: RoleRow = {
      id: row.id,
      title: row.title,
      company: row.company,
      logo: row.logo,
      locations: row.locations.map((location) => location.city),
      workMode: row.work_mode,
      remoteFrom: row.remote_from,
      remoteCountries: row.remote_countries,
      placeCountries: row.place_countries,
      level: row.level,
      salary: row.salary_text,
      postedAt: row.posted_at,
      firstSeenAt: row.first_seen_at,
      checkedAgeMinutes: row.checked_age_minutes,
      href: row.href,
    };
    expect(mapped.id).toBe(row.id);
    expect(mapped.title.length).toBeGreaterThan(0);
    expect(Array.isArray(mapped.locations)).toBe(true);
    expect(typeof row.card_id).toBe('string');
    expect(row.field).toBe('design');
  });

  it('W1b-3a: a later or withdrawn field or role in an explicit scope, or flat role filter, is an error', () => {
    const fieldKey = TAXONOMY.fields[0].key;
    const roleKey = TAXONOMY.roles[0].key;
    for (const status of ['later', 'withdrawn'] as const) {
      const taxonomy = withFieldStatus(TAXONOMY, fieldKey, status);
      const options = {
        now: FIXTURE_NOW,
        source: FIXTURE_SOURCE,
        taxonomy,
      };
      expect(
        getResults({ scope: { fields: [fieldKey], roles: [] } }, options)
          .status,
        `field scope ${status}`,
      ).toBe('error');
      expect(
        getResults(
          { scope: { fields: [fieldKey], roles: [roleKey] } },
          options,
        ).status,
        `role scope ${status}`,
      ).toBe('error');
      expect(
        getResults(
          {
            filters: { ...allRolesFilters(), roles: [roleKey] },
          },
          options,
        ).status,
        `flat role filter ${status}`,
      ).toBe('error');
    }
  });

  it('W1b-3b: shuffled member order and a deep-frozen source give identical results', () => {
    const fieldKey = TAXONOMY.fields[0].key;
    const roleKey = TAXONOMY.roles[0].key;
    const scope = { fields: [fieldKey], roles: [roleKey] };
    const shuffle = <T,>(items: readonly T[], seed: number): T[] => {
      const copy = [...items];
      let state = seed >>> 0;
      for (let index = copy.length - 1; index > 0; index -= 1) {
        state = (state * 1664525 + 1013904223) >>> 0;
        const swap = state % (index + 1);
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
      }
      return copy;
    };
    const deepFreeze = <T,>(value: T): T => {
      if (value !== null && typeof value === 'object') {
        for (const key of Object.keys(value as Record<string, unknown>)) {
          deepFreeze((value as Record<string, unknown>)[key]);
        }
        Object.freeze(value);
      }
      return value;
    };
    const baselineSource = deepFreeze(structuredClone(FIXTURE_SOURCE));
    const shuffledSource = structuredClone(FIXTURE_SOURCE);
    shuffledSource.results.rows = shuffle(shuffledSource.results.rows, 42);
    deepFreeze(shuffledSource);

    const optionsA = {
      now: FIXTURE_NOW,
      source: baselineSource,
    };
    const optionsB = {
      now: FIXTURE_NOW,
      source: shuffledSource,
    };
    expect(
      JSON.stringify(
        getResults({ filters: allRolesFilters(), q: 'senior' }, optionsB),
      ),
    ).toBe(
      JSON.stringify(
        getResults({ filters: allRolesFilters(), q: 'senior' }, optionsA),
      ),
    );
    expect(
      JSON.stringify(getResults({ scope }, optionsB)),
    ).toBe(JSON.stringify(getResults({ scope }, optionsA)));
    expect(JSON.stringify(getCompanies(optionsB))).toBe(
      JSON.stringify(getCompanies(optionsA)),
    );
  });

  it('W1b-3c: filters.roles equal to scope.roles in a different order is accepted', () => {
    const fieldKey = TAXONOMY.fields[0].key;
    const roleA = TAXONOMY.roles[0].key;
    const roleB = TAXONOMY.roles[1].key;
    const scope = { fields: [fieldKey], roles: [roleA, roleB] };
    const scopeOnly = expectOk(
      getResults({ scope }, { now: FIXTURE_NOW }),
    );
    const reorderedFilters = expectOk(
      getResults(
        {
          scope,
          filters: { ...allRolesFilters(), roles: [roleB, roleA] },
        },
        { now: FIXTURE_NOW },
      ),
    );
    expect(JSON.stringify(reorderedFilters)).toBe(JSON.stringify(scopeOnly));
  });

  it('company status per C7: checking only for candidate-only boards; no or gone boards are unreachable', () => {
    expect(deriveCompanyStatus([])).toBe('unreachable');
    expect(deriveCompanyStatus([{ tier: 'gone', fresh: false }])).toBe(
      'unreachable',
    );
    expect(deriveCompanyStatus([{ tier: 'candidate', fresh: false }])).toBe(
      'checking',
    );
    expect(
      deriveCompanyStatus([
        { tier: 'candidate', fresh: false },
        { tier: 'gone', fresh: false },
      ]),
    ).toBe('unreachable');
    expect(
      deriveCompanyStatus([
        { tier: 'candidate', fresh: false },
        { tier: 'active', fresh: false },
      ]),
    ).toBe('unreachable');
    expect(deriveCompanyStatus([{ tier: 'active', fresh: true }])).toBe(
      'active',
    );
    expect(
      deriveCompanyStatus([
        { tier: 'watching', fresh: false },
        { tier: 'candidate', fresh: false },
      ]),
    ).toBe('unreachable');
  });
});