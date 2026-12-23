/**
 * Types of the rules role classifier (row D10a).
 *
 * `RoleKey` is a plain string on purpose: the only list of roles is `ROLES` in `lib/taxonomy.ts`.
 * The rule tables name role keys as strings and a test checks every one of them against `ROLES`
 * (and reports a role with no rule as `uncovered`); nothing here enumerates roles.
 */

/** A role key of `lib/taxonomy.ts` (`ROLES[n].key`). */
export type RoleKey = string;

/** What the rules look at: the stored `postings` columns, never the description (the description is a model input, D13). */
export interface RoleInput {
  readonly titleRaw: string;
  readonly departmentRaw: string | null;
  readonly teamRaw: string | null;
}

export const DECISIONS = ['in_scope', 'out_of_scope', 'uncertain'] as const;
export type RoleDecision = (typeof DECISIONS)[number];

export interface RoleResult {
  readonly decision: RoleDecision;
  /** `in_scope` only: the family of the role, read from `lib/taxonomy.ts` (never typed here). */
  readonly family: string | null;
  /** `in_scope` only. */
  readonly role: RoleKey | null;
  /**
   * `in_scope`: in [0.8, 1]. `uncertain`: below 0.8. `out_of_scope`: how sure the rules are that it is NOT
   * a design role (ordinal, NOT calibrated: there is no gold set before D11a).
   */
  readonly confidence: number;
  /** Ids of the rules that fired (and `engine:` ids for steps the engine took). For the eval and debugging, never user-facing. */
  readonly rules: readonly string[];
}

/** The languages of research §3, plus `xx` for design stems in any other language or script. */
export const LANGUAGES = ['en', 'es', 'de', 'fr', 'nl', 'pt', 'it', 'pl', 'sv', 'xx'] as const;
export type Language = (typeof LANGUAGES)[number];
/** The nine languages research §3 names (`xx` is the catch-all). */
export const NAMED_LANGUAGES = LANGUAGES.filter((language) => language !== 'xx');

export const EXCLUDE = 'exclude';
/** The hyphens of a rule slug: the note of a row is its slug with spaces. */
export const SLUG_HYPHENS = /-/g;
export const AMBIGUOUS = 'ambiguous';

/**
 * What an exclude row names (D10a fix round 2, R4): `design-kind` is ANOTHER kind of design (graphic, interior, fashion,
 * industrial, motion, CAD, PCB, game, brand); `non-design` is a job head or a domain that is not design at all (software, talent,
 * clinical, platform, assistant, ...). A design stem in an unlisted language next to a `non-design` exclude is `uncertain`,
 * next to a `design-kind` one it stays `out_of_scope`.
 */
export type ExcludeKind = 'design-kind' | 'non-design';

/**
 * One rule. `role` is a role key (an include rule: the title names that role), `'exclude'` (clearly
 * not a design role of the taxonomy) or `'ambiguous'` (could be a design job, the rules cannot name the role).
 * `pattern` is a regular-expression source matched, with the `u` flag and word boundaries added by the
 * engine, against the NORMALISED title (`normaliseForMatching`).
 */
export interface RuleRow {
  readonly id: string;
  readonly role: RoleKey | typeof EXCLUDE | typeof AMBIGUOUS;
  readonly language: Language;
  readonly pattern: string;
  readonly note: string;
  /** Include rows only: a looser phrase, confidence 0.85 instead of 0.95. */
  readonly loose?: true;
  /** Exclude rows only: the precedence group the row belongs to (see `PRECEDENCE`). */
  readonly group?: string;
  /**
   * Ambiguous rows only: the role this phrase would name if it were an include row (R3: a plain product-design phrase of a non-English
   * language, `product`). Alone the row is `uncertain`; next to an exclude row it counts like an include (a conflict: `uncertain`, or
   * the precedence table's outcome), so `Produktdesigner - Software` stays `uncertain` and does not fall to `out_of_scope`.
   */
  readonly phrase?: RoleKey;
  /** Exclude rows only: what the group names, from `EXCLUDE_GROUP_KINDS` (never typed per row). */
  readonly kind?: ExcludeKind;
  /** Titles on which this rule must fire (raw titles; the test normalises them like the classifier does). */
  readonly yes: readonly string[];
  /** Titles on which it must NOT fire. Omitted: the test uses `x` glued before the first `yes` (a boundary check). */
  readonly no?: readonly string[];
}

export type PrecedenceOutcome = 'out_of_scope' | 'uncertain';

/**
 * What a title that fires an exclude rule AND an include rule becomes. A row applies when EVERY fired
 * exclude rule belongs to one of its `groups` and every fired role is in `roles` (or `roles` is `'any'`).
 * First applicable row wins; with none the result is `uncertain` (the default, never `in_scope`).
 */
export interface PrecedenceRow {
  readonly id: string;
  readonly groups: readonly string[];
  readonly roles: readonly RoleKey[] | 'any';
  readonly outcome: PrecedenceOutcome;
  readonly note: string;
}
