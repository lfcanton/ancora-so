/**
 * Rules classifier v1, role family and role (row D10a). PURE: no I/O, no clock, no randomness, no model.
 *
 * Persistence is NOT here (row D10c): an `out_of_scope` result writes NO `classifications` row, an `uncertain`
 * one becomes a `pending` row (never shown, the model's input in D13) and an `in_scope` one a `classified` row.
 *
 * Decisions (AC-Q4, principle 1):
 * - `in_scope`: an explicit title that names ONE role of the taxonomy. 0.95 for an exact phrase, 0.85 for a looser
 *   phrase, for several generic roles, for one specific role next to generic ones, or for a bare `Designer` whose
 *   department or team names exactly one role.
 * - `uncertain`: could be a design job and the rules cannot name the role with confidence.
 * - `out_of_scope`: an exclude rule fired and no include rule did (or a precedence row says so), or nothing fired.
 *
 * A design phrase next to a head of ANOTHER job (a developer, a tester, a recruiter, a teacher, an assistant, a participant) or
 * next to physical-product evidence (`hydraulic`, `CNC`, `valves`) names the subject, not the job: the include-plus-exclude rule
 * gives `uncertain` (D10a-1, D10a-2). The department and team step counts EVERY role a context names (D10a-4).
 *
 * Second fix round (R2 to R4), third (G1 to G4), fourth (H1 to H3), fifth (K1 to K3), sixth (K4 to K6) and seventh (M1 to M4):
 * - G1, H1, H2 the CLOSED GRAMMAR (`engine:grammar`): an `in_scope` result needs a positive structure that unknown words can never satisfy. The title
 *   is split into segments at a comma, colon, `|`, spaced hyphen, en or em dash, bracket and slash with a space, in a form where seniority and
 *   leadership words are NOT stripped (H1: `Chief of Staff`, `Chef de programme`, `Head Chef` are the words they are). The segments up to the one that
 *   holds the design phrase (the HEAD) may hold only design words and the words their place allows (H2): before the phrase PRE words (ranks, employment
 *   types, levels, connectors, modifiers; `staff` and `contract` only directly before the phrase), after it POST words (PRE plus manager, specialist and
 *   `ops`). RANKS and JOB NOUNS are never mixed: `manager`, `program`, `chief`, `officer`, `partner`, ... are in no PRE table, so `Program Manager II,
 *   Design Systems`, `Contract Specialist, Product Design` and `Chief of Staff, Product Design` are held as `uncertain`. Later segments are free text; the
 *   exclude and physical-evidence rows still read them. DOCUMENTED RESIDUAL: a DOMAIN in a TAIL that no exclude or evidence row lists stays
 *   `in_scope` (`Product Designer - Trombones`; a JOB NOUN there is held since K1). Recall cost, accepted: a manager before the phrase
 *   (`Manager, Design Systems`) is hidden.
 * - K1: a TAIL is free text EXCEPT for job nouns (`JOB_NOUN_WORDS`, whole words; `UX Research - Program Manager`, `Product Design - Chief of Staff`, `Product Designer, Buyer`
 *   are held; lead, head, director, manager and specialist words stay only directly next to a design phrase of their own segment). K2: a connector only directly before the phrase
 *   and after a rank, a modifier only directly before the phrase (or before a rank that is), never after the phrase; a head before the delimiter holds ranks only. K3 is in `normalise.ts`.
 * - K4: `<Team> - <Job>` titles. When the head is a bare DISCIPLINE (the first segment holds the phrase and no agent noun and no rank: `Product Design`, `UX Research`, `Design Systems`),
 *   the segment after it is the JOB, and a job is a closed class here: only ranks and employment types, manager, specialist and `ops` words, agent nouns (`AGENT_NOUN_WORDS`), design words,
 *   connectors, numerals, region markers and work-mode words (`Product Design - Copy Editor`, `UX Research - Virtual Assistant`, `Product Design - VP of Merchandising` are held; no noun list can
 *   close a job). FINAL SCOPE, by decision of the Lead: a head that names the job itself (`Product Designer, Growth`, `Director, Product Design - AI & Context`, `Product Design Lead - Payments`)
 *   is followed by a DOMAIN, and a domain is free text: the engine NEVER claims to know every unlisted domain or job in an `<Agent>, <domain>` tail (K1 holds the job nouns it lists, the exclude and
 *   evidence rows hold the physical goods they list, nothing else). K5 is in `serialise.ts` (the digest holds every exported table), K6 in `normalisationData.ts` (feminine and compound job nouns).
 * - M1: a segment made ONLY of region markers, work-mode words and numerals (`(EU)`, `(EMEA)`, `[DACH]`, `- Remote -`) is TRANSPARENT for K4: the job is the next segment with content of its own
 *   (`Mobile UX Research (EU) - Panel Scheduler` checks `Panel Scheduler`, and it is held). M2: a design word of the job segment and of a tail is a word an INCLUDE row covers; a word only an ambiguous
 *   row covers (`copywriter`, a bare `researcher`, `creative`, `research`, a bare `design`) is checked like any other, and the agent nouns that may stand alone in a job segment are the DESIGNER ones
 *   (`JOB_SEGMENT_AGENT_NOUN_WORDS`; a bare writer or researcher noun is not a design role, `UX Research - Copywriter` is held). M3: this file keeps NO table of its own: every set, list and regular
 *   expression the engine reads is an exported constant of `normalisationData.ts` or `normalise.ts`, so the digest holds it by name (`tables.test.ts` fails on a module-local table). M4 is in `normalisationData.ts`.
 * - R3: a plain product-design phrase of a non-English language is AMBIGUOUS (most often a designer of physical goods); it is a role only
 *   next to UX/UI or digital evidence (whole words, never prefixes). The English loanword `product designer` stays an include. The
 *   PHYSICAL-EVIDENCE table is a best-effort word list: `Product Designer - <a physical good that is not in the list>` can still be `in_scope`
 *   until the D11 gold set measures it.
 * - R4, G4: a design stem of an unlisted language next to an exclude that names a NON-DESIGN head or domain is `uncertain` (also when the English
 *   generic `design` or `designer` rows fire next to it); next to an exclude that names another kind of design it stays `out_of_scope`
 *   (`EXCLUDE_GROUP_KINDS`). Other ambiguous rows keep today's precedence.
 *
 * The description is NOT an input: it is a model input (D13), so the rules stay cheap and testable.
 */
