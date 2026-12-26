// Row D26b: one page of the Teamtailor feed, parsed (decisions 3 and 5). Pure: no request, no clock. Tables of cases in data.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { isLinkOnHost, MAX_TIMESTAMP_MS, MIN_TIMESTAMP_MS, MONTHS, PAGE_SIZE, parsePage, parsePageBytes, parsePubDate, WEEKDAYS, ZONE_WORDS, type TeamtailorItem, type TeamtailorPage } from './parse.ts';
import { esc, guidOf, HOST, itemsOf, itemXml, pageOfItems, XML_DECLARATION } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

function page(text: string, host: string = HOST): TeamtailorPage {
  const parsed = parsePage(text, host);
  if (parsed.kind !== 'ok') throw new Error(`expected ok, got ${parsed.kind}: ${parsed.message}`);
  return parsed.value;
}
const problem = (text: string, host: string = HOST) => parsePage(text, host);

describe('the real feed (7 items) and the real pages', () => {
  const real = page(fixture('real-feed.xml'));

  test('7 items in feed order, each with a guid, a title, a link on the board host, a date and a description', () => {
    expect(real.items.map((item) => item.guid)).toEqual([
      '82546f09-6291-4192-bf2d-56ee67f982c6',
      '798727e6-9e59-4da5-a7d3-bde582595e20',
      '0b80340a-1cce-43ba-8124-fcea40d95431',
      '663e11e4-e66c-4302-b706-c5d503853aa0',
      '95244296-dd17-4589-85e8-1959fda359a8',
      '1439142b-09df-46b8-a1f2-3e17005508bf',
      '4807a9aa-0bdf-4140-9b79-be65eb5ea33e',
    ]);
    expect(real.items.map((item) => item.title)).toEqual([
      'AI Product Manager',
      'Freelance — Senior Digital Designer',
      'Freelance  — Product Designers', // the double space is the feed's: verbatim
      'Freelance — Strategists and Copywriters',
      'Freelance — Product Managers',
      'Lead Product Designer',
      'Senior Brand Designer',
    ]);
    expect(real.items.map((item) => item.descriptionText.length)).toEqual([268, 269, 269, 269, 270, 268, 280]);
    for (const item of real.items) {
      expect(item.link).toMatch(/^https:\/\/bakkenbaeck\.teamtailor\.com\/jobs\/\d+-[a-z-]+$/);
      expect(item.descriptionText).not.toMatch(/<[a-z]/i);
    }
  });

  test('the remote status, the locations and the department of each item (the real 1 none, 4 fully, 2 hybrid)', () => {
    expect(real.items.map((item) => item.remoteStatus)).toEqual(['none', 'fully', 'fully', 'fully', 'fully', 'hybrid', 'hybrid']);
    expect(real.items.map((item) => item.locations.length)).toEqual([6, 0, 0, 0, 0, 6, 6]);
    expect(real.items.map((item) => item.department)).toEqual(['Product Management', 'Brand', 'Product', 'Brand', 'Product', 'Product', 'Brand']);
    expect(real.items[0].locations[2]).toEqual({ name: 'Berlin', address: null, zip: null, city: 'Berlin', country: 'Germany' }); // empty elements are null
    expect(real.items[0].locations[0]).toEqual({ name: 'Amsterdam', address: 'Korte Prinsengracht 42', zip: '1013 GT', city: 'Amsterdam', country: 'Netherlands' });
  });

  test('pubDate is the instant with its offset applied (+0100 and +0200 in the capture)', () => {
    expect(real.items.map((item) => item.pubDate.toISOString())).toEqual([
      '2026-12-22T10:16:33.000Z',
      '2026-05-29T07:58:48.000Z',
      '2026-01-21T12:26:55.000Z',
      '2026-01-21T10:54:18.000Z',
      '2026-01-20T09:25:55.000Z',
      '2025-10-31T12:32:36.000Z',
      '2025-09-03T12:38:35.000Z',
    ]);
  });

  test('the descriptions are decoded once: the escaped HTML of the feed reaches the text as text, `&amp;` as `&`', () => {
    expect(real.items[0].descriptionText.startsWith('About us\nBakken & Bæck is a design and technology studio')).toBe(true);
    expect(real.items[0].descriptionText).not.toContain('&amp;');
    expect(real.items[0].descriptionText).not.toContain('&lt;');
  });

  test('the 2-item page and the empty page past the end', () => {
    expect(page(fixture('real-page-small.xml')).items.map((item) => item.guid)).toEqual(real.items.slice(0, 2).map((item) => item.guid));
    expect(page(fixture('real-page-past-end.xml')).items).toEqual([]);
    expect(page(fixture('synthetic-empty-channel-selfclosing.xml')).items).toEqual([]);
  });

  test('bytes: the same page from valid UTF-8; invalid UTF-8 is malformed with no value in the message', () => {
    const bytes = new TextEncoder().encode(fixture('real-feed.xml'));
    expect((parsePageBytes(bytes, HOST) as { value: TeamtailorPage }).value.items).toHaveLength(7);
    const bad = new Uint8Array([...new TextEncoder().encode('<rss version="2.0"><channel><item><title>K'), 0xf6, ...new TextEncoder().encode('ln</title></item></channel></rss>')]);
    expect(parsePageBytes(bad, HOST)).toEqual({ kind: 'malformed', message: 'the body is not valid UTF-8' });
  });
});

