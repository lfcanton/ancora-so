/**
 * The robots.txt parser (RFC 9309), as a table: one row per behaviour, each row a robots.txt, the
 * product token it is read for, and the (path -> allowed) answers. Pure: no clock, no network.
 */
import { describe, expect, test } from 'vitest';
import { agentOf, ALLOW_ALL, canonicalizeRobotsPath, evaluateRobots, parseRobots, truncateRobotsText } from './parse.ts';

const lines = (...rows: string[]) => `${rows.join('\n')}\n`;

interface Row {
  name: string;
  robots: string;
  token?: string;
  /** [path and query, allowed] */
  checks: readonly (readonly [string, boolean])[];
}

const RFC_EXAMPLE = lines(
  'User-Agent: *',
  'Disallow: *.gif$',
  'Disallow: /example/',
  'Allow: /publications/',
  '',
  'User-Agent: foobot',
  'Disallow:/',
  'Allow:/example/page.html',
  'Allow:/example/allowed.gif',
  '',
  'User-Agent: barbot',
  'User-Agent: bazbot',
  'Disallow: /example/page.html',
  '',
  'User-Agent: quxbot',
  '',
);

const rows: Row[] = [
  // RFC 9309 §5.1 (the example file) read for four named agents and for an agent nobody names.
  {
    name: 'RFC 5.1 example, an agent nobody names reads the * group',
    robots: RFC_EXAMPLE,
    checks: [['/', true], ['/example/', false], ['/example/page.html', false], ['/publications/x.html', true], ['/a.gif', false], ['/a.gif?x=1', true], ['/publications/a.gif', true]],
  },
  {
    name: 'RFC 5.1 example, foobot: Disallow / with two Allow exceptions (longest rule wins)',
    robots: RFC_EXAMPLE,
    token: 'foobot',
    checks: [['/', false], ['/anything', false], ['/example/page.html', true], ['/example/allowed.gif', true], ['/example/other.html', false]],
  },
  {
    name: 'RFC 5.1 example, barbot and bazbot share one group and never fall back to *',
    robots: RFC_EXAMPLE,
    token: 'barbot',
    checks: [['/example/page.html', false], ['/example/other.html', true], ['/a.gif', true]],
  },
  {
    name: 'RFC 5.1 example, bazbot is the second name of the same group',
    robots: RFC_EXAMPLE,
    token: 'bazbot',
    checks: [['/example/page.html', false], ['/example/', true]],
  },
  {
    name: 'RFC 5.1 example, quxbot has a group with no rules: everything is allowed, not the * rules',
    robots: RFC_EXAMPLE,
    token: 'quxbot',
    checks: [['/example/', true], ['/a.gif', true], ['/', true]],
  },

  // §2.2.2 / §2.2.3 matching: prefixes, longest match, ties, * and $.
  {
    name: 'a longer Allow beats a shorter Disallow',
    robots: lines('User-agent: *', 'Allow: /p', 'Disallow: /'),
    checks: [['/page', true], ['/other', false]],
  },
  {
    name: 'a tie between Allow and Disallow goes to Allow, in either order',
    robots: lines('User-agent: *', 'Disallow: /folder', 'Allow: /folder'),
    checks: [['/folder/page', true]],
  },
  {
    name: 'a tie goes to Allow also when Allow is written first',
    robots: lines('User-agent: *', 'Allow: /folder', 'Disallow: /folder'),
    checks: [['/folder/page', true]],
  },
  {
    name: 'a longer Disallow beats a shorter Allow',
    robots: lines('User-agent: *', 'Allow: /folder', 'Disallow: /folder/private'),
    checks: [['/folder/public', true], ['/folder/private/x', false]],
  },
  {
    name: 'wildcard specificity is the pattern length: /page (5) loses to /*.htm (6)',
    robots: lines('User-agent: *', 'Allow: /page', 'Disallow: /*.htm'),
    checks: [['/page.htm', false], ['/page', true]],
  },
  {
    name: 'Allow /$ opens the root only',
    robots: lines('User-agent: *', 'Allow: /$', 'Disallow: /'),
    checks: [['/', true], ['/page.htm', false]],
  },
  {
    name: 'Disallow / blocks every path',
    robots: lines('User-agent: *', 'Disallow: /'),
    checks: [['/', false], ['/a/b/c', false], ['/x?y=1', false]],
  },
  {
    name: 'Disallow /fish is a prefix, case-sensitive',
    robots: lines('User-agent: *', 'Disallow: /fish'),
    checks: [['/fish', false], ['/fish.html', false], ['/fish/salmon.html', false], ['/fishheads', false], ['/fish.php?id=anything', false], ['/Fish.asp', true], ['/catfish', true], ['/?id=fish', true], ['/desert/fish', true]],
  },
  {
    name: 'a trailing * changes nothing',
    robots: lines('User-agent: *', 'Disallow: /fish*'),
    checks: [['/fish', false], ['/fishheads/yummy.html', false], ['/Fish.asp', true], ['/catfish', true]],
  },
  {
    name: 'a trailing slash matches only inside the folder',
    robots: lines('User-agent: *', 'Disallow: /fish/'),
    checks: [['/fish/', false], ['/fish/?id=anything', false], ['/fish/salmon.htm', false], ['/fish', true], ['/fish.html', true], ['/Fish/Salmon.asp', true]],
  },
  {
    name: '* in the middle: /*.php',
    robots: lines('User-agent: *', 'Disallow: /*.php'),
    checks: [['/filename.php', false], ['/folder/filename.php', false], ['/folder/filename.php?parameters', false], ['/folder/any.php.file.html', false], ['/filename.php/', false], ['/', true], ['/windows.PHP', true]],
  },
  {
    name: '$ anchors the end: /*.php$',
    robots: lines('User-agent: *', 'Disallow: /*.php$'),
    checks: [['/filename.php', false], ['/folder/filename.php', false], ['/filename.php?parameters', true], ['/filename.php/', true], ['/filename.php5', true], ['/windows.PHP', true]],
  },
  {
    name: 'a $ that is not at the end is an ordinary character',
    robots: lines('User-agent: *', 'Disallow: /a$b'),
    checks: [['/a$b', false], ['/a$bc', false], ['/ab', true]],
  },
  {
    name: 'several wildcards find their parts in order',
    robots: lines('User-agent: *', 'Disallow: /a*b*c'),
    checks: [['/abc', false], ['/aXXbYYc', false], ['/acb', true], ['/a/b/c/d', false], ['/ab', true]],
  },
  {
    name: 'a wildcard rule with $ needs the last part at the very end',
    robots: lines('User-agent: *', 'Disallow: /a*b*c$'),
    checks: [['/abc', false], ['/abcd', true], ['/a-b-c', false], ['/a-b-cc', false], ['/abbc', false]],
  },
  {
    name: 'overlapping parts: /*aa$ against /aaa and /a',
    robots: lines('User-agent: *', 'Disallow: /*aa$'),
    checks: [['/aaa', false], ['/aa', false], ['/a', true]],
  },
  {
    name: 'the query string is part of the path matched',
    robots: lines('User-agent: *', 'Disallow: /search?q='),
    checks: [['/search?q=cats', false], ['/search', true], ['/search?page=2', true]],
  },
  {
    name: 'Disallow /*? blocks every URL with a query',
    robots: lines('User-agent: *', 'Disallow: /*?'),
    checks: [['/a?b=1', false], ['/a', true], ['/?', false]],
  },
  {
    name: 'a pattern that does not start with / or * never matches (paths start with /)',
    robots: lines('User-agent: *', 'Disallow: fish'),
    checks: [['/fish', true]],
  },

  // Empty values.
  {
    name: 'an empty Disallow allows everything',
    robots: lines('User-agent: *', 'Disallow:'),
    checks: [['/', true], ['/anything', true]],
  },
  {
    name: 'an empty Disallow does not cancel another Disallow of the same group',
    robots: lines('User-agent: *', 'Disallow:', 'Disallow: /x'),
    checks: [['/x', false], ['/y', true]],
  },
  {
    name: 'an empty Allow says nothing',
    robots: lines('User-agent: *', 'Allow:', 'Disallow: /x'),
    checks: [['/x', false]],
  },

  // /robots.txt itself.
  {
    name: '/robots.txt is always allowed, even under Disallow /',
    robots: lines('User-agent: *', 'Disallow: /'),
    checks: [['/robots.txt', true], ['/robots.txt?x=1', true], ['/robots.txtx', false], ['/a/robots.txt', false]],
  },

  // Percent-encoding (§2.2.2).
  {
    name: 'a non-ASCII rule matches its UTF-8 escapes in the URL (RFC table, row 3)',
    robots: lines('User-agent: *', 'Disallow: /foo/bar/ツ'),
    checks: [['/foo/bar/%E3%83%84', false], ['/foo/bar/ツ', false], ['/foo/bar/x', true]],
  },
  {
    name: 'an escaped non-ASCII rule matches the plain character (RFC table, row 4)',
    robots: lines('User-agent: *', 'Disallow: /foo/bar/%E3%83%84'),
    checks: [['/foo/bar/ツ', false], ['/foo/bar/%E3%83%84', false]],
  },
  {
    name: 'escapes of unreserved characters are decoded on both sides (RFC table, row 5)',
    robots: lines('User-agent: *', 'Disallow: /foo/bar/%62%61%7A'),
    checks: [['/foo/bar/baz', false], ['/foo/bar/%62az', false], ['/foo/bar/bat', true]],
  },
  {
    name: 'hex digits are compared case-normalised',
    robots: lines('User-agent: *', 'Disallow: /a%e3%83%84'),
    checks: [['/a%E3%83%84', false], ['/a%e3%83%84', false]],
  },
  {
    name: 'an escaped reserved character stays escaped: %2F is not /',
    robots: lines('User-agent: *', 'Disallow: /a%2Fb'),
    checks: [['/a%2Fb', false], ['/a%2fb', false], ['/a/b', true]],
  },
  {
    name: 'an escaped * is a literal asterisk, not a wildcard',
    robots: lines('User-agent: *', 'Disallow: /a%2Ab'),
    checks: [['/a%2Ab', false], ['/aXb', true]],
  },
  {
    name: 'a space in a rule is its escape',
    robots: lines('User-agent: *', 'Disallow: /a b'),
    checks: [['/a%20b', false], ['/a b', false], ['/ab', true]],
  },
  {
    name: 'a stray % that starts no escape is an ordinary character',
    robots: lines('User-agent: *', 'Disallow: /100%zz'),
    checks: [['/100%zz', false], ['/100', true]],
  },

  // Groups and agents.
  {
    name: 'our token beats *: a * group that blocks everything does not apply to a group that names us',
    robots: lines('User-agent: *', 'Disallow: /', '', 'User-agent: ancora', 'Disallow: /private'),
    checks: [['/jobs', true], ['/private/x', false]],
  },
  {
    name: 'with no group for us, the * group applies',
    robots: lines('User-agent: otherbot', 'Disallow: /', '', 'User-agent: *', 'Disallow: /x'),
    checks: [['/x', false], ['/y', true]],
  },
  {
    name: 'a file with groups for other agents only allows everything',
    robots: lines('User-agent: googlebot', 'Disallow: /', '', 'User-agent: bingbot', 'Disallow: /'),
    checks: [['/', true], ['/jobs', true]],
  },
  {
    name: 'several groups naming us are merged',
    robots: lines('User-agent: ancora', 'Disallow: /a', '', 'User-agent: other', 'Disallow: /z', '', 'User-agent: ancora', 'Disallow: /b'),
    checks: [['/a', false], ['/b', false], ['/z', true], ['/c', true]],
  },
  {
    name: 'several * groups are merged too',
    robots: lines('User-agent: *', 'Disallow: /a', '', 'User-agent: *', 'Disallow: /b'),
    checks: [['/a', false], ['/b', false], ['/c', true]],
  },
  {
    name: 'a group may list several agents, ours among them',
    robots: lines('User-agent: foo', 'User-agent: ancora', 'User-agent: bar', 'Disallow: /x'),
    checks: [['/x', false], ['/y', true]],
  },
  {
    name: 'the user-agent match is case-insensitive, and so are the keys',
    robots: lines('USER-AGENT: ANCORA', 'DISALLOW: /Secret', 'aLLoW: /Secret/open'),
    checks: [['/Secret', false], ['/secret', true], ['/Secret/open', true]],
  },
  {
    name: 'a name that only contains our token is another agent',
    robots: lines('User-agent: ancora-bot', 'Disallow: /', '', 'User-agent: ancorabot', 'Disallow: /'),
    checks: [['/jobs', true]],
  },
  {
    name: 'a group naming us with no rules does not fall back to *',
    robots: lines('User-agent: *', 'Disallow: /', '', 'User-agent: ancora'),
    checks: [['/jobs', true]],
  },
  {
    name: 'rules before any user-agent line belong to nobody',
    robots: lines('Disallow: /x', 'User-agent: *', 'Disallow: /y'),
    checks: [['/x', true], ['/y', false]],
  },
  {
    name: 'a user-agent line after a rule starts a new group',
    robots: lines('User-agent: other', 'Disallow: /o', 'User-agent: ancora', 'Disallow: /me'),
    checks: [['/o', true], ['/me', false]],
  },
  {
    name: 'a blank line between user-agent lines and their rules does not end the group',
    robots: lines('User-agent: ancora', '', 'Disallow: /x'),
    checks: [['/x', false]],
  },
  {
    name: 'an unknown line between the user-agent lines and the rules does not end the group',
    robots: lines('User-agent: ancora', 'Sitemap: https://example.com/sitemap.xml', 'Host: example.com', 'Disallow: /x'),
    checks: [['/x', false]],
  },
  {
    name: 'two user-agent lines with an unknown line between them are one group',
    robots: lines('User-agent: foo', 'Sitemap: https://example.com/s.xml', 'User-agent: ancora', 'Disallow: /x'),
    checks: [['/x', false]],
  },
  {
    name: 'an empty user-agent line names nobody',
    robots: lines('User-agent:', 'Disallow: /x', '', 'User-agent: *', 'Disallow: /y'),
    checks: [['/x', true], ['/y', false]],
  },

  // Tolerance.
  {
    name: 'a leading BOM is ignored',
    robots: `\uFEFFUser-agent: *\nDisallow: /x\n`,
    checks: [['/x', false], ['/y', true]],
  },
  {
    name: 'CRLF line ends',
    robots: 'User-agent: *\r\nDisallow: /x\r\nAllow: /x/ok\r\n',
    checks: [['/x', false], ['/x/ok', true]],
  },
  {
    name: 'bare CR line ends',
    robots: 'User-agent: *\rDisallow: /x\r',
    checks: [['/x', false]],
  },
  {
    name: 'no final newline',
    robots: 'User-agent: *\nDisallow: /x',
    checks: [['/x', false]],
  },
  {
    name: 'comments, trailing comments, blank lines and indentation',
    robots: lines('# a comment', '', '  User-agent: *   # everyone', '\tDisallow: /x  # no', '#Disallow: /y', 'Disallow: /z#anchor'),
    checks: [['/x', false], ['/y', true], ['/z', false]],
  },
  {
    name: 'junk lines are skipped: no colon, a leading colon, binary noise, an HTML page',
    robots: lines('<html><body>', 'not a rule', ': orphan', '\u0001\u0002', 'User-agent: *', 'Disallow: /x', '</body></html>'),
    checks: [['/x', false], ['/y', true]],
  },
  {
    name: 'spaces around the colon and in the key',
    robots: lines('User-agent : *', 'Dis allow : /x', 'user agent: ancora', 'Disallow : /y'),
    checks: [['/x', true], ['/y', false]],
  },
  {
    name: 'an empty file and a file of comments allow everything',
    robots: lines('', '# nothing here', ''),
    checks: [['/', true], ['/x', true]],
  },
  {
    name: 'the rule value may contain a colon',
    robots: lines('User-agent: *', 'Disallow: /a:b', 'Disallow: /http://x'),
    checks: [['/a:b', false], ['/http://x/y', false], ['/a', true]],
  },

  // The real files seen on 2026-12-21 (research §2.1a).
  {
    name: 'Greenhouse: Disallow /embed/ leaves the job board API open',
    robots: lines('User-agent: *', 'Disallow: /embed/'),
    checks: [['/v1/boards/stripe/jobs', true], ['/v1/boards/stripe/jobs?content=true', true], ['/embed/job_app?for=stripe', false]],
  },
  {
    name: 'Recruitee: Disallow /v/ leaves /api/offers/ open',
    robots: lines('User-Agent: *', 'Disallow: /v/'),
    checks: [['/api/offers/', true], ['/v/anything', false]],
  },
  {
    name: 'Ashby careers host: /api/, /b/ and /meeting/ are closed',
    robots: lines('User-agent: *', 'Disallow: /api/', 'Disallow: /b/', 'Disallow: /meeting/'),
    checks: [['/ramp', true], ['/api/x', false], ['/b/1', false], ['/meeting/1', false]],
  },
  {
    name: 'Lever: Allow / with Crawl-delay 1 and named bots barred',
    robots: lines('User-agent: *', 'Allow: /', 'Crawl-delay: 1', '', 'User-agent: GPTBot', 'Disallow: /'),
    checks: [['/v0/postings/palantir?mode=json', true]],
  },
];

