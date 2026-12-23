// Row D9b: the pure clustering (contracts C4, AC-R6). Every constraint is a row of a table (edge or no edge, with the reason in
// the name); the C4 fixtures follow; then the properties (consistency, order independence, agreement with a pairwise reference),
// idempotence, ids as bigint text and the work bounds. Nothing here reads a clock for a decision; `performance.now()` only measures.
//
// What lives elsewhere (each is DATABASE behaviour, so its test is there, under the name that says what it asserts):
// - two locations of ONE posting are one member and one card: `counts.db.test.ts`;
// - a stale board never changes a key, and the stale member of a multi-location cluster leaves the card: `recompute.db.test.ts`
//   and `counts.db.test.ts` (the controlled clock);
// - pay compared exactly (numbers, currency, period) and the blank-description rule: `recompute.db.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { clusterKeyOf, clusterPostings, idLess } from './cluster.ts';
import { workModeKey } from './constraints.ts';
import { groupsOf, member, randomMembers, referenceClusters, seeded, shuffled, type MemberInit } from './testing/builders.ts';
import type { ClusterMember } from './types.ts';

/** The cluster key of a member in a result, by id (the Map is never read in order). */
const keyOf = (keys: ReadonlyMap<string, string>, id: number | string): string | undefined => keys.get(String(id));

const same = (a: ClusterMember, b: ClusterMember): boolean => {
  const keys = clusterPostings([a, b]);
  return keys.get(a.id) === keys.get(b.id);
};

/** Two members with no evidence at all; each case adds what it tests. */
const A: MemberInit = { id: 1, boardId: 1 };
const B: MemberInit = { id: 2, boardId: 2 };
const pair = (a: MemberInit, b: MemberInit) => [member(a.id ?? 1, { ...A, ...a }), member(b.id ?? 2, { ...B, ...b })] as const;

interface Case {
  readonly name: string;
  readonly a: MemberInit;
  readonly b: MemberInit;
  readonly edge: boolean;
}

const PAY = { min: 60_000, max: 80_000, currency: 'EUR', period: 'year' } as const;
const T = 'https://jobs.acme.com/roles/42';

describe('decision 2(a): a requisition id shown in both feeds', () => {
  const CASES: Case[] = [
    { name: 'equal requisition id on two boards of the company: edge', a: { requisitionId: 'R-7' }, b: { requisitionId: 'R-7' }, edge: true },
    { name: 'equal requisition id and DIFFERENT text (titles differ): edge (identity comes from the id, not the text)', a: { requisitionId: 'R-7', titleClean: 'Growth Marketer' }, b: { requisitionId: 'R-7', titleClean: 'Marketing Lead, Growth' }, edge: true },
    { name: 'equal requisition id on the SAME board: no edge (conservative)', a: { requisitionId: 'R-7' }, b: { boardId: 1, requisitionId: 'R-7' }, edge: false },
    { name: 'equal requisition id in ANOTHER company: no edge, whatever the evidence', a: { requisitionId: 'R-7' }, b: { companyId: 2, requisitionId: 'R-7' }, edge: false },
    { name: 'requisition ids differ by case: no edge (exact, case-sensitive)', a: { requisitionId: 'R-7' }, b: { requisitionId: 'r-7' }, edge: false },
    { name: 'requisition ids differ by padding only: edge (compared trimmed)', a: { requisitionId: ' R-7 ' }, b: { requisitionId: 'R-7' }, edge: true },
    { name: 'requisition ids differ: no edge', a: { requisitionId: 'R-7' }, b: { requisitionId: 'R-8' }, edge: false },
    { name: 'both blank requisition ids: no edge', a: { requisitionId: '  ' }, b: { requisitionId: '' }, edge: false },
    { name: 'both blank (spaces) and equal: no edge', a: { requisitionId: '  ' }, b: { requisitionId: '  ' }, edge: false },
    { name: 'both null: no edge', a: { requisitionId: null }, b: { requisitionId: null }, edge: false },
    { name: 'one null, one set: no edge', a: { requisitionId: null }, b: { requisitionId: 'R-7' }, edge: false },
  ];
  test.each(CASES)('$name', ({ a, b, edge }) => {
    const [x, y] = pair(a, b);
    expect(same(x, y)).toBe(edge);
  });
});