describe('parsePubDate: RFC 822, strict', () => {
  const OK: [string, string][] = [
    ['Tue, 22 Dec 2026 11:16:33 +0100', '2026-12-22T10:16:33.000Z'],
    ['Wed, 03 Sep 2025 14:38:35 +0200', '2025-09-03T12:38:35.000Z'],
    ['Tue, 22 Dec 2026 11:16:33 -0500', '2026-12-22T16:16:33.000Z'],
    ['Tue, 22 Dec 2026 11:16:33 +0000', '2026-12-22T11:16:33.000Z'],
    ['Tue, 22 Dec 2026 11:16:33 GMT', '2026-12-22T11:16:33.000Z'],
    ['Tue, 22 Dec 2026 11:16:33 UT', '2026-12-22T11:16:33.000Z'],
    ['Tue, 22 Dec 2026 11:16:33 Z', '2026-12-22T11:16:33.000Z'],
    ['Tue, 2 Dec 2025 11:16:33 +0100', '2025-12-02T10:16:33.000Z'], // a one-digit day
    ['Thu, 01 Jan 1970 00:00:00 +0000', '1970-01-01T00:00:00.000Z'], // the first instant
    ['Fri, 31 Dec 9999 23:59:59 +0000', '9999-12-31T23:59:59.000Z'], // the last second of the last year
    ['Sat, 29 Feb 2020 12:00:00 +0000', '2020-02-29T12:00:00.000Z'], // a real leap day
    ['Mon, 01 Jan 2024 00:30:00 +0100', '2023-12-31T23:30:00.000Z'], // the offset crosses the day, the weekday is the WRITTEN date's
    ['Tue, 22 Dec 2026 11:16:33 +2359', '2026-12-21T11:17:33.000Z'],
  ];
  test.each(OK)('%s is %s', (value, iso) => {
    expect(parsePubDate(value)?.toISOString()).toBe(iso);
  });

  const BAD: [string, string][] = [
    ['ISO 8601', '2026-12-22T11:16:33+01:00'],
    ['a day with no weekday', '22 Dec 2026 11:16:33 +0100'],
    ['a weekday that disagrees with the date', 'Mon, 22 Dec 2026 11:16:33 +0100'],
    ['a weekday that is not one', 'Xyz, 22 Dec 2026 11:16:33 +0100'],
    ['a full weekday name', 'Tuesday, 22 Dec 2026 11:16:33 +0100'],
    ['a lower-case weekday', 'tue, 22 Dec 2026 11:16:33 +0100'],
    ['a month that is not one', 'Tue, 22 Dex 2026 11:16:33 +0100'],
    ['a full month name', 'Tue, 22 December 2026 11:16:33 +0100'],
    ['31 February', 'Sat, 31 Feb 2026 11:16:33 +0100'],
    ['29 February of a common year', 'Sun, 29 Feb 2026 11:16:33 +0100'],
    ['day 0', 'Tue, 0 Dec 2026 11:16:33 +0100'],
    ['hour 24', 'Tue, 22 Dec 2026 24:16:33 +0100'],
    ['minute 60', 'Tue, 22 Dec 2026 11:60:33 +0100'],
    ['a leap second', 'Tue, 22 Dec 2026 11:16:60 +0100'],
    ['no seconds', 'Tue, 22 Dec 2026 11:16 +0100'],
    ['a two-digit year', 'Tue, 22 Dec 26 11:16:33 +0100'],
    ['a five-digit year', 'Mon, 22 Dec 10000 11:16:33 +0100'],
    ['a zone name that is ambiguous (EST)', 'Tue, 22 Dec 2026 11:16:33 EST'],
    ['no zone', 'Tue, 22 Dec 2026 11:16:33'],
    ['an offset past 23:59', 'Tue, 22 Dec 2026 11:16:33 +2400'],
    ['an offset with minutes past 59', 'Tue, 22 Dec 2026 11:16:33 +0160'],
    ['an offset with a colon', 'Tue, 22 Dec 2026 11:16:33 +01:00'],
    ['before 1970 by its year', 'Wed, 31 Dec 1969 23:59:59 +0000'],
    ['before 1970 by its offset (the instant is 1969-12-31T23:00Z)', 'Thu, 01 Jan 1970 00:00:00 +0100'],
    ['past the end of 9999 by its offset', 'Fri, 31 Dec 9999 23:59:59 -0100'],
    ['text around it', ' Tue, 22 Dec 2026 11:16:33 +0100'],
    ['a trailing text', 'Tue, 22 Dec 2026 11:16:33 +0100 (CET)'],
    ['an empty string', ''],
    ['a number', '1766398593'],
  ];
  test.each(BAD)('%s is refused', (_name, value) => {
    expect(parsePubDate(value)).toBeNull();
  });

  test('the tables are data: seven weekdays from Sunday, twelve months, UTC words', () => {
    expect(WEEKDAYS).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    expect(MONTHS).toHaveLength(12);
    expect(ZONE_WORDS).toEqual({ GMT: 0, UT: 0, Z: 0 });
    expect(MIN_TIMESTAMP_MS).toBe(0);
    expect(MAX_TIMESTAMP_MS).toBe(Date.UTC(9999, 11, 31, 23, 59, 59, 999));
  });
});

