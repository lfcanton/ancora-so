// Row D8d: the pure parser (every schema rule of the Lead's decision 3) on the real capture and on synthetic failures.
// Messages name a path and an index and never a value. Tables of cases in data.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { MAX_TIMESTAMP_MS, parseCreatedAt, parseFeed, parseFeedBytes, trimXmlSpace, type PersonioPosition } from './parse.ts';
import { MAX_POSITIONS } from './xml.ts';
import { esc, feedOf, positionXml, XML_DECLARATION } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function okOf(text: string): readonly PersonioPosition[] {
  const parsed = parseFeed(text);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value;
}

describe('parseFeed: the real capture', () => {
  test('2 positions, every field read', () => {
    const positions = okOf(fixture('real-feed.xml'));
    expect(positions).toHaveLength(2);
    expect(positions[0]).toMatchObject({
      id: '2924629',
      name: 'Content Redakteur*in & Social Media Manager*in',
      applyUrl: 'https://socialhub.jobs.personio.de/job/2924629',
      createdAt: new Date('2026-12-07T16:00:37.000Z'),
      office: 'Ingolstadt (HQ)',
      department: 'Marketing',
      employmentType: 'permanent',
      schedule: 'full-time',
    });
    expect(positions[1]).toMatchObject({ id: '1467305', name: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)', department: 'Sales', createdAt: new Date('2024-03-15T10:38:14.000Z') });
  });

  test('the description is the sections (a heading line, then the text), never the combined twin on top of them', () => {
    const [first] = okOf(fixture('real-feed.xml'));
    expect(first.descriptionText.startsWith("Darum geht's\nWir haben ein Luxusproblem")).toBe(true);
    expect(first.descriptionText).toContain('\n\nWer wir sind\nWir sind SocialHub');
    // CL1d cap: the five later sections kept are shortened; the four after the cap are empty and dropped.
    expect(first.descriptionText).toContain('\n\nDas brauchst du für den Job\nDu bringst idealerweise drei bis vier Jahre relevante Berufserfahrung');
    expect(first.descriptionText).not.toContain('Nice to have');
    expect(first.descriptionText).not.toContain('So geht es weiter');
    expect(first.descriptionText.length).toBe(760);
    // Each kept heading appears exactly once (the combined block carries the same text and is NOT appended).
    expect(first.descriptionText.split("Darum geht's").length).toBe(2);
    expect(first.descriptionText.split('Wer wir sind').length).toBe(2);
  });

  test('the XML entities of plain text nodes are decoded once: &amp; and the numeric &#039;', () => {
    const [first] = okOf(fixture('real-feed.xml'));
    expect(first.name).toBe('Content Redakteur*in & Social Media Manager*in');
    expect(first.descriptionText).toContain("Darum geht's");
  });

  test('the real board with empty descriptions (row PERS1): empty jobDescriptions on every position is a confirmed empty description', () => {
    const positions = okOf(fixture('real-empty-descriptions.xml'));
    expect(positions).toHaveLength(3);
    expect(positions.map((position) => position.id)).toEqual(['2919702', '2919688', '2919708']);
    expect(positions.map((position) => position.descriptionText)).toEqual(['', '', '']);
    expect(positions[0]).toMatchObject({
      name: '(Junior) Account Manager -  Small Business DACH (d/f/m)',
      applyUrl: 'https://personio.jobs.personio.de/job/2919702',
      createdAt: new Date('2026-12-03T10:48:46.000Z'),
      office: 'Munich',
      department: 'Go to Market',
      employmentType: 'permanent',
      schedule: 'full-time',
    });
    expect(positions[1]).toMatchObject({
      name: '(Senior) Account Executive DACH - New Logo - Mid Market (d/f/m)',
      applyUrl: 'https://personio.jobs.personio.de/job/2919688',
      createdAt: new Date('2026-12-03T10:48:29.000Z'),
      schedule: 'full-or-part-time',
    });
    expect(positions[2].applyUrl).toBe('https://personio.jobs.personio.de/job/2919708');
  });
});

describe('parseFeed: healthy shapes', () => {
  test.each([
    ['<workzag-jobs/>', 'synthetic-empty-selfclosing.xml'],
    ['<workzag-jobs></workzag-jobs>', 'synthetic-empty-pair.xml'],
  ])('%s is an empty board', (_name, file) => {
    expect(okOf(fixture(file))).toEqual([]);
  });

  test('an unknown element in a position, in the root and a position with only the required fields', () => {
    const text = feedOf([positionXml(1, { office: null, department: null, employmentType: null, schedule: null, extra: '  <brandNew><deep>1</deep></brandNew>' })]).replace('<workzag-jobs>', '<workzag-jobs><meta version="2"/>');
    const [position] = okOf(text);
    expect(position).toMatchObject({ office: null, department: null, employmentType: null, schedule: null });
  });

  test.each(['<jobDescriptions/>', '<jobDescriptions></jobDescriptions>'])('an empty %s element is a confirmed empty description', (element) => {
    const text = feedOf([positionXml(1).replace(/  <jobDescriptions>[\s\S]*?<\/jobDescriptions>\n/, `  ${element}\n`).replace(/  <jobDescriptionCombined>[\s\S]*?<\/jobDescriptionCombined>\n/, '')]);
    expect(text).toContain(element);
    expect(text).not.toContain('<jobDescriptionCombined>');
    expect(okOf(text)[0].descriptionText).toBe('');
  });

  test('the elements of a position may come in any order', () => {
    const text = `<workzag-jobs><position><applyUrl>https://x.jobs.personio.de/job/7</applyUrl><createdAt>2026-01-01T00:00:00Z</createdAt><jobDescriptionCombined><![CDATA[<p>T</p>]]></jobDescriptionCombined><name>N</name><id>7</id></position></workzag-jobs>`;
    expect(okOf(text)[0]).toMatchObject({ id: '7', name: 'N', descriptionText: 'T' });
  });

  test('a UTF-8 BOM, CRLF line ends and entities are fine', () => {
    for (const file of ['synthetic-bom.xml', 'synthetic-crlf.xml']) {
      const parsed = parseFeedBytes(readFileSync(new URL(`./fixtures/${file}`, import.meta.url)));
      expect(parsed.kind, file).toBe('ok');
    }
    const [entities] = okOf(fixture('synthetic-entities.xml'));
    expect(entities.name).toBe("Q&A Lead 'Senior' €5 <b>");
    expect(entities.office).toBe('Köln');
  });

  test('a leading and trailing space of the title is kept verbatim (the core cleans, the adapter does not)', () => {
    expect(okOf(feedOf([positionXml(1, { name: '  Padded title  ' })]))[0].name).toBe('  Padded title  ');
  });

  test('an id with white space around it is trimmed (XML white space only); the other texts are verbatim', () => {
    const [position] = okOf(feedOf([positionXml(1, { id: '\n  42 \t', office: ' Berlin ' })]));
    expect(position.id).toBe('42');
    expect(position.office).toBe(' Berlin ');
  });

  test('additionalOffices and subcompany are ignored (UNVERIFIED in the real feed)', () => {
    const [position] = okOf(fixture('synthetic-additional-offices.xml'));
    expect(position.office).toBe('Berlin');
  });

  test('a position with a leading-zero id keeps its zeros', () => {
    expect(okOf(feedOf([positionXml(1, { id: '0007' })]))[0].id).toBe('0007');
  });

  test('an id of exactly 20 digits passes', () => {
    expect(okOf(feedOf([positionXml(1, { id: '9'.repeat(20) })]))[0].id).toBe('9'.repeat(20));
  });
});

describe('parseFeed: malformed (not XML, or not safe to read)', () => {
  test.each([
    ['an empty body', ''],
    ['a truncated body', 'synthetic-truncated.xml'],
    ['an HTML page', 'synthetic-html-200.html'],
    ['a DOCTYPE with entities', 'synthetic-doctype-entities.xml'],
    ['a plain DOCTYPE', 'synthetic-doctype-plain.xml'],
    ['a processing instruction', 'synthetic-processing-instruction.xml'],
    ['another declared encoding', 'synthetic-encoding-latin1.xml'],
    ['an undefined entity (&nbsp;)', 'synthetic-nbsp.xml'],
  ])('%s', (_name, source) => {
    const parsed = parseFeed(source.includes('.') ? fixture(source) : source);
    expect(parsed.kind).toBe('malformed');
  });

  test('bytes that are not valid UTF-8 are malformed, with no value in the message', () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('<workzag-jobs><position><name>K'), 0xf6, ...new TextEncoder().encode('ln</name></position></workzag-jobs>')]);
    expect(parseFeedBytes(bytes)).toEqual({ kind: 'malformed', message: 'the body is not valid UTF-8' });
  });
});

