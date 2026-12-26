// Row D18: the pure seed validator (`schema.ts`). Every refusal of the brief is a row of a table; the slug shapes and host tables are the ADAPTERS' own (identity-checked against their exports).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import * as adapters from '../adapters/index.ts';
import { ADAPTER_ROWS } from '../runner/registry.ts';
import { canonicalDomainFault, MAX_BOARDS_PER_COMPANY, MAX_COMPANIES, SEED_VERSION, validateSeed, type SeedIssueCode } from './schema.ts';

type Json = Record<string, unknown>;
const board = (extra: Json = {}): Json => ({ ats: 'greenhouse', slug: 'acme', evidence: 'https://boards.greenhouse.io/acme', approvedBy: 'agent', approvedOn: '2026-12-24', ...extra });
const company = (extra: Json = {}, boards: Json[] = [board()]): Json => ({ name: 'Acme', canonicalDomain: 'acme.com', country: 'NL', boards, ...extra });
const file = (...companies: Json[]): Json => ({ version: SEED_VERSION, companies });

const codesOf = (input: unknown, options?: Parameters<typeof validateSeed>[1]): SeedIssueCode[] => {
  const result = validateSeed(input, options);
  return result.ok ? [] : result.issues.map((issue) => issue.code);
};

describe('a valid file', () => {
  test('passes, and the single-host adapters get their host derived from the adapter', () => {
    const result = validateSeed(
      file(
        company({}, [board()]),
        company({ name: 'Ramp', canonicalDomain: 'ramp.com', country: null }, [board({ ats: 'ashby', slug: 'ramp' })]),
        company({ name: 'aaff', canonicalDomain: 'aaff.nl' }, [board({ ats: 'recruitee', slug: 'aaff' })]),
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.seed.companies.map((entry) => entry.boards[0].host)).toEqual(['boards-api.greenhouse.io', 'api.ashbyhq.com', 'aaff.recruitee.com']);
    expect(result.seed.companies[1].country).toBeNull();
    expect(result.seed.companies[0].website).toBeNull();
  });

  test('two boards of one company are one company with two boards, and Lever and Personio take their explicit host', () => {
    const result = validateSeed(
      file(
        company({}, [
          board(),
          board({ ats: 'lever', slug: 'acme', host: 'api.eu.lever.co' }),
          board({ ats: 'personio', slug: 'acme', host: 'acme.jobs.personio.com' }),
        ]),
      ),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.seed.companies[0].boards.map((entry) => entry.host)).toEqual(['boards-api.greenhouse.io', 'api.eu.lever.co', 'acme.jobs.personio.com']);
  });

  test('an explicit host that is the adapter\'s single host is accepted; a website and a null website both pass', () => {
    expect(validateSeed(file(company({ website: 'https://www.acme.com/' }, [board({ host: 'boards-api.greenhouse.io' })]))).ok).toBe(true);
    expect(validateSeed(file(company({ website: null }))).ok).toBe(true);
  });

  test('an empty companies array is a valid (empty) file', () => {
    expect(validateSeed(file()).ok).toBe(true);
  });
});

describe('the file and its structure', () => {
  const cases: [string, unknown, SeedIssueCode][] = [
    ['not an object', [], 'not_object'],
    ['null', null, 'not_object'],
    ['a string', 'seed', 'not_object'],
    ['version 2', { version: 2, companies: [] }, 'bad_version'],
    ['version as a string', { version: '1', companies: [] }, 'bad_version'],
    ['no version', { companies: [] }, 'missing_key'],
    ['no companies', { version: 1 }, 'missing_key'],
    ['an unknown top-level member', { version: 1, companies: [], extra: 1 }, 'unknown_key'],
    ['companies not an array', { version: 1, companies: {} }, 'not_array'],
    ['a company that is not an object', file('acme' as unknown as Json), 'not_object'],
    ['a company with an unknown member', file(company({ industry: 'Fintech' })), 'unknown_key'],
    ['a company with no boards member', file({ name: 'Acme', canonicalDomain: 'acme.com', country: null }), 'missing_key'],
    ['a company with no country member (null must be written)', file({ name: 'Acme', canonicalDomain: 'acme.com', boards: [board()] }), 'missing_key'],
    ['boards not an array', file(company({ boards: {} })), 'not_array'],
    ['a company with an empty boards array', file(company({}, [])), 'no_boards'],
    ['a board that is not an object', file(company({}, ['x' as unknown as Json])), 'not_object'],
    ['a board with an unknown member', file(company({}, [board({ tier: 'active' })])), 'unknown_key'],
    ['a board with no evidence member', file(company({}, [{ ats: 'greenhouse', slug: 'acme', approvedBy: 'agent', approvedOn: '2026-12-24' }])), 'missing_key'],
    ['a board with no approvedBy member', file(company({}, [{ ats: 'greenhouse', slug: 'acme', evidence: 'x', approvedOn: '2026-12-24' }])), 'missing_key'],
    ['a board with no approvedOn member', file(company({}, [{ ats: 'greenhouse', slug: 'acme', evidence: 'x', approvedBy: 'agent' }])), 'missing_key'],
  ];
  test.each(cases)('%s is refused', (_name, input, code) => {
    expect(codesOf(input)).toContain(code);
  });

  test('too many companies and too many boards in one company are refused', () => {
    const many = Array.from({ length: MAX_COMPANIES + 1 }, (_, index) => company({ canonicalDomain: `c${index}.com` }));
    expect(codesOf(file(...many))).toEqual(['too_many']);
    const boards = Array.from({ length: MAX_BOARDS_PER_COMPANY + 1 }, (_, index) => board({ slug: `s${index}` }));
    expect(codesOf(file(company({}, boards)))).toEqual(['too_many']);
  });

  test('an issue carries a path and a message and never the offending value', () => {
    const result = validateSeed(file(company({ canonicalDomain: 'HTTPS://Secret-Host.example/path' })));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0].path).toBe('$.companies[0].canonicalDomain');
    expect(JSON.stringify(result.issues)).not.toMatch(/secret-host/i);
  });

  test('every issue of a bad file is reported in one pass (capped), not just the first', () => {
    const result = validateSeed(file(company({ canonicalDomain: 'A.com', country: 'nl' }, [board({ slug: 'bad slug', approvedBy: 'robot' })])));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(new Set(result.issues.map((issue) => issue.code))).toEqual(new Set(['bad_domain', 'bad_country', 'bad_slug', 'bad_approved_by']));
  });
});

