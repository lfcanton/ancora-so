// Row D8d: the description assembly (decision 5, D8d-2, D8d-5, D8d-6): the exact rules, the exact cut and linear time.
// A reference implementation of the old algorithm (join everything, then cut) proves the output is byte for byte the same.
import { describe, expect, test } from 'vitest';
import { finishDescription, MAX_DESCRIPTION_CHARS, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';
import { ASSEMBLY_STOP_UNITS, positionDescription, type DescriptionSection, type DescriptionSources } from './text.ts';

/** What the assembly did before D8d-2: every part judged, the identical ones dropped by a scan, everything joined, then cut. */
function reference(sources: DescriptionSources): string {
  const parts: string[] = [];
  const keep = (part: string): void => {
    if (!parts.includes(part)) parts.push(part);
  };
  for (const section of sources.sections) {
    if (section.value === null) continue;
    const usable = usablePlainText(htmlToText(section.value));
    if (usable === null) continue;
    const heading = section.name === null ? null : usablePlainText(section.name);
    keep(heading === null ? usable : `${heading}\n${usable}`);
  }
  if (parts.length === 0 && sources.combined !== null) {
    const usable = usablePlainText(htmlToText(sources.combined));
    if (usable !== null) keep(usable);
  }
  return finishDescription(parts.join('\n\n'));
}

const section = (name: string | null, value: string | null): DescriptionSection => ({ name, value });
const textOf = (sources: DescriptionSources): string => {
  const described = positionDescription(sources);
  if (described.kind !== 'text') throw new Error(`expected text, got ${JSON.stringify(described)}`);
  return described.text;
};

describe('positionDescription: byte-identical to joining everything and cutting', () => {
  const CASES: ReadonlyArray<readonly [string, DescriptionSources]> = [
    ['one section', { sections: [section('A', '<p>One.</p>')], combined: null }],
    ['sections with and without headings', { sections: [section('A', '<p>One.</p>'), section(null, '<p>Two.</p>'), section('C', '<ul><li>x</li></ul>')], combined: '<p>TWIN</p>' }],
    ['duplicates: the first occurrence stays, the order is kept', { sections: [section('A', '<p>x</p>'), section('B', '<p>y</p>'), section('A', '<div>x</div>'), section('B', '<p>z</p>'), section('A', 'x')], combined: null }],
    ['a blank, a markup-only and an unusable section beside a usable one', { sections: [section('E', ''), section('M', '<p></p>'), section('F', '<p>�</p>'), section('G', '<p>Good</p>')], combined: null }],
    ['combined only', { sections: [], combined: '<p>Only</p>' }],
    ['the combined twin is the fallback of unusable sections', { sections: [section('M', '<br>')], combined: '<p>Twin</p>' }],
    ['a heading that is only U+FFFD is dropped', { sections: [section('�', '<p>Body</p>')], combined: null }],
    ['an empty description', { sections: [section('A', '')], combined: null }],
  ];
  test.each(CASES)('%s', (_name, sources) => {
    expect(textOf(sources)).toBe(reference(sources));
  });

  test('the cut falls at exactly 100,000 characters in the middle of a part', () => {
    const sources: DescriptionSources = { sections: [section('A', `<p>${'x'.repeat(60_000)}</p>`), section('B', `<p>${'y'.repeat(60_000)}</p>`), section('C', '<p>never reached</p>')], combined: null };
    const text = textOf(sources);
    const first = `A\n${'x'.repeat(60_000)}`;
    expect(text).toHaveLength(MAX_DESCRIPTION_CHARS);
    expect(text).toBe(`${first}\n\nB\n${'y'.repeat(MAX_DESCRIPTION_CHARS - first.length - 2 - 2)}`);
    expect(text.endsWith('y')).toBe(true);
    expect(text).toBe(reference(sources));
  });

  test('the cut counts characters, not UTF-16 units: three parts of 40,000 astral characters are cut after 100,000 characters', () => {
    const emoji = '\u{1F600}';
    const sources: DescriptionSources = { sections: [section(null, `<p>${emoji.repeat(40_000)}</p>`), section(null, `<p>${emoji.repeat(40_000)}!</p>`), section(null, `<p>${emoji.repeat(40_000)}?</p>`), section(null, '<p>after</p>')], combined: null };
    const text = textOf(sources);
    expect([...text]).toHaveLength(MAX_DESCRIPTION_CHARS);
    expect(text).toBe(reference(sources));
    // Assembly really did run past the plain 100,000 UTF-16 units here (it stops at twice the cut), or the cut would be short.
    expect(text.length).toBeGreaterThan(MAX_DESCRIPTION_CHARS);
    expect(ASSEMBLY_STOP_UNITS).toBe(2 * MAX_DESCRIPTION_CHARS);
  });

  test('a huge feed of distinct sections gives the same text as the reference and stops early', () => {
    const sources: DescriptionSources = { sections: Array.from({ length: 5_000 }, (_, i) => section(`S${i}`, `<p>${`word${i} `.repeat(30)}</p>`)), combined: null };
    expect(textOf(sources)).toBe(reference(sources));
  });
});

describe('positionDescription: linear time (D8d-2)', () => {
  test('16,000 distinct short sections finish in under 500 ms', () => {
    const sources: DescriptionSources = { sections: Array.from({ length: 16_000 }, (_, i) => section(null, `<p>s${i}</p>`)), combined: null };
    const start = performance.now();
    const text = textOf(sources);
    expect(performance.now() - start).toBeLessThan(500);
    expect(text.startsWith('s0\n\ns1\n\ns2')).toBe(true);
    expect(text).toHaveLength(MAX_DESCRIPTION_CHARS); // the 16,000 sections hold more than the cut
  });

  test('16,000 identical sections are deduplicated in under 500 ms', () => {
    const sources: DescriptionSources = { sections: Array.from({ length: 16_000 }, () => section('Same', '<p>same</p>')), combined: null };
    const start = performance.now();
    expect(textOf(sources)).toBe('Same\nsame');
    expect(performance.now() - start).toBeLessThan(500);
  });

  // A repeat adds no text, so assembly never stops on it: 60,000 repeats of the LAST of 20,000 distinct parts make a list scan
  // (`includes`) walk 20,000 parts each time (over a billion comparisons), a `Set` lookup one.
  test('60,000 repeats of the last of 20,000 distinct parts are deduplicated in under 500 ms, first occurrences kept in order', () => {
    const distinct = Array.from({ length: 20_000 }, (_, i) => section(null, `<p>s${i}</p>`));
    const repeats = Array.from({ length: 60_000 }, () => section(null, '<p>s19999</p>'));
    const start = performance.now();
    const text = textOf({ sections: [...distinct, ...repeats], combined: null });
    expect(performance.now() - start).toBeLessThan(500);
    expect(text).toHaveLength(MAX_DESCRIPTION_CHARS);
    expect(text.startsWith('s0\n\ns1\n\ns2')).toBe(true);
  });

  test('a section after the kept text reaches 100,000 code points is never converted (its value is never read)', () => {
    let reads = 0;
    const late = { name: 'Late', get value(): string { reads += 1; return '<p>late</p>'; } } as unknown as DescriptionSection;
    const sources: DescriptionSources = { sections: [section(null, 'x'.repeat(100_001)), late], combined: null };
    // `present` stops at the first non-null value, so any read of `late.value` would be the loop converting it.
    expect(textOf(sources)).toHaveLength(MAX_DESCRIPTION_CHARS);
    expect(reads).toBe(0);
  });

  test('with enough text the later sections are never even converted (its value is never read)', () => {
    let reads = 0;
    const late = { name: 'Late', get value(): string { reads += 1; return '<p>late</p>'; } } as unknown as DescriptionSection;
    const sources: DescriptionSources = { sections: [section('A', `<p>${'x'.repeat(150_000)}</p>`), section('B', `<p>${'y'.repeat(150_000)}</p>`), late], combined: null };
    // `present` stops at the first non-null value, so any read of `late.value` would be the loop converting it.
    textOf(sources);
    expect(reads).toBe(0);
  });
});

describe('positionDescription: absent, blank and unusable (D8d-5)', () => {
  test.each([
    ['no source at all', { sections: [], combined: null }, { kind: 'absent' }],
    ['a section with no value and no combined block', { sections: [section('A', null)], combined: null }, { kind: 'absent' }],
    ['an empty jobDescriptions element and no combined block', { sections: [], sectionsPresent: true, combined: null }, { kind: 'text', text: '' }],
    ['a jobDescriptions element holding only a section with no value and no combined block', { sections: [section('A', null)], sectionsPresent: true, combined: null }, { kind: 'absent' }],
    ['an empty value', { sections: [section('A', '')], combined: null }, { kind: 'text', text: '' }],
    ['only white space in several sources', { sections: [section('A', ' '), section('B', '\n\t')], combined: '  ' }, { kind: 'text', text: '' }],
    ['<p></p> alone', { sections: [section('A', '<p></p>')], combined: null }, { kind: 'unusable', source: 0 }],
    ['<br> alone in the combined block', { sections: [], combined: '<br>' }, { kind: 'unusable', source: 'combined' }],
    ['&nbsp; alone, after a blank section', { sections: [section('A', ''), section('B', '&nbsp;')], combined: null }, { kind: 'unusable', source: 1 }],
    ['markup-only section, blank combined block', { sections: [section('A', '<p></p>')], combined: ' ' }, { kind: 'unusable', source: 0 }],
    ['a markup-only section and a combined block with text', { sections: [section('A', '<p></p>')], combined: '<p>Text</p>' }, { kind: 'text', text: 'Text' }],
    ['markup-only sections beside a usable one', { sections: [section('A', '<p></p>'), section('B', '<p>Text</p>')], combined: null }, { kind: 'text', text: 'B\nText' }],
  ] as const)('%s', (_name, sources, expected) => {
    expect(positionDescription(sources as DescriptionSources)).toEqual(expected);
  });
});