import { fieldOfRole } from '../../lib/taxonomy.ts';
import {
  IN_EXACT,
  IN_LOOSE,
  OUT_EXCLUDED,
  OUT_NO_SIGNAL,
  UNCERTAIN_AMBIGUOUS,
  UNCERTAIN_CONFLICT,
  UNCERTAIN_INVALID,
} from './confidence.ts';
import {
  AGENT_NOUNS,
  BARE_DESIGNER_SET,
  GENERIC_DESIGN_ROWS,
  HEAD_CONDITIONAL_SET,
  HEAD_CONNECTOR_SET,
  HEAD_MODIFIER_SET,
  HEAD_POST_ONLY_WORDS,
  HEAD_PRE_PHRASES,
  HEAD_PRE_WORDS,
  HEAD_RANK_ONLY_WORDS,
  HEAD_SPECIALIST_PHRASES,
  JOB_SEGMENT_AGENT_NOUNS,
  JOB_SEGMENT_WORDS,
  LOCATION_MARKER_SET,
  NUMERAL_WORD,
  TAIL_ADJACENT_SET,
  TAIL_DOMAIN_QUALIFIERS,
  TAIL_JOB_WORDS,
  WORD_TOKEN,
} from './normalisationData.ts';
import { hasContent, MAX_MATCH_CHARS, normaliseForMatching, segmentsForMatching, wordsOf, workModeSpans } from './normalise.ts';
import { CONTEXT_ROLE_HINTS, GENERIC_ROLES, PRECEDENCE, ROLE_PRIORITY } from './precedence.ts';
import { RULES } from './rules/index.ts';
import { AMBIGUOUS, EXCLUDE, type RoleInput, type RoleKey, type RoleResult, type RuleRow } from './types.ts';