describe('parseFeed: schema_changed (a well-formed document of the wrong shape; the message names a path and index, never a value)', () => {
  const CASES: ReadonlyArray<readonly [string, string, string]> = [
    ['a root that is not workzag-jobs', fixture('synthetic-wrong-root.xml'), 'the root element is not workzag-jobs'],
    ['text directly inside the root', fixture('synthetic-text-in-root.xml'), 'workzag-jobs contains text outside its elements'],
    ['a position without id', fixture('synthetic-no-id.xml'), 'position[0].id is missing'],
    ['an id that is not digits', fixture('synthetic-id-not-digits.xml'), 'position[0].id is not 1 to 20 digits'],
    ['an id of 21 digits', fixture('synthetic-id-too-long.xml'), 'position[0].id is not 1 to 20 digits'],
    ['an empty id', feedOf([positionXml(1, { id: '' })]), 'position[0].id is not 1 to 20 digits'],
    ['an id with a sign', feedOf([positionXml(1, { id: '-5' })]), 'position[0].id is not 1 to 20 digits'],
    ['an id with a decimal', feedOf([positionXml(1, { id: '5.0' })]), 'position[0].id is not 1 to 20 digits'],
    ['an id repeated inside one position', feedOf([positionXml(1, { extra: '  <id>9</id>' })]), 'position[0].id is repeated'],
    ['a blank name', fixture('synthetic-name-blank.xml'), 'position[0].name is blank'],
    ['an empty name', feedOf([positionXml(1, { name: '' })]), 'position[0].name is blank'],
    ['no name', feedOf([positionXml(1, { name: null })]), 'position[0].name is missing'],
    ['no applyUrl', fixture('synthetic-no-apply-url.xml'), 'position[0].applyUrl is missing'],
    ['no createdAt', feedOf([positionXml(1, { createdAt: null })]), 'position[0].createdAt is missing'],
    ['a createdAt without an offset', fixture('synthetic-created-no-offset.xml'), 'position[0].createdAt is not an ISO-8601 timestamp with an offset, from 1970 to the end of year 9999'],
    ['an impossible createdAt', fixture('synthetic-created-impossible.xml'), 'position[0].createdAt is not an ISO-8601 timestamp with an offset, from 1970 to the end of year 9999'],
    ['an empty createdAt', feedOf([positionXml(1, { createdAt: '' })]), 'position[0].createdAt is not an ISO-8601 timestamp with an offset, from 1970 to the end of year 9999'],
    ['a repeated id across positions (the second)', fixture('synthetic-duplicate-id.xml'), 'position[1].id repeats an earlier position'],
    ['a repeated office', fixture('synthetic-repeated-office.xml'), 'position[0].office is repeated'],
    ['a repeated department', feedOf([positionXml(1, { extra: '  <department>Other</department>' })]), 'position[0].department is repeated'],
    ['a repeated employmentType', feedOf([positionXml(1, { extra: '  <employmentType>temporary</employmentType>' })]), 'position[0].employmentType is repeated'],
    ['a repeated schedule', feedOf([positionXml(1, { extra: '  <schedule>part-time</schedule>' })]), 'position[0].schedule is repeated'],
    ['a repeated seniority', feedOf([positionXml(1, { extra: '  <seniority>entry</seniority>' })]), 'position[0].seniority is repeated'],
    ['a repeated recruitingCategory', feedOf([positionXml(1, { extra: '  <recruitingCategory>[x]</recruitingCategory>' })]), 'position[0].recruitingCategory is repeated'],
    ['a repeated name', feedOf([positionXml(1, { extra: '  <name>Second</name>' })]), 'position[0].name is repeated'],
    ['a repeated applyUrl', feedOf([positionXml(1, { extra: '  <applyUrl>https://x/2</applyUrl>' })]), 'position[0].applyUrl is repeated'],
    ['a repeated createdAt', feedOf([positionXml(1, { extra: '  <createdAt>2026-01-01T00:00:00Z</createdAt>' })]), 'position[0].createdAt is repeated'],
    ['a repeated jobDescriptionCombined', feedOf([positionXml(1, { extra: '  <jobDescriptionCombined><![CDATA[x]]></jobDescriptionCombined>' })]), 'position[0].jobDescriptionCombined is repeated'],
    ['a repeated jobDescriptions', feedOf([positionXml(1, { extra: '  <jobDescriptions/>' })]), 'position[0].jobDescriptions is repeated'],
    ['a jobDescription with two names', feedOf([positionXml(1, { sections: [{ name: 'A</name><name>B', value: '<p>x</p>' }] })]), 'position[0].jobDescriptions.jobDescription[0].name is repeated'],
    ['a jobDescription with two values', feedOf([positionXml(1)]).replace('<value>', '<value><![CDATA[a]]></value>\n<value>'), 'position[0].jobDescriptions.jobDescription[0].value is repeated'],
    ['a position inside a position', fixture('synthetic-position-in-position.xml'), 'position[0] contains a position element'],
    ['an element inside a leaf', fixture('synthetic-element-in-leaf.xml'), 'position[0].office contains an element (the feed has text there)'],
    ['text directly inside a position', feedOf([positionXml(1, { extra: '  stray words' })]), 'position[0] contains text outside its elements'],
    ['text directly inside jobDescriptions', feedOf([positionXml(1, { extra: '  <jobDescriptions>words</jobDescriptions>' })]).replace(/<jobDescriptions>[\s\S]*?<\/jobDescriptions>\n/, ''), 'position[0].jobDescriptions contains text outside its elements'],
    ['an element inside a value (the feed puts HTML in CDATA)', feedOf([positionXml(1)]).replace('<value>', '<value><p>raw html</p>'), 'position[0].jobDescriptions.jobDescription[0].value contains an element (the feed has text there)'],
    ['an element inside the combined block', feedOf([positionXml(1)]).replace('<jobDescriptionCombined>', '<jobDescriptionCombined><b>x</b>'), 'position[0].jobDescriptionCombined contains an element (the feed has text there)'],
    ['text inside a jobDescription outside its elements', feedOf([positionXml(1)]).replace('<jobDescription>', '<jobDescription>stray'), 'position[0].jobDescriptions.jobDescription[0] contains text outside its elements'],
    ['no description source at all', fixture('synthetic-no-description.xml'), 'position[0].jobDescriptions and position[0].jobDescriptionCombined carry no description'],
    ['only a section with no value and no combined', feedOf([positionXml(1, { sections: [{ name: 'Only a name', value: null }], combined: null })]), 'position[0].jobDescriptions and position[0].jobDescriptionCombined carry no description'],
    ['no jobDescriptions element and no combined', feedOf([positionXml(1, { sections: [], combined: null })]), 'position[0].jobDescriptions and position[0].jobDescriptionCombined carry no description'],
  ];

  test.each(CASES)('%s', (_name, text, message) => {
    expect(parseFeed(text)).toEqual({ kind: 'schema_changed', message });
  });

  test('the second position names its own index', () => {
    const parsed = parseFeed(feedOf([positionXml(1), positionXml(2, { id: 'x' })]));
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'position[1].id is not 1 to 20 digits' });
  });

  test('a message never contains a value of the feed', () => {
    const parsed = parseFeed(feedOf([positionXml(1, { id: 'SECRET-ID' })]));
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind === 'schema_changed') expect(parsed.message).not.toContain('SECRET');
  });
});

