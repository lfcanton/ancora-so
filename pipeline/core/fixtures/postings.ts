/** Small builders for valid `RawPosting`s, shared by the D2 tests. */
import type { BodyOutcome, DetailsStatus, Pagination, UnchangedPosting } from '../adapter.ts';
import { buildRawPosting, type RawPostingInput } from '../normalize.ts';
import type { RawPosting } from '../rawPosting.ts';

export function postingInput(n: number, overrides: Partial<RawPostingInput> = {}): RawPostingInput {
  return {
    source: 'toy',
    externalId: `job-${n}`,
    url: `https://boards.example.com/acme/jobs/${n}`,
    applyUrl: `https://boards.example.com/acme/jobs/${n}/apply`,
    titleRaw: `Marketing Manager ${n} (m/f/d)`,
    locationRaw: 'Berlin, Germany',
    locationsRaw: [],
    workplaceRaw: null,
    employmentTypeRaw: 'Full-time',
    salaryRaw: null,
    salary: null,
    departmentRaw: 'Marketing',
    teamRaw: null,
    descriptionText: `We are hiring number ${n}.\nYou will plan campaigns.`,
    postedAt: { value: new Date('2026-12-01T00:00:00.000Z'), precision: 'day' },
    requisitionId: null,
    listed: true,
    revision: null,
    ...overrides,
  };
}

export function makePosting(n: number, overrides: Partial<RawPostingInput> = {}): RawPosting {
  return buildRawPosting(postingInput(n, overrides));
}

export function makePostings(count: number): RawPosting[] {
  return Array.from({ length: count }, (_, index) => makePosting(index + 1));
}

export const FULL_PAGINATION = (total: number | null): Pagination => ({
  pagesFetched: 1,
  totalReported: total,
  complete: true,
  skippedByAdapter: 0,
});

export const NO_DETAILS: DetailsStatus = { required: 0, succeeded: 0 };

/** A parsed, complete body of `count` valid postings. */
export function parsedBody(
  count: number,
  extra: {
    pagination?: Partial<Pagination>;
    details?: DetailsStatus;
    postings?: readonly RawPosting[];
    unchanged?: readonly UnchangedPosting[];
  } = {},
): BodyOutcome {
  const postings = extra.postings ?? makePostings(count);
  return {
    kind: 'parsed',
    postings,
    unchanged: extra.unchanged ?? [],
    pagination: { ...FULL_PAGINATION(postings.length + (extra.unchanged?.length ?? 0)), ...extra.pagination },
    details: extra.details ?? NO_DETAILS,
  };
}
