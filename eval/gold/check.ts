/**
 * `npm run gold:check` (row D11a): every rule that keeps the gold set honest. PURE: it judges the TEXT of the two `.jsonl` files and of the lock file; the script reads the files.
 *
 * It also reads the contamination list (`contaminated.json`, D11a-1): a record that matches it must say `contaminated: true` and can never be in `test`, whatever its `source` says; and two records
 * for the same posting (the same `id:` key or `title:` key, whatever board slug each carries) may not both be in the set.
 *
 * It fails when: a line is not a valid record (an unknown role, a URL anywhere, `notes` over 200 characters, a bad id, a contaminated or recorded-corpus record in `test`); a record's stored split differs
 * from `assignSplit(ref)` or the record sits in the other split's file; a ref or an id repeats (across both files); `dev` holds more than 200 records or `test` more than 100; the lock file's constant or
 * rule differs from `split.ts`; or the test set was frozen (`testDigest` set) and the sorted test refs no longer hash to it (a test ref disappeared, or one was added).
 */
import { z } from 'zod';
import { isListed, parseContaminated, postingKeys } from './contaminated.ts';
import { parseRecords, type Problem } from './jsonl.ts';
import { MAX_DEV, MAX_TEST, refKey, type GoldRecord, type Split } from './schema.ts';
import { assignSplit, DEV_BELOW, SPLIT_CONSTANT, SPLIT_RULE, testDigestOf } from './split.ts';

export const lockSchema = z.strictObject({
  constant: z.string().regex(/^[0-9a-f]{64}$/),
  devBelow: z.number().int(),
  rule: z.string(),
  testDigest: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  testCount: z.number().int().min(0).nullable(),
});
export type SplitLock = z.infer<typeof lockSchema>;

export interface GoldFiles {
  readonly dev: string;
  readonly test: string;
  readonly lock: string;
  /** The text of `contaminated.json`. */
  readonly contaminated: string;
}

export interface CheckResult {
  readonly problems: Problem[];
  readonly dev: number;
  readonly test: number;
  /** The test set is frozen: the lock holds its digest. */
  readonly frozen: boolean;
}

function readLock(source: string, problems: Problem[]): SplitLock | null {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    problems.push({ file: 'split.lock.json', code: 'lock_invalid', message: 'not valid JSON' });
    return null;
  }
  const result = lockSchema.safeParse(json);
  if (!result.success) {
    problems.push({ file: 'split.lock.json', code: 'lock_invalid', message: `not a lock file: ${result.error.issues.map((issue) => issue.path.join('.') || 'record').join(', ')}` });
    return null;
  }
  const lock = result.data;
  if (lock.constant !== SPLIT_CONSTANT) problems.push({ file: 'split.lock.json', code: 'lock_constant', message: 'the constant differs from eval/gold/split.ts: every split would move' });
  if (lock.devBelow !== DEV_BELOW) problems.push({ file: 'split.lock.json', code: 'lock_rule', message: 'devBelow differs from eval/gold/split.ts' });
  if (lock.rule !== SPLIT_RULE) problems.push({ file: 'split.lock.json', code: 'lock_rule', message: 'the rule text differs from eval/gold/split.ts' });
  if ((lock.testDigest === null) !== (lock.testCount === null)) problems.push({ file: 'split.lock.json', code: 'lock_invalid', message: 'testDigest and testCount are both set or both null' });
  return lock;
}