describe('isLinkOnHost', () => {
  const CASES: [string, string, boolean][] = [
    ['the real shape', `https://${HOST}/jobs/8933753-ai-product-manager`, true],
    ['the host alone', `https://${HOST}/`, true],
    ['http', `http://${HOST}/jobs/1-x`, false],
    ['another host', 'https://careers.example.com/jobs/1-x', false],
    ['a sub-host', `https://x.${HOST}/jobs/1-x`, false],
    ['a longer host that starts like it', `https://${HOST}.evil.example/jobs/1-x`, false],
    ['a port', `https://${HOST}:8443/jobs/1-x`, false],
    ['credentials', `https://user:pass@${HOST}/jobs/1-x`, false],
    ['a user only', `https://user@${HOST}/jobs/1-x`, false],
    ['a relative link', '/jobs/1-x', false],
    ['not a URL', 'not a url', false],
    ['an empty string', '', false],
    ['the host in the path of another', `https://example.com/${HOST}`, false],
  ];
  test.each(CASES)('%s', (_name, link, expected) => {
    expect(isLinkOnHost(link, HOST)).toBe(expected);
  });
});

describe('the schema rules: each is schema_changed and the message names a path, never a value', () => {
  const SCHEMA: [string, string, string][] = [
    ['a root that is not rss', fixture('synthetic-wrong-root.xml'), 'the root element is not rss'],
    ['an Atom feed', fixture('synthetic-atom-200.xml'), 'the root element is not rss'],
    ['rss version 0.91', fixture('synthetic-rss-version-1.xml'), 'rss has no version="2.0"'],
    ['rss with no version', fixture('synthetic-rss-no-version.xml'), 'rss has no version="2.0"'],
    ['two channels', fixture('synthetic-two-channels.xml'), 'rss has more than one channel'],
    ['no channel', fixture('synthetic-no-channel.xml'), 'rss has no channel'],
    ['text in the channel', fixture('synthetic-text-in-channel.xml'), 'channel contains text outside its elements'],
    ['an item inside an unknown wrapper', fixture('synthetic-item-in-wrapper.xml'), 'channel contains an item element where none belongs'],
    ['an element inside a title', fixture('synthetic-element-in-leaf.xml'), 'channel.item[0].title contains an element (the feed has text there)'],
    ['no guid', fixture('synthetic-no-guid.xml'), 'channel.item[0].guid is missing'],
    ['a blank guid', fixture('synthetic-guid-blank.xml'), 'channel.item[0].guid is blank'],
    ['a guid repeated in the page', fixture('synthetic-guid-repeated-in-page.xml'), 'channel.item[1].guid repeats an earlier item of the page'],
    ['a blank title', fixture('synthetic-title-blank.xml'), 'channel.item[0].title is blank'],
    ['a repeated title', fixture('synthetic-repeated-title.xml'), 'channel.item[0].title is repeated'],
    ['no link', fixture('synthetic-no-link.xml'), 'channel.item[0].link is missing'],
    ['a link on another host', fixture('synthetic-link-other-host.xml'), "channel.item[0].link is not an https URL on the board's own host"],
    ['an http link', fixture('synthetic-link-http.xml'), "channel.item[0].link is not an https URL on the board's own host"],
    ['a link with a port', fixture('synthetic-link-port.xml'), "channel.item[0].link is not an https URL on the board's own host"],
    ['a malformed pubDate', fixture('synthetic-pubdate-malformed.xml'), 'channel.item[0].pubDate is not an RFC 822 date'],
    ['an ISO pubDate', fixture('synthetic-pubdate-iso.xml'), 'channel.item[0].pubDate is not an RFC 822 date'],
    ['an impossible pubDate (31 Feb)', fixture('synthetic-pubdate-impossible.xml'), 'channel.item[0].pubDate is not an RFC 822 date'],
    ['a pubDate whose weekday disagrees', fixture('synthetic-pubdate-weekday-mismatch.xml'), 'channel.item[0].pubDate is not an RFC 822 date'],
    ['a pubDate in year 10000', fixture('synthetic-pubdate-year-10000.xml'), 'channel.item[0].pubDate is not an RFC 822 date'],
    ['no pubDate', fixture('synthetic-pubdate-missing.xml'), 'channel.item[0].pubDate is missing'],
    ['no description element (an absent description must never become empty)', fixture('synthetic-no-description.xml'), 'channel.item[0].description is missing'],
    ['a description that is only U+FFFD', fixture('synthetic-description-only-fffd.xml'), 'channel.item[0].description has text but none of it is usable (only NUL, lone surrogates or U+FFFD)'],
    ['no tt:locations element (a fully remote job has an EMPTY one, never none)', fixture('synthetic-no-locations-element.xml'), 'channel.item[0].tt:locations is missing'],
  ];
  test.each(SCHEMA)('%s', (_name, body, message) => {
    const parsed = problem(body);
    expect(parsed.kind).toBe('schema_changed');
    expect((parsed as { message: string }).message).toContain(message);
  });

  test('the first problem is the one named, and the index is the item\'s own', () => {
    const body = pageOfItems([itemXml(1), itemXml(2), itemXml(3, { guid: null })]);
    expect(problem(body)).toEqual({ kind: 'schema_changed', message: 'channel.item[2].guid is missing' });
  });

  test('a message never carries a value of the feed', () => {
    const parsed = problem(pageOfItems([itemXml(1, { pubDate: 'SECRET-DATE-VALUE', title: 'SECRET-TITLE' })])) as { message: string };
    expect(parsed.message).not.toContain('SECRET');
  });

  test('more than PAGE_SIZE items in one page: the page was asked at 100, a feed that ignores per_page would repeat itself', () => {
    expect(PAGE_SIZE).toBe(100);
    const parsed = problem(pageOfItems(itemsOf(PAGE_SIZE + 1)));
    expect(parsed).toEqual({ kind: 'schema_changed', message: `channel has more than ${PAGE_SIZE} items (per_page=${PAGE_SIZE} was asked)` });
    expect(page(pageOfItems(itemsOf(PAGE_SIZE))).items).toHaveLength(PAGE_SIZE);
  });

  test('a link on another host is judged against the board host given, not a fixed one', () => {
    const body = pageOfItems([itemXml(1, { link: 'https://careers.example.com/jobs/7000001-role-1' })]);
    expect(problem(body).kind).toBe('schema_changed');
    expect(page(body, 'careers.example.com').items).toHaveLength(1);
  });
});

