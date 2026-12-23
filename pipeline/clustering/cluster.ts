/**
 * Clustering (row D9b, contracts C4). PURE: no I/O, no clock, no randomness; the result depends on the SET of members, never
 * on the order they are given in.
 *
 * An edge exists between two members only with ONE of these pieces of identity evidence, and only if BOTH constraints hold:
 *
 * Evidence
 * - (a) requisition id: both have the same non-blank requisition id (trimmed, exact, case-sensitive) and they are on
 *   DIFFERENT boards of the same company ("shown in both feeds"). Two postings of one board with one requisition id do not
 *   merge by this rule alone (conservative; backlog line).
 * - (b) canonical apply target: both have the same normalised apply target (`normaliseApplyTarget`) AND the same cleaned
 *   title (after `normaliseText`). The title guard is the Lead's verification rule: a generic careers-page link shared by
 *   different roles must not merge them. Equal text alone never merges, not even on one board.
 * Constraints (both must hold, else no edge)
 * - same work mode (`workModeKey`), same salary (`salaryKey`), and BOTH members have a non-empty description (a posting
 *   without one never clusters: its key is its own id).
 * And always: the same company.
 *
 * Because every constraint is one string key compared for equality, a chain A~B~C can only join members with the same keys,
 * so connected components are consistent by construction (`cluster.test.ts` proves it by property). Members are bucketed
 * by (company, work mode, salary, evidence) and each bucket is joined in one pass, so the cost is LINEAR in the number of
 * members: there is no pairing of members, and NO SORT of any kind (D9b-8): the smallest id of a cluster comes from one linear
 * pass, and the result is a `Map` that callers read by id (its iteration order is the input's, and nothing may depend on it).
 *
 * IDS ARE `bigint` TEXT (D9b-3): the smallest member is found with `BigInt` comparisons on canonical decimal strings, never by
 * turning an id into a number. The comparison is the `lessThan` parameter (default `idLess`) so that a test can count it.
 *
 * The key of a cluster is `'c' || <smallest member id>`. A member that clusters with nobody has its own id. A cluster's key can
 * change when its smallest member leaves (closes); that is accepted (backlog line), and C1 reads `card_id` at request time.
 */
import { normaliseApplyTarget } from './applyTarget.ts';
import { requisitionKey, workModeKey } from './constraints.ts';
import { normaliseText } from './text.ts';
import { CLUSTER_KEY_PREFIX, type ClusterMember } from './types.ts';

/** Union-find over member indexes, with path halving and union by size. */
class DisjointSets {
  private readonly parent: Int32Array;
  private readonly size: Int32Array;
  constructor(count: number) {
    this.parent = Int32Array.from({ length: count }, (_, index) => index);
    this.size = new Int32Array(count).fill(1);
  }
  find(index: number): number {
    let current = index;
    while (this.parent[current] !== current) {
      this.parent[current] = this.parent[this.parent[current]];
      current = this.parent[current];
    }
    return current;
  }
  union(a: number, b: number): void {
    let rootA = this.find(a);
    let rootB = this.find(b);
    if (rootA === rootB) return;
    if (this.size[rootA] < this.size[rootB]) [rootA, rootB] = [rootB, rootA];
    this.parent[rootB] = rootA;
    this.size[rootA] += this.size[rootB];
  }
}

/** The card key of a cluster whose smallest member is `id` (decimal text). */
export const clusterKeyOf = (id: string): string => `${CLUSTER_KEY_PREFIX}${id}`;

/** "`a` is a smaller id than `b`": `BigInt` order on canonical decimal text (so `'9'` is smaller than `'10'`). */
export type IdLess = (a: string, b: string) => boolean;
export const idLess: IdLess = (a, b) => BigInt(a) < BigInt(b);

const CANONICAL_ID = /^(0|[1-9][0-9]*)$/u;
/** The largest `bigint`: an id above it cannot be a `postings.id`. */
const MAX_ID = BigInt('9223372036854775807');

interface RequisitionBucket {
  readonly first: number;
  /** An index whose board differs from `first`'s board, or -1. */
  other: number;
  readonly all: number[];
}

/**
 * The cluster key of every member, by member id. Throws on an id that is not canonical `bigint` text (a caller bug: `'09'`,
 * `'-1'`, `'1.0'`, above 2^63-1) and on a duplicate id (the same posting twice would silently join itself). The `Map` is in the
 * order of the input; read it by id.
 */
export function clusterPostings(members: readonly ClusterMember[], lessThan: IdLess = idLess): Map<string, string> {
  const ids = new Set<string>();
  for (const member of members) {
    if (!CANONICAL_ID.test(member.id) || BigInt(member.id) > MAX_ID) throw new RangeError(`clusterPostings: member id ${JSON.stringify(member.id)} is not a bigint`);
    if (ids.has(member.id)) throw new RangeError(`clusterPostings: duplicate member id ${member.id}`);
    ids.add(member.id);
  }

  const sets = new DisjointSets(members.length);
  const byRequisition = new Map<string, RequisitionBucket>();
  const byTarget = new Map<string, number[]>();

  members.forEach((member, index) => {
    if (!member.hasDescription) return;
    const group = [member.companyId, workModeKey(member), member.salaryKey] as const;

    const requisition = requisitionKey(member);
    if (requisition !== null) {
      const key = JSON.stringify([...group, requisition]);
      const bucket = byRequisition.get(key);
      if (bucket === undefined) byRequisition.set(key, { first: index, other: -1, all: [index] });
      else {
        bucket.all.push(index);
        if (bucket.other === -1 && members[bucket.first].boardId !== member.boardId) bucket.other = index;
      }
    }

    const target = normaliseApplyTarget(member.applyTarget);
    if (target !== null) {
      const key = JSON.stringify([...group, target, normaliseText(member.titleClean)]);
      const bucket = byTarget.get(key);
      if (bucket === undefined) byTarget.set(key, [index]);
      else bucket.push(index);
    }
  });

  // (a) A bucket that spans at least two boards is ONE cluster: members of the other boards join `first` directly, and the
  // members of `first`'s own board join through `other` (they have no edge among themselves, but each has one to `other`).
  for (const bucket of byRequisition.values()) {
    if (bucket.other === -1) continue;
    for (const index of bucket.all) sets.union(bucket.first, index);
  }
  // (b) Every member of a bucket pairs with every other (same target, same title).
  for (const bucket of byTarget.values()) for (const index of bucket) sets.union(bucket[0], index);

  // The smallest id of each cluster, in ONE pass (at most one comparison per member; no sort).
  const smallest: (string | undefined)[] = new Array<string | undefined>(members.length).fill(undefined);
  members.forEach((member, index) => {
    const root = sets.find(index);
    const current = smallest[root];
    if (current === undefined || lessThan(member.id, current)) smallest[root] = member.id;
  });
  const result = new Map<string, string>();
  members.forEach((member, index) => result.set(member.id, clusterKeyOf(smallest[sets.find(index)] as string)));
  return result;
}
