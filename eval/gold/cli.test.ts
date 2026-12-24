// Row D11a: the three scripts, with no database and no network. The local-only guard cases of the purge brief for `gold:candidates`; "no file without --out"; `gold:check` and `gold:merge` on
// a temporary directory (never the real eval/gold files).
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { goldCandidates, isGoldDataFile } from '../../scripts/gold-candidates.ts';
import { GOLD_DIR, goldCheck } from '../../scripts/gold-check.ts';
import { goldMerge } from '../../scripts/gold-merge.ts';
import { contaminatedText, idKey } from './contaminated.ts';
import type { CandidateRow } from './sample.ts';
import { testDigestOf } from './split.ts';
import { EMPTY_CONTAMINATED, EMPTY_LOCK, lineOf, makeRecord, row, textOf } from './testing/fixtures.ts';

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text), text: () => chunks.join('') };
};

const dirs: string[] = [];
/** A temporary directory; `contaminated` writes an (empty) contamination list into it, as a gold directory has one. */
const temp = (contaminated = true): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gold-'));
  dirs.push(dir);
  if (contaminated) writeFileSync(path.join(dir, 'contaminated.json'), EMPTY_CONTAMINATED);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ROWS: CandidateRow[] = Array.from({ length: 30 }, (_, n) => row(n + 1, n % 5 === 0 ? 'Product Designer' : `Software Engineer ${n}`));

const LOCAL = ['postgres://u:pw@localhost:5432/db', 'postgres://u:pw@127.0.0.1:5432/db', 'postgres://u:pw@[::1]:5432/db', `postgres://u@${encodeURIComponent(path.join(PGDATA_DIR, 'sock'))}/db`];
const REFUSED: [string, string][] = [
  ['a Neon host', 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb'],
  ['a look-alike host', 'postgres://u:hunter2@localhost.evil.com:5432/db'],
  ['a host that ends in a local name', 'postgres://u:hunter2@evil-127.0.0.1.example.com/db'],
  ['a host override in the query', 'postgres://u:hunter2@localhost/db?host=db.example.com'],
  ['a socket outside .pgdata', `postgres://u@${encodeURIComponent('/var/run/postgresql')}/db`],
  ['an empty URL', ''],
  ['a malformed URL', 'not a url at all, password hunter2'],
];

describe('gold:candidates guard (the same local-only guard as scripts/purge.ts)', () => {
  test.each(LOCAL)('%s reaches the database', async (url) => {
    const load = vi.fn(async () => ROWS);
    const out = sink();
    const { code } = await goldCandidates(['--source', 'fresh', '--size', '10', '--gold-dir', temp()], { DATABASE_URL: url }, { load, stdout: out, stderr: sink() });
    expect(code).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.text()).selected.total).toBeGreaterThan(0);
  });

  test.each(REFUSED)('%s is refused before any load, and the message never carries the URL or its password', async (_name, url) => {
    const load = vi.fn(async () => ROWS);
    const stderr = sink();
    const { code } = await goldCandidates(['--source', 'fresh', '--gold-dir', temp()], { DATABASE_URL: url }, { load, stdout: sink(), stderr });
    expect(code).toBe(1);
    expect(load).not.toHaveBeenCalled();
    expect(stderr.text()).not.toContain('hunter2');
    if (url !== '') expect(stderr.text()).not.toContain(url);
  });

  test('a missing DATABASE_URL is refused; ALLOW_REMOTE_DB=1 is the one switch that lifts the guard (as for purge and ingest)', async () => {
    const load = vi.fn(async () => ROWS);
    expect((await goldCandidates(['--source', 'fresh'], {}, { load, stdout: sink(), stderr: sink() })).code).toBe(1);
    const remote = 'postgres://u:pw@ep-x.neon.tech/db';
    expect((await goldCandidates(['--source', 'fresh', '--gold-dir', temp()], { DATABASE_URL: remote }, { load, stdout: sink(), stderr: sink() })).code).toBe(1);
    expect(load).not.toHaveBeenCalled();
    expect((await goldCandidates(['--source', 'fresh', '--gold-dir', temp()], { DATABASE_URL: remote, ALLOW_REMOTE_DB: '1' }, { load, stdout: sink(), stderr: sink() })).code).toBe(0);
  });
});