describe('what is tolerated on purpose', () => {
  test('unknown elements, with or without a namespace, are ignored; tt:role is never read', () => {
    const items = page(fixture('synthetic-unknown-elements.xml')).items;
    expect(items).toHaveLength(1);
    expect(page(pageOfItems([itemXml(1, { role: 'Designer' })])).items[0]).not.toHaveProperty('role');
  });

  test('the namespace prefix is the sender\'s choice: the same document with `loc:` for `tt:` is the same page', () => {
    const renamed = page(fixture('synthetic-locations-with-unknown-namespace-prefix.xml')).items[0];
    const plain = page(pageOfItems([itemXml(1)])).items[0];
    expect(renamed).toEqual(plain);
    expect(renamed.locations).toHaveLength(1);
    expect(renamed.department).toBe('Product');
  });

  test('no remoteStatus and no tt:department are null, not a failure', () => {
    const item = page(pageOfItems([itemXml(1, { remoteStatus: null, department: null })])).items[0];
    expect(item.remoteStatus).toBeNull();
    expect(item.department).toBeNull();
    expect(page(pageOfItems([itemXml(1, { remoteStatus: '  ', department: ' ' })])).items[0]).toMatchObject({ remoteStatus: null, department: null });
  });

  test('a guid and a link are trimmed of XML white space; a title keeps its spaces', () => {
    const item = page(pageOfItems([itemXml(1, { guid: `\n  ${guidOf(1)}\n  `, title: '  Padded Title  ', link: `  https://${HOST}/jobs/1-x  ` })])).items[0];
    expect(item).toMatchObject({ guid: guidOf(1), title: '  Padded Title  ', link: `https://${HOST}/jobs/1-x` });
  });

  test('the same guid on two PAGES is not this file\'s business (a page is judged alone: the adapter compares pages)', () => {
    expect(page(pageOfItems([itemXml(1)])).items[0].guid).toBe(page(pageOfItems([itemXml(1)])).items[0].guid);
  });

  test('entities in a title and a description are decoded once', () => {
    const item = page(fixture('synthetic-entities.xml')).items[0];
    expect(item.title).toBe("Q&A Lead 'Senior' €5");
    expect(item.descriptionText).toBe('Fish & chips <b>');
  });
});