describe('createdAt (strict ISO-8601 with an offset)', () => {
  test.each([
    ['the real value', '2026-12-07T16:00:37+00:00', '2026-12-07T16:00:37.000Z'],
    ['Z', '2026-12-07T16:00:37Z', '2026-12-07T16:00:37.000Z'],
    ['a positive offset', '2026-12-07T16:00:37+02:00', '2026-12-07T14:00:37.000Z'],
    ['a negative offset', '2026-12-07T16:00:37-05:30', '2026-12-07T21:30:37.000Z'],
    ['milliseconds', '2026-12-07T16:00:37.123+00:00', '2026-12-07T16:00:37.123Z'],
    ['more than milliseconds are cut, never rounded', '2026-12-07T16:00:37.9999999Z', '2026-12-07T16:00:37.999Z'],
    ['the epoch', '1970-01-01T00:00:00Z', '1970-01-01T00:00:00.000Z'],
    ['the last millisecond of year 9999', '9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z'],
    ['29 February of a leap year', '2028-02-29T12:00:00Z', '2028-02-29T12:00:00.000Z'],
    ['an offset that pushes the epoch day to 1970 exactly', '1970-01-01T01:00:00+01:00', '1970-01-01T00:00:00.000Z'],
  ])('%s is read', (_name, value, expected) => {
    expect(parseCreatedAt(value)?.toISOString()).toBe(expected);
  });

  test.each([
    ['no offset', '2026-12-07T16:00:37'],
    ['a space instead of T', '2026-12-07 16:00:37+00:00'],
    ['a date only', '2026-12-07'],
    ['the word UTC', '2026-12-07T16:00:37 UTC'],
    ['an offset without a colon', '2026-12-07T16:00:37+0000'],
    ['an impossible date', '2026-02-30T16:00:37Z'],
    ['29 February of a common year', '2027-02-29T12:00:00Z'],
    ['month 13', '2026-13-01T00:00:00Z'],
    ['hour 24', '2026-12-07T24:00:00Z'],
    ['a leap second', '2026-12-07T23:59:60Z'],
    ['minute 60', '2026-12-07T16:60:00Z'],
    ['an offset of 24 hours', '2026-12-07T16:00:00+24:00'],
    ['an offset minute of 60', '2026-12-07T16:00:00+01:60'],
    ['lower-case t and z', '2026-12-07t16:00:37z'],
    ['a five-digit year', '10000-01-01T00:00:00Z'],
    ['the first millisecond of year 10000 by offset', '9999-12-31T23:59:59-00:01'],
    ['one millisecond before the epoch', '1969-12-31T23:59:59.999Z'],
    ['a year before 1970', '1969-06-01T00:00:00Z'],
    ['an empty string', ''],
    ['white space', ' 2026-12-07T16:00:37Z'],
    ['text', 'yesterday'],
  ])('%s is refused', (_name, value) => {
    expect(parseCreatedAt(value)).toBeNull();
  });

  test('the maximum instant is the end of year 9999', () => {
    expect(new Date(MAX_TIMESTAMP_MS).toISOString()).toBe('9999-12-31T23:59:59.999Z');
  });
});