describe('gold:candidates writes nothing unless --out is given', () => {
  const env = { DATABASE_URL: LOCAL[0] as string };

  test('without --out: stats on stdout, no write call, nothing in the gold directory, nothing else created', async () => {
    const dir = temp();
    const writeFile = vi.fn();
    const stdout = sink();
    const { code, result } = await goldCandidates(['--source', 'recorded-corpus', '--size', '12', '--gold-dir', dir], env, { load: async (_url, source) => ROWS.map((item) => ({ ...item, source, contaminated: source === 'recorded-corpus' })), stdout, stderr: sink(), writeFile });
    expect(code).toBe(0);
    expect(writeFile).not.toHaveBeenCalled();
    expect(readdirSync(dir)).toEqual(['contaminated.json']);
    expect(JSON.parse(stdout.text())).toMatchObject({ size: 12, rowsSeen: 30 });
    expect(result?.records.length).toBeGreaterThan(0);
    expect(result?.records.every((record) => record.contaminated && record.source === 'recorded-corpus' && record.split === 'dev')).toBe(true);
  });

  test('with --out: one file with the candidates; a path that is dev.jsonl or test.jsonl of the gold directory is refused; it never touches the real files', async () => {
    const dir = temp();
    const out = path.join(dir, 'candidates.jsonl');
    const real = [readFileSync(path.join(GOLD_DIR, 'dev.jsonl'), 'utf8'), readFileSync(path.join(GOLD_DIR, 'test.jsonl'), 'utf8')];
    const stderr = sink();
    expect((await goldCandidates(['--source', 'fresh', '--size', '8', '--out', out, '--gold-dir', dir], env, { load: async () => ROWS, stdout: sink(), stderr })).code).toBe(0);
    const lines = readFileSync(out, 'utf8').trim().split('\n');
    expect(lines.length).toBe(8);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ id: 'g0001', prelabels: [], reviewed: false, label: { role: null, seniority: null, workMode: null, remoteRegion: null } });
    // Any file called dev.jsonl or test.jsonl is refused: in the gold directory, in the repository's own, anywhere, in any letter case, and through a symlink.
    const other = temp();
    symlinkSync(path.join(dir, 'candidates.jsonl'), path.join(other, 'innocent.jsonl'));
    symlinkSync(path.join(GOLD_DIR, 'dev.jsonl'), path.join(other, 'link.jsonl'));
    for (const target of [path.join(dir, 'dev.jsonl'), path.join(dir, 'test.jsonl'), path.join(dir, 'DEV.jsonl'), path.join(dir, 'Test.JSONL'), path.join(GOLD_DIR, 'dev.jsonl'), path.join(GOLD_DIR, 'DEV.jsonl'), path.join(other, 'dev.jsonl'), path.join(other, 'link.jsonl')]) {
      for (const goldDir of [dir, other]) {
        const refused = sink();
        expect((await goldCandidates(['--source', 'fresh', '--out', target, '--gold-dir', goldDir], env, { load: async () => ROWS, stdout: sink(), stderr: refused })).code, `${target} with ${goldDir}`).toBe(1);
        expect(refused.text()).toContain('refusing to write');
      }
    }
    expect(isGoldDataFile(path.join(other, 'fine.jsonl'))).toBe(false);
    expect([readFileSync(path.join(GOLD_DIR, 'dev.jsonl'), 'utf8'), readFileSync(path.join(GOLD_DIR, 'test.jsonl'), 'utf8')]).toEqual(real);
  });

  test('reads the set as it stands: existing refs are never drawn again, ids continue after the highest, and a split with no room is skipped', async () => {
    const dir = temp();
    const taken = makeRecord(5, 'dev'); // g0005
    writeFileSync(path.join(dir, 'dev.jsonl'), textOf([taken]));
    const rows = [...ROWS, row(99, 'Senior Product Designer', { ats: taken.ref.ats, board: taken.ref.board, externalId: taken.ref.externalId })];
    const { result } = await goldCandidates(['--source', 'fresh', '--size', '40', '--gold-dir', dir], env, { load: async () => rows, stdout: sink(), stderr: sink() });
    expect(result?.stats.skipped.existingRef).toBe(1);
    expect(result?.records[0]?.id).toBe('g0006');
    expect(result?.records.map((record) => `${record.ref.board}/${record.ref.externalId}`)).not.toContain(`${taken.ref.board}/${taken.ref.externalId}`);
  });

  test('contamination is read from <gold-dir>/contaminated.json whatever --source says; a missing or invalid list is refused before any load', async () => {
    const dir = temp(false);
    const load = vi.fn(async () => ROWS);
    const refused = sink();
    expect((await goldCandidates(['--source', 'fresh', '--gold-dir', dir], env, { load, stdout: sink(), stderr: refused })).code).toBe(1);
    expect(refused.text()).toContain('npm run gold:contaminated');
    writeFileSync(path.join(dir, 'contaminated.json'), '{"version":9}');
    expect((await goldCandidates(['--source', 'fresh', '--gold-dir', dir], env, { load, stdout: sink(), stderr: sink() })).code).toBe(1);
    expect(load).not.toHaveBeenCalled();
    const listed = ROWS.filter((item) => item.titleRaw.startsWith('Software')).slice(0, 10).map((item) => idKey(item.ats, item.externalId));
    writeFileSync(path.join(dir, 'contaminated.json'), contaminatedText(listed.sort()));
    const stdout = sink();
    const { result } = await goldCandidates(['--source', 'fresh', '--size', '30', '--gold-dir', dir], env, { load: async () => ROWS, stdout, stderr: sink() });
    expect(JSON.parse(stdout.text()).contaminatedByList).toBe(10);
    const kept = result?.records.filter((record) => record.contaminated) ?? [];
    expect(kept.length + (result?.stats.skipped.contaminatedTestSplit ?? 0)).toBe(10); // those the list flagged: dev, or skipped because they pin to test
    expect(kept.every((record) => record.split === 'dev')).toBe(true);
    expect(result?.records.every((record) => record.source === 'fresh')).toBe(true);
  });

  test('refuses bad arguments and an invalid set, with one line and no load', async () => {
    const load = vi.fn(async () => ROWS);
    const run = (args: string[], dir = temp()) => goldCandidates([...args, '--gold-dir', dir], env, { load, stdout: sink(), stderr: sink() });
    expect((await run([])).code).toBe(1); // no --source
    expect((await run(['--source', 'elsewhere'])).code).toBe(1);
    expect((await run(['--source', 'fresh', '--seed', '-1'])).code).toBe(1);
    expect((await run(['--source', 'fresh', '--size', 'many'])).code).toBe(1);
    expect((await run(['--source', 'fresh', '--bogus'])).code).toBe(1);
    const bad = temp();
    writeFileSync(path.join(bad, 'dev.jsonl'), '{nope\n');
    expect((await run(['--source', 'fresh'], bad)).code).toBe(1);
    expect(load).not.toHaveBeenCalled();
  });
});

