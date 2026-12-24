import { describe, expect, test } from 'vitest';
import { mergePrelabels } from './merge.ts';
import { canonicalJson, type GoldRecord } from './schema.ts';
import { makeRecord } from './testing/fixtures.ts';

const records = (): GoldRecord[] => [makeRecord(1, 'dev'), makeRecord(2, 'dev')];
const line = (id: string, by: string, label: Record<string, unknown>) => ({ id, by, label });
const labelOf = (merged: ReturnType<typeof mergePrelabels>, id: string) => merged.records.find((record) => record.id === id)?.label;

describe('mergePrelabels', () => {
  test('one labeller sets nothing: a field waits for a second one and is not listed', () => {
    const merged = mergePrelabels(records(), [line('g0001', 'a', { role: 'product', seniority: 'senior' })]);
    expect(labelOf(merged, 'g0001')).toEqual({ role: null, seniority: null, workMode: null, remoteRegion: null });
    expect(merged.needsHuman).toEqual([]);
    expect(merged.records[0]?.prelabels).toEqual([{ by: 'a', label: { role: 'product', seniority: 'senior' } }]);
    expect(merged.records[0]?.reviewed).toBe(false);
  });

  test('two agree: the field is set, the others stay null; reviewed is never set', () => {
    const merged = mergePrelabels(records(), [line('g0001', 'a', { role: 'product', seniority: 'senior', workMode: 'remote' }), line('g0001', 'b', { role: 'product', seniority: 'mid' })]);
    expect(labelOf(merged, 'g0001')).toEqual({ role: 'product', seniority: null, workMode: null, remoteRegion: null });
    expect(merged.needsHuman).toEqual([{ id: 'g0001', fields: ['seniority'] }]);
    expect(merged.records[0]?.reviewed).toBe(false);
  });

  test('two disagree on one field: it stays null and the record is listed with that field only (no text)', () => {
    const merged = mergePrelabels(records(), [line('g0002', 'a', { role: 'product' }), line('g0002', 'b', { role: 'research' })]);
    expect(labelOf(merged, 'g0002')?.role).toBeNull();
    expect(merged.needsHuman).toEqual([{ id: 'g0002', fields: ['role'] }]);
    expect(JSON.stringify(merged.needsHuman)).not.toContain('Product Designer');
  });

  test('three labellers with a 2-1 split resolve to the pair; a 2-2 tie and a three-way split do not', () => {
    const three = mergePrelabels(records(), [line('g0001', 'a', { role: 'product' }), line('g0001', 'b', { role: 'product' }), line('g0001', 'c', { role: 'research' })]);
    expect(labelOf(three, 'g0001')?.role).toBe('product');
    expect(three.needsHuman).toEqual([]);
    const tie = mergePrelabels(records(), ['a', 'b'].map((by) => line('g0001', by, { role: 'product' })).concat(['c', 'd'].map((by) => line('g0001', by, { role: 'research' }))));
    expect(labelOf(tie, 'g0001')?.role).toBeNull();
    expect(tie.needsHuman).toEqual([{ id: 'g0001', fields: ['role'] }]);
    const split = mergePrelabels(records(), [line('g0001', 'a', { role: 'product' }), line('g0001', 'b', { role: 'research' }), line('g0001', 'c', { role: 'uxui' })]);
    expect(labelOf(split, 'g0001')?.role).toBeNull();
  });

  test('is idempotent: merging the same input twice changes nothing, in any order of the lines', () => {
    const lines = [line('g0001', 'a', { role: 'product', workMode: 'remote' }), line('g0001', 'b', { role: 'product', workMode: 'hybrid' }), line('g0002', 'a', { role: 'none' }), line('g0002', 'b', { role: 'none' })];
    const once = mergePrelabels(records(), lines);
    const twice = mergePrelabels(once.records, lines);
    expect(canonicalJson(twice.records)).toBe(canonicalJson(once.records));
    expect(twice.changedRecords).toBe(0);
    expect(canonicalJson(twice.needsHuman)).toBe(canonicalJson(once.needsHuman));
    const shuffled = mergePrelabels(records(), [...lines].reverse());
    expect(canonicalJson(shuffled.records)).toBe(canonicalJson(once.records));
  });

  test('a later labeller resolves a field that was null; an agreement that breaks later never clears it (a non-null label is never touched)', () => {
    const first = mergePrelabels(records(), [line('g0001', 'a', { seniority: 'senior' }), line('g0001', 'b', { seniority: 'mid' })]);
    expect(labelOf(first, 'g0001')?.seniority).toBeNull();
    const second = mergePrelabels(first.records, [line('g0001', 'c', { seniority: 'senior' })]);
    expect(labelOf(second, 'g0001')?.seniority).toBe('senior');
    expect(second.needsHuman).toEqual([]);
    // a labeller that corrects itself replaces its earlier pre-label (one per labeller); the agreement now says mid, the label stays senior and the field goes to a human
    const corrected = mergePrelabels(second.records, [line('g0001', 'a', { seniority: 'mid' })]);
    expect(corrected.records[0]?.prelabels.find((prelabel) => prelabel.by === 'a')?.label.seniority).toBe('mid');
    expect(labelOf(corrected, 'g0001')?.seniority).toBe('senior');
    expect(corrected.needsHuman).toEqual([{ id: 'g0001', fields: ['seniority'] }]);
  });

  test('a human-set label survives a re-merge with a later labeller who disagrees; the field is listed; nothing is cleared when the labellers leave it null', () => {
    const human = makeRecord(1, 'dev', { label: { role: 'research', seniority: 'senior', workMode: null, remoteRegion: null } });
    const merged = mergePrelabels([human], [line('g0001', 'a', { role: 'product' }), line('g0001', 'b', { role: 'product' })]);
    expect(labelOf(merged, 'g0001')).toMatchObject({ role: 'research', seniority: 'senior' });
    expect(merged.needsHuman).toEqual([{ id: 'g0001', fields: ['role'] }]);
    const later = mergePrelabels(merged.records, [line('g0001', 'c', { role: 'none', seniority: null })]);
    expect(labelOf(later, 'g0001')).toMatchObject({ role: 'research', seniority: 'senior' });
    const clear = mergePrelabels(merged.records, [line('g0001', 'a', { role: null })]);
    expect(labelOf(clear, 'g0001')?.role).toBe('research');
    // an agreement equal to the existing label lists nothing
    const same = mergePrelabels([human], [line('g0001', 'a', { role: 'research' }), line('g0001', 'b', { role: 'research' })]);
    expect(same.needsHuman).toEqual([]);
  });

  test('labeller names are trimmed and case-folded before counting: "Agent" and "agent " are one labeller', () => {
    const one = mergePrelabels(records(), [line('g0001', 'Agent', { role: 'product' }), line('g0001', 'agent ', { role: 'product' })]);
    expect(labelOf(one, 'g0001')?.role).toBeNull(); // one labeller, no agreement
    expect(one.records[0]?.prelabels.map((prelabel) => prelabel.by)).toEqual(['agent']);
    const two = mergePrelabels(records(), [line('g0001', 'Agent A', { role: 'product' }), line('g0001', ' agent b', { role: 'product' })]);
    expect(labelOf(two, 'g0001')?.role).toBe('product');
    expect(two.records[0]?.prelabels.map((prelabel) => prelabel.by)).toEqual(['agent a', 'agent b']);
    const stored = makeRecord(1, 'dev', { prelabels: [{ by: ' AGENT ', label: { role: 'product' } }] });
    expect(labelOf(mergePrelabels([stored], [line('g0001', 'agent', { role: 'product' })]), 'g0001')?.role).toBeNull(); // the stored one and the new one are the same labeller
  });

  test('a reviewed record keeps its label; its pre-labels still take the new lines; it is never listed', () => {
    const reviewed = makeRecord(1, 'dev', { reviewed: true, label: { role: 'none', seniority: null, workMode: null, remoteRegion: null } });
    const merged = mergePrelabels([reviewed], [line('g0001', 'a', { role: 'product' }), line('g0001', 'b', { role: 'product' })]);
    expect(merged.records[0]?.label.role).toBe('none');
    expect(merged.records[0]?.reviewed).toBe(true);
    expect(merged.records[0]?.prelabels.length).toBe(2);
    expect(merged.needsHuman).toEqual([]);
  });

  test('reports an unknown id and an invalid line, and changes nothing for them', () => {
    const merged = mergePrelabels(records(), [line('g0099', 'a', { role: 'product' }), { id: 'g0001', by: 'a', label: { role: 'wizard' } }, 'nope', null, line('g0001', 'a', { role: 'product' })]);
    expect(merged.rejected).toEqual([
      { line: 1, reason: 'unknown_id', id: 'g0099' },
      { line: 2, reason: 'invalid_line', id: 'g0001', fields: ['role'] },
      { line: 3, reason: 'invalid_line', fields: ['line'] },
      { line: 4, reason: 'invalid_line', fields: ['line'] },
    ]);
    expect(merged.records[0]?.prelabels).toEqual([{ by: 'a', label: { role: 'product' } }]);
  });

  test('merges the AC-Q3b fields too (tags, facts and countries agree by value, not by identity)', () => {
    const merged = mergePrelabels(records(), [line('g0001', 'a', { track: 'ic', tags: ['b2b', 'saas'], remoteCountries: ['DE'] }), line('g0001', 'b', { track: 'ic', tags: ['b2b', 'saas'], remoteCountries: ['FR'] })]);
    expect(labelOf(merged, 'g0001')).toMatchObject({ track: 'ic', tags: ['b2b', 'saas'] });
    expect(labelOf(merged, 'g0001')?.remoteCountries).toBeUndefined();
    expect(merged.needsHuman).toEqual([{ id: 'g0001', fields: ['remoteCountries'] }]);
  });

  test('a null or absent value is not a vote', () => {
    const merged = mergePrelabels(records(), [line('g0001', 'a', { role: 'product' }), line('g0001', 'b', { role: null }), line('g0001', 'c', {})]);
    expect(labelOf(merged, 'g0001')?.role).toBeNull();
    expect(merged.needsHuman).toEqual([]);
  });

  test('rejects a pre-label that breaks the bounds of a label (the probe of 2,177 characters), naming the id and the fields, never the text; it changes nothing', () => {
    const probe = { facts: Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`fact${n}`, 'SECRET description text'.padEnd(100, 'x')])), tags: Array.from({ length: 20 }, () => 'e'.repeat(40)), industry: 'f'.repeat(80) };
    expect(JSON.stringify(probe).length).toBeGreaterThan(2000);
    const merged = mergePrelabels(records(), [line('g0001', 'a', probe), line('g0001', 'b', { tags: ['https://example.com/x'] }), line('g0001', 'c', { role: 'product' })]);
    expect(merged.rejected).toEqual([
      { line: 1, reason: 'invalid_line', id: 'g0001', fields: ['facts', 'tags'] },
      { line: 2, reason: 'invalid_line', id: 'g0001', fields: ['label'] },
    ]);
    expect(JSON.stringify(merged.rejected)).not.toContain('SECRET');
    expect(merged.records[0]?.prelabels).toEqual([{ by: 'c', label: { role: 'product' } }]);
    // the label total bound names the field "label"
    const wide = mergePrelabels(records(), [line('g0001', 'a', { tags: Array.from({ length: 12 }, () => 'x'.repeat(60)), industry: 'y'.repeat(80) })]);
    expect(wide.rejected).toEqual([{ line: 1, reason: 'invalid_line', id: 'g0001', fields: ['label'] }]);
  });
});