interface Compiled {
  readonly row: RuleRow;
  readonly re: RegExp;
}

const BOUND_BEFORE = '(?<![\\p{L}\\p{N}])';
const BOUND_AFTER = '(?![\\p{L}\\p{N}])';

/** A rule's regex: the pattern between word boundaries, `u` flag, no state (no `g` flag). */
export function compileRule(row: RuleRow): RegExp {
  return new RegExp(`${BOUND_BEFORE}(?:${row.pattern})${BOUND_AFTER}`, 'u');
}

const COMPILED: readonly Compiled[] = RULES.map((row) => ({ row, re: compileRule(row) }));
/** The design phrases (every include and ambiguous row) as global regexes, to find which words of a segment they cover; `include` marks the rows that name a role (M2). */
const DESIGN_PHRASES: readonly { readonly re: RegExp; readonly include: boolean }[] = COMPILED.filter(({ row }) => row.role !== EXCLUDE).map(({ row, re }) => ({
  re: globalOf(re),
  include: row.role !== AMBIGUOUS,
}));
const INCLUDE_ROWS: readonly Compiled[] = COMPILED.filter(({ row }) => row.role !== EXCLUDE && row.role !== AMBIGUOUS);
/** A rule's compiled regex as a global one (to find every match in a text). A named exported builder: it holds no table of its own. */
export function globalOf(re: RegExp): RegExp {
  return new RegExp(re.source, 'gu');
}
/** The regex of a list of phrase sources, on word boundaries, global. A named exported builder: the lists are exported constants of `normalisationData.ts`. */
export function unit(sources: readonly string[]): RegExp {
  return new RegExp(`${BOUND_BEFORE}(?:${sources.join('|')})${BOUND_AFTER}`, 'gu');
}
const PRE_PHRASES = unit(HEAD_PRE_PHRASES);
const SPECIALIST_PHRASES = unit(HEAD_SPECIALIST_PHRASES);
/** The segment delimiter the grammar joins its segments with (the same form `segmentsForMatching` splits on). */
const JOIN = ' | ';

const result = (decision: RoleResult['decision'], confidence: number, rules: readonly string[], role: RoleKey | null = null, family: string | null = null): RoleResult => ({
  decision,
  family,
  role,
  confidence,
  rules,
});

const uncertain = (confidence: number, rules: readonly string[]): RoleResult => result('uncertain', confidence, rules);
const outOfScope = (confidence: number, rules: readonly string[]): RoleResult => result('out_of_scope', confidence, rules);

function inScope(role: RoleKey, confidence: number, rules: readonly string[]): RoleResult {
  const family = fieldOfRole(role)?.key;
  // A rule table naming a role the taxonomy lacks cannot become a classification: hide it for the model.
  if (!family) return uncertain(UNCERTAIN_INVALID, [...rules, 'engine:unknown-role']);
  return result('in_scope', confidence, rules, role, family);
}

/** Every rule that fires on a NORMALISED text, in table order. */
function fire(normalised: string): Compiled[] {
  return COMPILED.filter((compiled) => compiled.re.test(normalised));
}

/** The ids of the rules that fire on a raw title, in table order (for the tests and the report). Empty for a title over the cap. */
export function matchRules(titleRaw: string): readonly string[] {
  if (titleRaw.length > MAX_MATCH_CHARS) return [];
  return fire(normaliseForMatching(titleRaw)).map((compiled) => compiled.row.id);
}

const confidenceOf = (row: RuleRow): number => (row.loose ? IN_LOOSE : IN_EXACT);