export function checkGold(files: GoldFiles): CheckResult {
  const problems: Problem[] = [];
  const all: { file: Split; line: number; record: GoldRecord }[] = [];
  for (const file of ['dev', 'test'] as const) {
    const parsed = parseRecords(files[file], `${file}.jsonl`);
    problems.push(...parsed.problems);
    for (const item of parsed.items) all.push({ file, line: item.line, record: item.value });
  }

  const list = parseContaminated(files.contaminated);
  if (!list.ok) problems.push({ file: 'contaminated.json', code: 'contaminated_list_invalid', message: list.reason });
  const listed = list.ok ? list.entries : new Set<string>();

  const refs = new Map<string, string>();
  const ids = new Map<string, string>();
  const postings = new Map<string, string>();
  for (const { file, line, record } of all) {
    const where = { file: `${file}.jsonl`, line, id: record.id };
    if (isListed(listed, record.ref.ats, record.ref.externalId, record.title)) {
      if (!record.contaminated) problems.push({ ...where, code: 'contamination_flag_false', message: 'the posting is in contaminated.json but the record says contaminated: false (the list is the authority)' });
      if (file === 'test' || record.split === 'test') problems.push({ ...where, code: 'listed_in_test', message: 'the posting is in contaminated.json: a recorded sample can never be held out' });
    }
    const keys = postingKeys(record.ref.ats, record.ref.externalId, record.title);
    const samePosting = refs.has(refKey(record.ref)) ? undefined : keys.map((key) => postings.get(key)).find((other) => other !== undefined); // a repeated ref is reported once, as duplicate_ref
    if (samePosting !== undefined) problems.push({ ...where, code: 'duplicate_posting', message: `the same posting as ${samePosting} (same id or title key under another board slug)` });
    else for (const key of keys) postings.set(key, record.id);
    if (record.split !== assignSplit(record.ref)) problems.push({ ...where, code: 'split_changed', message: `the stored split "${record.split}" is not the pinned one for this ref` });
    if (record.split !== file) problems.push({ ...where, code: 'wrong_file', message: `a "${record.split}" record sits in ${file}.jsonl` });
    const key = refKey(record.ref);
    const seenRef = refs.get(key);
    if (seenRef !== undefined) problems.push({ ...where, code: 'duplicate_ref', message: `the ref repeats (first used by ${seenRef})` });
    else refs.set(key, record.id);
    const seenId = ids.get(record.id);
    if (seenId !== undefined) problems.push({ ...where, code: 'duplicate_id', message: 'the id repeats' });
    else ids.set(record.id, `${file}.jsonl`);
  }

  const dev = all.filter((entry) => entry.file === 'dev');
  const test = all.filter((entry) => entry.file === 'test');
  if (dev.length > MAX_DEV) problems.push({ file: 'dev.jsonl', code: 'over_capacity', message: `${dev.length} records, at most ${MAX_DEV}` });
  if (test.length > MAX_TEST) problems.push({ file: 'test.jsonl', code: 'over_capacity', message: `${test.length} records, at most ${MAX_TEST}` });

  const lock = readLock(files.lock, problems);
  const frozen = lock !== null && lock.testDigest !== null;
  if (lock !== null && lock.testDigest !== null) {
    const digest = testDigestOf(test.map((entry) => entry.record.ref));
    if (digest !== lock.testDigest) {
      const missing = (lock.testCount ?? 0) - test.length;
      problems.push({
        file: 'test.jsonl',
        code: missing > 0 ? 'test_ref_missing' : 'digest_mismatch',
        message: missing > 0 ? `${missing} test ref(s) disappeared since the freeze (${test.length} of ${lock.testCount})` : `the test refs no longer hash to the lock's testDigest (${test.length} now, ${lock.testCount} at the freeze)`,
      });
    }
  }
  return { problems, dev: dev.length, test: test.length, frozen };
}

/**
 * The lock file text with the test set frozen: `testDigest` and `testCount` from the test records. Refuses a lock that is already frozen (the held-out set is frozen once), an
 * empty test file, and any check problem (only a valid set is frozen). Returns the new text or the reasons.
 */
export function freezeLock(files: GoldFiles): { ok: true; lock: string; testCount: number } | { ok: false; reasons: string[] } {
  const checked = checkGold(files);
  if (checked.problems.length > 0) return { ok: false, reasons: [`gold:check fails (${checked.problems.length} problem(s)): fix them first`] };
  const lock = lockSchema.parse(JSON.parse(files.lock));
  if (lock.testDigest !== null) return { ok: false, reasons: ['the test set is already frozen; it is frozen once'] };
  const parsed = parseRecords(files.test, 'test.jsonl');
  if (parsed.items.length === 0) return { ok: false, reasons: ['test.jsonl is empty: nothing to freeze'] };
  const next: SplitLock = { ...lock, testDigest: testDigestOf(parsed.items.map((item) => item.value.ref)), testCount: parsed.items.length };
  return { ok: true, lock: `${JSON.stringify(next, null, 2)}\n`, testCount: parsed.items.length };
}