describe('decision 2(b): a posting-specific canonical apply target AND the same cleaned title', () => {
  const TITLE = { titleClean: 'Product Marketing Manager' };
  const CASES: Case[] = [
    { name: 'same target, same title: edge', a: { applyTarget: T, ...TITLE }, b: { applyTarget: T, ...TITLE }, edge: true },
    { name: 'tracking parameters, www, trailing slash and fragment around the same target: edge', a: { applyTarget: T, ...TITLE }, b: { applyTarget: `https://www.jobs.acme.com/roles/42/?utm_source=li&ref=x#top`, ...TITLE }, edge: true },
    { name: 'title equal after case, NFKC and white space: edge', a: { applyTarget: T, titleClean: 'Product Marketing  Manager' }, b: { applyTarget: T, titleClean: 'product marketing manager' }, edge: true },
    { name: 'same target, different titles (a generic careers link shared by two roles): no edge', a: { applyTarget: T, titleClean: 'Product Marketing Manager' }, b: { applyTarget: T, titleClean: 'Brand Marketer' }, edge: false },
    { name: 'same title, different gh_jid: no edge', a: { applyTarget: 'https://acme.com/careers?gh_jid=1', ...TITLE }, b: { applyTarget: 'https://acme.com/careers?gh_jid=2', ...TITLE }, edge: false },
    { name: 'same title, same gh_jid: edge', a: { applyTarget: 'https://acme.com/careers?gh_jid=1&gh_src=a', ...TITLE }, b: { applyTarget: 'https://acme.com/careers?gh_src=b&gh_jid=1', ...TITLE }, edge: true },
    { name: 'http is no target: no edge', a: { applyTarget: 'http://acme.com/careers/1', ...TITLE }, b: { applyTarget: 'http://acme.com/careers/1', ...TITLE }, edge: false },
    { name: 'root path only is no target: no edge', a: { applyTarget: 'https://acme.com/', ...TITLE }, b: { applyTarget: 'https://acme.com/', ...TITLE }, edge: false },
    { name: 'root path with a job id is still a home page: no edge', a: { applyTarget: 'https://acme.com/?gh_jid=1', ...TITLE }, b: { applyTarget: 'https://acme.com/?gh_jid=1', ...TITLE }, edge: false },
    { name: 'no apply target at all: no edge', a: { applyTarget: null, ...TITLE }, b: { applyTarget: null, ...TITLE }, edge: false },
    { name: 'same target and title on the SAME board: edge (the target is the identity)', a: { applyTarget: T, ...TITLE }, b: { boardId: 1, applyTarget: T, ...TITLE }, edge: true },
    { name: 'same target and title in ANOTHER company: no edge', a: { applyTarget: T, ...TITLE }, b: { companyId: 2, applyTarget: T, ...TITLE }, edge: false },
    { name: 'equal text only (same title, different targets, no ids): no edge, not even on one board', a: { applyTarget: `${T}-a`, ...TITLE }, b: { boardId: 1, applyTarget: `${T}-b`, ...TITLE }, edge: false },
    // D9b-1: a shared landing page is no corroboration, even with the same cleaned title
    { name: 'D9b-1: two listings (Paris, Berlin) on the same /careers page with one cleaned title: no edge', a: { applyTarget: 'https://acme.com/careers', ...TITLE }, b: { applyTarget: 'https://acme.com/careers', ...TITLE }, edge: false },
    { name: 'D9b-1: /jobs: no edge', a: { applyTarget: 'https://acme.com/jobs', ...TITLE }, b: { applyTarget: 'https://acme.com/jobs/', ...TITLE }, edge: false },
    { name: 'D9b-1: /jobs/index.html: no edge', a: { applyTarget: 'https://acme.com/jobs/index.html', ...TITLE }, b: { applyTarget: 'https://acme.com/jobs/index.html', ...TITLE }, edge: false },
    { name: 'D9b-1: a slug with no digit: no edge', a: { applyTarget: 'https://acme.com/open-positions/senior-marketer', ...TITLE }, b: { applyTarget: 'https://acme.com/open-positions/senior-marketer', ...TITLE }, edge: false },
    { name: 'D9b-1: /jobs/12345: edge', a: { applyTarget: 'https://acme.com/jobs/12345', ...TITLE }, b: { applyTarget: 'https://www.acme.com/jobs/12345/', ...TITLE }, edge: true },
    { name: 'D9b-1: a uuid last segment: edge', a: { applyTarget: 'https://jobs.lever.co/acme/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b', ...TITLE }, b: { applyTarget: 'https://jobs.lever.co/acme/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b?lever-source=x', ...TITLE }, edge: true },
    { name: 'D9b-1: gh_jid on a one-segment path: edge', a: { applyTarget: 'https://acme.com/careers?gh_jid=123', ...TITLE }, b: { applyTarget: 'https://acme.com/careers?gh_jid=123&utm_source=a', ...TITLE }, edge: true },
    // D9b-2: a query that could collapse two selectors never merges
    { name: 'D9b-2: gh_jid twice (1 then 2) against gh_jid twice (2 then 1): no edge', a: { applyTarget: 'https://acme.com/careers/9?gh_jid=1&gh_jid=2', ...TITLE }, b: { applyTarget: 'https://acme.com/careers/9?gh_jid=2&gh_jid=1', ...TITLE }, edge: false },
    { name: 'D9b-2: the same repeated gh_jid on both: still no edge (ambiguous)', a: { applyTarget: 'https://acme.com/careers/9?gh_jid=1&gh_jid=1', ...TITLE }, b: { applyTarget: 'https://acme.com/careers/9?gh_jid=1&gh_jid=1', ...TITLE }, edge: false },
    { name: 'D9b-2: postingId=1 against postingId=2 on one route: no edge', a: { applyTarget: 'https://acme.com/careers/9?postingId=1', ...TITLE }, b: { applyTarget: 'https://acme.com/careers/9?postingId=2', ...TITLE }, edge: false },
    { name: 'D9b-2: job=%FF against job=%FE: no edge', a: { applyTarget: 'https://acme.com/careers/9?job=%FF', ...TITLE }, b: { applyTarget: 'https://acme.com/careers/9?job=%FE', ...TITLE }, edge: false },
    { name: 'D9b-2: GH_JID=1 against gh_jid=1: edge (the key is case-insensitive, the target uses the lower-case name)', a: { applyTarget: 'https://acme.com/careers?GH_JID=1', ...TITLE }, b: { applyTarget: 'https://acme.com/careers?gh_jid=1', ...TITLE }, edge: true },
    { name: 'D9b-2: tracking-only queries still merge', a: { applyTarget: 'https://acme.com/careers/9?utm_source=a&fbclid=1&gclid=2', ...TITLE }, b: { applyTarget: 'https://acme.com/careers/9?mc_cid=3&_hsenc=4&trk=5', ...TITLE }, edge: true },
    // D9b-9: what the core's URL check rejects has no target
    { name: 'D9b-9: shorthand https:host: no edge', a: { applyTarget: 'https:acme.com/careers/9', ...TITLE }, b: { applyTarget: 'https:acme.com/careers/9', ...TITLE }, edge: false },
    { name: 'D9b-9: empty userinfo: no edge', a: { applyTarget: 'https://@acme.com/careers/9', ...TITLE }, b: { applyTarget: 'https://@acme.com/careers/9', ...TITLE }, edge: false },
  ];
  test.each(CASES)('$name', ({ a, b, edge }) => {
    const [x, y] = pair(a, b);
    expect(same(x, y)).toBe(edge);
  });
});