/**
 * G1, H1, H2, K1, K2: the closed grammar. True when the head of the title is made only of design words and of the words its position allows, and no tail
 * segment holds a job noun.
 *
 * The title is read as its segments joined by ` | `, in the form where seniority and leadership words are NOT stripped (H1: `Chief of Staff`, `Chef de
 * programme`, `Head Chef` are the words they are). The HEAD is every segment up to and including the one where the earliest include phrase starts
 * (`Director, Buyer, Product Design` has the head `director | buyer | product design`). Every word of the head is design (a match of an include or
 * ambiguous design row: `Product Designer`, `UX UI Product Designer`, `Interaction Design Lead`), neutral (a work-mode word, a pay percentage, `working student`)
 * or read by its place (H2, K2):
 * - In a head segment that PRECEDES the segment of the phrase (and has no design word of its own): RANKS only (`HEAD_RANK_ONLY_WORDS`), no connector, no modifier (`Head of Growth (Product Design)`,
 *   `Director of AI / UX Research` are held; `Director, Product Design` stays).
 * - BEFORE the first design word of the phrase's own segment, and between design words: a rank, an employment type or a level. A CONNECTOR only directly
 *   before the phrase and only after a rank (`Head of Product Design`, `Leiter UX`); a MODIFIER (`HEAD_MODIFIER_WORDS`) only directly before the phrase or before a rank
 *   that is directly before it, never after a connector (`Senior Mobile Product Designer`, `Lead Growth Product Designer`; `Head of Growth Product Design` is held). The
 *   conditional words `staff` and `contract` count only directly before the phrase (or before a rank that is), a specialist word only fused to its connector
 *   (`Especialista en`) directly before it. `Manager, Design Systems` is held.
 * - AFTER the last design word: a POST word (`HEAD_POST_ONLY_WORDS`: ranks, manager, specialist and `ops`), never a connector or a modifier (`UX Research Growth Manager` is held).
 * K1, the TAIL: every segment after the head is free text EXCEPT for job nouns: a whole word of `TAIL_JOB_WORDS` holds the title (`UX Research - Program Manager`,
 * `Product Design - Chief of Staff`), unless it is part of a design phrase, a product domain (`AI Assistant`, the exemption of the exclude row) or one of `TAIL_ADJACENT_WORDS` (lead, head, director, manager, specialist) directly
 * next to a design phrase of its own segment (`Principal Product Designer, Design Systems Lead`). When no include row matches the joined segments (a phrase the
 * delimiters cut) the whole title is the head.
 */