describe('the canonical domain (the rule of migration 0001 and companies_canonical_domain_check, and a bare host)', () => {
  const good = ['acme.com', 'acme.co.uk', 'a-b.example.org', 'xn--bcher-kva.example', '1password.com', 'aaff.nl'];
  const bad: [string, string][] = [
    ['upper case', 'Acme.com'],
    ['a leading space', ' acme.com'],
    ['a trailing space', 'acme.com '],
    ['a tab inside', 'acme\t.com'],
    ['an https scheme', 'https://acme.com'],
    ['a scheme without the colon part', 'acme.com//x'],
    ['a path', 'acme.com/careers'],
    ['a port', 'acme.com:8080'],
    ['a query', 'acme.com?x=1'],
    ['a fragment', 'acme.com#top'],
    ['a user part', 'user@acme.com'],
    ['a trailing dot', 'acme.com.'],
    ['an empty label', 'acme..com'],
    ['a leading dot', '.acme.com'],
    ['no top-level label', 'localhost'],
    ['an empty string', ''],
    ['a leading hyphen in a label', '-acme.com'],
    ['a trailing hyphen in a label', 'acme-.com'],
    ['a non-ASCII name (write punycode)', 'bücher.example'],
    ['an IP address', '10.0.0.1'],
    ['a www prefix', 'www.acme.com'],
    ['an underscore', 'a_b.example.com'],
    ['a label of 64 characters', `${'a'.repeat(64)}.com`],
    ['a numeric top-level label', 'acme.123'],
  ];
  test.each(good)('%s is accepted', (domain) => {
    expect(canonicalDomainFault(domain)).toBeNull();
    expect(codesOf(file(company({ canonicalDomain: domain })))).toEqual([]);
  });
  test.each(bad)('%s is refused', (_name, domain) => {
    expect(canonicalDomainFault(domain)).not.toBeNull();
    expect(codesOf(file(company({ canonicalDomain: domain })))).toContain('bad_domain');
  });
  test('a domain that is not a string is refused', () => {
    expect(codesOf(file(company({ canonicalDomain: 7 })))).toContain('bad_domain');
    expect(codesOf(file(company({ canonicalDomain: null })))).toContain('bad_domain');
  });
});

