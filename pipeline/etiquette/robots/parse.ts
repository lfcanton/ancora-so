/**
 * The robots.txt parser and matcher (RFC 9309), PURE: text in, rules out, no clock, no network.
 *
 * What it implements, and where this file reads the RFC a particular way (each is tested):
 *
 * - Lines: `\r\n`, `\n` and `\r` end a line; a leading BOM, a missing final newline, comments
 *   (`#` to the end of the line), blank lines and lines that are not `key: value` are tolerated.
 *   Keys are case-insensitive. Unknown keys (`sitemap:`, `host:`, anything) are ignored and do
 *   not end a group.
 * - Groups (§2.2.1): one or more consecutive `user-agent` lines open a group, the `allow` and
 *   `disallow` lines after them are its rules. A `user-agent` line after a rule opens a new
 *   group. Rules before any `user-agent` line belong to no group and are ignored.
 * - The agent a `user-agent` line names (backlog 175, like Google's parser): the leading run of
 *   `[a-zA-Z_-]` of its value, so `User-agent: ancora/1.0` (pasted from a log) and
 *   `User-agent: ancora/1.0 (+https://ancora.so/about)` both name `ancora`, while `ancorabot`,
 *   `ancora-bot` and `notancora` name something else and `*` stays `*`. A value with no such run
 *   (`1bot`) still opens its group, under its own text, so its rules never join the previous group.
 * - Which group applies (§2.2.1): the groups that name our product token (case-insensitive) are
 *   MERGED and used alone; only when none names it, the groups for `*` are merged and used;
 *   when neither exists nothing is disallowed. A group that names us and has no rules allows
 *   everything: it does NOT fall back to `*`.
 * - Matching (§2.2.2, §2.2.3): a rule is a path PREFIX; `*` is any run of characters, a trailing
 *   `$` anchors the end. The path matched is the URL's path plus its query. The LONGEST matching
 *   rule wins (its length is that of the pattern text, wildcards and `$` included, like the
 *   RFC's "octet length of the path"), and `allow` wins a tie. An empty `disallow` allows all.
 *   `/robots.txt` itself is always allowed.
 * - Percent-encoding (§2.2.2): rule and path are brought to ONE form before comparing. An escape
 *   of an unreserved ASCII character (`%62` for `b`) is decoded; every other escape keeps its
 *   escape with upper-case hex (`%e3` is `%E3`); a character outside ASCII becomes its UTF-8
 *   escapes (so `ツ` and `%E3%83%84` are equal); a reserved character (`/`, `?`, `:`, `&`...)
 *   is compared as written, and an ESCAPED reserved character (`%2F`) stays escaped, so it never
 *   equals the plain one. (The RFC's table also shows a plain `://` inside a query written in a
 *   rule matching `%3A%2F%2F` in the URL; that is not implemented: no rule can tell the two
 *   apart without breaking `/`, and no mainstream parser does it. Listed in the D3b report.)
 * - Size (§2.5): at most `maxBytes` (500 KiB) are read. When the text is longer, the last,
 *   possibly cut, line is dropped too: half a rule is never used.
 * - `crawl-delay` is not part of the RFC. It is parsed and exposed (`crawlDelaySeconds`: the
 *   delay of the groups we USE, the groups naming our token, else `*`, and the largest when
 *   several); the gate surfaces it and `guardedFetch` honours it (row D7c). A `crawl-delay` line
 *   ends the `user-agent` collecting state exactly like `allow` and `disallow` (backlog 174), so
 *   `User-agent: other` / `Crawl-delay: 30` / `User-agent: ancora` are two groups, never one.
 *
 * Matching never uses a regular expression: each rule is split once into literal segments at its
 * `*`, and the segments are found left to right with a linear-time search (KMP), so a hostile
 * pattern such as `*a*a*a*a*b` costs O(path + pattern), never an exponential backtrack.
 */
import { DEFAULT_ETIQUETTE, ROBOTS_PRODUCT_TOKEN } from '../policy.ts';

export interface RobotsRule {
  readonly allow: boolean;
  /** The canonical pattern text (`*` and the final `$` included). */
  readonly pattern: string;
  /** Specificity: the length of `pattern`. */
  readonly length: number;
  /** The pattern cut at its `*` (a pattern with no `*` has one segment). */
  readonly segments: readonly Segment[];
  /** The pattern ended with `$`. */
  readonly anchored: boolean;
}

interface Segment {
  readonly text: string;
  /** KMP failure table of `text`. */
  readonly fail: Int32Array;
}