function grammarAllows(titleRaw: string): boolean {
  const segments = segmentsForMatching(titleRaw);
  if (segments.length === 0) return true;
  const text = segments.join(JOIN);
  let phraseStart = -1;
  for (const { re } of INCLUDE_ROWS) {
    const at = re.exec(text)?.index;
    if (at !== undefined && (phraseStart === -1 || at < phraseStart)) phraseStart = at;
  }
  // `starts[i]`: where segment `i` begins in `text`; `phraseSegment`: the segment where the earliest include phrase starts (the last one when none does).
  const starts: number[] = [];
  let offset = 0;
  for (const segment of segments) {
    starts.push(offset);
    offset += segment.length + JOIN.length;
  }
  let phraseSegment = segments.length - 1;
  if (phraseStart !== -1) {
    phraseSegment = 0;
    while (phraseSegment + 1 < segments.length && starts[phraseSegment + 1] <= phraseStart) phraseSegment += 1;
  }
  const headEnd = starts[phraseSegment] + segments[phraseSegment].length;
  // 0 = a word to check, 1 = a design word, 2 = a neutral word (never checked, never the phrase), 3 = a neutral rank unit (`vice president`, `new grad`).
  const kind = new Uint8Array(text.length);
  // M2: 1 where an INCLUDE row covers the character. A word that only an ambiguous row covers (`copywriter`, a bare `researcher`, `creative`, `design`, a bare `designer`) is NOT a design word for K4 and the tail check.
  const include = new Uint8Array(text.length);
  const cover = (from: number, to: number, value: number): void => {
    for (let at = from; at < Math.min(to, text.length); at += 1) if (value === 1 || kind[at] === 0) kind[at] = value;
  };
  for (const phrase of DESIGN_PHRASES) {
    for (const match of text.matchAll(phrase.re)) {
      if (match[0].length === 0) continue;
      cover(match.index, match.index + match[0].length, 1);
      if (phrase.include) include.fill(1, match.index, Math.min(match.index + match[0].length, text.length));
    }
  }
  // M2, the head too: a bare agent noun that is no designer (`copywriter`, a bare `researcher`, `texter`, `redactor`) and that no include row covers is NOT a design word: it must be allowed by the position tables like any other word.
  for (const word of text.matchAll(WORD_TOKEN)) {
    if (kind[word.index] === 1 && include[word.index] === 0 && AGENT_NOUNS.has(word[0]) && !JOB_SEGMENT_AGENT_NOUNS.has(word[0])) kind.fill(0, word.index, word.index + word[0].length);
  }
  for (const [from, to] of workModeSpans(text)) cover(from, to, 2);
  for (const match of text.matchAll(PRE_PHRASES)) cover(match.index, match.index + match[0].length, 3);
  const firstDesign = kind.indexOf(1);
  // A specialist word fused to its connector is a PRE unit only directly before the design phrase.
  for (const match of text.matchAll(SPECIALIST_PHRASES)) {
    const after = match.index + match[0].length;
    if (kind[match.index] === 0 && text[after] === ' ' && kind[after + 1] === 1) cover(match.index, after, 2);
  }
  const lastDesign = kind.subarray(0, headEnd).lastIndexOf(1) + 1;
  const words = [...text.matchAll(WORD_TOKEN)].map((word) => ({ text: word[0], from: word.index, to: word.index + word[0].length }));
  const joinedTo = (at: number): boolean => at + 1 < words.length && text.slice(words[at].to, words[at + 1].from) === ' ';
  /** `directly[at]`: the word is directly followed (one segment, one space) by a design word. */
  const directly = words.map((_, at) => joinedTo(at) && kind[words[at + 1].from] === 1);
  /** `directlyInclude[at]`: the word is directly followed by a word of an INCLUDE row (M2: the adjacency exemption of a tail reads no ambiguous word). */
  const directlyInclude = words.map((_, at) => joinedTo(at) && include[words[at + 1].from] === 1);
  const isRank = (at: number): boolean => kind[words[at].from] === 3 || (kind[words[at].from] === 0 && HEAD_RANK_ONLY_WORDS.has(words[at].text));
  // `near[at]`: the word is directly before the phrase, or before a rank, modifier or conditional word that is (one segment, only spaces between).
  const near = new Array<boolean>(words.length).fill(false);
  let segment = 0;
  const segmentOf = new Array<number>(words.length).fill(0);
  /** `hasDesign[i]`: segment `i` holds a design word of its own (`Director of Design, Product Design` has one in its first segment). */
  const hasDesign = new Array<boolean>(segments.length).fill(false);
  words.forEach((word, at) => {
    while (segment + 1 < segments.length && starts[segment + 1] <= word.from) segment += 1;
    segmentOf[at] = segment;
    if (kind[word.from] === 1) hasDesign[segment] = true;
  });
  for (let at = words.length - 1; at >= 0; at -= 1) {
    if (words[at].from >= headEnd) continue;
    const next = words[at + 1];
    near[at] = directly[at] || (joinedTo(at) && kind[next.from] === 0 && near[at + 1] && !HEAD_CONNECTOR_SET.has(next.text) && (HEAD_PRE_WORDS.has(next.text) || HEAD_CONDITIONAL_SET.has(next.text)));
  }
  // K4: `<Team> - <Job>`. A head that is a bare DISCIPLINE (its segment holds the phrase and no agent noun and no rank: `Product Design`, `UX Research`, `Design Systems`) is followed by the JOB, a closed
  // class: the first segment after it that has content of its own may hold ONLY ranks, employment types, manager, specialist and `ops` words, designer agent nouns, design words OF AN INCLUDE ROW (M2),
  // connectors, numerals, region markers and work-mode words. `Product Design - Copy Editor`, `UX Research - Virtual Assistant`, `UX Research - Copywriter` are held: the tail of a team is a job, and no
  // list of nouns can close a job. M1: a segment made ONLY of region markers, work-mode words and numerals (`(EU)`, `(EMEA)`, `- Remote -`, `[DACH]`) is TRANSPARENT: it is skipped when the job
  // segment is chosen (`Mobile UX Research (EU) - Panel Scheduler` checks `Panel Scheduler`), and a leading one is skipped when the head is chosen. A head that has an agent noun or a rank
  // (`Product Designer, Growth`) names the job itself: its tail is a domain, free text (accepted residual).
  if (segments.length > 1) {
    // `regional[i]`: segment `i` is made only of region markers and work-mode words; `transparent[i]` also lets numerals through (`(2027)`). A numeral BEFORE the phrase is a level (a rank), never a region.
    const regional = new Array<boolean>(segments.length).fill(true);
    const transparent = new Array<boolean>(segments.length).fill(true);
    words.forEach((word, at) => {
      const place = kind[word.from] === 2 || LOCATION_MARKER_SET.has(word.text);
      if (!place) regional[segmentOf[at]] = false;
      if (!(place || NUMERAL_WORD.test(word.text))) transparent[segmentOf[at]] = false;
    });
    const leadingTransparent = regional.slice(0, phraseSegment).every(Boolean);
    const bare = words.every((word, at) => {
      if (segmentOf[at] !== phraseSegment) return true;
      if (AGENT_NOUNS.has(word.text)) return false;
      const k = kind[word.from];
      return !(k === 3 || (k === 0 && (HEAD_POST_ONLY_WORDS.has(word.text) || HEAD_CONDITIONAL_SET.has(word.text))));
    });
    const job = leadingTransparent && bare ? transparent.findIndex((flag, index) => index > phraseSegment && !flag) : -1;
    for (let at = 0; job !== -1 && at < words.length; at += 1) {
      if (segmentOf[at] !== job) continue;
      const k = kind[words[at].from];
      // A neutral word, a rank unit and a design word of an include row are read as such; a word only an ambiguous row covers is checked like any other (M2).
      if (k === 2 || k === 3 || (k === 1 && include[words[at].from] === 1)) continue;
      const { text: value } = words[at];
      if (JOB_SEGMENT_WORDS.has(value) || NUMERAL_WORD.test(value) || (HEAD_CONDITIONAL_SET.has(value) && directly[at])) continue;
      return false;
    }
  }
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    // M2: in the tail only an include row makes a design word; a word that an ambiguous row covers (`Information Architect`, `Creative Director`) is checked like any other.
    const ambiguousInTail = kind[word.from] === 1 && word.from >= headEnd && include[word.from] === 0;
    if (kind[word.from] !== 0 && !ambiguousInTail) continue;
    if (word.from >= headEnd) {
      // K1, the tail: a job noun holds the title, unless it is a lead, head, director, manager or specialist word directly next to a design phrase of an include row in its segment.
      if (!TAIL_JOB_WORDS.has(word.text)) continue;
      // `AI Assistant`, `Voice Assistant`: a product domain (the exemption of the exclude row), not a job.
      if (at > 0 && joinedTo(at - 1) && TAIL_DOMAIN_QUALIFIERS[word.text]?.includes(words[at - 1].text)) continue;
      const designBefore = at > 0 && segmentOf[at - 1] === segmentOf[at] && joinedTo(at - 1) && include[words[at - 1].from] === 1;
      const designAfter = directlyInclude[at];
      if (TAIL_ADJACENT_SET.has(word.text) && (designBefore || designAfter)) continue;
      return false;
    }
    const prev = at > 0 && joinedTo(at - 1) ? words[at - 1] : undefined;
    const next = joinedTo(at) ? words[at + 1] : undefined;
    // After the phrase: a POST word. Before it, or between design words: see below.
    if (firstDesign !== -1 && word.from >= lastDesign) {
      if (!HEAD_POST_ONLY_WORDS.has(word.text)) return false;
      continue;
    }
    if (HEAD_RANK_ONLY_WORDS.has(word.text)) continue;
    // A head segment that precedes the phrase's own segment and has no design word holds ranks only (K2).
    if (segmentOf[at] < phraseSegment && !hasDesign[segmentOf[at]]) return false;
    if (HEAD_CONDITIONAL_SET.has(word.text)) {
      if (near[at]) continue;
      return false;
    }
    if (HEAD_CONNECTOR_SET.has(word.text)) {
      // A connector: directly before the phrase, and directly after a rank.
      if (directly[at] && prev !== undefined && isRank(at - 1)) continue;
      return false;
    }
    if (HEAD_MODIFIER_SET.has(word.text)) {
      // A modifier: directly before the phrase or before a rank that is, never after a connector.
      const afterConnector = prev !== undefined && HEAD_CONNECTOR_SET.has(prev.text);
      const beforeRank = next !== undefined && kind[next.from] === 0 && (HEAD_RANK_ONLY_WORDS.has(next.text) || HEAD_CONDITIONAL_SET.has(next.text)) && directly[at + 1];
      if (!afterConnector && (directly[at] || beforeRank)) continue;
      return false;
    }
    return false;
  }
  return true;
}