describe('the description: the element must exist, its text may be empty', () => {
  const DESCRIPTIONS: [string, string | null, string][] = [
    ['`<description/>` is a confirmed empty description', '', ''],
    ['white space only', '   \n  ', ''],
    ['only tags, white space and &nbsp; (markup-only) is empty text', esc('<p> </p><br><div>&nbsp;</div>'), ''],
    ['a paragraph', esc('<p>Hello <b>world</b></p>'), 'Hello world'],
    ['paragraphs and a list', esc('<h3>About</h3><p>One.</p><ul><li>A</li><li>B</li></ul>'), 'About\nOne.\n- A\n- B'],
    ['a script and a style are dropped', esc('<style>p{}</style><script>alert(1)</script><p>Text</p>'), 'Text'],
    ['the HTML layer decodes once: `&amp;amp;` (XML) then `&amp;` (HTML) is `&`', '&lt;p&gt;a &amp;amp; b&lt;/p&gt;', 'a & b'],
    ['a literal `&amp;lt;` after the XML layer stays `&lt;`-free text `<`', '&lt;p&gt;x &amp;lt; y&lt;/p&gt;', 'x < y'],
  ];
  test.each(DESCRIPTIONS)('%s', (_name, description, expected) => {
    const item: TeamtailorItem = page(pageOfItems([itemXml(1, { description })])).items[0];
    expect(item.descriptionText).toBe(expected);
  });

  test('a CDATA description is the same HTML (some tenants may write it so)', () => {
    const body = pageOfItems([itemXml(1, { description: '<![CDATA[<p>From CDATA</p>]]>' })]);
    expect(page(body).items[0].descriptionText).toBe('From CDATA');
  });

  test('a 300 KB description is cut to 100,000 characters and the item is fine', () => {
    const body = pageOfItems([itemXml(1, { description: esc(`<p>${'word '.repeat(60_000)}</p>`) })]);
    expect(body.length).toBeGreaterThan(300_000);
    expect(page(body).items[0].descriptionText).toHaveLength(100_000);
  });

  test('the fixtures: empty and markup-only descriptions are fine, not a fault', () => {
    expect(page(fixture('synthetic-description-empty.xml')).items[0].descriptionText).toBe('');
    expect(page(fixture('synthetic-description-markup-only.xml')).items[0].descriptionText).toBe('');
  });
});