describe('gold:check on a temporary directory', () => {
  const setup = (files: { dev?: string; test?: string; lock?: string; contaminated?: string }): string => {
    const dir = temp(false);
    writeFileSync(path.join(dir, 'dev.jsonl'), files.dev ?? '');
    writeFileSync(path.join(dir, 'test.jsonl'), files.test ?? '');
    writeFileSync(path.join(dir, 'split.lock.json'), files.lock ?? EMPTY_LOCK);
    writeFileSync(path.join(dir, 'contaminated.json'), files.contaminated ?? EMPTY_CONTAMINATED);
    return dir;
  };

  test('passes on the empty real files and on a valid fixture directory; fails with one line per problem on a bad one', () => {
    const stdout = sink();
    expect(goldCheck([], { stdout, stderr: sink() })).toBe(0);
    expect(stdout.text()).toContain('dev 0/200, test 0/100');
    expect(goldCheck(['--dir', setup({ dev: textOf([makeRecord(1, 'dev')]), test: textOf([makeRecord(2, 'test')]) })], { stdout: sink(), stderr: sink() })).toBe(0);
    const stderr = sink();
    expect(goldCheck(['--dir', setup({ dev: `${lineOf(makeRecord(1, 'dev', { notes: 'x'.repeat(201) }))}\n` })], { stdout: sink(), stderr })).toBe(1);
    expect(stderr.text()).toContain('dev.jsonl:1 g0001 [notes_too_long]');
    expect(stderr.text()).toContain('gold:check failed: 1 problem(s)');
    expect(goldCheck(['--dir', setup({ lock: '' })], { stdout: sink(), stderr: sink() })).toBe(1); // a missing lock is a problem
    expect(goldCheck(['--nope'], { stdout: sink(), stderr: sink() })).toBe(1);
  });

  test('--freeze writes the digest once and the check then holds the test set to it', () => {
    const held = [makeRecord(1, 'test'), makeRecord(2, 'test')];
    const dir = setup({ test: textOf(held) });
    expect(goldCheck(['--dir', dir, '--freeze'], { stdout: sink(), stderr: sink() })).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, 'split.lock.json'), 'utf8'))).toMatchObject({ testDigest: testDigestOf(held.map((record) => record.ref)), testCount: 2 });
    expect(goldCheck(['--dir', dir], { stdout: sink(), stderr: sink() })).toBe(0);
    expect(goldCheck(['--dir', dir, '--freeze'], { stdout: sink(), stderr: sink() })).toBe(1); // frozen once
    writeFileSync(path.join(dir, 'test.jsonl'), textOf(held.slice(0, 1)));
    const stderr = sink();
    expect(goldCheck(['--dir', dir], { stdout: sink(), stderr })).toBe(1);
    expect(stderr.text()).toContain('[test_ref_missing]');
  });
});