/**
 * R4, G4: true when the ambiguous rows that fired are the design stems of unlisted languages only (`Dizajner proizvoda`, `Дизайнер интерфейсов`),
 * plus the English generic `design` or `designer` rows, which then need a stem of a real other language (not the Latin `design` stem, which every
 * English word `designer` fires too): `Dizajner - Software Design` is a stem, `Designer Advocate` is an English `designer` and is not.
 */
function isStemOnly(rows: readonly RuleRow[]): boolean {
  if (rows.length === 0) return false;
  if (!rows.every((row) => row.language === 'xx' || GENERIC_DESIGN_ROWS.includes(row.id))) return false;
  const english = rows.some((row) => GENERIC_DESIGN_ROWS.includes(row.id));
  return !english || rows.some((row) => row.language === 'xx' && row.id !== 'xx-a-design-stem');
}

/** A bare designer word once seniority words and punctuation are gone: the only titles a department may raise. */
function isDesignerLike(normalised: string): boolean {
  const words = wordsOf(normalised);
  return words.length === 1 && BARE_DESIGNER_SET.has(words[0]);
}

/**
 * The one role a department or team names, with the rules that name it; null when none, several, a loose one alone,
 * or an exclude rule fires there (D10a-4). EVERY role the context names is counted: the exact include rows, the loose
 * include rows (`ux architect`, `usability research`) and the ambiguous terms that still name a role
 * (`CONTEXT_ROLE_HINTS`: a bare `research`). The raise needs exactly one distinct role in all of them, and that role
 * must come from an exact row: `Design Systems & Research` is two roles, `UX Architect` alone is loose.
 */
