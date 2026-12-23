// Row D9b: the canonical apply target (contracts C4). Tables of cases in data. The URL is never fetched.
import { describe, expect, test } from 'vitest';
import { normaliseApplyTarget } from './applyTarget.ts';
import { APPLY_TARGET_KEPT_PARAMS, APPLY_TARGET_TRACKING_PARAMS, APPLY_TARGET_TRACKING_PREFIXES } from './applyTargetData.ts';

describe('what normalises to ONE target', () => {
  const EQUAL: [string, string, string][] = [
    ['tracking parameters are dropped', 'https://jobs.acme.com/roles/42?utm_source=x&utm_medium=y&ref=li&source=z', 'https://jobs.acme.com/roles/42'],
    ['a leading www. is dropped', 'https://www.acme.com/careers/42', 'https://acme.com/careers/42'],
    ['the host is lower case', 'https://JOBS.Acme.com/roles/42', 'https://jobs.acme.com/roles/42'],
    ['a trailing slash is dropped', 'https://acme.com/careers/42/', 'https://acme.com/careers/42'],
    ['several trailing slashes are dropped', 'https://acme.com/careers/42///', 'https://acme.com/careers/42'],
    ['the fragment is dropped', 'https://acme.com/careers/42#apply', 'https://acme.com/careers/42'],
    ['the default port is no port', 'https://acme.com:443/careers/42', 'https://acme.com/careers/42'],
    ['the same job id with a tracking parameter around it', 'https://acme.com/careers?utm_x=1&gh_jid=77&gh_src=abc', 'https://acme.com/careers?gh_jid=77'],
    ['kept parameters in any order are sorted', 'https://acme.com/c?job=2&gh_jid=1', 'https://acme.com/c?gh_jid=1&job=2'],
    ['a kept key in upper case is the lower-case key', 'https://acme.com/c?GH_JID=1', 'https://acme.com/c?gh_jid=1'],
    ['dot segments are resolved by URL', 'https://acme.com/a/../careers/42', 'https://acme.com/careers/42'],
    ['surrounding blanks are trimmed', '  https://acme.com/careers/42  ', 'https://acme.com/careers/42'],
    ['a kept parameter with an empty value is no evidence (the path still has a digit)', 'https://acme.com/careers/42?gh_jid=', 'https://acme.com/careers/42'],
    ['a percent-encoded kept value is decoded to compare', 'https://acme.com/c?job=%41', 'https://acme.com/c?job=A'],
    ['+ and %20 are the same space in a kept value', 'https://acme.com/c?job=a+b', 'https://acme.com/c?job=a%20b'],
    [
      'tracking-only queries still merge (every named tracking key)',
      'https://acme.com/careers/42?utm_source=a&ref=b&source=c&gh_src=d&lever-source=e&fbclid=f&gclid=g&mc_cid=h&mc_eid=i&_hsenc=j&_hsmi=k&trk=l&trkcampaign=m&UTM_Campaign=n',
      'https://acme.com/careers/42',
    ],
    // D9b-1: the positive discriminators
    ['a numeric last path segment is posting-specific', 'https://acme.com/jobs/12345/', 'https://www.acme.com/jobs/12345'],
    ['a uuid last path segment is posting-specific', 'https://jobs.lever.co/acme/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b', 'https://jobs.lever.co/acme/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b/?lever-source=x'],
    ['gh_jid on a ONE-segment path is posting-specific', 'https://acme.com/careers?gh_jid=123', 'https://acme.com/careers/?gh_jid=123&utm_source=a'],
  ];
  test.each(EQUAL)('%s', (_name, a, b) => {
    expect(normaliseApplyTarget(a)).not.toBeNull();
    expect(normaliseApplyTarget(a)).toBe(normaliseApplyTarget(b));
  });
});

