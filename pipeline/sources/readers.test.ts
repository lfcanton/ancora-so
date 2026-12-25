// Row D27a, fix round (Checker D27a-1): a reader of `postings` that PUBLISHES or COUNTS postings must carry the source switch, or be named here with the reason it legitimately does not. The scan reads
// the source text of `pipeline/` and `scripts/` (tests and test support excluded), finds every SQL template literal that reads `postings` (`FROM postings`, `JOIN postings`, or a fragment that starts
// with `postings p JOIN …`), and fails when one has neither the switch (`sourceEnabledSql(`, `SOURCE_ENABLED_SQL`, the rollout's `BOARD_CONDITIONS_SQL`, or the view `visible_postings`, which carries it)
// nor an entry of the allow-list below. A stale entry (it matches nothing any more) fails too, so the list cannot rot. A future reader cannot forget the switch without this test saying so.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { sourceEnabledSql } from '../core/sourceEnabledSql.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Allowed {
  readonly file: string;
  /** A piece of the statement's text that picks it out; `null`: every statement of the file. */
  readonly includes: string | null;
  readonly reason: string;
}

/** Readers that are legitimately switch-free. Each says why: it publishes nothing, decides nothing that is shown, or works on a board the run already holds. */
const ALLOWED: readonly Allowed[] = [
  { file: 'pipeline/commit/knownPostings.ts', includes: null, reason: 'the commit compares the board it holds with its feed; a board mid-run when the switch flips finishes its observation (D27a), the view hides the result' },
  { file: 'pipeline/commit/commitObservation.ts', includes: null, reason: 'the commit reconciles the postings of the one board it holds under its lease fence; it reads no other source' },
  { file: 'pipeline/runner/inScope.ts', includes: null, reason: 'the tier machine reads the titles of the board being committed (its own board, a run in flight)' },
  { file: 'pipeline/runner/clusters.ts', includes: null, reason: 'finds companies owed a cluster recompute; clustering keys decide nothing that is shown, and the view hides the postings' },
  { file: 'pipeline/clustering/recompute.ts', includes: null, reason: 'the cluster recompute writes `cluster_key` only; a posting of a switched-off source is hidden by the view whatever its key' },
  { file: 'pipeline/runner/classification.ts', includes: null, reason: 'the classification repair keeps a switched-off source current (rules only, no network, no model), so a re-enable shows current facts' },
  { file: 'pipeline/rollout/sweep.ts', includes: null, reason: 'the classification sweeps (rules only) cover every open posting, so coverage stays complete across a switch' },
  { file: 'pipeline/rollout/validate.ts', includes: 'WITH open_p AS', reason: 'COVERAGE of the gate: every open posting must have an answer for the candidate version; the visible counts of the same statement come from the switch-aware copy (`visiblePostingIdsSql`, `COMPARISON_SET_SQL`)' },
  { file: 'pipeline/rollout/validate.ts', includes: 'SELECT c.role, count(*)::int AS n', reason: 'the role mix of the candidate classification over open postings: an input of the gate, nothing published' },
  { file: 'pipeline/retention/rules.ts', includes: null, reason: 'the purge deletes old closed postings by age whatever their source; a switch must never keep a row from the retention rules' },
  { file: 'pipeline/snapshot/cut.ts', includes: 'SELECT max(id)::text AS hi', reason: 'the id windows of the batches that read `visible_postings`: an index-only walk of the primary key, no row content' },
  { file: 'pipeline/snapshot/cut.ts', includes: 'SELECT p.id::text AS id, p.lifecycle', reason: '`departed`: lifecycle and times of ids the previous generation already knew, for the known-id index; it carries no title and no company: ids and check times only' },
  { file: 'pipeline/report/load.ts', includes: "SELECT 'first_seen' AS what", reason: 'the report counts what the pipeline stored this week (first seen, closed); internal, not published (D27a-3, accepted as should)' },
  { file: 'pipeline/report/load.ts', includes: 'CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM postings p', reason: 'counts the open postings on the boards of the sources that are OFF, by design (the figure the switch line shows)' },
  { file: 'scripts/gold-candidates.ts', includes: null, reason: 'an operator tool that lists postings for the gold-set labeller; prints to the operator, publishes nothing' },
];

