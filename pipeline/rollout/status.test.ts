// Row L1-ACT fix round, L1ACT-4: `classifyEvidence` tells a staging waiver from an evaluation EXACTLY. A waiver is reported only when the stored evidence is exactly the validated shape
// (`{ waiver: { kind: 'staging_waiver', reason, by: 'founder' } }`, nothing else, and no `eval`). Evidence that holds an `eval` is never a waiver, whatever else it holds. Anything that is
// neither exactly one nor the other is `unknown`, never a guess in either direction. Documented here and in `status.ts`.
import { describe, expect, test } from 'vitest';
import { MAX_WAIVER_REASON } from './activate.ts';
import { classifyEvidence } from './status.ts';

const waiver = (over: Record<string, unknown> = {}) => ({ kind: 'staging_waiver', reason: 'staging behind SSO', by: 'founder', ...over });
const evaluation = { passed: true, goldSet: 'g', split: 'held-out', version: 'v1' };

describe('classifyEvidence', () => {
  test.each([
    ['exactly a waiver', { waiver: waiver() }, 'waiver', 'yes'],
    ['a waiver whose reason has spaces around it', { waiver: waiver({ reason: '  why  ' }) }, 'waiver', 'yes'],
    ['a waiver with the longest reason', { waiver: waiver({ reason: 'x'.repeat(MAX_WAIVER_REASON) }) }, 'waiver', 'yes'],
    ['a passing evaluation', { eval: evaluation }, 'eval', 'no'],
    ['an evaluation with detail keys', { eval: { ...evaluation, note: 'synthetic' } }, 'eval', 'no'],
    ['an evaluation PLUS a waiver-shaped property (a pre-change row)', { eval: evaluation, waiver: waiver() }, 'eval', 'no'],
    ['an evaluation plus a malformed waiver property', { eval: evaluation, waiver: { kind: 'staging_waiver' } }, 'eval', 'no'],
    ['an evaluation plus anything', { eval: evaluation, note: 'x', waiver: 'yes' }, 'eval', 'no'],
    ['empty evidence ({})', {}, 'unknown', 'unknown'],
    ['no evidence (null)', null, 'unknown', 'unknown'],
    ['evidence that is a string', 'waiver', 'unknown', 'unknown'],
    ['evidence that is an array', [{ waiver: waiver() }], 'unknown', 'unknown'],
    ['a waiver with an extra key', { waiver: waiver({ extra: 1 }) }, 'unknown', 'unknown'],
    ['a waiver missing its reason', { waiver: { kind: 'staging_waiver', by: 'founder' } }, 'unknown', 'unknown'],
    ['a waiver with a blank reason', { waiver: waiver({ reason: ' ' }) }, 'unknown', 'unknown'],
    ['a waiver with a reason over the limit', { waiver: waiver({ reason: 'x'.repeat(MAX_WAIVER_REASON + 1) }) }, 'unknown', 'unknown'],
    ['a waiver of another kind', { waiver: waiver({ kind: 'launch_waiver' }) }, 'unknown', 'unknown'],
    ['a waiver by someone else', { waiver: waiver({ by: 'agent' }) }, 'unknown', 'unknown'],
    ['a waiver beside another top-level key', { waiver: waiver(), note: 'x' }, 'unknown', 'unknown'],
    ['a waiver that is an array', { waiver: [waiver()] }, 'unknown', 'unknown'],
    ['a waiver that is null', { waiver: null }, 'unknown', 'unknown'],
  ])('%s', (_name, evidence, kind, waived) => {
    expect(classifyEvidence(evidence)).toEqual({ evidence: kind, waiver: waived });
  });
});