function roleOfContext(values: readonly (string | null | undefined)[]): { role: RoleKey; rules: string[] } | null {
  const named = new Set<RoleKey>();
  const exact = new Set<RoleKey>();
  const rules: string[] = [];
  for (const value of values) {
    if (typeof value !== 'string' || value.length > MAX_MATCH_CHARS) continue;
    const normalised = normaliseForMatching(value);
    if (!hasContent(normalised)) continue;
    for (const { row } of fire(normalised)) {
      if (row.role === EXCLUDE) return null;
      const role = row.role === AMBIGUOUS ? CONTEXT_ROLE_HINTS[row.id] : row.role;
      if (role === undefined) continue;
      named.add(role);
      if (row.role !== AMBIGUOUS && !row.loose) exact.add(role);
      rules.push(`dept:${row.id}`);
    }
  }
  if (named.size !== 1 || exact.size !== 1) return null;
  return { role: [...exact][0], rules };
}

function priorityIndex(role: RoleKey): number {
  const index = ROLE_PRIORITY.indexOf(role);
  return index === -1 ? ROLE_PRIORITY.length : index;
}

/** Applies the precedence table to the exclude and include rules that fired; null means the default (`uncertain`). */
function precedenceOf(excludes: readonly Compiled[], roles: readonly RoleKey[]) {
  return (
    PRECEDENCE.find(
      (row) =>
        excludes.every(({ row: exclude }) => exclude.group !== undefined && row.groups.includes(exclude.group)) &&
        (row.roles === 'any' || roles.every((role) => row.roles.includes(role))),
    ) ?? null
  );
}

/**
 * Classifies one posting's role from its title, department and team. Deterministic, never throws.
 * The same input always gives the same output.
 */