describe('name, country, website', () => {
  test.each([
    ['an empty name', ''],
    ['a padded name', ' Acme'],
    ['a name with a control character', 'Ac\nme'],
    ['a name that is not text', 4],
    ['a name of 201 characters', 'a'.repeat(201)],
  ])('%s is refused', (_name, value) => {
    expect(codesOf(file(company({ name: value })))).toContain('bad_name');
  });

  test.each([['nl'], ['NLD'], [''], ['N'], ['1A'], [7]])('the country %j is refused', (value) => {
    expect(codesOf(file(company({ country: value })))).toContain('bad_country');
  });
  test('a country in capitals and null are accepted', () => {
    expect(codesOf(file(company({ country: 'DE' })))).toEqual([]);
    expect(codesOf(file(company({ country: null })))).toEqual([]);
  });

  test.each([
    ['a LinkedIn address', 'https://www.linkedin.com/company/acme', 'linkedin'],
    ['a LinkedIn host with no path', 'https://linkedin.com', 'linkedin'],
    ['the lnkd.in short host', 'https://lnkd.in/abc', 'linkedin'],
    ['a LinkedIn address in capitals', 'HTTPS://WWW.LINKEDIN.COM/in/x', 'linkedin'],
    ['an ftp address', 'ftp://acme.com', 'bad_website'],
    ['a javascript address', 'javascript:alert(1)', 'bad_website'],
    ['text that is not an address', 'acme dot com', 'bad_website'],
    ['an address with a password', 'https://user:pw@acme.com', 'bad_website'],
    ['a padded address', ' https://acme.com', 'bad_website'],
  ])('a website that is %s is refused', (_name, website, code) => {
    expect(codesOf(file(company({ website })))).toContain(code);
  });
  test('a company whose name merely contains "linkedin" is not refused (the rule is about addresses)', () => {
    expect(codesOf(file(company({ name: 'LinkedIn Learning Studio' })))).toEqual([]);
  });
});