export interface ParsedRobots {
  /** The agent whose groups were used: our token, `*`, or null when no group applies. */
  readonly matchedAgent: string | null;
  readonly rules: readonly RobotsRule[];
  /** `crawl-delay` of the groups used, in seconds; null when none states one. Honoured by `guardedFetch`, not here. */
  readonly crawlDelaySeconds: number | null;
}

export interface ParseOptions {
  /** The product token to look for (default `ancora`). Tests use others for the RFC's own examples. */
  readonly token?: string;
  /** Bytes to read (default `DEFAULT_ETIQUETTE.maxRobotsBytes`). */
  readonly maxBytes?: number;
}

export interface RobotsEvaluation {
  readonly allowed: boolean;
  /** The rule that decided, null when no rule matched (or for `/robots.txt`). */
  readonly rule: RobotsRule | null;
}

const NO_RULES: ParsedRobots = Object.freeze({ matchedAgent: null, rules: Object.freeze([]) as readonly RobotsRule[], crawlDelaySeconds: null });

/** A parsed file with no rules at all: what a host without robots.txt (a 4xx) means. */
export const ALLOW_ALL: ParsedRobots = NO_RULES;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/** `text` up to and including its last line end; a final line with no end (possibly cut) is dropped. No line end at all: ''. */
export function dropPartialLine(text: string): string {
  const lineEnd = Math.max(text.lastIndexOf('\n'), text.lastIndexOf('\r'));
  return lineEnd < 0 ? '' : text.slice(0, lineEnd + 1);
}

/**
 * The first `maxBytes` bytes of `text` as text, without a cut character or a cut line: when the
 * text is longer than `maxBytes`, everything after its last line end inside the limit is dropped.
 */
export function truncateRobotsText(text: string, maxBytes: number = DEFAULT_ETIQUETTE.maxRobotsBytes): string {
  // A UTF-16 unit is at most 3 UTF-8 bytes: short texts need no encoding.
  if (text.length * 3 <= maxBytes) return text;
  const bytes = encoder.encode(text);
  if (bytes.length <= maxBytes) return text;
  const cut = decoder.decode(bytes.subarray(0, maxBytes));
  return dropPartialLine(cut);
}

/** The product token of a `user-agent` value: its leading `[a-zA-Z_-]` run (Google's rule); `*` stays `*`. */
const PRODUCT_TOKEN = /^[a-zA-Z_-]+/;

/** The agent name a `user-agent` line stands for, lower-case (see the header). Exported for its table test. */
export function agentOf(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '*') return '*';
  return (PRODUCT_TOKEN.exec(trimmed)?.[0] ?? trimmed).toLowerCase();
}

const HEX = /^[0-9A-Fa-f]{2}$/;
const UNRESERVED = /^[A-Za-z0-9\-._~]$/;
/** ASCII characters kept as written: the reserved set of RFC 3986 (and `%`, handled apart). */
const RESERVED = new Set([...":/?#[]@!$&'()*+,;="]);

const hex2 = (byte: number) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;

/** The one form a rule and a path are compared in (see the header). */
export function canonicalizeRobotsPath(input: string): string {
  let out = '';
  for (let index = 0; index < input.length; ) {
    const char = input[index];
    if (char === '%' && HEX.test(input.slice(index + 1, index + 3))) {
      const byte = Number.parseInt(input.slice(index + 1, index + 3), 16);
      const decoded = String.fromCharCode(byte);
      out += byte < 0x80 && UNRESERVED.test(decoded) ? decoded : hex2(byte);
      index += 3;
      continue;
    }
    const code = input.codePointAt(index) as number;
    const width = code > 0xffff ? 2 : 1;
    if (code < 0x80) {
      out += char === '%' || UNRESERVED.test(char) || RESERVED.has(char) ? char : hex2(code);
    } else {
      for (const byte of encoder.encode(String.fromCodePoint(code))) out += hex2(byte);
    }
    index += width;
  }
  return out;
}

function failureTable(text: string): Int32Array {
  const fail = new Int32Array(text.length);
  for (let i = 1, k = 0; i < text.length; i += 1) {
    while (k > 0 && text.charCodeAt(i) !== text.charCodeAt(k)) k = fail[k - 1];
    if (text.charCodeAt(i) === text.charCodeAt(k)) k += 1;
    fail[i] = k;
  }
  return fail;
}

/** Index of the first occurrence of `segment` in `text` at or after `from`, or -1. Linear time. */
function find(text: string, segment: Segment, from: number): number {
  const needle = segment.text;
  if (needle.length === 0) return from <= text.length ? from : -1;
  for (let i = from, k = 0; i < text.length; i += 1) {
    while (k > 0 && text.charCodeAt(i) !== needle.charCodeAt(k)) k = segment.fail[k - 1];
    if (text.charCodeAt(i) === needle.charCodeAt(k)) k += 1;
    if (k === needle.length) return i - needle.length + 1;
  }
  return -1;
}