export function classifyRole(input: RoleInput): RoleResult {
  const title = typeof input?.titleRaw === 'string' ? input.titleRaw : '';
  if (title.length > MAX_MATCH_CHARS) return uncertain(UNCERTAIN_INVALID, ['engine:title-too-long']);

  const normalised = normaliseForMatching(title);
  if (!hasContent(normalised)) return outOfScope(OUT_NO_SIGNAL, ['engine:empty']);

  const fired = fire(normalised);
  const excludes = fired.filter(({ row }) => row.role === EXCLUDE);
  const includes = fired.filter(({ row }) => row.role !== EXCLUDE && row.role !== AMBIGUOUS);
  const ambiguous = fired.filter(({ row }) => row.role === AMBIGUOUS);
  const ids = (list: readonly Compiled[]) => list.map(({ row }) => row.id);
  const includedRoles = [...new Set(includes.map(({ row }) => row.role))];

  // An ambiguous row that carries a `phrase` (a plain product-design phrase of a non-English language) counts like an include next to an
  // exclude row: a conflict, never `out_of_scope` by an exclude alone (R3). Alone it is only ambiguous.
  const phrases = ambiguous.filter(({ row }) => row.phrase !== undefined);
  if (excludes.length > 0) {
    if (includes.length === 0 && phrases.length === 0) {
      // R4: a design stem of an unlisted language is not defeated by a suffix that names a non-design domain (`Dizajner proizvoda - Software`);
      // only an exclude that names ANOTHER KIND OF DESIGN (graphic, interior, game, ...) keeps it out. Any other ambiguous row (English
      // `designer`, German `Webdesigner`) keeps today's precedence.
      const stemsOnly = isStemOnly(ambiguous.map(({ row }) => row));
      if (stemsOnly && excludes.every(({ row }) => row.kind === 'non-design')) return uncertain(UNCERTAIN_CONFLICT, [...ids(ambiguous), ...ids(excludes), 'engine:stem-non-design']);
      return outOfScope(OUT_EXCLUDED, ids(excludes));
    }
    const conflictRoles = [...new Set([...includedRoles, ...phrases.map(({ row }) => row.phrase as RoleKey)])];
    const precedence = precedenceOf(excludes, conflictRoles);
    const rules = [...ids(excludes), ...ids(includes), ...ids(phrases), `engine:${precedence?.id ?? 'p-default'}`];
    return precedence?.outcome === 'out_of_scope' ? outOfScope(OUT_EXCLUDED, rules) : uncertain(UNCERTAIN_CONFLICT, rules);
  }

  if (includes.length === 0) {
    if (ambiguous.length === 0) return outOfScope(OUT_NO_SIGNAL, []);
    if (isDesignerLike(normalised)) {
      const raised = roleOfContext([input?.departmentRaw, input?.teamRaw]);
      if (raised) return inScope(raised.role, IN_LOOSE, [...ids(ambiguous), ...raised.rules]);
    }
    return uncertain(UNCERTAIN_AMBIGUOUS, ids(ambiguous));
  }

  // G1: the closed grammar. A word the tables do not know in the head (`Buyer (Product Design)`, `Product Design Buyer`) holds an `in_scope` result: the model reads it (D13).
  const grammar = (candidate: RoleResult): RoleResult => (candidate.decision === 'in_scope' && !grammarAllows(title) ? uncertain(UNCERTAIN_CONFLICT, [...candidate.rules, 'engine:grammar']) : candidate);

  const best = (role: RoleKey) => Math.max(...includes.filter(({ row }) => row.role === role).map(({ row }) => confidenceOf(row)));
  if (includedRoles.length === 1) return grammar(inScope(includedRoles[0], best(includedRoles[0]), ids(includes)));

  const generic = new Set<RoleKey>(GENERIC_ROLES);
  const specific = includedRoles.filter((role) => !generic.has(role));
  if (specific.length >= 2) return uncertain(UNCERTAIN_CONFLICT, [...ids(includes), 'engine:roles-conflict']);
  if (specific.length === 1) return grammar(inScope(specific[0], IN_LOOSE, [...ids(includes), 'engine:specific-wins']));
  const winner = [...includedRoles].sort((a, b) => priorityIndex(a) - priorityIndex(b))[0];
  return grammar(inScope(winner, IN_LOOSE, [...ids(includes), 'engine:priority']));
}