describe('description rules at parse level (decision 5, lessons 8 and 12)', () => {
  const described = (spec: Parameters<typeof positionXml>[1]): PersonioPosition => okOf(feedOf([positionXml(1, spec)]))[0];

  test('sections: each with text is its heading, a line, then the text; a section with no value or a blank value is dropped; the combined twin is NOT appended', () => {
    const position = described({
      sections: [
        { name: 'First', value: '<p>One.</p>' },
        { name: 'Dropped (no value)', value: null },
        { name: 'Dropped (blank value)', value: '<p> </p>' },
        { name: null, value: '<p>No heading.</p>' },
        { name: 'Last', value: '<ul><li>Item</li></ul>' },
      ],
      combined: '<p>COMBINED TWIN</p>',
    });
    expect(position.descriptionText).toBe('First\nOne.\n\nNo heading.\n\nLast\n- Item');
  });

  test('no sections: the combined block is the description', () => {
    expect(okOf(fixture('synthetic-combined-only.xml'))[0].descriptionText).toBe('Only the combined text.\nSecond & last.');
  });

  test('a section with a name and no value, next to a combined block: the combined block is used (the sections have no text)', () => {
    expect(okOf(fixture('synthetic-section-without-value.xml'))[0].descriptionText).toBe('We build things.\n- Design');
  });

  test('htmlToText is applied ONCE: a literal &amp;lt; inside CDATA comes out as &lt;, never as <', () => {
    expect(okOf(fixture('synthetic-cdata-escaped-lt.xml'))[0].descriptionText).toBe('Code\nUse &lt;b&gt; for bold &amp; more.');
  });

  test('a CDATA block holding ]] and ]> text is read whole', () => {
    expect(okOf(fixture('synthetic-cdata-brackets.xml'))[0].descriptionText).toBe('Brackets\nan array a[b[0]] and ]] and ]> and ]]> stay text');
  });

  test('identical parts are kept once (two sections with the same heading and text)', () => {
    const position = described({ sections: [{ name: 'Same', value: '<p>Text.</p>' }, { name: 'Same', value: '<div>Text.</div>' }], combined: null });
    expect(position.descriptionText).toBe('Same\nText.');
  });

  test('an explicit empty or white-space-only value is a confirmed empty description (RAW blank, before htmlToText)', () => {
    expect(described({ sections: [{ name: 'A', value: '' }], combined: null }).descriptionText).toBe('');
    expect(described({ sections: [], combined: '' }).descriptionText).toBe('');
    expect(described({ sections: null, combined: ' \n\t ' }).descriptionText).toBe('');
    expect(described({ sections: [{ name: 'A', value: '  ' }, { name: 'B', value: '' }], combined: '\n' }).descriptionText).toBe('');
  });

  // D8d-5 (lesson 12, as in Recruitee): a non-blank source that yields no text is a feed fault, never an erased description.
  const COMBINED_FAULT = 'position[0].jobDescriptionCombined has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)';
  const sectionFault = (index: number): string => `position[0].jobDescriptions.jobDescription[${index}].value has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)`;
  test.each([
    ['only <p></p> in the combined block', { sections: null, combined: '<p></p>' }, COMBINED_FAULT],
    ['only <p> </p> in the combined block', { sections: null, combined: '<p> </p>' }, COMBINED_FAULT],
    ['only <br> in the combined block', { sections: null, combined: '<br>' }, COMBINED_FAULT],
    ['only &nbsp;-style markup in the combined block', { sections: null, combined: '<p>&nbsp;&#160;&#xA0;</p>' }, COMBINED_FAULT],
    ['only a comment and a script in the combined block', { sections: null, combined: '<!-- x --><script>1</script>' }, COMBINED_FAULT],
    ['only <p></p> in a section, no combined block', { sections: [{ name: 'A', value: '<p></p>' }], combined: null }, sectionFault(0)],
    ['only <br> in the second section (the first is blank), no combined block', { sections: [{ name: 'A', value: '' }, { name: 'B', value: '<br>' }], combined: null }, sectionFault(1)],
    ['only &nbsp; in a section, next to a blank combined block', { sections: [{ name: 'A', value: '&nbsp;' }], combined: '' }, sectionFault(0)],
    ['a markup-only section and a markup-only combined block: the first source is named', { sections: [{ name: 'A', value: '<p></p>' }], combined: '<br>' }, sectionFault(0)],
    ['a blank section value is not enough when another source is markup-only', { sections: [{ name: 'A', value: ' ' }], combined: '<p></p>' }, COMBINED_FAULT],
  ])('%s is schema_changed naming the path and index', (_name, spec, message) => {
    expect(parseFeed(feedOf([positionXml(1, spec)]))).toEqual({ kind: 'schema_changed', message });
  });

  test('a markup-only section next to a section with text is dropped; with a combined block that has real text, the combined block is the fallback (decision 5)', () => {
    expect(described({ sections: [{ name: 'Empty', value: '<p></p>' }, { name: 'Real', value: '<p>Text.</p>' }], combined: null }).descriptionText).toBe('Real\nText.');
    expect(described({ sections: [{ name: 'Empty', value: '<p></p>' }], combined: '<p>Real combined text.</p>' }).descriptionText).toBe('Real combined text.');
    expect(described({ sections: [{ name: 'Empty', value: '<br>' }, { name: 'Blank', value: '' }], combined: '<p>Real combined text.</p>' }).descriptionText).toBe('Real combined text.');
  });

  test('D8d-6: the same paragraph as CDATA HTML and as escaped markup in a plain text node gives the same description (each layer decoded once)', () => {
    const html = '<p>Tom &amp; Jerry &lt;3 &amp;amp; more</p>';
    const asCdata = okOf(feedOf([positionXml(1, { sections: null, combined: html })]))[0].descriptionText;
    const asEscaped = okOf(feedOf([positionXml(1, { sections: null, combined: null, extra: `<jobDescriptionCombined>${esc(html)}</jobDescriptionCombined>` })]))[0].descriptionText;
    expect(asCdata).toBe('Tom & Jerry <3 &amp; more');
    expect(asEscaped).toBe(asCdata);
  });

  test('HTML numeric references to NUL and to a lone surrogate stay exactly as written (htmlToText never decodes them): usable text, never a stored U+FFFD', () => {
    const [position] = okOf(feedOf([positionXml(1, { sections: [{ name: 'A', value: '<p>&#0;&#xD800;</p>' }], combined: null })]));
    expect(position.descriptionText).toBe('A\n&#0;&#xD800;');
  });

  test('U+FFFD only in a section value, with no combined block: a feed fault naming the section path', () => {
    const parsed = parseFeed(feedOf([positionXml(1, { sections: [{ name: 'A', value: '<p>\uFFFD</p>' }], combined: null })]));
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'position[0].jobDescriptions.jobDescription[0].value has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)' });
  });

  test('U+FFFD only in the combined block, with no section: a feed fault naming the combined path', () => {
    const parsed = parseFeed(feedOf([positionXml(1, { sections: null, combined: '<p>\uFFFD\uFFFD</p>' })]));
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'position[0].jobDescriptionCombined has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)' });
  });

  test('an unusable section next to a usable one is dropped (no U+FFFD prefix); an unusable section falls back to the combined twin', () => {
    expect(described({ sections: [{ name: 'Bad', value: '<p>\uFFFD</p>' }, { name: 'Good', value: '<p>Text.</p>' }], combined: null }).descriptionText).toBe('Good\nText.');
    expect(described({ sections: [{ name: 'Bad', value: '<p>\uFFFD</p>' }], combined: '<p>Twin.</p>' }).descriptionText).toBe('Twin.');
  });

  test('a description is cut to 100,000 characters', () => {
    const position = described({ sections: [{ name: 'Big', value: `<p>${'x'.repeat(300_000)}</p>` }], combined: null });
    expect(position.descriptionText).toHaveLength(100_000);
  });

  test('the section name is plain text: its entities are decoded once by the XML layer, an escaped heading is kept as text', () => {
    const position = described({ sections: [{ name: esc('R&D <team>'), value: '<p>Body.</p>' }], combined: null });
    expect(position.descriptionText).toBe('R&D <team>\nBody.');
  });
});