describe('decision 3: constraints on top of an edge (both must hold, else NO edge)', () => {
  const EVIDENCE = { requisitionId: 'R-7' };
  const CASES: Case[] = [
    { name: 'baseline: evidence, same everything: edge', a: EVIDENCE, b: EVIDENCE, edge: true },
    // work mode (D9b-7b: null, empty and blank all mean "not stated"; they equal each other and nothing else)
    { name: 'work mode differs: no edge', a: { ...EVIDENCE, workMode: 'remote' }, b: { ...EVIDENCE, workMode: 'hybrid' }, edge: false },
    { name: 'work mode null versus set: no edge', a: { ...EVIDENCE, workMode: null }, b: { ...EVIDENCE, workMode: 'remote' }, edge: false },
    { name: 'work mode set versus null: no edge', a: { ...EVIDENCE, workMode: 'remote' }, b: { ...EVIDENCE, workMode: null }, edge: false },
    { name: 'work mode null on both: edge (not stated equals not stated)', a: { ...EVIDENCE, workMode: null }, b: { ...EVIDENCE, workMode: null }, edge: true },
    { name: 'work mode equal after case, NFKC and padding: edge', a: { ...EVIDENCE, workMode: 'Remote' }, b: { ...EVIDENCE, workMode: '  ＲＥＭＯＴＥ ' }, edge: true },
    { name: 'work mode blank text and null are both "not stated": edge', a: { ...EVIDENCE, workMode: '  ' }, b: { ...EVIDENCE, workMode: null }, edge: true },
    { name: 'work mode empty text and blank text are both "not stated": edge', a: { ...EVIDENCE, workMode: '' }, b: { ...EVIDENCE, workMode: '    ' }, edge: true },
    { name: 'work mode blank versus a stated value: no edge (a stated value never equals a not-stated one)', a: { ...EVIDENCE, workMode: '  ' }, b: { ...EVIDENCE, workMode: 'remote' }, edge: false },
    // pay: the core compares OPAQUE keys (the database layer builds them; their exactness is proven on PostgreSQL)
    { name: 'pay keys equal: edge', a: { ...EVIDENCE, salaryKey: 'S1' }, b: { ...EVIDENCE, salaryKey: 'S1' }, edge: true },
    { name: 'pay keys differ: no edge', a: { ...EVIDENCE, salaryKey: 'S1' }, b: { ...EVIDENCE, salaryKey: 'S2' }, edge: false },
    { name: 'structured pay equal: edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY } }, edge: true },
    { name: 'structured pay, minimum differs: no edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY, min: 61_000 } }, edge: false },
    { name: 'structured pay, maximum differs: no edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY, max: 81_000 } }, edge: false },
    { name: 'structured pay, currency differs: no edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY, currency: 'GBP' } }, edge: false },
    { name: 'structured pay, period differs: no edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY, period: 'month' } }, edge: false },
    { name: 'structured pay, period differs only by case: no edge (as stored, no case folding)', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE, salary: { ...PAY, period: 'Year' } }, edge: false },
    { name: 'structured pay, open-ended versus bounded: no edge', a: { ...EVIDENCE, salary: { ...PAY, max: null } }, b: { ...EVIDENCE, salary: PAY }, edge: false },
    { name: 'structured versus text-only pay: no edge', a: { ...EVIDENCE, salary: PAY, salaryRaw: '€60-80k' }, b: { ...EVIDENCE, salary: null, salaryRaw: '€60-80k' }, edge: false },
    { name: 'text-only pay equal after normalisation: edge', a: { ...EVIDENCE, salaryRaw: '€60-80K per year' }, b: { ...EVIDENCE, salaryRaw: '  €60-80k  PER YEAR ' }, edge: true },
    { name: 'text-only pay differs: no edge', a: { ...EVIDENCE, salaryRaw: '€60-80k' }, b: { ...EVIDENCE, salaryRaw: '€60-90k' }, edge: false },
    { name: 'one with structured pay, one without: no edge', a: { ...EVIDENCE, salary: PAY }, b: { ...EVIDENCE }, edge: false },
    { name: 'one with text pay, one without: no edge', a: { ...EVIDENCE, salaryRaw: '€60k' }, b: { ...EVIDENCE }, edge: false },
    { name: 'no pay at all on both: edge', a: { ...EVIDENCE, salary: null, salaryRaw: null }, b: { ...EVIDENCE, salary: null, salaryRaw: null }, edge: true },
    { name: 'a blank pay text is no pay: edge with no pay', a: { ...EVIDENCE, salaryRaw: '  ' }, b: { ...EVIDENCE }, edge: true },
    { name: 'structured pay equal, feed texts differ: edge (the structure decides)', a: { ...EVIDENCE, salary: PAY, salaryRaw: '€60-80k' }, b: { ...EVIDENCE, salary: PAY, salaryRaw: '60.000 - 80.000 EUR' }, edge: true },
    // description
    { name: 'empty description on one side never merges, even with an equal requisition id', a: { ...EVIDENCE, hasDescription: false }, b: { ...EVIDENCE }, edge: false },
    { name: 'empty description on both sides never merges', a: { ...EVIDENCE, hasDescription: false }, b: { ...EVIDENCE, hasDescription: false }, edge: false },
    { name: 'empty description on both sides never merges by target either', a: { applyTarget: T, titleClean: 'X', hasDescription: false }, b: { applyTarget: T, titleClean: 'X', hasDescription: false }, edge: false },
  ];
  test.each(CASES)('$name', ({ a, b, edge }) => {
    const [x, y] = pair(a, b);
    expect(same(x, y)).toBe(edge);
  });

  test('a posting with an empty description has its own key', () => {
    const keys = clusterPostings([member(5, { requisitionId: 'R', hasDescription: false, boardId: 1 }), member(6, { requisitionId: 'R', boardId: 2 })]);
    expect(keyOf(keys, 5)).toBe('c5');
    expect(keyOf(keys, 6)).toBe('c6');
  });

  test('the work-mode key: "not stated" is N for null, empty and blank, and a stated value differs from it', () => {
    expect([null, '', '  ', ' ', ' 　'].map((workMode) => workModeKey({ workMode }))).toEqual(['N', 'N', 'N', 'N', 'N']);
    expect(workModeKey({ workMode: 'remote' })).not.toBe('N');
    expect(workModeKey({ workMode: 'Remote' })).toBe(workModeKey({ workMode: '  ＲＥＭＯＴＥ ' }));
  });
});

describe('the C4 fixtures (cluster identity; the database fixtures with real excerpts are in recompute.db.test.ts)', () => {
  test('two postings on two boards with one requisition id, both described: one card keyed by the smaller id', () => {
    const keys = clusterPostings([member(1, { boardId: 1, requisitionId: 'R-1' }), member(2, { boardId: 2, requisitionId: 'R-1' })]);
    expect(groupsOf(keys)).toEqual([[1, 2]]);
    expect(keyOf(keys, 2)).toBe('c1');
  });

  test('a shared requisition id merges whatever the two cleaned titles say (identity comes from the id, not the text)', () => {
    const keys = clusterPostings([
      member(1, { boardId: 1, requisitionId: 'R-1', titleClean: 'Content Marketing Manager' }),
      member(2, { boardId: 2, requisitionId: 'R-1', titleClean: 'Manager, Content Marketing (Hybrid)' }),
    ]);
    expect(groupsOf(keys)).toEqual([[1, 2]]);
  });

  test('two boards, no requisition id, one posting-specific apply target and one title: one card', () => {
    const keys = clusterPostings([
      member(1, { boardId: 1, applyTarget: `${T}?utm_source=a`, titleClean: 'Content Lead' }),
      member(2, { boardId: 2, applyTarget: `https://www.jobs.acme.com/roles/42/`, titleClean: 'Content  lead' }),
    ]);
    expect(groupsOf(keys)).toEqual([[1, 2]]);
  });

  test('D9b-1: two listings for Paris and Berlin behind one /careers link with one cleaned title: separate cards', () => {
    const keys = clusterPostings([
      member(1, { boardId: 1, applyTarget: 'https://acme.com/careers', titleClean: 'Marketing Manager' }),
      member(2, { boardId: 2, applyTarget: 'https://acme.com/careers', titleClean: 'Marketing Manager' }),
    ]);
    expect(groupsOf(keys)).toEqual([[1], [2]]);
  });

  test('templated siblings on ONE board (same title, same text, different apply_url, no shared id): separate cards', () => {
    const keys = clusterPostings([1, 2, 3].map((id) => member(id, { boardId: 1, titleClean: 'Marketing Manager', applyTarget: `https://jobs.acme.com/roles/${id}`, workMode: 'remote' })));
    expect(groupsOf(keys)).toEqual([[1], [2], [3]]);
  });

  test('templated siblings ACROSS boards (same text, different apply_url, no shared id): separate cards', () => {
    const keys = clusterPostings([1, 2, 3, 4].map((id) => member(id, { boardId: 1 + (id % 2), titleClean: 'Marketing Manager', applyTarget: `https://jobs.acme.com/roles/${id}` })));
    expect(groupsOf(keys)).toEqual([[1], [2], [3], [4]]);
  });

  test('templated siblings that DO share an apply link but differ in id query: separate', () => {
    const keys = clusterPostings([1, 2].map((id) => member(id, { boardId: 1, titleClean: 'Marketing Manager', applyTarget: `https://acme.com/careers?gh_jid=${id}` })));
    expect(groupsOf(keys)).toEqual([[1], [2]]);
  });

  test('a repost under a NEW external id (a new posting row): a separate card while the old one is live, and it replaces the old one once that closes', () => {
    const old = member(10, { boardId: 1, requisitionId: 'R-9', applyTarget: 'https://jobs.acme.com/roles/101' });
    const repost = member(11, { boardId: 1, requisitionId: 'R-9', applyTarget: 'https://jobs.acme.com/roles/102' });
    expect(clusterPostings([old, repost])).toEqual(
      new Map([
        ['10', 'c10'],
        ['11', 'c11'],
      ]),
    );
    // The old posting closes: it is no longer a member, and the repost is the card (its own id).
    expect(clusterPostings([repost])).toEqual(new Map([['11', 'c11']]));
  });

  test('the same posting reopened (same id) keeps its id, and its key when it is still the smallest', () => {
    const a = member(3, { boardId: 1, requisitionId: 'R-5' });
    const b = member(8, { boardId: 2, requisitionId: 'R-5' });
    const before = clusterPostings([a, b]);
    const whileClosed = clusterPostings([b]);
    const after = clusterPostings([b, a]);
    expect(keyOf(before, 3)).toBe('c3');
    expect(keyOf(whileClosed, 8)).toBe('c8'); // accepted: the key of the cluster follows its smallest live member
    expect(after).toEqual(before);
  });
});

describe('chains and consistency', () => {
  test('A~B by requisition id and B~C by apply target: one cluster of three, keyed by the smallest id', () => {
    const a = member(5, { boardId: 1, requisitionId: 'R-1', applyTarget: 'https://x.example/only-a', titleClean: 'Role A' });
    const b = member(3, { boardId: 2, requisitionId: 'R-1', applyTarget: 'https://x.example/shared/77', titleClean: 'Role B' });
    const c = member(9, { boardId: 3, requisitionId: null, applyTarget: 'https://x.example/shared/77/', titleClean: 'role b' });
    const keys = clusterPostings([a, b, c]);
    expect(groupsOf(keys)).toEqual([[3, 5, 9]]);
    expect([...keys.values()]).toEqual(['c3', 'c3', 'c3']);
  });

  test('A and C inconsistent on work mode: B cannot bridge them, because B has only ONE work mode', () => {
    // A~B by requisition id (both remote). C shares B's apply target and title but is hybrid: no edge B~C, so C is alone.
    const a = member(1, { boardId: 1, requisitionId: 'R-1', workMode: 'remote', titleClean: 'Lead' });
    const b = member(2, { boardId: 2, requisitionId: 'R-1', workMode: 'remote', applyTarget: 'https://x.example/shared/77', titleClean: 'Lead' });
    const c = member(3, { boardId: 2, workMode: 'hybrid', applyTarget: 'https://x.example/shared/77', titleClean: 'Lead' });
    expect(groupsOf(clusterPostings([a, b, c]))).toEqual([[1, 2], [3]]);
  });

  test('a salary difference breaks a chain the same way', () => {
    const a = member(1, { boardId: 1, requisitionId: 'R-1', salary: PAY });
    const b = member(2, { boardId: 2, requisitionId: 'R-1', salary: PAY, applyTarget: 'https://x.example/shared/77', titleClean: 'Lead' });
    const c = member(3, { boardId: 2, salary: { ...PAY, max: 90_000 }, applyTarget: 'https://x.example/shared/77', titleClean: 'Lead' });
    expect(groupsOf(clusterPostings([a, b, c]))).toEqual([[1, 2], [3]]);
  });

  test('three boards: a requisition id on two postings of ONE board and one of another merges all three (each has an edge to the other board)', () => {
    const keys = clusterPostings([member(1, { boardId: 1, requisitionId: 'R' }), member(2, { boardId: 1, requisitionId: 'R' }), member(3, { boardId: 2, requisitionId: 'R' })]);
    expect(groupsOf(keys)).toEqual([[1, 2, 3]]);
  });

  test('members of different companies never merge, whatever they share', () => {
    const shared = { requisitionId: 'R', applyTarget: T, titleClean: 'Lead', workMode: 'remote', salary: PAY };
    const keys = clusterPostings([member(1, { ...shared, companyId: 1, boardId: 1 }), member(2, { ...shared, companyId: 2, boardId: 2 }), member(3, { ...shared, companyId: 3, boardId: 3 })]);
    expect(groupsOf(keys)).toEqual([[1], [2], [3]]);
  });

  test('an empty input gives an empty map; a duplicate id is a caller bug and throws', () => {
    expect(clusterPostings([])).toEqual(new Map());
    expect(() => clusterPostings([member(1), member(1)])).toThrow(/duplicate member id 1/);
  });

  test('the key is "c" and the smallest id; clusterKeyOf agrees', () => {
    expect(clusterKeyOf('12')).toBe('c12');
  });
});

describe('D9b-3: ids are bigint text, never numbers', () => {
  const BIG = '9007199254740993'; // 2^53 + 1: a JavaScript number cannot hold it
  const LOW = '9007199254740992'; // 2^53

  test('two ids a number cannot tell apart stay two members with two keys', () => {
    expect(Number(BIG)).toBe(Number(LOW));
    const keys = clusterPostings([member(BIG), member(LOW)]);
    expect(keys.size).toBe(2);
    expect(keys.get(BIG)).toBe(`c${BIG}`);
    expect(keys.get(LOW)).toBe(`c${LOW}`);
  });

  test('a cluster of two such ids is keyed by the smaller one, exactly', () => {
    const keys = clusterPostings([member(BIG, { boardId: 1, requisitionId: 'R' }), member(LOW, { boardId: 2, requisitionId: 'R' })]);
    expect(keys.get(BIG)).toBe(`c${LOW}`);
    expect(keys.get(LOW)).toBe(`c${LOW}`);
  });

  test('the next odd id above 2^53 is not rounded to an even one', () => {
    const keys = clusterPostings([member('9007199254740995', { boardId: 1, requisitionId: 'R' }), member('9007199254740997', { boardId: 2, requisitionId: 'R' })]);
    expect([...keys.values()]).toEqual(['c9007199254740995', 'c9007199254740995']);
  });

  test('the smallest of 9 and 10 is 9 (a number order, not a text order)', () => {
    for (const order of [['9', '10'], ['10', '9']]) {
      const keys = clusterPostings(order.map((id, index) => member(id, { boardId: index + 1, requisitionId: 'R' })));
      expect([...keys.values()]).toEqual(['c9', 'c9']);
    }
    expect(idLess('9', '10')).toBe(true);
    expect(idLess('10', '9')).toBe(false);
    expect(idLess(BIG, LOW)).toBe(false);
    expect(idLess(LOW, BIG)).toBe(true);
  });

  test('the largest bigint is a valid id; anything else that is not canonical bigint text is a caller bug', () => {
    expect(clusterPostings([member('9223372036854775807')]).get('9223372036854775807')).toBe('c9223372036854775807');
    for (const id of ['9223372036854775808', '09', '-1', '1.5', '', ' 1', '1e3', 'abc', '١٢']) {
      expect(() => clusterPostings([member(1, { id })]), JSON.stringify(id)).toThrow(/not a bigint/);
    }
  });
});

describe('properties over seeded random members (small alphabets, so collisions are common)', () => {
  const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);

  test.each(SEEDS)('seed %i: the result equals the pairwise reference (no bucket logic can differ from the rules)', (seed) => {
    const members = randomMembers(seeded(seed), 70);
    expect(clusterPostings(members)).toEqual(referenceClusters(members));
  });

  test.each(SEEDS)('seed %i: every cluster has ONE company, ONE work mode, ONE pay key and no empty description', (seed) => {
    const members = randomMembers(seeded(seed * 7919), 90);
    const keys = clusterPostings(members);
    const byKey = new Map<string, ClusterMember[]>();
    for (const m of members) byKey.set(keyOf(keys, m.id) as string, [...(byKey.get(keyOf(keys, m.id) as string) ?? []), m]);
    let multi = 0;
    for (const [key, group] of byKey) {
      expect(key).toBe(`c${Math.min(...group.map((m) => Number(m.id)))}`);
      if (group.length > 1) {
        multi += 1;
        expect(new Set(group.map((m) => m.companyId)).size).toBe(1);
        expect(new Set(group.map(workModeKey)).size).toBe(1);
        expect(new Set(group.map((m) => m.salaryKey)).size).toBe(1);
        expect(group.every((m) => m.hasDescription)).toBe(true);
      }
    }
    expect(keys.size).toBe(members.length);
    // The generator is rich enough to exercise merging in most seeds (a property over singletons would prove nothing).
    if (seed === 1) expect(multi).toBeGreaterThan(0);
  });

  test('across all seeds merging does happen, and a lot of members stay alone', () => {
    let merged = 0;
    let alone = 0;
    for (const seed of SEEDS) {
      const members = randomMembers(seeded(seed), 70);
      const keys = clusterPostings(members);
      const sizes = new Map<string, number>();
      for (const key of keys.values()) sizes.set(key, (sizes.get(key) ?? 0) + 1);
      merged += [...sizes.values()].filter((size) => size > 1).length;
      alone += [...sizes.values()].filter((size) => size === 1).length;
    }
    expect(merged).toBeGreaterThan(20);
    expect(alone).toBeGreaterThan(20);
  });

  test('input order independence: 200 seeded shuffles give the identical mapping (compared by id, never by order)', () => {
    const random = seeded(2026);
    const members = randomMembers(random, 80);
    const expected = clusterPostings(members);
    expect(groupsOf(expected).some((group) => group.length > 1)).toBe(true);
    for (let round = 0; round < 200; round += 1) {
      expect(clusterPostings(shuffled(members, random))).toEqual(expected);
    }
  });

  test('idempotence: the same members give the same keys, and feeding the result back changes nothing', () => {
    const members = randomMembers(seeded(77), 80);
    const once = clusterPostings(members);
    expect(clusterPostings(members)).toEqual(once);
    // Re-running over only the cluster representatives of the result leaves each of them its own key: no key moves.
    const smallest = members.filter((m) => once.get(m.id) === `c${m.id}`);
    for (const [id, key] of clusterPostings(smallest)) expect(key).toBe(once.get(id));
  });

  test('removing a member that is NOT the smallest of its cluster never moves another posting to a different cluster', () => {
    const members = randomMembers(seeded(11), 60);
    const before = clusterPostings(members);
    const victim = members.find((m) => before.get(m.id) !== `c${m.id}`);
    expect(victim).toBeDefined();
    const after = clusterPostings(members.filter((m) => m.id !== (victim as ClusterMember).id));
    // The key is the smallest id of the cluster; losing a non-smallest member keeps it. (A bridge may split a cluster: then
    // a part gets ITS smallest id, so only the part holding the old smallest id keeps the old key.)
    for (const m of members) {
      if (m.id === (victim as ClusterMember).id) continue;
      if (before.get(m.id) === `c${m.id}`) expect(after.get(m.id)).toBe(`c${m.id}`);
    }
  });
});

describe('work bounds (linear, not pairwise, and no sort: D9b-8)', () => {
  /** n postings of one company: pairs mirrored across two boards by a requisition id, quads sharing a target and title, the rest alone. */
  function company(count: number): ClusterMember[] {
    return Array.from({ length: count }, (_, index) => {
      const id = index + 1;
      const kind = index % 5;
      if (kind === 0 || kind === 1) return member(id, { boardId: 1 + kind, requisitionId: `R-${Math.floor(index / 5)}`, titleClean: `Role ${id}` });
      if (kind === 2 || kind === 3) return member(id, { boardId: 1, applyTarget: `https://jobs.acme.com/roles/${Math.floor(index / 5)}?utm_source=${id}`, titleClean: 'Shared Title' });
      return member(id);
    });
  }

  test.each([5000, 50_000])('the key comparison of the minimum runs at most once per member for %i shuffled members (O(n), not O(n log n))', (count) => {
    const members = shuffled(company(count), seeded(count));
    let comparisons = 0;
    const counted = (a: string, b: string): boolean => {
      comparisons += 1;
      return idLess(a, b);
    };
    const keys = clusterPostings(members, counted);
    expect(keys.size).toBe(count);
    expect(new Set(keys.values()).size).toBe(count - count / 5 - count / 5); // one requisition pair and one target pair per five
    expect(comparisons).toBeGreaterThan(0);
    expect(comparisons).toBeLessThanOrEqual(count);
    // The default comparison gives the same result.
    expect(clusterPostings(members)).toEqual(keys);
  });

  test('the comparison count grows with the members: 10 times the members, at most 10 times the comparisons', () => {
    const count = (n: number) => {
      let comparisons = 0;
      clusterPostings(shuffled(company(n), seeded(n)), (a, b) => {
        comparisons += 1;
        return idLess(a, b);
      });
      return comparisons;
    };
    expect(count(50_000)).toBeLessThanOrEqual(count(5000) * 10);
  });

  test('one huge bucket in shuffled order still takes at most one comparison per member', () => {
    const members = shuffled(Array.from({ length: 20_000 }, (_, index) => member(index + 1, { boardId: 1 + (index % 2), requisitionId: 'ONE' })), seeded(3));
    let comparisons = 0;
    const keys = clusterPostings(members, (a, b) => {
      comparisons += 1;
      return idLess(a, b);
    });
    expect(new Set(keys.values())).toEqual(new Set(['c1']));
    expect(comparisons).toBeLessThanOrEqual(members.length);
  });

  test('the core carries no sort of any kind: no `.sort(` or `.toSorted(` in the code of cluster.ts', () => {
    const code = readFileSync(new URL('./cluster.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\*|\*|\/\/)/.test(line))
      .join('\n');
    expect(code).not.toMatch(/\.(sort|toSorted)\s*\(/);
  });

  test('a 5,000-posting company clusters in under 500 ms', () => {
    const members = company(5000);
    const started = performance.now();
    const keys = clusterPostings(members);
    const elapsed = performance.now() - started;
    expect(keys.size).toBe(5000);
    expect(new Set(keys.values()).size).toBe(5000 - 1000 - 1000); // 1,000 requisition pairs, 1,000 target pairs
    expect(elapsed).toBeLessThan(500);
  });

  test('a 50,000-member smoke finishes in under 5 s; the heap is reported', () => {
    const members = company(50_000);
    const before = process.memoryUsage().heapUsed;
    const started = performance.now();
    const keys = clusterPostings(members);
    const elapsed = performance.now() - started;
    const heapMiB = (process.memoryUsage().heapUsed - before) / 1048576;
    console.info(`D9b smoke: 50,000 members in ${elapsed.toFixed(0)} ms, heap +${heapMiB.toFixed(1)} MiB`);
    expect(keys.size).toBe(50_000);
    expect(elapsed).toBeLessThan(5000);
  });

  test('one huge bucket (every member shares a requisition id across two boards) is still linear', () => {
    const members = Array.from({ length: 20_000 }, (_, index) => member(index + 1, { boardId: 1 + (index % 2), requisitionId: 'ONE' }));
    const started = performance.now();
    const keys = clusterPostings(members);
    expect(performance.now() - started).toBeLessThan(500);
    expect(new Set(keys.values())).toEqual(new Set(['c1']));
  });
});
