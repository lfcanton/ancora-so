// Row L1-ACT: the evidence an activation accepts, as a table of cases (no database). The staging waiver (J184 O1) is an evidence KIND next to the held-out evaluation, and it
// needs an explicit option from the caller: without it a waiver is `missing_evidence`, exactly like no evidence at all.
import { describe, expect, test } from 'vitest';
import { checkEvidence, MAX_WAIVER_REASON, waiverReasonProblem, type ActivationEvidence } from './activate.ts';
import { RolloutError } from './errors.ts';

const evalFor = (version: string) => ({ passed: true, goldSet: 'g', split: 'held-out' as const, version });
const waiver = (over: Record<string, unknown> = {}) => ({ kind: 'staging_waiver', reason: 'staging behind SSO until D11b', by: 'founder', ...over });

function codeOf(evidence: unknown, candidate: string, allow: boolean | undefined): string | { waived: boolean } {
  try {
    return { waived: checkEvidence(evidence as ActivationEvidence | undefined, candidate, allow).waived };
  } catch (error) {
    if (error instanceof RolloutError) return error.code;
    throw error;
  }
}

describe('checkEvidence: the held-out evaluation, as before', () => {
  test.each([
    ['a passing evaluation of the candidate', { eval: evalFor('v1') }, undefined, { waived: false }],
    ['a passing evaluation with the option on (the option changes nothing for an evaluation)', { eval: evalFor('v1') }, true, { waived: false }],
    ['no evidence at all', undefined, undefined, 'missing_evidence'],
    ['no evidence with the option on', undefined, true, 'missing_evidence'],
    ['an empty object', {}, true, 'missing_evidence'],
    ['an evaluation of another version', { eval: evalFor('v2') }, undefined, 'evidence_mismatch'],
  ])('%s', (_name, evidence, allow, expected) => {
    expect(codeOf(evidence, 'v1', allow as boolean | undefined)).toEqual(expected);
  });
});