describe('what is NOT the same target', () => {
  const DIFFERENT: [string, string, string][] = [
    ['another job id in the query', 'https://acme.com/careers?gh_jid=1', 'https://acme.com/careers?gh_jid=2'],
    ['another path', 'https://acme.com/careers/1', 'https://acme.com/careers/2'],
    ['the case of the path is NOT normalised', 'https://acme.com/Careers/1', 'https://acme.com/careers/1'],
    ['percent-encoding of the path is NOT normalised beyond URL', 'https://acme.com/careers/%7e1', 'https://acme.com/careers/~1'],
    ['a DNS trailing dot is NOT normalised', 'https://acme.com./careers/1', 'https://acme.com/careers/1'],
    ['another host', 'https://acme.com/careers/1', 'https://acme.org/careers/1'],
    ['a subdomain that is not www', 'https://jobs.acme.com/careers/1', 'https://acme.com/careers/1'],
    ['two kept keys with the same value are not one key', 'https://acme.com/c?job=1', 'https://acme.com/c?id=1'],
    ['a kept value that differs only in case', 'https://acme.com/c?job=A', 'https://acme.com/c?job=a'],
  ];
  test.each(DIFFERENT)('%s', (_name, a, b) => {
    expect(normaliseApplyTarget(a)).not.toBeNull();
    expect(normaliseApplyTarget(b)).not.toBeNull();
    expect(normaliseApplyTarget(a)).not.toBe(normaliseApplyTarget(b));
  });
});

describe('what has NO target (so no edge)', () => {
  const NONE: [string, string | null | undefined][] = [
    ['http', 'http://acme.com/careers/1'],
    ['a relative link', '/careers/1'],
    ['mailto', 'mailto:jobs@acme.com'],
    ['javascript', 'javascript:alert(1)'],
    ['not a URL', 'careers at acme'],
    ['empty', ''],
    ['blank', '   '],
    ['null', null],
    ['undefined', undefined],
    ['root only', 'https://acme.com/'],
    ['no path at all', 'https://acme.com'],
    ['root with a kept parameter is still a home page', 'https://acme.com/?gh_jid=7'],
    ['only slashes', 'https://acme.com///'],
    ['credentials', 'https://user:pass@acme.com/careers/1'],
    ['another port (the brief said "no port": any port but the default is another service)', 'https://acme.com:8443/careers/1'],
    ['ftp', 'ftp://acme.com/careers/1'],
    // D9b-9: what the core's URL check rejects
    ['shorthand https:host', 'https:acme.com/careers/1'],
    ['shorthand https:/host', 'https:/acme.com/careers/1'],
    ['empty userinfo', 'https://@acme.com/careers/1'],
    ['empty authority', 'https:///careers/1'],
    ['over the length limit', `https://acme.com/careers/1?gh_jid=${'a'.repeat(2100)}`],
    ['a space inside', 'https://acme.com/careers 1'],
    ['a backslash', 'https://acme.com\\careers\\1'],
    ['a control character', 'https://acme.com/careers/1\u0007'],
    ['an upper-case non-https scheme', 'HTTP://acme.com/careers/1'],
    // D9b-1: shared landing pages have no posting discriminator
    ['/careers', 'https://acme.com/careers'],
    ['/careers/', 'https://acme.com/careers/'],
    ['/jobs', 'https://jobs.acme.com/jobs'],
    ['/jobs/index.html', 'https://acme.com/jobs/index.html'],
    ['a slug with no digit', 'https://acme.com/open-positions/senior-designer'],
    ['a percent-escape is not a digit (%20)', 'https://acme.com/open-positions/senior%20designer'],
    ['only tracking keys on a landing page', 'https://acme.com/careers?utm_source=a&ref=b'],
    ['a kept key with an empty value on a landing page', 'https://acme.com/careers?gh_jid='],
    // D9b-2: a query that could collapse selectors
    ['a kept key twice (a first-value reader and a last-value reader would differ)', 'https://acme.com/careers?gh_jid=1&gh_jid=2'],
    ['a kept key twice, reversed', 'https://acme.com/careers?gh_jid=2&gh_jid=1'],
    ['a kept key twice in two cases', 'https://acme.com/careers?GH_JID=1&gh_jid=1'],
    ['a kept key twice, one empty', 'https://acme.com/careers/9?gh_jid=&gh_jid=1'],
    ['an invalid percent sequence in a kept value', 'https://acme.com/careers/9?job=%FF'],
    ['another invalid percent sequence in a kept value', 'https://acme.com/careers/9?job=%FE'],
    ['a truncated percent sequence', 'https://acme.com/careers/9?job=%'],
    ['a value that decodes to U+FFFD', 'https://acme.com/careers/9?job=%EF%BF%BD'],
    ['an invalid percent sequence in a key', 'https://acme.com/careers/9?%FF=1'],
    ['an unknown key (postingId=1)', 'https://acme.com/careers/9?postingId=1'],
    ['an unknown key (postingId=2)', 'https://acme.com/careers/9?postingId=2'],
    ['an unknown key next to a kept one', 'https://acme.com/careers?gh_jid=1&postingId=2'],
    ['an unknown key with an empty value', 'https://acme.com/careers/9?x='],
    ['an empty key', 'https://acme.com/careers/9?=1'],
  ];
  test.each(NONE)('%s', (_name, input) => {
    expect(normaliseApplyTarget(input)).toBeNull();
  });

  test('two listings for different places on /careers with one title give no target, so they cannot share one (D9b-1)', () => {
    expect(normaliseApplyTarget('https://acme.com/careers')).toBeNull();
    expect(normaliseApplyTarget('https://www.acme.com/careers/')).toBeNull();
  });
});