describe('ats, slug and host come from the adapters', () => {
  test('the registry rows carry the adapters\' own slug patterns, by identity (nothing is retyped)', () => {
    const byAts = new Map(ADAPTER_ROWS.map((row) => [row.ats, row]));
    expect(byAts.get('greenhouse')?.slugPattern).toBe(adapters.SLUG_PATTERN);
    expect(byAts.get('lever')?.slugPattern).toBe(adapters.lever.SLUG_PATTERN);
    expect(byAts.get('ashby')?.slugPattern).toBe(adapters.ashby.SLUG_PATTERN);
    expect(byAts.get('recruitee')?.slugPattern).toBe(adapters.recruitee.SLUG_PATTERN);
    expect(byAts.get('personio')?.slugPattern).toBe(adapters.personio.SLUG_PATTERN);
    expect(byAts.get('workday')?.slugPattern).toBe(adapters.workday.SITE_PATTERN);
    expect(byAts.get('workable')?.slugPattern).toBe(adapters.workable.SLUG_PATTERN);
    expect(byAts.get('teamtailor')?.slugPattern).toBe(adapters.teamtailor.SLUG_PATTERN);
    expect(byAts.get('pinpoint')?.slugPattern).toBe(adapters.pinpoint.SLUG_PATTERN);
    expect(byAts.get('bamboohr')?.slugPattern).toBe(adapters.bamboohr.SLUG_PATTERN);
    expect(byAts.get('breezy')?.slugPattern).toBe(adapters.breezy.SLUG_PATTERN);
    expect(byAts.get('greenhouse')?.hostsFor('x')).toEqual([adapters.GREENHOUSE_HOST]);
    expect(byAts.get('lever')?.hostsFor('x')).toEqual(adapters.LEVER_HOSTS);
    expect(byAts.get('ashby')?.hostsFor('x')).toEqual([adapters.ASHBY_HOST]);
    expect(byAts.get('recruitee')?.hostsFor('x')).toEqual([adapters.recruiteeHost('x')]);
    expect(byAts.get('personio')?.hostsFor('x')).toEqual(adapters.PERSONIO_DOMAINS.map((domain) => adapters.personioHost('x', domain)));
    expect(byAts.get('workable')?.hostsFor('airhelp')).toEqual([adapters.WORKABLE_HOST]);
    expect(byAts.get('teamtailor')?.hostsFor('bakkenbaeck')).toEqual([adapters.teamtailorHost('bakkenbaeck')]);
    expect(byAts.get('teamtailor')?.hostsFor('bakkenbaeck')).toEqual(['bakkenbaeck.teamtailor.com']);
    expect(byAts.get('pinpoint')?.hostsFor('workwithus')).toEqual([adapters.pinpointHost('workwithus')]);
    expect(byAts.get('pinpoint')?.hostsFor('workwithus')).toEqual(['workwithus.pinpointhq.com']);
    for (const reserved of ['www', 'developers', 'help', 'api', 'app', 'admin']) expect(byAts.get('pinpoint')?.hostsFor(reserved), reserved).toEqual([]); // the vendor's own hosts are no board
    expect(byAts.get('bamboohr')?.hostsFor('avolution')).toEqual([adapters.bamboohrHost('avolution')]);
    expect(byAts.get('bamboohr')?.hostsFor('avolution')).toEqual(['avolution.bamboohr.com']);
    for (const reserved of ['www', 'api', 'app', 'documentation', 'help', 'marketplace']) expect(byAts.get('bamboohr')?.hostsFor(reserved), reserved).toEqual([]); // the vendor's own hosts are no board
    expect(byAts.get('breezy')?.hostsFor('mapon')).toEqual([adapters.breezyHost('mapon')]);
    expect(byAts.get('breezy')?.hostsFor('mapon')).toEqual(['mapon.breezy.hr']);
    for (const reserved of ['www', 'app', 'api', 'assets', 'assets-cdn', 'developer', 'help', 'jobs', 'static']) expect(byAts.get('breezy')?.hostsFor(reserved), reserved).toEqual([]); // the vendor's own hosts are no board
    expect(byAts.get('workday')?.hostsFor('jobs-and-careers')).toEqual(adapters.WORKDAY_TENANTS.filter((tenant) => tenant.site === 'jobs-and-careers').map((tenant) => tenant.host));
  });

  test('an ATS with no adapter in the registry is refused, whatever its name', () => {
    for (const ats of ['smartrecruiters', 'linkedin', 'Greenhouse', 'Workable', 'Teamtailor', 'teamtailor ', '', 7]) expect(codesOf(file(company({}, [board({ ats })])))).toContain('unknown_ats');
  });

  const slugs: [string, string, boolean][] = [
    ['greenhouse', 'Acme_1-b', true],
    ['greenhouse', 'a'.repeat(100), true],
    ['greenhouse', 'a'.repeat(101), false],
    ['greenhouse', 'acme/jobs', false],
    ['greenhouse', 'acme jobs', false],
    ['greenhouse', '', false],
    ['lever', 'Acme-1', true],
    ['lever', 'acme.jobs', false],
    ['ashby', 'Ramp', true],
    ['ashby', 'ramp?x=1', false],
    ['recruitee', 'aaff', true],
    ['recruitee', 'Aaff', false],
    ['recruitee', '-aaff', false],
    ['recruitee', 'a'.repeat(64), false],
    ['personio', 'socialhub', true],
    ['personio', 'social.hub', false],
    ['personio', 'socialhub-', false],
    ['workable', 'airhelp', true],
    ['workable', 'a_b-c', true],
    ['workable', 'a'.repeat(64), true],
    ['workable', 'a'.repeat(65), false],
    ['workable', 'AirHelp', false],
    ['workable', '-airhelp', false],
    ['workable', 'air.help', false],
    ['workable', 'air/help', false],
    ['teamtailor', 'bakkenbaeck', true],
    ['teamtailor', 'a', true],
    ['teamtailor', 'a-b-1', true],
    ['teamtailor', 'a'.repeat(63), true],
    ['teamtailor', 'a'.repeat(64), false],
    ['teamtailor', 'Bakkenbaeck', false],
    ['teamtailor', '-bakken', false],
    ['teamtailor', 'bakken-', false],
    ['teamtailor', 'bakken_baeck', false],
    ['teamtailor', 'bakken.baeck', false],
    ['teamtailor', 'bakken/baeck', false],
    ['teamtailor', 'x@evil', false],
    ['teamtailor', '', false],
    ['pinpoint', 'workwithus', true],
    ['pinpoint', 'a', true],
    ['pinpoint', 'a-b-1', true],
    ['pinpoint', 'wwwx', true],
    ['pinpoint', 'a'.repeat(63), true],
    ['pinpoint', 'a'.repeat(64), false],
    ['pinpoint', 'WorkWithUs', false],
    ['pinpoint', '-work', false],
    ['pinpoint', 'work-', false],
    ['pinpoint', 'work_with', false],
    ['pinpoint', 'work.with', false],
    ['pinpoint', 'x@evil', false],
    ['pinpoint', '', false],
    ['pinpoint', 'www', false],
    ['pinpoint', 'developers', false],
    ['pinpoint', 'help', false],
    ['pinpoint', 'api', false],
    ['pinpoint', 'app', false],
    ['pinpoint', 'admin', false],
    ['bamboohr', 'avolution', true],
    ['bamboohr', 'a', true],
    ['bamboohr', 'a-b-1', true],
    ['bamboohr', 'wwwx', true],
    ['bamboohr', 'a'.repeat(63), true],
    ['bamboohr', 'a'.repeat(64), false],
    ['bamboohr', 'Avolution', false],
    ['bamboohr', '-avolution', false],
    ['bamboohr', 'avolution-', false],
    ['bamboohr', 'avo_lution', false],
    ['bamboohr', 'avo.lution', false],
    ['bamboohr', 'x@evil', false],
    ['bamboohr', '', false],
    ['bamboohr', 'www', false],
    ['bamboohr', 'api', false],
    ['bamboohr', 'app', false],
    ['bamboohr', 'documentation', false],
    ['bamboohr', 'help', false],
    ['bamboohr', 'marketplace', false],
    ['breezy', 'mapon', true],
    ['breezy', 'a', true],
    ['breezy', 'a-b-1', true],
    ['breezy', 'wwwx', true],
    ['breezy', 'a'.repeat(63), true],
    ['breezy', 'a'.repeat(64), false],
    ['breezy', 'Mapon', false],
    ['breezy', '-mapon', false],
    ['breezy', 'mapon-', false],
    ['breezy', 'map_on', false],
    ['breezy', 'map.on', false],
    ['breezy', 'x@evil', false],
    ['breezy', '', false],
    ['breezy', 'www', false],
    ['breezy', 'app', false],
    ['breezy', 'api', false],
    ['breezy', 'assets', false],
    ['breezy', 'assets-cdn', false],
    ['breezy', 'developer', false],
    ['breezy', 'help', false],
    ['breezy', 'jobs', false],
    ['breezy', 'static', false],
  ];
  test.each(slugs)('the %s slug %j is %s', (ats, slug, accepted) => {
    const extra: Json = ats === 'lever' ? { host: 'api.lever.co' } : ats === 'personio' ? { host: `${slug}.jobs.personio.de` } : {};
    const codes = codesOf(file(company({}, [board({ ats, slug, ...extra })])));
    if (accepted) {
      // A shape-valid slug of the curated adapters also needs to be in their tenants.json (backlog 272 d, 273 d): the only possible second code is the unlisted tenant.
      const unlisted = ats === 'bamboohr' ? 'bamboohr_tenant_not_listed' : ats === 'breezy' ? 'breezy_tenant_not_listed' : null;
      expect(codes.length === 0 || (unlisted !== null && codes.length === 1 && codes[0] === unlisted)).toBe(true);
    } else expect(codes).toContain('bad_slug');
  });
  test('a slug that is not text is refused', () => {
    expect(codesOf(file(company({}, [board({ slug: 7 })])))).toContain('bad_slug');
  });

  test('the host is required where the adapter has more than one (Lever, Personio), and must be one of them', () => {
    expect(codesOf(file(company({}, [board({ ats: 'lever' })])))).toEqual(['host_required']);
    expect(codesOf(file(company({}, [board({ ats: 'personio' })])))).toEqual(['host_required']);
    expect(codesOf(file(company({}, [board({ ats: 'lever', host: 'api.lever.co' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'lever', host: 'api.eu.lever.co' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'lever', host: 'jobs.lever.co' })])))).toEqual(['bad_host']);
    expect(codesOf(file(company({}, [board({ ats: 'personio', host: 'other.jobs.personio.de' })])))).toEqual(['bad_host']);
    expect(codesOf(file(company({}, [board({ ats: 'personio', host: 'acme.jobs.personio.de' })])))).toEqual([]);
  });
  test('a Workable board needs no host (the one host is derived) and refuses any other', () => {
    expect(codesOf(file(company({}, [board({ ats: 'workable', slug: 'airhelp' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'workable', slug: 'airhelp', host: 'apply.workable.com' })])))).toEqual([]);
    for (const host of ['www.workable.com', 'airhelp.workable.com', 'Apply.Workable.com', 'apply.workable.com:443']) expect(codesOf(file(company({}, [board({ ats: 'workable', slug: 'airhelp', host })])))).toContain('bad_host');
  });
  test('a Teamtailor board needs no host (the one host is derived from the slug) and refuses any other (a custom career domain is not in this row)', () => {
    expect(codesOf(file(company({}, [board({ ats: 'teamtailor', slug: 'bakkenbaeck' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'teamtailor', slug: 'bakkenbaeck', host: 'bakkenbaeck.teamtailor.com' })])))).toEqual([]);
    for (const host of ['other.teamtailor.com', 'www.teamtailor.com', 'teamtailor.com', 'Bakkenbaeck.teamtailor.com', 'bakkenbaeck.teamtailor.com:443', 'careers.bakkenbaeck.com', 'bakkenbaeck.teamtailor.com.evil.example']) {
      expect(codesOf(file(company({}, [board({ ats: 'teamtailor', slug: 'bakkenbaeck', host })]))), host).toContain('bad_host');
    }
  });
  test('a Pinpoint board needs no host (the one host is derived from the slug) and refuses any other (a custom careers domain is not in this row)', () => {
    expect(codesOf(file(company({}, [board({ ats: 'pinpoint', slug: 'workwithus' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'pinpoint', slug: 'workwithus', host: 'workwithus.pinpointhq.com' })])))).toEqual([]);
    for (const host of ['other.pinpointhq.com', 'www.pinpointhq.com', 'pinpointhq.com', 'Workwithus.pinpointhq.com', 'workwithus.pinpointhq.com:443', 'careers.example.com', 'workwithus.pinpointhq.com.evil.example']) {
      expect(codesOf(file(company({}, [board({ ats: 'pinpoint', slug: 'workwithus', host })]))), host).toContain('bad_host');
    }
  });
  test('a BambooHR board needs no host (the one host is derived from the slug) and refuses any other', () => {
    expect(codesOf(file(company({}, [board({ ats: 'bamboohr', slug: 'avolution' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'bamboohr', slug: 'avolution', host: 'avolution.bamboohr.com' })])))).toEqual([]);
    for (const host of ['other.bamboohr.com', 'www.bamboohr.com', 'bamboohr.com', 'Avolution.bamboohr.com', 'avolution.bamboohr.com:443', 'careers.example.com', 'avolution.bamboohr.com.evil.example']) {
      expect(codesOf(file(company({}, [board({ ats: 'bamboohr', slug: 'avolution', host })]))), host).toContain('bad_host');
    }
  });
  test('a Breezy board needs no host (the one host is derived from the slug) and refuses any other', () => {
    expect(codesOf(file(company({}, [board({ ats: 'breezy', slug: 'mapon' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'breezy', slug: 'mapon', host: 'mapon.breezy.hr' })])))).toEqual([]);
    for (const host of ['other.breezy.hr', 'www.breezy.hr', 'breezy.hr', 'Mapon.breezy.hr', 'mapon.breezy.hr:443', 'careers.example.com', 'mapon.breezy.hr.evil.example']) {
      expect(codesOf(file(company({}, [board({ ats: 'breezy', slug: 'mapon', host })]))), host).toContain('bad_host');
    }
  });
  test('a host that is not the adapter\'s is refused, however it is spelled', () => {
    for (const host of ['evil.example.com', 'boards.greenhouse.io', 'BOARDS-API.GREENHOUSE.IO', 'boards-api.greenhouse.io.', 'boards-api.greenhouse.io:443', 7]) {
      expect(codesOf(file(company({}, [board({ host })])))).toContain('bad_host');
    }
    expect(codesOf(file(company({}, [board({ ats: 'recruitee', slug: 'aaff', host: 'bbb.recruitee.com' })])))).toContain('bad_host');
  });
});