describe('checkEvidence: the staging waiver (J184 O1)', () => {
  test.each([
    ['a waiver with the option on', { waiver: waiver() }, true, { waived: true }],
    ['a waiver without the option', { waiver: waiver() }, undefined, 'missing_evidence'],
    ['a waiver with the option explicitly false', { waiver: waiver() }, false, 'missing_evidence'],
    ['a waiver with a passing evaluation and no option (a waiver is refused, not ignored)', { eval: evalFor('v1'), waiver: waiver() }, undefined, 'missing_evidence'],
    ['a waiver AND an evaluation with the option on (ambiguous evidence)', { eval: evalFor('v1'), waiver: waiver() }, true, 'invalid_argument'],
    ['a reason of exactly the largest length', { waiver: waiver({ reason: 'x'.repeat(MAX_WAIVER_REASON) }) }, true, { waived: true }],
    ['a reason one character too long', { waiver: waiver({ reason: 'x'.repeat(MAX_WAIVER_REASON + 1) }) }, true, 'missing_evidence'],
    ['an empty reason', { waiver: waiver({ reason: '' }) }, true, 'missing_evidence'],
    ['a blank reason', { waiver: waiver({ reason: '   \t' }) }, true, 'missing_evidence'],
    ['a reason that is not text', { waiver: waiver({ reason: 7 }) }, true, 'missing_evidence'],
    ['no reason', { waiver: { kind: 'staging_waiver', by: 'founder' } }, true, 'missing_evidence'],
    ['another kind', { waiver: waiver({ kind: 'launch_waiver' }) }, true, 'missing_evidence'],
    ['another author', { waiver: waiver({ by: 'someone' }) }, true, 'missing_evidence'],
    ['an unknown key (the audit row holds nothing unvetted)', { waiver: waiver({ extra: 1 }) }, true, 'missing_evidence'],
    ['a waiver that is null', { waiver: null }, true, 'missing_evidence'],
    ['a waiver that is a string', { waiver: 'yes' }, true, 'missing_evidence'],
    ['a waiver that is an array', { waiver: [waiver()] }, true, 'missing_evidence'],
    ['a truthy option that is not the boolean true', { waiver: waiver() }, 'yes' as unknown as boolean, 'missing_evidence'],
  ])('%s', (_name, evidence, allow, expected) => {
    expect(codeOf(evidence, 'v1', allow as boolean | undefined)).toEqual(expected);
  });

  test('the refusal message names the rule and never the reason text', () => {
    const secretReason = 'a-reason-that-must-not-be-echoed';
    try {
      checkEvidence({ waiver: waiver({ reason: secretReason, by: 'someone' }) } as never, 'v1', true);
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(RolloutError);
      expect((error as RolloutError).message).not.toContain(secretReason);
      expect(JSON.stringify((error as RolloutError).details)).not.toContain(secretReason);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Fix round, L1ACT-1 and L1ACT-5: what is STORED is exactly what was validated (own data properties, copied field by field), and the reason is judged by ONE shared validator.
// ---------------------------------------------------------------------------------------------------------------------------------------
const refusedWith = (evidence: unknown, allow: boolean | undefined = true): string => {
  try {
    checkEvidence(evidence as ActivationEvidence, 'v1', allow);
  } catch (error) {
    if (error instanceof RolloutError) return error.code;
    throw error;
  }
  return 'ACCEPTED';
};

describe('checkEvidence returns the value that will be stored, built from validated own properties (L1ACT-1)', () => {
  test('a waiver is stored as { waiver: { kind, reason, by } }, the reason byte for byte (no trim), in that key order', () => {
    const reason = '  staging behind SSO, as the founder wrote it \u00e9\u00e8  ';
    const { stored, waived } = checkEvidence({ waiver: { by: 'founder', reason, kind: 'staging_waiver' } }, 'v1', true);
    expect(waived).toBe(true);
    expect(JSON.stringify(stored)).toBe(JSON.stringify({ waiver: { kind: 'staging_waiver', reason, by: 'founder' } }));
    expect((stored as { waiver: { reason: string } }).waiver.reason).toBe(reason);
  });

  test('the stored value is a fresh copy: changing the caller object after the check changes nothing', () => {
    const given = { waiver: waiver() as Record<string, unknown> };
    const { stored } = checkEvidence(given as never, 'v1', true);
    const before = JSON.stringify(stored);
    given.waiver.reason = 'changed afterwards';
    expect(JSON.stringify(stored)).toBe(before);
    expect(stored).not.toBe(given);
  });

  test('an evaluation is stored as a JSON copy with its detail keys', () => {
    const given = { eval: { ...evalFor('v1'), note: 'detail', nested: { n: [1, 2, null, true] } } };
    const { stored, waived } = checkEvidence(given, 'v1', undefined);
    expect(waived).toBe(false);
    expect(JSON.parse(JSON.stringify(stored))).toEqual(given);
    expect(stored).not.toBe(given);
  });

  const inheritedWaiver = Object.create({ waiver: waiver() });
  const inheritedFields = { waiver: Object.create(waiver()) };
  const getterWaiver = Object.defineProperty({}, 'waiver', { get: () => waiver(), enumerable: true });
  const getterReason = { waiver: Object.defineProperty({ kind: 'staging_waiver', by: 'founder' }, 'reason', { get: () => 'why', enumerable: true }) };
  const hiddenReason = { waiver: Object.defineProperty({ kind: 'staging_waiver', by: 'founder' }, 'reason', { value: 'why', enumerable: false }) };
  const symbolKey = { waiver: { ...waiver(), [Symbol('x')]: 1 } };
  const nullProto = { waiver: Object.assign(Object.create(null), waiver()) };
  class Shaped {
    kind = 'staging_waiver';
    reason = 'why';
    by = 'founder';
  }
  const proxyExtraKey = { waiver: new Proxy(waiver(), { ownKeys: (target) => [...Reflect.ownKeys(target), 'ghost'], getOwnPropertyDescriptor: (target, key) => (key === 'ghost' ? { value: 1, enumerable: true, configurable: true } : Reflect.getOwnPropertyDescriptor(target, key)) }) };
  const proxyLyingGet = { waiver: new Proxy(waiver(), { get: (target, key) => (key === 'reason' ? 'a different reason from the get trap' : Reflect.get(target, key)) }) };

  test.each([
    ['an inherited waiver', inheritedWaiver],
    ['an inherited waiver field set', inheritedFields],
    ['a getter for the waiver', getterWaiver],
    ['a getter for the reason', getterReason],
    ['a non-enumerable reason', hiddenReason],
    ['a symbol key on the waiver', symbolKey],
    ['a class instance shaped like a waiver', { waiver: new Shaped() }],
    ['an array holding a waiver', { waiver: [waiver()] }],
    ['the evidence as an array', [{ waiver: waiver() }]],
    ['an extra key on the waiver', { waiver: waiver({ extra: true }) }],
    ['an extra top-level key', { waiver: waiver(), note: 'x' }],
    ['a Proxy that lists an extra key', proxyExtraKey],
    ['a value that is not JSON (undefined) in the waiver', { waiver: waiver({ reason: undefined }) }],
    ['a function in the waiver', { waiver: waiver({ reason: () => 'x' }) }],
    ['a BigInt in the waiver', { waiver: waiver({ extra: BigInt(1) }) }],
    ['a getter that changes its value between reads', { waiver: Object.defineProperty({ kind: 'staging_waiver', by: 'founder' }, 'reason', { get: (() => { let n = 0; return () => `r${n++}`; })(), enumerable: true }) }],
  ])('%s is refused with missing_evidence, never accepted and then changed in the audit row', (_name, evidence) => {
    expect(refusedWith(evidence)).toBe('missing_evidence');
  });

  test('a null-prototype waiver is plain data and is stored as a normal object', () => {
    const { stored } = checkEvidence(nullProto as never, 'v1', true);
    expect(JSON.stringify(stored)).toBe(JSON.stringify({ waiver: waiver() }));
  });

  test('a Proxy whose get trap lies is stored from the validated own descriptors, never from the trap', () => {
    const { stored } = checkEvidence(proxyLyingGet as never, 'v1', true);
    expect(JSON.stringify(stored)).toBe(JSON.stringify({ waiver: waiver() }));
  });

  test.each([
    ['an evaluation with a getter', { eval: Object.defineProperty({ passed: true, goldSet: 'g', split: 'held-out' }, 'version', { get: () => 'v1', enumerable: true }) }],
    ['an evaluation with an inherited version', { eval: Object.create({ version: 'v1' }, { passed: { value: true, enumerable: true }, goldSet: { value: 'g', enumerable: true }, split: { value: 'held-out', enumerable: true } }) }],
    ['an evaluation with a Date in its detail', { eval: { ...evalFor('v1'), at: new Date(0) } }],
    ['an evaluation with a function in its detail', { eval: { ...evalFor('v1'), fn: () => 1 } }],
    ['an evaluation with NaN in its detail', { eval: { ...evalFor('v1'), score: Number.NaN } }],
    ['an evaluation with an undefined detail', { eval: { ...evalFor('v1'), gone: undefined } }],
  ])('%s is refused as malformed evidence', (_name, evidence) => {
    expect(refusedWith(evidence, undefined)).toBe('missing_evidence');
  });
});

describe('a primitive instead of an evidence object is a typed refusal, not a TypeError (L1ACT-5)', () => {
  test.each([['a string', 'abc'], ['a number', 5], ['true', true], ['null', null], ['a function', () => 1], ['a symbol', Symbol('x')]])('%s', (_name, evidence) => {
    expect(refusedWith(evidence, true)).toBe('missing_evidence');
    expect(refusedWith(evidence, undefined)).toBe('missing_evidence');
  });
});

describe('ONE reason validator for the library and the command line (L1ACT-5)', () => {
  test.each([
    ['plain text', 'staging behind SSO', null],
    ['text with spaces around it (not altered, not rejected)', '  why  ', null],
    ['non-ASCII text', 'prueba \u00fc \u4e2d', null],
    ['exactly the largest length', 'x'.repeat(MAX_WAIVER_REASON), null],
    ['one over', 'x'.repeat(MAX_WAIVER_REASON + 1), 'too_long'],
    ['empty', '', 'blank'],
    ['blank (spaces)', '   ', 'blank'],
    ['a tab', 'a\tb', 'control_characters'],
    ['a line feed', 'a\nb', 'control_characters'],
    ['a carriage return', 'a\rb', 'control_characters'],
    ['a NUL', 'a\u0000b', 'control_characters'],
    ['an escape', 'a\u001bb', 'control_characters'],
    ['a C1 control', 'a\u0085b', 'control_characters'],
    ['a line separator (U+2028)', 'a\u2028b', 'control_characters'],
    ['a paragraph separator (U+2029)', 'a\u2029b', 'control_characters'],
    ['a number', 7, 'not_text'],
    ['undefined', undefined, 'not_text'],
  ])('%s', (_name, reason, expected) => {
    expect(waiverReasonProblem(reason)).toBe(expected);
  });

  test.each(['a\nb', 'a\u2028b', 'a\u0000b'])('checkEvidence refuses the reason %j like the command line does', (reason) => {
    expect(refusedWith({ waiver: waiver({ reason }) })).toBe('missing_evidence');
  });
});

describe('the refusal messages hold no text the caller supplied (L1ACT-2)', () => {
  test('evidence_mismatch names no version label from the evidence', () => {
    try {
      checkEvidence({ eval: { ...evalFor('caller-supplied-label-7f3a'), note: 'x' } }, 'v1', undefined);
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as RolloutError).code).toBe('evidence_mismatch');
      expect((error as RolloutError).message).not.toContain('caller-supplied-label-7f3a');
    }
  });
});
