// Row D8b: the pure parser (every schema rule of the Lead's decision 2) on the real capture and on
// synthetic failures. Messages name a path and an index and never a value. Tables of cases in data.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { MAX_PUBLISHED_AT_MS, parseBoard, parsePublishedAt } from './parse.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realBoard = JSON.parse(fixture('real-board.json')) as { jobs: Record<string, unknown>[] };

/** The first real job with `change` applied to a deep copy, as a one-job board. */
function oneWith(change: (job: Record<string, unknown>) => void): string {
  const copy = JSON.parse(JSON.stringify(realBoard.jobs[0])) as Record<string, unknown>;
  change(copy);
  return JSON.stringify({ jobs: [copy], apiVersion: '1' });
}
const compensationOf = (job: Record<string, unknown>) => job.compensation as Record<string, unknown>;
const componentsOf = (job: Record<string, unknown>) => compensationOf(job).summaryComponents as Record<string, unknown>[];
const tiersOf = (job: Record<string, unknown>) => compensationOf(job).compensationTiers as Record<string, unknown>[];

describe('parseBoard: the real capture', () => {
  test('6 jobs, every field read', () => {
    const parsed = parseBoard(fixture('real-board.json'));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.value).toHaveLength(6);
    expect(parsed.value[0]).toMatchObject({
      id: 'a6f959cb-1076-40d5-bfd1-7293cc77826b',
      title: 'Paid Growth Lead, International',
      jobUrl: 'https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b',
      applyUrl: 'https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b/application',
      isListed: true,
      publishedAt: new Date('2026-12-19T06:47:34.720Z'),
      department: 'Marketing',
      team: 'Growth Marketing',
      employmentType: 'FullTime',
      location: 'London, UK',
      secondaryLocations: [],
      workplaceType: 'OnSite',
    });
    expect(parsed.value[0].descriptionPlain).toContain('ABOUT RAMP');
    expect(parsed.value[0].descriptionHtml).toContain('<h1>');
    expect(parsed.value[0].compensation?.salarySummary).toBe('£92K - £126K');
    expect(parsed.value[0].compensation?.summaryComponents).toHaveLength(2);
    expect(parsed.value[3].secondaryLocations).toEqual(['Remote (Canada)', 'Remote (US)', 'Miami, FL']);
  });

  test('the title is verbatim, a leading space included', () => {
    const parsed = parseBoard(fixture('real-board.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value.map((job) => job.title)).toEqual(realBoard.jobs.map((job) => job.title));
    expect(parsed.value[3].title).toBe(' Software Engineer, Security, Cloud');
  });

  test('isRemote is never read: the posting has no such field', () => {
    const parsed = parseBoard(fixture('real-board.json'));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(realBoard.jobs[2].isRemote).toBe(true);
    expect(realBoard.jobs[2].workplaceType).toBe('Hybrid');
    expect(parsed.value[2].workplaceType).toBe('Hybrid');
    for (const job of parsed.value) expect(Object.keys(job)).not.toContain('isRemote');
  });

  test('the empty board is valid', () => {
    expect(parseBoard(fixture('synthetic-empty.json'))).toEqual({ kind: 'ok', value: [] });
  });

  test('unknown keys are ignored: a field Ashby adds must not fail the board', () => {
    const parsed = parseBoard(oneWith((job) => {
      job.somethingNew = { a: 1 };
      job.address = 'not even an object any more';
      compensationOf(job).somethingNew = [1];
      componentsOf(job)[0].extra = 'x';
    }));
    expect(parsed.kind).toBe('ok');
  });
});

type Case = readonly [name: string, body: string, kind: 'malformed' | 'schema_changed', message: RegExp];

const FAILURES: readonly Case[] = [
  ['not JSON: an HTML page', fixture('synthetic-html-200.html'), 'malformed', /not valid JSON/],
  ['not JSON: a truncated body', fixture('synthetic-truncated.json'), 'malformed', /not valid JSON/],
  ['not JSON: an empty body', '', 'malformed', /not valid JSON/],
  ['not JSON: the plain 404 text', 'Not Found', 'malformed', /not valid JSON/],
  ['the root is an array', fixture('synthetic-schema-array-root.json'), 'schema_changed', /^the body is not an object$/],
  ['the root is null', 'null', 'schema_changed', /^the body is not an object$/],
  ['the root is a string', '"{}"', 'schema_changed', /^the body is not an object$/],
  ['an error object under a 200 (no jobs)', fixture('synthetic-schema-error-object-200.json'), 'schema_changed', /^the body has no jobs array$/],
  ['an empty object', '{}', 'schema_changed', /^the body has no jobs array$/],
  ['jobs null', fixture('synthetic-schema-jobs-null.json'), 'schema_changed', /^the body has no jobs array$/],
  ['jobs an object', '{"jobs":{}}', 'schema_changed', /^the body has no jobs array$/],
  ['jobs a string', '{"jobs":"x"}', 'schema_changed', /^the body has no jobs array$/],
  ['an entry that is a string', '{"jobs":["x"]}', 'schema_changed', /^jobs\[0\] is not an object$/],
  ['an entry that is an array', '{"jobs":[[]]}', 'schema_changed', /^jobs\[0\] is not an object$/],
  ['an entry that is null', '{"jobs":[null]}', 'schema_changed', /^jobs\[0\] is not an object$/],
  ['a job without id', fixture('synthetic-schema-job-without-id.json'), 'schema_changed', /^jobs\[0\]\.id is not a non-blank string$/],
  ['an id that is a number', oneWith((j) => (j.id = 5)), 'schema_changed', /\.id is not a non-blank string/],
  ['an id that is blank', oneWith((j) => (j.id = '  ')), 'schema_changed', /\.id is not a non-blank string/],
  ['an id that is null', oneWith((j) => (j.id = null)), 'schema_changed', /\.id is not a non-blank string/],
  ['no title', oneWith((j) => delete j.title), 'schema_changed', /\.title is not a non-blank string/],
  ['a title that is blank', oneWith((j) => (j.title = ' \t')), 'schema_changed', /\.title is not a non-blank string/],
  ['a title that is a number', oneWith((j) => (j.title = 7)), 'schema_changed', /\.title is not a non-blank string/],
  ['no jobUrl', oneWith((j) => delete j.jobUrl), 'schema_changed', /\.jobUrl is not a string/],
  ['a jobUrl that is null', oneWith((j) => (j.jobUrl = null)), 'schema_changed', /\.jobUrl is not a string/],
  ['no applyUrl', oneWith((j) => delete j.applyUrl), 'schema_changed', /\.applyUrl is not a string/],
  ['an applyUrl that is an object', oneWith((j) => (j.applyUrl = {})), 'schema_changed', /\.applyUrl is not a string/],
  ['no isListed', oneWith((j) => delete j.isListed), 'schema_changed', /\.isListed is not a boolean/],
  ['isListed as a string', fixture('synthetic-schema-is-listed-string.json'), 'schema_changed', /^jobs\[0\]\.isListed is not a boolean$/],
  ['isListed as a number', oneWith((j) => (j.isListed = 1)), 'schema_changed', /\.isListed is not a boolean/],
  ['isListed null', oneWith((j) => (j.isListed = null)), 'schema_changed', /\.isListed is not a boolean/],
  ['no publishedAt', oneWith((j) => delete j.publishedAt), 'schema_changed', /\.publishedAt is not a string/],
  ['publishedAt null', oneWith((j) => (j.publishedAt = null)), 'schema_changed', /\.publishedAt is not a string/],
  ['publishedAt as a number (epoch ms)', oneWith((j) => (j.publishedAt = 1_786_469_891_368)), 'schema_changed', /\.publishedAt is not a string/],
  ['publishedAt without an offset', fixture('synthetic-schema-published-at-no-offset.json'), 'schema_changed', /^jobs\[0\]\.publishedAt is not an ISO-8601 timestamp with an offset/],
  ['publishedAt that is not a date', fixture('synthetic-schema-published-at-invalid-date.json'), 'schema_changed', /^jobs\[0\]\.publishedAt is not an ISO-8601 timestamp with an offset/],
  ['department as a number', oneWith((j) => (j.department = 3)), 'schema_changed', /\.department is not a string/],
  ['team as an array', oneWith((j) => (j.team = ['x'])), 'schema_changed', /\.team is not a string/],
  ['location as an object', oneWith((j) => (j.location = {})), 'schema_changed', /\.location is not a string/],
  ['employmentType as a boolean', oneWith((j) => (j.employmentType = true)), 'schema_changed', /\.employmentType is not a string/],
  ['workplaceType as a number', oneWith((j) => (j.workplaceType = 1)), 'schema_changed', /\.workplaceType is not a string/],
  ['descriptionPlain as a number', oneWith((j) => (j.descriptionPlain = 3)), 'schema_changed', /\.descriptionPlain is not a string/],
  ['descriptionHtml as an array', oneWith((j) => (j.descriptionHtml = [])), 'schema_changed', /\.descriptionHtml is not a string/],
  ['secondaryLocations as a string', oneWith((j) => (j.secondaryLocations = 'Berlin')), 'schema_changed', /\.secondaryLocations is not an array/],
  ['secondaryLocations as an object', oneWith((j) => (j.secondaryLocations = {})), 'schema_changed', /\.secondaryLocations is not an array/],
  ['a secondary location that is a string', oneWith((j) => (j.secondaryLocations = ['Berlin'])), 'schema_changed', /\.secondaryLocations\[0\] is not an object/],
  ['a secondary location whose location is a number', oneWith((j) => (j.secondaryLocations = [{ location: 1 }])), 'schema_changed', /\.secondaryLocations\[0\]\.location is not a string/],
  ['compensation as a string', oneWith((j) => (j.compensation = 'x')), 'schema_changed', /^jobs\[0\]\.compensation is not an object$/],
  ['compensation as an array', oneWith((j) => (j.compensation = [])), 'schema_changed', /^jobs\[0\]\.compensation is not an object$/],
  ['the salary summary as a number', oneWith((j) => (compensationOf(j).scrapeableCompensationSalarySummary = 5)), 'schema_changed', /\.compensation\.scrapeableCompensationSalarySummary is not a string/],
  ['summaryComponents not an array', fixture('synthetic-schema-summary-components-not-array.json'), 'schema_changed', /^jobs\[0\]\.compensation\.summaryComponents is not an array$/],
  ['a component that is a string', oneWith((j) => (compensationOf(j).summaryComponents = ['x'])), 'schema_changed', /\.summaryComponents\[0\] is not an object/],
  ['a component whose compensationType is a number', oneWith((j) => (componentsOf(j)[1].compensationType = 1)), 'schema_changed', /^jobs\[0\]\.compensation\.summaryComponents\[1\]\.compensationType is not a string$/],
  ['a component whose interval is an object', oneWith((j) => (componentsOf(j)[0].interval = {})), 'schema_changed', /\.summaryComponents\[0\]\.interval is not a string/],
  ['a component whose currencyCode is a number', oneWith((j) => (componentsOf(j)[0].currencyCode = 840)), 'schema_changed', /\.summaryComponents\[0\]\.currencyCode is not a string/],
  ['a component whose minValue is a string', oneWith((j) => (componentsOf(j)[0].minValue = '92000')), 'schema_changed', /\.summaryComponents\[0\]\.minValue is not a finite number/],
  ['a component whose maxValue is infinite (1e999 in JSON)', oneWith((j) => (componentsOf(j)[0].maxValue = '@@INF@@')).replace('"@@INF@@"', '1e999'), 'schema_changed', /\.summaryComponents\[0\]\.maxValue is not a finite number/],
  ['a component whose maxValue is a boolean', oneWith((j) => (componentsOf(j)[0].maxValue = true)), 'schema_changed', /\.summaryComponents\[0\]\.maxValue is not a finite number/],
  // D8a-2: absent is fine, null is a feed change for an ARRAY field (a null must never read as an erased list).
  // The one exception is `secondaryLocations: null` (D8b-4, the brief's decision 2): it only means no secondary places.
  ['a null secondary location', oneWith((j) => (j.secondaryLocations = [{ location: 'a' }, null])), 'schema_changed', /^jobs\[0\]\.secondaryLocations\[1\] is not an object$/],
  ['a secondary location whose location is null', oneWith((j) => (j.secondaryLocations = [{ location: null }])), 'schema_changed', /^jobs\[0\]\.secondaryLocations\[0\]\.location is not a string$/],
  ['summaryComponents null', oneWith((j) => (compensationOf(j).summaryComponents = null)), 'schema_changed', /^jobs\[0\]\.compensation\.summaryComponents is not an array$/],
  ['a null component', oneWith((j) => (compensationOf(j).summaryComponents = [null])), 'schema_changed', /^jobs\[0\]\.compensation\.summaryComponents\[0\] is not an object$/],
  ['a component whose compensationType is null', oneWith((j) => (componentsOf(j)[0].compensationType = null)), 'schema_changed', /\.summaryComponents\[0\]\.compensationType is not a string/],
  ['a component whose interval is null', oneWith((j) => (componentsOf(j)[0].interval = null)), 'schema_changed', /\.summaryComponents\[0\]\.interval is not a string/],
  ['a component whose summary is a number', oneWith((j) => (componentsOf(j)[0].summary = 5)), 'schema_changed', /^jobs\[0\]\.compensation\.summaryComponents\[0\]\.summary is not a string$/],
  // D8b-6: compensationTiers is an array or absent, like every other array; what the salary rule reads of a tier is text or null.
  ['compensationTiers a string', oneWith((j) => (compensationOf(j).compensationTiers = 'x')), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers is not an array$/],
  ['compensationTiers an object', oneWith((j) => (compensationOf(j).compensationTiers = {})), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers is not an array$/],
  ['compensationTiers null', oneWith((j) => (compensationOf(j).compensationTiers = null)), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers is not an array$/],
  ['a tier that is a string', oneWith((j) => (compensationOf(j).compensationTiers = ['x'])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\] is not an object$/],
  ['a null tier', oneWith((j) => (compensationOf(j).compensationTiers = [null])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\] is not an object$/],
  ['a tier whose title is a number', oneWith((j) => (tiersOf(j)[0].title = 1)), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.title is not a string$/],
  ['a tier whose tierSummary is an array', oneWith((j) => (tiersOf(j)[0].tierSummary = [])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.tierSummary is not a string$/],
  ['a tier whose components are not an array', oneWith((j) => (tiersOf(j)[0].components = 'x')), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.components is not an array$/],
  ['a tier whose components are null', oneWith((j) => (tiersOf(j)[0].components = null)), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.components is not an array$/],
  ['a tier component that is a string', oneWith((j) => (tiersOf(j)[0].components = ['x'])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.components\[0\] is not an object$/],
  ['a tier component whose compensationType is a number', oneWith((j) => (tiersOf(j)[0].components = [{ compensationType: 1 }])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.components\[0\]\.compensationType is not a string$/],
  ['a tier component whose summary is a number', oneWith((j) => (tiersOf(j)[0].components = [{ compensationType: 'Salary', summary: 5 }])), 'schema_changed', /^jobs\[0\]\.compensation\.compensationTiers\[0\]\.components\[0\]\.summary is not a string$/],
  // D8b-1: a job needs at least one description key as a STRING (an omitted description must never reach the commit, which would erase the stored one).
  ['no description key at all', oneWith((j) => (delete j.descriptionPlain, delete j.descriptionHtml)), 'schema_changed', /^jobs\[0\]\.descriptionPlain and jobs\[0\]\.descriptionHtml are both absent or null$/],
  ['both description keys null', oneWith((j) => ((j.descriptionPlain = null), (j.descriptionHtml = null))), 'schema_changed', /^jobs\[0\]\.descriptionPlain and jobs\[0\]\.descriptionHtml are both absent or null$/],
  ['plain absent and HTML null', oneWith((j) => (delete j.descriptionPlain, (j.descriptionHtml = null))), 'schema_changed', /both absent or null$/],
  ['plain null and HTML absent', oneWith((j) => ((j.descriptionPlain = null), delete j.descriptionHtml)), 'schema_changed', /both absent or null$/],
  ['the second job has no description (the path names the index)', JSON.stringify({ jobs: [realBoard.jobs[0], { ...realBoard.jobs[1], descriptionPlain: undefined, descriptionHtml: undefined }] }), 'schema_changed', /^jobs\[1\]\.descriptionPlain and jobs\[1\]\.descriptionHtml are both absent or null$/],
  // D8a-4: a date Postgres cannot store is a feed change, named by path.
  ['publishedAt in year 10000', oneWith((j) => (j.publishedAt = '+010000-01-01T00:00:00.000+00:00')), 'schema_changed', /\.publishedAt is not an ISO-8601 timestamp/],
  ['publishedAt a day past the end of year 9999', oneWith((j) => (j.publishedAt = '10000-01-01T00:00:00.000Z')), 'schema_changed', /\.publishedAt is not an ISO-8601 timestamp/],
  ['publishedAt at the end of year 9999 in a negative offset (the instant is year 10000)', oneWith((j) => (j.publishedAt = '9999-12-31T23:59:59.999-00:01')), 'schema_changed', /\.publishedAt is not an ISO-8601 timestamp/],
  ['publishedAt before 1970', oneWith((j) => (j.publishedAt = '1969-12-31T23:59:59.999+00:00')), 'schema_changed', /\.publishedAt is not an ISO-8601 timestamp/],
  ['publishedAt in year 0001', oneWith((j) => (j.publishedAt = '0001-01-01T00:00:00Z')), 'schema_changed', /\.publishedAt is not an ISO-8601 timestamp/],
  ['a repeated id', fixture('synthetic-schema-duplicate-id.json'), 'schema_changed', /^jobs\[1\]\.id repeats an earlier job$/],
];

describe('parseBoard: the failures', () => {
  test.each(FAILURES)('%s', (_name, body, kind, message) => {
    const parsed = parseBoard(body);
    expect(parsed.kind).toBe(kind);
    if (parsed.kind === 'ok') return;
    expect(parsed.message).toMatch(message);
  });

  test('a message names a path and never a value (a hostile value stays out of it)', () => {
    const hostile = 'SECRET-VALUE-<script>';
    const parsed = parseBoard(oneWith((j) => {
      j.jobUrl = hostile;
      j.title = hostile;
      j.location = 5;
      j.publishedAt = hostile;
    }));
    expect(parsed.kind).toBe('schema_changed');
    if (parsed.kind === 'ok') return;
    expect(parsed.message).not.toContain('SECRET');
    expect(parsed.message).toMatch(/^jobs\[0\]\./);
  });

  test('a bad publishedAt message does not echo the value either', () => {
    const parsed = parseBoard(oneWith((j) => (j.publishedAt = 'SECRET-2026-12-19')));
    if (parsed.kind === 'ok') throw new Error('expected a problem');
    expect(parsed.message).not.toContain('SECRET');
  });

  test('the first problem wins, in job order', () => {
    const first = JSON.parse(JSON.stringify(realBoard.jobs[0])) as Record<string, unknown>;
    const second = JSON.parse(JSON.stringify(realBoard.jobs[1])) as Record<string, unknown>;
    first.id = 'a';
    second.id = 'b';
    delete second.title;
    const parsed = parseBoard(JSON.stringify({ jobs: [first, second] }));
    expect(parsed).toMatchObject({ kind: 'schema_changed', message: 'jobs[1].title is not a non-blank string' });
  });
});

describe('parseBoard: what is allowed to be absent or null', () => {
  const OPTIONAL: ReadonlyArray<readonly [string, (job: Record<string, unknown>) => void]> = [
    ...(['department', 'team', 'location', 'employmentType', 'workplaceType', 'descriptionPlain', 'descriptionHtml'] as const).flatMap((field): [string, (job: Record<string, unknown>) => void][] => [
      [`no ${field}`, (j) => delete j[field]],
      [`${field} null`, (j) => (j[field] = null)],
      [`${field} empty`, (j) => (j[field] = '')],
    ]),
    ['no secondaryLocations', (j) => delete j.secondaryLocations],
    ['secondaryLocations null (D8b-4: no secondary places, nothing erased)', (j) => (j.secondaryLocations = null)],
    ['plain empty and HTML absent (a confirmed empty description)', (j) => ((j.descriptionPlain = ''), delete j.descriptionHtml)],
    ['plain absent and HTML empty', (j) => (delete j.descriptionPlain, (j.descriptionHtml = ''))],
    ['both description keys empty strings', (j) => ((j.descriptionPlain = ''), (j.descriptionHtml = ''))],
    ['no compensationTiers', (j) => delete compensationOf(j).compensationTiers],
    ['compensationTiers empty', (j) => (compensationOf(j).compensationTiers = [])],
    ['a tier of nulls', (j) => (compensationOf(j).compensationTiers = [{ title: null, tierSummary: null }])],
    ['a tier with no components key', (j) => (compensationOf(j).compensationTiers = [{ title: 'London', tierSummary: 'x' }])],
    ['a tier component with only a type', (j) => (compensationOf(j).compensationTiers = [{ components: [{ compensationType: 'Salary' }] }])],
    ['secondaryLocations empty', (j) => (j.secondaryLocations = [])],
    ['a secondary location with no location key (only an address)', (j) => (j.secondaryLocations = [{ address: { postalAddress: { addressCountry: 'France' } } }])],
    ['no compensation', (j) => delete j.compensation],
    ['compensation null', (j) => (j.compensation = null)],
    ['compensation an empty object', (j) => (j.compensation = {})],
    ['the salary summary null', (j) => (compensationOf(j).scrapeableCompensationSalarySummary = null)],
    ['no salary summary', (j) => delete compensationOf(j).scrapeableCompensationSalarySummary],
    ['no summaryComponents', (j) => delete compensationOf(j).summaryComponents],
    ['summaryComponents empty', (j) => (compensationOf(j).summaryComponents = [])],
    ['a component with only a type', (j) => (compensationOf(j).summaryComponents = [{ compensationType: 'Salary' }])],
    ['a component of nulls where null is allowed', (j) => (compensationOf(j).summaryComponents = [{ currencyCode: null, minValue: null, maxValue: null }])],
    ['no address', (j) => delete j.address],
    ['no isRemote', (j) => delete j.isRemote],
    ['isRemote as a string (never read)', (j) => (j.isRemote = 'maybe')],
    ['no workplaceType and no isRemote', (j) => ((j.workplaceType = null), delete j.isRemote)],
    ['publishedAt with Z', (j) => (j.publishedAt = '2026-12-19T06:47:34Z')],
    ['publishedAt with a negative offset', (j) => (j.publishedAt = '2026-12-19T06:47:34.720-05:30')],
    ['publishedAt with one fraction digit', (j) => (j.publishedAt = '2026-12-19T06:47:34.7+00:00')],
    ['publishedAt with six fraction digits', (j) => (j.publishedAt = '2026-12-19T06:47:34.720123+00:00')],
    ['publishedAt at the epoch', (j) => (j.publishedAt = '1970-01-01T00:00:00.000Z')],
    ['publishedAt at the last millisecond of year 9999', (j) => (j.publishedAt = '9999-12-31T23:59:59.999Z')],
    ['publishedAt on a leap day', (j) => (j.publishedAt = '2028-02-29T12:00:00Z')],
  ];

  test.each(OPTIONAL)('%s is valid', (_name, change) => {
    expect(parseBoard(oneWith(change)).kind).toBe('ok');
  });

  test('absent and null read as null; a blank string is kept as the feed wrote it (the mapping decides)', () => {
    const parsed = parseBoard(oneWith((j) => {
      j.location = '  ';
      delete j.workplaceType;
      j.team = null;
      delete j.secondaryLocations;
      delete j.compensation;
    }));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value[0]).toMatchObject({ location: '  ', team: null, workplaceType: null, secondaryLocations: [], compensation: null });
  });

  test('a component of absent fields reads as nulls, a compensation of `{}` has no summary, no components and no tiers (null, not empty)', () => {
    const parsed = parseBoard(oneWith((j) => ((j.compensation = { summaryComponents: [{}] }), undefined)));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value[0].compensation).toEqual({ salarySummary: null, summaryComponents: [{ compensationType: null, interval: null, currencyCode: null, minValue: null, maxValue: null, summary: null }], tiers: null });
    const empty = parseBoard(oneWith((j) => (j.compensation = {})));
    if (empty.kind !== 'ok') throw new Error('expected ok');
    expect(empty.value[0].compensation).toEqual({ salarySummary: null, summaryComponents: [], tiers: null });
  });

  test('secondaryLocations null reads as no secondary places (D8b-4)', () => {
    const parsed = parseBoard(oneWith((j) => (j.secondaryLocations = null)));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value[0].secondaryLocations).toEqual([]);
  });

  test('the tiers read what the salary rule needs: a title, a summary and the Salary components\' summaries', () => {
    const parsed = parseBoard(oneWith((j) => (compensationOf(j).compensationTiers = [
      { title: 'London', tierSummary: 'Base £1', components: [{ compensationType: 'Salary', summary: 'Base £1' }, { compensationType: 'EquityCashValue', summary: 'Offers Equity' }, { compensationType: 'Salary', summary: '  ' }, { compensationType: 'Salary' }] },
      { title: null },
    ])));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value[0].compensation?.tiers).toEqual([
      { title: 'London', tierSummary: 'Base £1', salarySummaries: ['Base £1'] },
      { title: null, tierSummary: null, salarySummaries: [] },
    ]);
  });

  test('a real job reads its tiers: the Account Manager has two, the intern one with no title', () => {
    const parsed = parseBoard(JSON.stringify(realBoard));
    if (parsed.kind !== 'ok') throw new Error('expected ok');
    expect(parsed.value.map((job) => job.compensation?.tiers?.length)).toEqual([1, 2, 1, 1, 2, 1]);
    expect(parsed.value[1].compensation?.tiers?.[0]).toMatchObject({ title: 'NYC / SF', tierSummary: 'OTE $260K • Offers Equity • The OTE range above has a 60/40 split', salarySummaries: ['OTE $260K'] });
    expect(parsed.value[2].compensation?.tiers).toEqual([{ title: null, tierSummary: '$12.5K per month', salarySummaries: ['$12.5K per month'] }]);
  });

  test('a job count is not capped by the parser: 5,000 jobs parse', () => {
    const many = Array.from({ length: 5_000 }, (_, i) => ({ ...realBoard.jobs[0], id: `id-${i}` }));
    const parsed = parseBoard(JSON.stringify({ jobs: many }));
    expect(parsed.kind === 'ok' && parsed.value.length).toBe(5_000);
  });
});