describe('evidence, approvedBy, approvedOn, LinkedIn', () => {
  test.each([
    ['empty', ''],
    ['padded', ' x'],
    ['not text', 3],
    ['a control character', 'a\u0000b'],
    ['501 characters', 'x'.repeat(501)],
    ['a link with a password', 'https://user:pw@example.com/jobs'],
  ])('evidence that is %s is refused', (_name, evidence) => {
    expect(codesOf(file(company({}, [board({ evidence })])))).toContain('bad_evidence');
  });

  test.each([
    ['a LinkedIn company page', 'https://www.linkedin.com/company/acme/jobs'],
    ['a LinkedIn job', 'https://nl.linkedin.com/jobs/view/123'],
    ['a bare LinkedIn host', 'seen on linkedin.com'],
    ['a short link', 'https://lnkd.in/x'],
    ['capitals', 'SEEN ON LINKEDIN.COM'],
  ])('evidence that names %s is refused (principle 9: LinkedIn is never a source)', (_name, evidence) => {
    expect(codesOf(file(company({}, [board({ evidence })])))).toContain('linkedin');
  });
  test('evidence that merely mentions the word is not an address and is accepted', () => {
    expect(codesOf(file(company({}, [board({ evidence: 'not from LinkedIn: the company careers page https://acme.com/careers lists it' })])))).toEqual([]);
  });

  test.each([['boss'], [''], [null], ['Founder']])('approvedBy %j is refused', (approvedBy) => {
    expect(codesOf(file(company({}, [board({ approvedBy })])))).toContain('bad_approved_by');
  });
  test.each([['founder'], ['agent']])('approvedBy %s is accepted', (approvedBy) => {
    expect(codesOf(file(company({}, [board({ approvedBy })])))).toEqual([]);
  });
  test.each([['2026-02-30'], ['2026-13-01'], ['24-12-2026'], ['2026-12-24T00:00:00Z'], [''], [20261224], [null]])('approvedOn %j is refused', (approvedOn) => {
    expect(codesOf(file(company({}, [board({ approvedOn })])))).toContain('bad_approved_on');
  });
  test('a future approvedOn is refused only when the caller gives the day (the validator itself reads no clock)', () => {
    const input = file(company({}, [board({ approvedOn: '2027-01-02' })]));
    expect(codesOf(input)).toEqual([]);
    expect(codesOf(input, { today: new Date('2026-12-24T12:00:00Z') })).toEqual(['bad_approved_on']);
    expect(codesOf(file(company({}, [board({ approvedOn: '2026-12-24' })])), { today: new Date('2026-12-24T23:59:59Z') })).toEqual([]);
  });
});