const SWITCH = /sourceEnabledSql\(|SOURCE_ENABLED_SQL|BOARD_CONDITIONS_SQL|visible_postings/;
const READS_POSTINGS = /\b(?:from|join)\s+postings\b|^`\s*postings\s+[a-z]{1,3}\s+(?:join|left|where|cross)\b/i;
const LITERAL = /`(?:[^`\\]|\\[\s\S])*`/g;

function sourceFiles(base: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(root, base), { withFileTypes: true })) {
    const relative = `${base}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === 'testing' || entry.name === 'node_modules' || entry.name === 'fixtures') continue;
      out.push(...sourceFiles(relative));
    } else if (/\.(ts|mjs)$/.test(entry.name) && !entry.name.includes('.test.')) out.push(relative);
  }
  return out;
}

interface Reader {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function readersOfPostings(): Reader[] {
  const out: Reader[] = [];
  for (const file of [...sourceFiles('pipeline'), ...sourceFiles('scripts')]) {
    const source = readFileSync(path.join(root, file), 'utf8');
    for (const match of source.matchAll(LITERAL)) {
      if (READS_POSTINGS.test(match[0])) out.push({ file, line: source.slice(0, match.index).split('\n').length, text: match[0] });
    }
  }
  return out;
}

const allowedBy = (reader: Reader): Allowed | undefined => ALLOWED.find((entry) => entry.file === reader.file && (entry.includes === null || reader.text.includes(entry.includes)));

describe('every reader of `postings` that publishes or counts them carries the source switch (D27a, Checker D27a-1)', () => {
  const readers = readersOfPostings();

  test('the scan finds the readers it is about (the snapshot cut, the rollout copy, the freshness sample) and the files it must not skip', () => {
    const files = new Set(readers.map((reader) => reader.file));
    for (const file of ['pipeline/snapshot/cut.ts', 'pipeline/rollout/candidateSql.ts', 'pipeline/freshness/sampling.ts', 'pipeline/report/load.ts', 'pipeline/retention/rules.ts', 'scripts/gold-candidates.ts']) expect(files.has(file), file).toBe(true);
    expect(readers.length).toBeGreaterThan(20);
  });

  test('every reader has the switch, goes through the view, or is on the allow-list with its reason', () => {
    const unswitched = readers.filter((reader) => !SWITCH.test(reader.text) && allowedBy(reader) === undefined);
    expect(unswitched.map((reader) => `${reader.file}:${reader.line} ${reader.text.replace(/\s+/g, ' ').slice(0, 100)}`)).toEqual([]);
  });

  test('every allow-list entry still matches a reader (a stale entry is removed, not kept), and gives a reason', () => {
    for (const entry of ALLOWED) {
      expect(entry.reason.length, entry.file).toBeGreaterThan(30);
      expect(readers.some((reader) => allowedBy(reader) === entry || (reader.file === entry.file && (entry.includes === null || reader.text.includes(entry.includes)))), `${entry.file} ${entry.includes ?? ''}`).toBe(true);
    }
  });

  test('the two tombstone queries and the two cut readers that name boards state the switch with the one shared fragment', () => {
    const cut = readFileSync(path.join(root, 'pipeline/snapshot/cut.ts'), 'utf8');
    expect(cut.match(/\$\{sourceEnabledSql\('(?:b|boards)'\)\}/g)).toHaveLength(4); // closedOfPrevious, closedEligible, boardsOfCompanies, health
    expect(cut).not.toMatch(/ats_terms/); // the SQL of the switch is written once, in `dueSql.ts`
  });

  test('the SQL of the switch is written in ONE place: no other file spells `NOT ats_terms.enabled` or `t.enabled`', () => {
    const spelled = [...sourceFiles('pipeline'), ...sourceFiles('scripts')].filter((file) => /NOT ats_terms\.enabled|NOT t\.enabled/.test(readFileSync(path.join(root, file), 'utf8')));
    expect(spelled).toEqual(['pipeline/core/sourceEnabledSql.ts']);
  });

  test('the fragment names the board it is given, and refuses anything but a plain identifier', () => {
    expect(sourceEnabledSql('b')).toBe('NOT EXISTS (SELECT 1 FROM ats_terms WHERE ats_terms.ats = b.ats AND NOT ats_terms.enabled)');
    expect(() => sourceEnabledSql('b; DROP TABLE boards')).toThrow(RangeError);
    expect(() => sourceEnabledSql('')).toThrow(RangeError);
  });
});