describe('D8d-1: XML white space is trimmed from both ends in linear time', () => {
  test.each([
    ['nothing to trim', 'abc', 'abc'],
    ['both ends', ' \t\r\n42 \n', '42'],
    ['only white space', ' \t\r\n ', ''],
    ['empty', '', ''],
    ['the interior is kept', ' a  b\tc ', 'a  b\tc'],
    ['a no-break space and a form feed are NOT XML white space', '\u00a0x\f', '\u00a0x\f'],
  ])('trimXmlSpace: %s', (_name, value, expected) => {
    expect(trimXmlSpace(value)).toBe(expected);
  });

  test('an invalid id with 1 MB of interior white space is refused in under 200 ms, with the same message', () => {
    const text = feedOf([positionXml(1, { id: `1${' '.repeat(1_000_000)}x` })]);
    const start = performance.now();
    const parsed = parseFeed(text);
    expect(performance.now() - start).toBeLessThan(200);
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'position[0].id is not 1 to 20 digits' });
  });

  test('an invalid createdAt and a valid applyUrl with 1 MB of interior white space are also read in under 200 ms', () => {
    const badDate = feedOf([positionXml(1, { createdAt: `2026-12-07T16:00:37${' '.repeat(1_000_000)}Z` })]);
    const longUrl = feedOf([positionXml(1, { applyUrl: ` https://x.jobs.personio.de/job/1${' '.repeat(1_000_000)}x ` })]);
    const start = performance.now();
    const date = parseFeed(badDate);
    const url = parseFeed(longUrl);
    expect(performance.now() - start).toBeLessThan(200);
    expect(date.kind).toBe('schema_changed');
    expect(url.kind).toBe('ok');
    if (url.kind === 'ok') expect(url.value[0].applyUrl.startsWith('https://x.jobs.personio.de/job/1 ')).toBe(true);
  });
});