function makeRule(allow: boolean, rawPattern: string): RobotsRule | null {
  let pattern = canonicalizeRobotsPath(rawPattern);
  // An empty `disallow` allows all and an empty `allow` says nothing: neither is a rule.
  if (pattern === '') return null;
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const segments = body.split('*').map((text) => ({ text, fail: failureTable(text) }));
  pattern = anchored ? `${body}$` : body;
  return { allow, pattern, length: pattern.length, segments, anchored };
}

function ruleMatches(rule: RobotsRule, path: string): boolean {
  const { segments } = rule;
  const lastIndex = segments.length - 1;
  const head = segments[0].text;
  if (lastIndex === 0) return rule.anchored ? path === head : path.startsWith(head);
  if (!path.startsWith(head)) return false;
  let position = head.length;
  // Each middle segment at its earliest occurrence: taking it as early as possible only helps the rest.
  for (let i = 1; i < lastIndex; i += 1) {
    const at = find(path, segments[i], position);
    if (at < 0) return false;
    position = at + segments[i].text.length;
  }
  const tail = segments[lastIndex];
  if (!rule.anchored) return find(path, tail, position) >= 0;
  return path.length - tail.text.length >= position && path.endsWith(tail.text);
}

interface Group {
  readonly agents: string[];
  readonly rules: RobotsRule[];
  delays: number[];
}

/** Parses `text` for the product token (default `ancora`). Never throws. */
export function parseRobots(text: string, options: ParseOptions = {}): ParsedRobots {
  const token = (options.token ?? ROBOTS_PRODUCT_TOKEN).toLowerCase();
  const source = truncateRobotsText(text, options.maxBytes ?? DEFAULT_ETIQUETTE.maxRobotsBytes);
  const groups: Group[] = [];
  let current: Group | null = null;
  /** True while the last meaningful line was a `user-agent` line: the next one joins the same group. */
  let collecting = false;

  const lines = (source.startsWith('\uFEFF') ? source.slice(1) : source).split(/\r\n|\n|\r/);
  for (const raw of lines) {
    const hash = raw.indexOf('#');
    const line = (hash >= 0 ? raw.slice(0, hash) : raw).trim();
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase().replace(/[\s-]/g, '');
    const value = line.slice(colon + 1).trim();
    if (key === 'useragent') {
      if (value === '') continue;
      if (!collecting || current === null) {
        current = { agents: [], rules: [], delays: [] };
        groups.push(current);
      }
      collecting = true;
      current.agents.push(agentOf(value));
    } else if (key === 'allow' || key === 'disallow') {
      collecting = false;
      if (current === null) continue;
      const rule = makeRule(key === 'allow', value);
      if (rule) current.rules.push(rule);
    } else if (key === 'crawldelay') {
      // Not part of the RFC, but it is a group LINE like `allow` and `disallow`: it ends the
      // `user-agent` collecting state (backlog 174, D7c-4), so a delay-only group never merges with
      // the next `user-agent` group and another bot's delay cannot become ours.
      collecting = false;
      const seconds = Number(value);
      if (current !== null && value !== '' && Number.isFinite(seconds) && seconds >= 0) current.delays.push(seconds);
    }
  }

  const named = groups.filter((group) => group.agents.includes(token));
  const used = named.length > 0 ? named : groups.filter((group) => group.agents.includes('*'));
  if (used.length === 0) return NO_RULES;
  const delays = used.flatMap((group) => group.delays);
  return {
    matchedAgent: named.length > 0 ? token : '*',
    rules: used.flatMap((group) => group.rules),
    crawlDelaySeconds: delays.length > 0 ? Math.max(...delays) : null,
  };
}

/** Is `pathAndQuery` (the URL's path plus its query, as `/a/b?x=1`) allowed by `parsed`? */
export function evaluateRobots(parsed: ParsedRobots, pathAndQuery: string): RobotsEvaluation {
  const path = canonicalizeRobotsPath(pathAndQuery);
  if (path === '/robots.txt' || path.startsWith('/robots.txt?')) return { allowed: true, rule: null };
  let best: RobotsRule | null = null;
  for (const rule of parsed.rules) {
    if (best !== null && (rule.length < best.length || (rule.length === best.length && !rule.allow))) continue;
    if (ruleMatches(rule, path)) best = rule;
  }
  return { allowed: best === null || best.allow, rule: best };
}