describe('duplicates', () => {
  test('a repeated canonical domain is refused (one company, one entry)', () => {
    expect(codesOf(file(company(), company({ name: 'Other', canonicalDomain: 'acme.com' }, [board({ slug: 'other' })])))).toEqual(['duplicate_domain']);
  });
  test('a repeated (ats, host, slug) is refused, in one company and across two, and slugs compare case-insensitively', () => {
    expect(codesOf(file(company({}, [board(), board()])))).toEqual(['duplicate_board']);
    expect(codesOf(file(company(), company({ name: 'Other', canonicalDomain: 'other.com' })))).toEqual(['duplicate_board']);
    expect(codesOf(file(company({}, [board({ slug: 'Acme' }), board({ slug: 'acme' })])))).toEqual(['duplicate_board']);
  });
  test('the same slug on another ATS, or on the other Lever host, is a different board', () => {
    expect(codesOf(file(company({}, [board(), board({ ats: 'ashby' })])))).toEqual([]);
    expect(codesOf(file(company({}, [board({ ats: 'lever', host: 'api.lever.co' }), board({ ats: 'lever', host: 'api.eu.lever.co' })])))).toEqual([]);
  });
  test('a repeated domain is reported even when the repeating company has another fault', () => {
    expect(codesOf(file(company(), company({ name: '' })))).toEqual(expect.arrayContaining(['bad_name', 'duplicate_domain']));
  });
});