describe('gold:merge', () => {
  test('merges two pre-label files into --out, prints the report, writes only --out, and is idempotent', () => {
    const dir = temp(false);
    const records = [makeRecord(1, 'dev'), makeRecord(2, 'dev')];
    writeFileSync(path.join(dir, 'records.jsonl'), textOf(records));
    writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify({ id: 'g0001', by: 'a', label: { role: 'product', seniority: 'senior' } })}\n${JSON.stringify({ id: 'g0002', by: 'a', label: { role: 'none' } })}\n`);
    writeFileSync(path.join(dir, 'b.jsonl'), `${JSON.stringify({ id: 'g0001', by: 'b', label: { role: 'product', seniority: 'mid' } })}\nnot json\n${JSON.stringify({ id: 'g0099', by: 'b', label: {} })}\n`);
    const out = path.join(dir, 'merged.jsonl');
    const stdout = sink();
    const args = ['--records', path.join(dir, 'records.jsonl'), '--prelabels', path.join(dir, 'a.jsonl'), '--prelabels', path.join(dir, 'b.jsonl'), '--out', out];
    expect(goldMerge(args, { stdout, stderr: sink() })).toBe(0);
    const report = JSON.parse(stdout.text());
    expect(report).toMatchObject({ records: 2, needsHuman: [{ id: 'g0001', fields: ['seniority'] }] });
    expect(report.rejected).toEqual([{ file: 'b.jsonl', line: 2, reason: 'invalid_line', fields: ['line'] }, { file: 'b.jsonl', line: 3, reason: 'unknown_id', id: 'g0099' }]);
    const merged = readFileSync(out, 'utf8');
    expect(JSON.parse(merged.split('\n')[0] as string).label).toMatchObject({ role: 'product', seniority: null });
    expect(readdirSync(dir).sort()).toEqual(['a.jsonl', 'b.jsonl', 'merged.jsonl', 'records.jsonl']);
    // merging the merged file with the same pre-labels changes nothing
    const again = path.join(dir, 'again.jsonl');
    expect(goldMerge(['--records', out, ...args.slice(2, 6), '--out', again], { stdout: sink(), stderr: sink() })).toBe(0);
    expect(readFileSync(again, 'utf8')).toBe(merged);
  });

  test('rejects a pre-label of 2,000+ characters of description text, listing the id and the fields only, and writes none of it', () => {
    const dir = temp(false);
    writeFileSync(path.join(dir, 'records.jsonl'), textOf([makeRecord(1, 'dev')]));
    const probe = { facts: Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`fact${n}`, 'PRIVATE-EXCERPT '.repeat(7).slice(0, 100)])), tags: Array.from({ length: 20 }, () => 'e'.repeat(40)), industry: 'f'.repeat(80) };
    writeFileSync(path.join(dir, 'a.jsonl'), `${JSON.stringify({ id: 'g0001', by: 'a', label: probe })}\n`);
    const out = path.join(dir, 'merged.jsonl');
    const stdout = sink();
    expect(goldMerge(['--records', path.join(dir, 'records.jsonl'), '--prelabels', path.join(dir, 'a.jsonl'), '--out', out], { stdout, stderr: sink() })).toBe(0);
    expect(JSON.parse(stdout.text()).rejected).toEqual([{ file: 'a.jsonl', line: 1, reason: 'invalid_line', id: 'g0001', fields: ['facts', 'tags'] }]);
    expect(stdout.text()).not.toContain('PRIVATE-EXCERPT');
    expect(readFileSync(out, 'utf8')).not.toContain('PRIVATE-EXCERPT');
  });

  test('refuses missing arguments and an invalid records file', () => {
    const dir = temp(false);
    writeFileSync(path.join(dir, 'bad.jsonl'), '{nope\n');
    writeFileSync(path.join(dir, 'p.jsonl'), '');
    expect(goldMerge([], { stdout: sink(), stderr: sink() })).toBe(1);
    expect(goldMerge(['--records', path.join(dir, 'bad.jsonl')], { stdout: sink(), stderr: sink() })).toBe(1);
    expect(goldMerge(['--records', path.join(dir, 'bad.jsonl'), '--prelabels', path.join(dir, 'p.jsonl')], { stdout: sink(), stderr: sink() })).toBe(1);
  });
});
