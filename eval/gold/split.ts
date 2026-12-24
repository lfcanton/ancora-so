/**
 * The pinned dev / test split of the gold set (row D11a, AC-Q3). PURE: a function of a fixed constant and the canonical ref string, nothing else.
 *
 * `assignSplit(ref)` hashes `SPLIT_CONSTANT` (32 bytes, fixed forever) followed by the UTF-8 bytes of `refKey(ref)` with SHA-256; the first byte `b` gives `dev` for `b < 171`
 * and `test` otherwise (171 of 256 values: 66.8 % dev, 33.2 % test). A record's split therefore never depends on the order of the records, on the sampling run or on any
 * other record: the same posting is `dev` or `test` for ever. Changing `SPLIT_CONSTANT` or `DEV_BELOW` moves records between splits and is a founder decision (the held-out
 * set would stop being held out): `eval/gold/split.lock.json` holds both and `npm run gold:check` fails when the file and this module differ.
 */
import { createHash } from 'node:crypto';
import { refKey, type GoldRef, type Split } from './schema.ts';

/** 32 random bytes, hex, generated once on 2026-12-24 and never changed. */
export const SPLIT_CONSTANT = '1da03f8409c5c39dcca634769304aaca6d2c675b3559def98254420e7bcc6063';
/** The first byte below this is `dev` (171 / 256 is about two thirds). */
export const DEV_BELOW = 171;
/** The rule as the lock file states it, in words. */
export const SPLIT_RULE = 'sha256(bytes(constant) || utf8(refKey))[0] < 171 ? dev : test; refKey = JSON.stringify([ats, board, externalId])';

const CONSTANT_BYTES = Buffer.from(SPLIT_CONSTANT, 'hex');

/** SHA-256 of a text, lower-case hex. */
export const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');

/** The split of a posting ref. Pure and total. */
export function assignSplit(ref: GoldRef): Split {
  const digest = createHash('sha256').update(CONSTANT_BYTES).update(refKey(ref), 'utf8').digest();
  return (digest[0] as number) < DEV_BELOW ? 'dev' : 'test';
}

/** The digest the lock file holds once the test set is frozen: SHA-256 of the sorted test `refKey`s joined by a line feed. */
export function testDigestOf(refs: readonly GoldRef[]): string {
  const keys = refs.map(refKey).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sha256Hex(keys.join('\n'));
}