describe('parsePublishedAt: a strict ISO-8601 timestamp with an explicit offset, from 1970 to the end of year 9999', () => {
  const CASES: ReadonlyArray<readonly [string, string, string | null]> = [
    ['the real form', '2026-12-19T06:47:34.720+00:00', '2026-12-19T06:47:34.720Z'],
    ['Z', '2026-12-19T06:47:34Z', '2026-12-19T06:47:34.000Z'],
    ['a positive offset moves the instant back', '2026-12-19T08:47:34.000+02:00', '2026-12-19T06:47:34.000Z'],
    ['a negative offset moves the instant forward', '2026-12-19T01:17:34.000-05:30', '2026-12-19T06:47:34.000Z'],
    ['a fraction cut to milliseconds, never rounded', '2026-12-19T06:47:34.9999+00:00', '2026-12-19T06:47:34.999Z'],
    ['one fraction digit', '2026-12-19T06:47:34.5Z', '2026-12-19T06:47:34.500Z'],
    ['the epoch', '1970-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z'],
    ['an offset that brings 1970-01-01 forward from 1969 local time', '1969-12-31T23:30:00.000-00:30', '1970-01-01T00:00:00.000Z'],
    ['the last instant of year 9999', '9999-12-31T23:59:59.999Z', '9999-12-31T23:59:59.999Z'],
    ['a leap day', '2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z'],
    ['no offset', '2026-12-19T06:47:34.720', null],
    ['a date only', '2026-12-19', null],
    ['a space instead of T', '2026-12-19 06:47:34Z', null],
    ['lower-case t and z', '2026-12-19t06:47:34z', null],
    ['an offset without a colon', '2026-12-19T06:47:34+0000', null],
    ['an hour-only offset', '2026-12-19T06:47:34+00', null],
    ['a fraction with no digits', '2026-12-19T06:47:34.Z', null],
    ['February 30', '2026-02-30T00:00:00Z', null],
    ['February 29 in a year that is not a leap year', '2026-02-29T00:00:00Z', null],
    ['month 13', '2026-13-01T00:00:00Z', null],
    ['month 0', '2026-00-10T00:00:00Z', null],
    ['day 0', '2026-12-00T00:00:00Z', null],
    ['hour 24', '2026-12-19T24:00:00Z', null],
    ['minute 60', '2026-12-19T06:60:00Z', null],
    ['a leap second', '2026-12-31T23:59:60Z', null],
    ['an offset hour of 24', '2026-12-19T06:47:34+24:00', null],
    ['an offset minute of 60', '2026-12-19T06:47:34+00:60', null],
    ['a year of five digits', '10000-01-01T00:00:00Z', null],
    ['an extended year with a sign', '+010000-01-01T00:00:00Z', null],
    ['the first instant of year 10000 through an offset', '9999-12-31T23:59:59.999-00:01', null],
    ['one millisecond before the epoch', '1969-12-31T23:59:59.999Z', null],
    ['year 0050 (not read as 1950)', '0050-06-01T00:00:00Z', null],
    ['year 0099 (not read as 1999)', '0099-06-01T00:00:00Z', null],
    ['an empty string', '', null],
    ['text around a valid timestamp', ' 2026-12-19T06:47:34Z', null],
    ['a trailing newline', '2026-12-19T06:47:34Z\n', null],
  ];

  test.each(CASES)('%s', (_name, input, expected) => {
    expect(parsePublishedAt(input)?.toISOString() ?? null).toBe(expected);
  });

  test('the range constant is the end of year 9999', () => {
    expect(new Date(MAX_PUBLISHED_AT_MS).toISOString()).toBe('9999-12-31T23:59:59.999Z');
  });
});