describe('robots.txt matching, one row per behaviour', () => {
  test('the table has at least 50 behaviours', () => {
    expect(rows.flatMap((row) => row.checks).length).toBeGreaterThanOrEqual(50);
    expect(rows.length).toBeGreaterThanOrEqual(50);
  });

  test.each(rows)('$name', ({ robots, token, checks }) => {
    const parsed = parseRobots(robots, token ? { token } : {});
    for (const [path, allowed] of checks) {
      expect(evaluateRobots(parsed, path).allowed, `${path} should be ${allowed ? 'allowed' : 'disallowed'}`).toBe(allowed);
    }
  });
});

describe('which group was used, and crawl-delay', () => {
  test('the matched agent is our token, then *, then nobody', () => {
    expect(parseRobots(lines('User-agent: ancora', 'Disallow: /x')).matchedAgent).toBe('ancora');
    expect(parseRobots(lines('User-agent: *', 'Disallow: /x')).matchedAgent).toBe('*');
    expect(parseRobots(lines('User-agent: other', 'Disallow: /x')).matchedAgent).toBeNull();
    expect(parseRobots('').matchedAgent).toBeNull();
  });

  test.each([
    ['Lever states a one second delay', lines('User-agent: *', 'Allow: /', 'Crawl-delay: 1'), 1],
    ['a fractional delay', lines('User-agent: *', 'Crawl-delay: 0.5'), 0.5],
    ['a delay for another agent is not ours', lines('User-agent: other', 'Crawl-delay: 10', 'Disallow: /q', '', 'User-agent: *', 'Disallow: /x'), null],
    ['our delay beats the * one', lines('User-agent: *', 'Crawl-delay: 10', 'Disallow: /q', '', 'User-agent: ancora', 'Crawl-delay: 2'), 2],
    ['merged groups: the larger delay', lines('User-agent: *', 'Crawl-delay: 3', 'Disallow: /q', '', 'User-agent: *', 'Crawl-delay: 7'), 7],
    ['an unusable value is ignored', lines('User-agent: *', 'Crawl-delay: soon'), null],
    ['a negative value is ignored', lines('User-agent: *', 'Crawl-delay: -4'), null],
    ['an empty value is ignored', lines('User-agent: *', 'Crawl-delay:'), null],
    ['no delay stated', lines('User-agent: *', 'Disallow: /x'), null],
    ['a delay before any user-agent line belongs to nobody', lines('Crawl-delay: 9', 'User-agent: *', 'Disallow: /x'), null],
  ])('%s', (_name, robots, expected) => {
    expect(parseRobots(robots).crawlDelaySeconds).toBe(expected);
  });

  // D7c-4 (backlog 174): a Crawl-delay line ends the user-agent collecting state, so a delay-only
  // group never merges with the next `User-agent` group, in either order.
  test.each([
    ['a delay-only group for another bot, then ours with no delay: ours has none', lines('User-agent: other', 'Crawl-delay: 30', 'User-agent: ancora', 'Disallow: /x'), null],
    ['the same with a blank line between the groups', lines('User-agent: other', 'Crawl-delay: 30', '', 'User-agent: ancora', 'Disallow: /x'), null],
    ['a delay-only group for another bot, then * with no delay: * has none', lines('User-agent: other', 'Crawl-delay: 30', 'User-agent: *', 'Disallow: /x'), null],
    ['a delay-only group for another bot, then ours with 1 s: ours is 1 s, never the foreign 30', lines('User-agent: other', 'Crawl-delay: 30', 'User-agent: ancora', 'Crawl-delay: 1'), 1],
    ['ours with 1 s first, then another bot delay-only: still 1 s', lines('User-agent: ancora', 'Crawl-delay: 1', 'User-agent: other', 'Crawl-delay: 30'), 1],
    ['ours with a delay and no rules, then another bot with a longer one: ours alone', lines('User-agent: ancora', 'Crawl-delay: 2', 'User-agent: other', 'Crawl-delay: 30', 'Disallow: /q'), 2],
    ['a delay-only group for ours, then another bot: the next group is not ours', lines('User-agent: ancora', 'Crawl-delay: 5', 'User-agent: other', 'Disallow: /q'), 5],
    ['a delay-only * group then a named group: the named one wins, with its own (absent) delay', lines('User-agent: *', 'Crawl-delay: 9', 'User-agent: ancora', 'Disallow: /x'), null],
    ['two user-agent lines then a delay: both agents share it', lines('User-agent: other', 'User-agent: ancora', 'Crawl-delay: 4'), 4],
  ])('a Crawl-delay line ends the user-agent run (D7c-4): %s', (_name, robots, expected) => {
    expect(parseRobots(robots).crawlDelaySeconds).toBe(expected);
  });

  test('the groups we use keep their rules after a delay line: Allow and Disallow after Crawl-delay still belong to the group', () => {
    const parsed = parseRobots(lines('User-agent: ancora', 'Crawl-delay: 3', 'Disallow: /x', 'User-agent: other', 'Crawl-delay: 30', 'Disallow: /y'));
    expect(parsed.crawlDelaySeconds).toBe(3);
    expect(evaluateRobots(parsed, '/x').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/y').allowed).toBe(true);
  });

  test('a stated crawl-delay never changes what is allowed', () => {
    const parsed = parseRobots(lines('User-agent: *', 'Crawl-delay: 120', 'Disallow: /x'));
    expect(evaluateRobots(parsed, '/y').allowed).toBe(true);
    expect(evaluateRobots(parsed, '/x').allowed).toBe(false);
  });

  test('ALLOW_ALL is what a host without robots.txt means', () => {
    expect(evaluateRobots(ALLOW_ALL, '/anything')).toEqual({ allowed: true, rule: null });
    expect(ALLOW_ALL.crawlDelaySeconds).toBeNull();
  });

  test('the rule that decided is reported', () => {
    const parsed = parseRobots(lines('User-agent: *', 'Disallow: /a', 'Allow: /a/b'));
    expect(evaluateRobots(parsed, '/a/b/c').rule).toMatchObject({ allow: true, pattern: '/a/b' });
    expect(evaluateRobots(parsed, '/a/x').rule).toMatchObject({ allow: false, pattern: '/a' });
    expect(evaluateRobots(parsed, '/z').rule).toBeNull();
  });
});

describe('the size limit (RFC 9309 §2.5: 500 KiB)', () => {
  const FIVE_HUNDRED_KIB = 500 * 1024;

  test('a 600 KiB file is read up to 500 KiB: a rule before the cut applies, one after it does not', () => {
    const filler = `# ${'x'.repeat(78)}\n`;
    const head = lines('User-agent: *', 'Disallow: /early');
    const padding = filler.repeat(Math.ceil((FIVE_HUNDRED_KIB - head.length + 1_000) / filler.length));
    const robots = `${head}${padding}${lines('Disallow: /late')}${filler.repeat(1_000)}`;
    expect(new TextEncoder().encode(robots).length).toBeGreaterThan(600 * 1024 - 100_000);
    expect(padding.length).toBeGreaterThan(FIVE_HUNDRED_KIB);
    const parsed = parseRobots(robots);
    expect(evaluateRobots(parsed, '/early').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/late').allowed).toBe(true);
  });

  test('a rule cut in half is dropped, never used as a shorter, broader rule', () => {
    const text = lines('User-agent: *', 'Disallow: /abcdef');
    // 14 bytes of the first line, then "Disallow: /abc" cut inside the second.
    const parsed = parseRobots(text, { maxBytes: 28 });
    expect(parsed.rules).toEqual([]);
    expect(evaluateRobots(parsed, '/abcxyz').allowed).toBe(true);
    // The same text uncut has the rule.
    expect(evaluateRobots(parseRobots(text), '/abcdef').allowed).toBe(false);
  });

  test('a line that ends exactly at the limit is kept', () => {
    const text = lines('User-agent: *', 'Disallow: /ab');
    expect(parseRobots(text, { maxBytes: text.length + 5 }).rules).toHaveLength(1);
    expect(parseRobots(text, { maxBytes: text.length - 1 }).rules).toHaveLength(0);
    expect(parseRobots(text, { maxBytes: text.length }).rules).toHaveLength(1);
  });

  test('the limit counts bytes, not characters, and never leaves half a character', () => {
    const text = lines('User-agent: *', 'Disallow: /é', 'Disallow: /ü');
    const bytes = new TextEncoder().encode(text);
    expect(bytes.length).toBe(14 + 14 + 14);
    // 40 bytes end inside the "ü" of the second rule, 26 inside the "é" of the first: each cut drops its own line.
    expect(truncateRobotsText(text, 40)).toBe(lines('User-agent: *', 'Disallow: /é'));
    expect(truncateRobotsText(text, 26)).toBe(lines('User-agent: *'));
    expect(truncateRobotsText('é'.repeat(100), 10)).toBe('');
    expect(truncateRobotsText(text, bytes.length)).toBe(text);
  });

  test('a long text with no line end inside the limit leaves nothing', () => {
    expect(parseRobots(`User-agent: *${'x'.repeat(100)}`, { maxBytes: 50 }).rules).toEqual([]);
  });
});

describe('canonical form', () => {
  test.each([
    ['/a/b', '/a/b'],
    ['/%62', '/b'],
    ['/%7e', '/~'],
    ['/%e3%83%84', '/%E3%83%84'],
    ['/ツ', '/%E3%83%84'],
    ['/😀', '/%F0%9F%98%80'],
    ['/a b', '/a%20b'],
    ['/a%2fb', '/a%2Fb'],
    ['/a?b=c&d=e', '/a?b=c&d=e'],
    ['/100%', '/100%'],
    ['/%zz', '/%zz'],
    ['/a"b', '/a%22b'],
  ])('%s -> %s', (input, expected) => {
    expect(canonicalizeRobotsPath(input)).toBe(expected);
  });
});

describe('matching is linear: no catastrophic backtracking', () => {
  const timed = (work: () => void): number => {
    const start = performance.now();
    work();
    return performance.now() - start;
  };

  test('*a*a*a*a*b against a long path of a only', () => {
    const parsed = parseRobots(lines('User-agent: *', 'Disallow: *a*a*a*a*b'));
    const path = `/${'a'.repeat(200_000)}`;
    let allowed = false;
    expect(timed(() => (allowed = evaluateRobots(parsed, path).allowed))).toBeLessThan(500);
    expect(allowed).toBe(true);
    expect(evaluateRobots(parsed, `${path}b`).allowed).toBe(false);
  });

  test('a long pattern segment that almost matches everywhere', () => {
    const parsed = parseRobots(lines('User-agent: *', `Disallow: /*${'a'.repeat(20_000)}b`));
    const path = `/${'a'.repeat(100_000)}`;
    let allowed = false;
    expect(timed(() => (allowed = evaluateRobots(parsed, path).allowed))).toBeLessThan(500);
    expect(allowed).toBe(true);
    expect(evaluateRobots(parsed, `${path}b`).allowed).toBe(false);
  });

  test('ten thousand stars', () => {
    const parsed = parseRobots(lines('User-agent: *', `Disallow: ${'*'.repeat(10_000)}x$`));
    const path = `/${'y'.repeat(50_000)}`;
    let allowed = false;
    expect(timed(() => (allowed = evaluateRobots(parsed, path).allowed))).toBeLessThan(500);
    expect(allowed).toBe(true);
    expect(evaluateRobots(parsed, `${path}x`).allowed).toBe(false);
  });

  test('a file of ten thousand rules against a normal path', () => {
    const rules = Array.from({ length: 10_000 }, (_, n) => `Disallow: /private-${n}/*/x$`);
    const parsed = parseRobots(lines('User-agent: *', ...rules, 'Allow: /jobs'));
    let allowed = false;
    expect(timed(() => (allowed = evaluateRobots(parsed, '/jobs/12345?utm=a').allowed))).toBeLessThan(500);
    expect(allowed).toBe(true);
    expect(evaluateRobots(parsed, '/private-77/deep/path/x').allowed).toBe(false);
  });

  test('the matcher agrees with a plain regular expression on 400 random small cases', () => {
    let seed = 12345;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const pathChars = ['a', 'b', '/', '?'];
    const patternChars = ['a', 'b', '/', '?', '*'];
    for (let n = 0; n < 400; n += 1) {
      let pattern = '/';
      for (let i = next(6); i > 0; i -= 1) pattern += patternChars[next(patternChars.length)];
      const anchored = next(3) === 0;
      let path = '/';
      for (let i = next(9); i > 0; i -= 1) path += pathChars[next(pathChars.length)];
      const regex = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}${anchored ? '$' : ''}`);
      const parsed = parseRobots(lines('User-agent: *', `Disallow: ${pattern}${anchored ? '$' : ''}`));
      expect(evaluateRobots(parsed, path).allowed, `${pattern}${anchored ? '$' : ''} vs ${path}`).toBe(!regex.test(path));
    }
  });
});

// Backlog 175: the product token of a `User-agent` value is its leading [a-zA-Z_-] run (Google's rule).
describe('the product token of a user-agent value (backlog 175)', () => {
  const MATCHES: readonly (readonly [string, string])[] = [
    ['ancora', 'ancora'],
    ['ANCORA', 'ancora'],
    ['ancora/1.0', 'ancora'],
    ['ancora/1.0 (+https://ancora.so/about)', 'ancora'],
    ['Ancora/2', 'ancora'],
    ['ancora_crawler/1', 'ancora_crawler'],
    // The leading [a-zA-Z_-] run ends at a digit: "ancora2" names ancora (Google's rule, stated by the row).
    ['ancora2/1.0', 'ancora'],
    ['*', '*'],
    ['  *  ', '*'],
  ];
  const NOT_US: readonly string[] = ['ancorabot', 'ancora-bot', 'notancora', 'ancora_bot', 'xancora/1.0', 'ancor'];

  test.each(MATCHES)('%s names %s', (value, expected) => {
    expect(agentOf(value)).toBe(expected);
  });

  test.each(MATCHES.filter(([, agent]) => agent === 'ancora'))('a Disallow under "User-agent: %s" blocks us (it was ignored before)', (value) => {
    const parsed = parseRobots(lines(`User-agent: ${value}`, 'Disallow: /jobs'));
    expect(parsed.matchedAgent).toBe('ancora');
    expect(evaluateRobots(parsed, '/jobs/1').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/other').allowed).toBe(true);
  });

  test.each(NOT_US)('%s is another agent: its rules do not apply to us and the * group does', (value) => {
    const parsed = parseRobots(lines(`User-agent: ${value}`, 'Disallow: /', '', 'User-agent: *', 'Disallow: /x'));
    expect(parsed.matchedAgent).toBe('*');
    expect(evaluateRobots(parsed, '/jobs').allowed).toBe(true);
    expect(evaluateRobots(parsed, '/x').allowed).toBe(false);
  });

  test('a versioned line and a bare one for us are merged into one group', () => {
    const parsed = parseRobots(lines('User-agent: ancora/1.0', 'Disallow: /a', '', 'User-agent: ancora', 'Disallow: /b', 'Crawl-delay: 4'));
    expect(parsed.matchedAgent).toBe('ancora');
    expect(parsed.crawlDelaySeconds).toBe(4);
    expect(evaluateRobots(parsed, '/a').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/b').allowed).toBe(false);
  });

  test('a value with no token (1bot, ?) still opens its own group, so its rules never join the previous one', () => {
    const parsed = parseRobots(lines('User-agent: ancora', 'Disallow: /mine', 'User-agent: 1bot', 'Disallow: /theirs'));
    expect(evaluateRobots(parsed, '/mine').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/theirs').allowed).toBe(true);
    expect(agentOf('1bot')).toBe('1bot');
  });

  // Regression: every value the existing table uses (a plain token, any case) is read exactly as before.
  test.each(['ancora', 'ANCORA', 'Ancora', 'foobot', 'barbot', 'bazbot', 'quxbot', 'otherbot', 'googlebot', 'bingbot', 'other', 'foo', 'bar', '*', 'ancora-bot', 'ancorabot'])(
    'the plain value %s is read as its lower-case self',
    (value) => {
      expect(agentOf(value)).toBe(value.toLowerCase());
    },
  );

  test('a value that is not a plain token and is not us changes nothing for the other agents', () => {
    const parsed = parseRobots(lines('User-agent: foobot/2.1', 'Disallow: /', 'Allow: /ok'), { token: 'foobot' });
    expect(evaluateRobots(parsed, '/x').allowed).toBe(false);
    expect(evaluateRobots(parsed, '/ok').allowed).toBe(true);
  });
});