describe('D8d-3 and D8d-4: shapes the guards must bound (the tree retains almost nothing of a malformed shape)', () => {
  test('a repeated known leaf is schema_changed at the second start tag: 200,000 repeated offices fail fast and name the path', () => {
    const text = feedOf([positionXml(1, { extra: '  <office>x</office>'.repeat(200_000) })]);
    const start = performance.now();
    const parsed = parseFeed(text);
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(parsed).toEqual({ kind: 'schema_changed', message: 'position[0].office is repeated' });
  });

  test('every other singleton repeats the same way (a jobDescription with two names or two values keeps its path)', () => {
    const two = feedOf([positionXml(1, { sections: [{ name: 'A</name><name>B', value: '<p>x</p>' }] })]);
    expect(parseFeed(two)).toEqual({ kind: 'schema_changed', message: 'position[0].jobDescriptions.jobDescription[0].name is repeated' });
  });

  // The position placement table: where a position start tag is NOT directly under the root, the whole feed is schema_changed.
  const OUTER = positionXml(1);
  test.each([
    ['a position inside an unknown wrapper inside a position', feedOf([positionXml(1, { extra: '  <wrap><position><id>9</id></position></wrap>' })]), 'position[0] contains a position element'],
    ['a position inside an unknown wrapper deep inside a position', feedOf([positionXml(1, { extra: '  <a><b><c><position/></c></b></a>' })]), 'position[0] contains a position element'],
    ['a position inside a jobDescription (a known path with no position child)', feedOf([positionXml(1)]).replace('<jobDescription>', '<jobDescription><position/>'), 'position[0].jobDescriptions.jobDescription[0] contains a position element'],
    ['a position directly inside another position', fixture('synthetic-position-in-position.xml'), 'position[0] contains a position element'],
    ['a wrapper at the root level holding a position (healthy positions beside it commit nothing)', `${XML_DECLARATION}<workzag-jobs><holder><position><id>5</id></position></holder>${OUTER}</workzag-jobs>`, 'workzag-jobs contains a position element'],
    ['a position inside the unknown wrapper that follows the healthy ones', `${XML_DECLARATION}<workzag-jobs>${OUTER}<holder><position/></holder></workzag-jobs>`, 'workzag-jobs contains a position element'],
  ])('%s is schema_changed naming the path', (_name, text, message) => {
    expect(parseFeed(text)).toEqual({ kind: 'schema_changed', message });
  });

  test('100,001 positions under a wrapper stop at the position guard (malformed), 100,000 are only misplaced (schema_changed)', () => {
    const wrapped = (count: number): string => `${XML_DECLARATION}<workzag-jobs><holder>${'<position/>'.repeat(count)}</holder></workzag-jobs>`;
    expect(parseFeed(wrapped(MAX_POSITIONS))).toEqual({ kind: 'schema_changed', message: 'workzag-jobs contains a position element' });
    expect(parseFeed(wrapped(MAX_POSITIONS + 1))).toEqual({ kind: 'malformed', message: `the body has more than ${MAX_POSITIONS} positions` });
  });
});