describe('Workday: curated tenants only (J128 h)', () => {
  const philips = (extra: Json = {}): Json =>
    board({ ats: 'workday', slug: 'jobs-and-careers', evidence: 'tenant philips approved in pipeline/adapters/workday/tenants.json (research §2.1c S3i)', ...extra });
  test('a listed tenant with evidence that names it and the list is accepted, and its host is derived', () => {
    const result = validateSeed(file(company({ name: 'Philips', canonicalDomain: 'philips.com' }, [philips()])));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.seed.companies[0].boards[0].host).toBe('philips.wd3.myworkdayjobs.com');
    expect(codesOf(file(company({}, [philips({ host: 'philips.wd3.myworkdayjobs.com' })])))).toEqual([]);
  });
  test.each([
    ['a site no curated tenant lists', { slug: 'External' }],
    ['a tenant host that is not in the list', { host: 'acme.wd1.myworkdayjobs.com' }],
    ['the listed tenant on another wd number', { host: 'philips.wd5.myworkdayjobs.com' }],
    ['a host that is not a Workday host', { host: 'philips.example.com' }],
  ])('%s is refused with the named tenant error', (_name, extra) => {
    expect(codesOf(file(company({}, [philips(extra)])))).toContain('workday_tenant_not_listed');
  });
  test.each([
    ['evidence that does not name the tenant', 'approved in pipeline/adapters/workday/tenants.json'],
    ['evidence that does not name the curated list', 'tenant philips looks fine'],
    ['generic evidence', 'https://philips.wd3.myworkdayjobs.com/jobs-and-careers'],
  ])('%s is refused', (_name, evidence) => {
    expect(codesOf(file(company({}, [philips({ evidence })])))).toEqual(['workday_evidence']);
  });
  test('a malformed Workday site is a slug error, not a tenant question', () => {
    expect(codesOf(file(company({}, [philips({ slug: 'a b' })])))).toEqual(['bad_slug']);
  });
});

