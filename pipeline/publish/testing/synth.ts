/**
 * Test support of the packer (row D14b-1): synthetic generations built with the REAL pure builders of D14a (`mapRow`, `buildResultsBlob`, `buildReceipts`, `buildCompanies`,
 * `buildTombstones`, `buildHealth`, `buildKnownIds`), so every blob passes the same strict schemas as a real one. Pure data, no I/O.
 */
import type { DetailBlob, KnownIdEntry, ResultRow } from '../../../lib/data/schema.ts';
import { buildCompanies, buildHealth, buildKnownIds, buildReceipts, buildResultsBlob, buildTombstones } from '../../snapshot/blobs.ts';
import { MapCounts, mapRow } from '../../snapshot/mapping.ts';
import { AMSTERDAM, BERLIN, LONDON, NEW_YORK, PLACES, POLICY, cutRow } from '../../snapshot/testing/rows.ts';
import type { ClosedPosting } from '../../snapshot/types.ts';
import type { PackInput, PackLedger } from '../types.ts';

const HOUR = 3_600_000;
const POSTED_BASE = Date.parse('2026-11-01T00:00:00.000Z');
const CITIES = [BERLIN, LONDON, NEW_YORK, AMSTERDAM] as const;
const COUNTRIES = ['DE', 'GB', 'US', 'NL'] as const;
const ROLES = ['product', 'research', 'systems'] as const;

export interface SynthMember {
  readonly id: string;
  /** Bumping it changes the DETAIL only (the department), so the row of the results blob stays and the detail hash moves. */
  readonly variant: number;
  /** Which of the 3 boards (and so receipts) the member belongs to. */
  readonly board?: number;
}

export interface SynthOptions {
  readonly g: number;
  readonly cutAt: string;
  readonly members: readonly SynthMember[];
  readonly closed?: readonly { id: string; closedAt: string; title?: string }[];
  readonly known?: readonly KnownIdEntry[];
}

export type Generation = Pick<PackInput, 'generation' | 'cutAt' | 'results' | 'receipts' | 'companies' | 'tombstones' | 'health' | 'knownIds' | 'details'>;

export function synthRow(member: SynthMember, cutAt: string): { result: ResultRow; detail: DetailBlob } {
  const n = Number(member.id);
  const verified = new Date(Date.parse(cutAt) - HOUR).toISOString();
  const row = cutRow({
    postingId: member.id,
    boardId: String(10 + (member.board ?? 0)),
    companyId: String(5 + (member.board ?? 0)),
    companyName: `Company ${5 + (member.board ?? 0)}`,
    title: `Senior Product Designer ${member.id}`,
    url: `https://boards.example.com/c/jobs/${member.id}`,
    applyUrl: `https://boards.example.com/c/jobs/${member.id}/apply`,
    department: `Team ${member.variant}`,
    role: ROLES[n % ROLES.length] as string,
    cityIds: [CITIES[n % 4] as number],
    countries: [COUNTRIES[n % 4] as string],
    verifiedAt: verified,
    expiresAt: new Date(Date.parse(verified) + 8 * HOUR).toISOString(),
    // fixed instants: a detail never changes because the cut moved (only `variant` changes it)
    atsPostedAt: new Date(POSTED_BASE - ((n % 500) + 1) * HOUR).toISOString(),
    firstSeenAt: new Date(POSTED_BASE - ((n % 700) + 2) * HOUR).toISOString(),
  });
  const mapped = mapRow(row, { policy: POLICY, places: PLACES, counts: new MapCounts(), cutAtMs: Date.parse(cutAt) });
  if (mapped.kind !== 'published') throw new Error(`synthetic member ${member.id} was held out: ${mapped.reason}`);
  return { result: mapped.result, detail: mapped.detail };
}

/** One generation's blobs, as D14a would write them for these members. */
export function synthGeneration(options: SynthOptions): Generation {
  const rows: ResultRow[] = [];
  const details = new Map<string, DetailBlob>();
  const boardOf = new Map<string, string>();
  const boards = new Set<number>();
  for (const member of options.members) {
    const { result, detail } = synthRow(member, options.cutAt);
    rows.push(result);
    details.set(member.id, detail);
    boardOf.set(member.id, String(10 + (member.board ?? 0)));
    boards.add(member.board ?? 0);
  }
  const boardList = [...boards].sort().map((b) => ({ id: String(10 + b), companyId: String(5 + b), ats: 'greenhouse', tier: 'active', lastHealthyFetchAt: new Date(Date.parse(options.cutAt) - HOUR).toISOString() }));
  const receipts = buildReceipts(boardList);
  const results = buildResultsBlob({ rows, boardOf, receiptBoards: Object.keys(receipts.boards), cutAtMs: Date.parse(options.cutAt) });
  const companies = buildCompanies(
    boardList.map((board) => ({ id: board.companyId, name: `Company ${board.companyId}`, logoPath: null, country: 'DE', industry: 'Software & SaaS', founded: null, hq: null, sizeBand: null, website: null })),
    boardList,
  );
  const closed: ClosedPosting[] = (options.closed ?? []).map((entry) => ({ id: entry.id, companyId: '5', companyName: 'Company 5', title: entry.title ?? `Closed role ${entry.id}`, role: 'product', closedAt: entry.closedAt }));
  const tombstones = buildTombstones(closed, results.rows);
  const known = buildKnownIds({ previousIds: [], previousEntries: options.known ?? [], publishedIds: new Set(rows.map((row) => row.id)), departed: new Map(), cutAt: options.cutAt }).entries;
  return {
    generation: options.g,
    cutAt: options.cutAt,
    results,
    receipts,
    companies,
    tombstones,
    health: buildHealth([]),
    knownIds: options.known ?? known,
    details,
  };
}

export const emptyLedger = (): PackLedger => ({ details: new Map(), packs: new Map(), lastSealDay: null });

/** The deterministic URL scheme of the tests: `https://blob.example.com/{path}`. */
export const urlOf = (path: string): string => `https://blob.example.com/${path}`;

/** `n` members with ids `from` to `from + n - 1`, all at one variant. */
export const range = (from: number, n: number, variant = 0, board = 0): SynthMember[] => Array.from({ length: n }, (_, i) => ({ id: String(from + i), variant, board }));
