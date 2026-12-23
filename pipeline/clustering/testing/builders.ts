/**
 * Test builders for clustering (row D9b): members, a seeded generator and the independent reference ("oracle") the property
 * tests compare `clusterPostings` with. No `pg`, no `vitest`; every value is deterministic. Family-neutral (J17): marketing titles.
 */
import { idLess } from '../cluster.ts';
import { normaliseApplyTarget } from '../applyTarget.ts';
import { requisitionKey, salaryTextKey, workModeKey } from '../constraints.ts';
import { normaliseText } from '../text.ts';
import type { ClusterMember } from '../types.ts';

/** Structured pay as a test writes it (a number is fine here: the real key is built in SQL from the stored jsonb). */
export interface TestPay {
  readonly min: number | null;
  readonly max: number | null;
  readonly currency: string | null;
  readonly period: string | null;
}

/**
 * A member as a test writes it: ids may be numbers (turned into text), pay may be a `TestPay` or `salaryRaw` text (turned into
 * the opaque `salaryKey` by `testSalaryKey`), or `salaryKey` is given directly.
 */
export type MemberInit = Partial<Omit<ClusterMember, 'id' | 'companyId' | 'boardId'>> & {
  readonly id?: number | string;
  readonly companyId?: number | string;
  readonly boardId?: number | string;
  readonly salary?: TestPay | null;
  readonly salaryRaw?: string | null;
};

/**
 * A stand-in for the SQL key of `recompute.ts`, for the PURE tests only: the pure core compares opaque keys, so any injective
 * mapping proves the same thing. Numbers here are small; the real numeric exactness is proven against PostgreSQL.
 */
export function testSalaryKey(salary: TestPay | null | undefined, salaryRaw: string | null | undefined): string {
  if (salary !== null && salary !== undefined) return JSON.stringify(['S', salary.min === null ? null : String(Number(salary.min)), salary.max === null ? null : String(Number(salary.max)), salary.currency, salary.period]);
  return salaryTextKey(salaryRaw ?? null);
}

/** A valid member that clusters with nobody unless the test gives it evidence: own board, own apply target, own title. */
export function member(id: number | string, overrides: MemberInit = {}): ClusterMember {
  const { salary, salaryRaw, salaryKey, companyId, boardId, id: overrideId, ...rest } = overrides;
  const text = String(overrideId ?? id);
  return {
    id: text,
    companyId: String(companyId ?? 1),
    boardId: String(boardId ?? 1),
    requisitionId: null,
    applyTarget: `https://jobs.example.com/acme/${text}`,
    titleClean: `Marketing Manager ${text}`,
    workMode: null,
    salaryKey: salaryKey ?? testSalaryKey(salary, salaryRaw),
    hasDescription: true,
    ...rest,
  };
}

/** mulberry32: a tiny seeded generator, so a "random" test is the same test every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with the seeded generator; never mutates its input. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

const pick = <T>(random: () => number, values: readonly T[]): T => values[Math.floor(random() * values.length)];

/**
 * Members drawn from SMALL alphabets, so that collisions (shared requisition ids, targets, titles, pay, modes) are common and the
 * property tests actually exercise merging. Ids are 1..count.
 */
export function randomMembers(random: () => number, count: number): ClusterMember[] {
  return Array.from({ length: count }, (_, index) =>
    member(index + 1, {
      companyId: pick(random, [1, 1, 1, 2]),
      boardId: pick(random, [1, 2, 3]),
      requisitionId: pick(random, [null, null, 'R1', 'R2', ' R1 ', 'r1', '']),
      applyTarget: pick(random, [null, 'https://x.example/jobs/1', 'https://www.x.example/jobs/1/?utm_source=a', 'https://x.example/jobs/2', 'https://x.example/?gh_jid=1', 'http://x.example/jobs/1', 'https://x.example/careers?gh_jid=1', 'https://x.example/careers?gh_jid=2', 'https://x.example/careers', 'https://x.example/careers?gh_jid=1&gh_jid=2', 'https://x.example/careers?postingId=1']),
      titleClean: pick(random, ['Marketing Manager', 'marketing  manager', 'Content Lead']),
      workMode: pick(random, [null, 'remote', 'Remote', 'hybrid']),
      salary: pick(random, [null, null, { min: 1000, max: 2000, currency: 'EUR', period: 'month' }, { min: 1e3, max: 2e3, currency: 'EUR', period: 'month' }, { min: 1000, max: null, currency: 'EUR', period: 'month' }]),
      salaryRaw: pick(random, [null, null, '60k', '60K', 'competitive']),
      hasDescription: random() > 0.15,
    }),
  );
}

/**
 * The reference: the rules of `docs/briefs/row-d9b.md` decisions 2 and 3 written as a PAIRWISE predicate (O(n squared), for tests
 * only), then the connected components by repeated merging. It shares only the normalisers with the implementation, never the
 * bucketing, so agreement of the two proves the buckets compute the pairwise rule.
 */
export function referenceEdge(a: ClusterMember, b: ClusterMember): boolean {
  if (a.companyId !== b.companyId) return false;
  if (!a.hasDescription || !b.hasDescription) return false;
  if (workModeKey(a) !== workModeKey(b) || a.salaryKey !== b.salaryKey) return false;
  const ra = requisitionKey(a);
  const rb = requisitionKey(b);
  if (ra !== null && ra === rb && a.boardId !== b.boardId) return true;
  const ta = normaliseApplyTarget(a.applyTarget);
  const tb = normaliseApplyTarget(b.applyTarget);
  return ta !== null && ta === tb && normaliseText(a.titleClean) === normaliseText(b.titleClean);
}

/** `'c' + smallest id` per member, from the pairwise reference (bigint order, no number). */
export function referenceClusters(members: readonly ClusterMember[]): Map<string, string> {
  const label = new Map<string, string>(members.map((m) => [m.id, m.id]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const a of members) {
      for (const b of members) {
        if (a.id !== b.id && referenceEdge(a, b)) {
          const la = label.get(a.id) as string;
          const lb = label.get(b.id) as string;
          const low = idLess(la, lb) ? la : lb;
          for (const m of [a, b]) {
            if (label.get(m.id) !== low) {
              label.set(m.id, low);
              changed = true;
            }
          }
        }
      }
    }
  }
  return new Map([...label.entries()].map(([id, low]) => [id, `c${low}`]));
}

/** Clusters as sorted groups of ids (small ids: numbers, for readable assertions). */
export function groupsOf(keys: ReadonlyMap<string, string>): number[][] {
  const groups = new Map<string, number[]>();
  for (const [id, key] of keys) groups.set(key, [...(groups.get(key) ?? []), Number(id)]);
  return [...groups.values()].map((ids) => ids.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
}