describe('BambooHR and Breezy: curated tenants only (backlog 272 d, 273 d)', () => {
  test('a listed tenant of each is accepted and its host is derived', () => {
    const bamboo = validateSeed(file(company({}, [board({ ats: 'bamboohr', slug: 'avolution', evidence: 'recorded sample pipeline/adapters/bamboohr/fixtures/real-list.json' })])));
    expect(bamboo.ok).toBe(true);
    if (bamboo.ok) expect(bamboo.seed.companies[0].boards[0].host).toBe('avolution.bamboohr.com');
    const breezy = validateSeed(file(company({}, [board({ ats: 'breezy', slug: 'mapon', evidence: 'recorded sample pipeline/adapters/breezy/fixtures/real-list.json' })])));
    expect(breezy.ok).toBe(true);
    if (breezy.ok) expect(breezy.seed.companies[0].boards[0].host).toBe('mapon.breezy.hr');
  });

  test.each([
    ['bamboohr', 'storyofams', 'storyofams.bamboohr.com', 'bamboohr_tenant_not_listed'],
    ['breezy', 'storyofams', 'storyofams.breezy.hr', 'breezy_tenant_not_listed'],
  ] as const)('an unlisted %s tenant %s is refused with %s, with or without an explicit host', (ats, slug, host, code) => {
    const withoutHost = validateSeed(file(company({}, [board({ ats, slug, evidence: 'https://example.com/careers' })])));
    expect(withoutHost.ok).toBe(false);
    if (!withoutHost.ok) expect(withoutHost.issues).toEqual([{ path: '$.companies[0].boards[0].slug', code, message: expect.stringContaining(`pipeline/adapters/${ats}/tenants.json`) }]);
    const withHost = validateSeed(file(company({}, [board({ ats, slug, host, evidence: 'https://example.com/careers' })])));
    expect(withHost.ok ? [] : withHost.issues.map((issue) => issue.code)).toEqual([code]);
  });
});

describe('the tenant name is the Workday adapter\'s own (row D27c, backlog 249 d)', () => {
  const source = readFileSync(new URL('./schema.ts', import.meta.url), 'utf8');
  test('the validator imports `tenantOf` from the adapter and keeps no copy of its one-liner', () => {
    expect(source).toContain("import { tenantOf } from '../adapters/workday/tenants.ts';");
    expect(source).not.toMatch(/split\('\.',\s*1\)/);
    expect(source).not.toContain('tenantLabel');
  });
  test('the evidence check follows the adapter: the tenant is the first label of the host', () => {
    const evidence = (text: string) => codesOf(file(company({}, [board({ ats: 'workday', slug: 'jobs-and-careers', host: 'philips.wd3.myworkdayjobs.com', evidence: text })])));
    expect(evidence('tenant philips approved in pipeline/adapters/workday/tenants.json')).toEqual([]);
    expect(evidence('tenant wd3 approved in pipeline/adapters/workday/tenants.json')).toEqual(['workday_evidence']);
  });
});