describe('the shape and the data tables', () => {
  test('the result carries no scheme, no fragment and only kept keys (lower case), sorted', () => {
    expect(normaliseApplyTarget('https://www.Acme.com/Roles/42/?utm_x=1&job=9&ID=3&utm_campaign=z#x')).toBe('acme.com/Roles/42?id=3&job=9');
  });

  test('idempotent as a path: normalising the https form of its own result gives the same result', () => {
    const once = normaliseApplyTarget('https://www.acme.com/c/1/?job=2&gh_jid=1&utm_source=x') as string;
    expect(normaliseApplyTarget(`https://${once}`)).toBe(once);
  });

  test('the kept parameters are the table of the brief, in data', () => {
    expect([...APPLY_TARGET_KEPT_PARAMS].sort()).toEqual(['gh_jid', 'id', 'jid', 'job', 'job_id', 'jobid', 'req', 'req_id', 'reqid', 'requisition'].sort());
  });

  test('the tracking tables are named constants in data, and no key is in both tables', () => {
    expect([...APPLY_TARGET_TRACKING_PARAMS].sort()).toEqual(['_hsenc', '_hsmi', 'fbclid', 'gclid', 'gh_src', 'lever-source', 'mc_cid', 'mc_eid', 'ref', 'source', 'trk', 'trkcampaign']);
    expect([...APPLY_TARGET_TRACKING_PREFIXES]).toEqual(['utm_']);
    for (const key of APPLY_TARGET_KEPT_PARAMS) expect(APPLY_TARGET_TRACKING_PARAMS).not.toContain(key);
  });

  test.each([...APPLY_TARGET_TRACKING_PARAMS, 'utm_source', 'utm_campaign', 'UTM_X'])('%s is tracking: dropped', (key) => {
    expect(normaliseApplyTarget(`https://acme.com/c/1?${key}=zzz`)).toBe('acme.com/c/1');
  });

  test.each(['something_unknown', 'postingId', 'p', 'utm', 'xutm_source'])('%s is NOT known tracking: no target (it may select the posting)', (key) => {
    expect(normaliseApplyTarget(`https://acme.com/c/1?${key}=zzz`)).toBeNull();
  });

  test.each(APPLY_TARGET_KEPT_PARAMS)('%s is kept', (key) => {
    expect(normaliseApplyTarget(`https://acme.com/c/1?${key}=zzz`)).toBe(`acme.com/c/1?${key}=zzz`);
  });

  test.each(APPLY_TARGET_KEPT_PARAMS)('%s on a landing page is a discriminator by itself', (key) => {
    expect(normaliseApplyTarget(`https://acme.com/careers?${key.toUpperCase()}=7`)).toBe(`acme.com/careers?${key}=7`);
  });

  test('www.com is not a www prefix', () => {
    expect(normaliseApplyTarget('https://www.com/c/1')).toBe('www.com/c/1');
  });
});