describe('locations: parts are trimmed, blank is null, a part is read where it is', () => {
  test.each([
    ['none (an empty tt:locations)', fixture('synthetic-locations-none.xml'), 0],
    ['one', fixture('synthetic-locations-one.xml'), 1],
    ['three', fixture('synthetic-locations-three.xml'), 3],
  ])('%s', (_name, body, count) => {
    expect(page(body).items[0].locations).toHaveLength(count);
  });

  test('a location with only a country, and one with only a name', () => {
    expect(page(fixture('synthetic-locations-country-only.xml')).items[0].locations).toEqual([{ name: null, address: null, zip: null, city: null, country: 'Germany' }]);
    expect(page(fixture('synthetic-locations-name-only.xml')).items[0].locations).toEqual([{ name: 'Head office', address: null, zip: null, city: null, country: null }]);
  });

  test('a repeated part, text in a location and a stray element are schema changes with the location\'s path', () => {
    const repeated = pageOfItems([itemXml(1, { locations: [{ city: 'Oslo' }], extra: '' }).replace('<tt:city>Oslo</tt:city>', '<tt:city>Oslo</tt:city><tt:city>Bergen</tt:city>')]);
    expect(problem(repeated)).toEqual({ kind: 'schema_changed', message: 'channel.item[0].tt:locations.tt:location[0].tt:city is repeated' });
    const text = pageOfItems([itemXml(1).replace('<tt:location>', '<tt:location>stray')]);
    expect(problem(text)).toEqual({ kind: 'schema_changed', message: 'channel.item[0].tt:locations.tt:location[0] contains text outside its elements' });
    const stray = pageOfItems([itemXml(1).replace('<tt:city>Amsterdam</tt:city>', '<tt:city>Amster<b>dam</b></tt:city>')]);
    expect(problem(stray)).toEqual({ kind: 'schema_changed', message: 'channel.item[0].tt:locations.tt:location[0].tt:city contains an element (the feed has text there)' });
    const twice = pageOfItems([itemXml(1).replace('</tt:locations>', '</tt:locations><tt:locations/>')]);
    expect(problem(twice)).toEqual({ kind: 'schema_changed', message: 'channel.item[0].tt:locations is repeated' });
  });
});

describe('a malformed body is malformed before any shape rule', () => {
  test.each([
    ['truncated', fixture('synthetic-truncated.xml')],
    ['a DOCTYPE', fixture('synthetic-doctype-entities.xml')],
    ['an HTML page', fixture('synthetic-html-200.html')],
    ['JSON', fixture('synthetic-json-200.json')],
    ['an empty body', ''],
    ['text with a declaration only', XML_DECLARATION],
  ])('%s', (_name, body) => {
    expect(problem(body).kind).toBe('malformed');
  });
});
