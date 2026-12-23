/**
 * Precedence, role-priority and context-policy tables (row D10a decisions 2, 3 and 4). DATA: part of the versioned rule tables.
 */
import type { ExcludeKind, PrecedenceRow, RoleKey } from './types.ts';

/**
 * Include roles from the most specific to the most generic. Among the GENERIC roles the first in this order wins
 * (`uxui` before `product`), at 0.85. The order of the SPECIFIC roles never decides a result: two of them are `uncertain`.
 */
export const ROLE_PRIORITY: readonly RoleKey[] = ['systems', 'service', 'ops', 'research', 'content', 'interaction', 'uxui', 'product'];

/**
 * The SPECIFIC roles (D10a-5): each names a discipline of its own (interaction design included). A title that
 * names a specific role next to a generic one is read as the specific role (`Product Designer, Design Systems`
 * is `systems`, 0.85); two DIFFERENT specific roles in one title (from exact or loose rows) are `uncertain`.
 */
export const SPECIFIC_ROLES: readonly RoleKey[] = ['systems', 'service', 'ops', 'research', 'content', 'interaction'];

/**
 * The GENERIC roles: umbrella names that sit next to a specific one in many real titles. Two generic roles in one
 * title resolve by `ROLE_PRIORITY`. SPECIFIC and GENERIC together are every role of the taxonomy, once each (tested).
 */
export const GENERIC_ROLES: readonly RoleKey[] = ['uxui', 'product'];

/**
 * Context policy (D10a-4): AMBIGUOUS rules whose term still names a role. A department or team that holds one of
 * them counts that role as a second one, so `Design Systems & Research` is NOT one role. The title step ignores
 * this table (an ambiguous title term never names a role). Keys are rule ids, values role keys of the taxonomy.
 */
export const CONTEXT_ROLE_HINTS: Readonly<Record<string, RoleKey>> = {
  'en-a-researcher': 'research',
  'en-a-research': 'research',
  'en-a-usability': 'research',
  'en-a-copywriter': 'content',
  'de-a-forscher': 'research',
  'de-a-texter': 'content',
  'es-a-investigador': 'research',
  'fr-a-chercheur': 'research',
  'nl-a-onderzoeker': 'research',
  'nl-a-tekstschrijver': 'content',
  'pt-a-pesquisador': 'research',
  'it-a-ricercatore': 'research',
  'pl-a-badacz': 'research',
  'sv-a-forskare': 'research',
};

/**
 * What a title that fires an exclude rule AND an include rule becomes (the default is `uncertain`, never `in_scope`).
 * Decision (the research's "engineer is excluded unless paired with design systems"): a design-systems title with
 * an engineering word stays `uncertain` (a design systems ENGINEER is usually a front-end role, sometimes a design
 * one: the model decides, D13), it is NOT promoted to `in_scope`. A recruiter or a product manager is never a
 * design role, whatever else the title says.
 */
export const PRECEDENCE: readonly PrecedenceRow[] = [
  { id: 'p-recruiting', groups: ['recruiting'], roles: 'any', outcome: 'out_of_scope', note: 'a recruiter for design roles is a recruiter' },
  { id: 'p-product-management', groups: ['product-management'], roles: 'any', outcome: 'out_of_scope', note: 'a product manager for design systems is a product manager' },
  { id: 'p-engineering-systems', groups: ['engineering'], roles: ['systems'], outcome: 'uncertain', note: 'design systems paired with engineer: not excluded, not included (research §3 rule 1, decided as uncertain)' },
];

/**
 * What every exclude group names (R4). `design-kind`: ANOTHER kind of design (graphic, brand, motion and art, physical goods
 * such as industrial, interior, fashion, CAD and PCB, the other design crafts, game). `non-design`: a head or a domain that
 * is not design at all. Only the design stems of unlisted languages read this: a stem next to a `non-design` exclude is
 * `uncertain` (the suffix may name a digital domain: `Dizajner proizvoda - Software`), next to a `design-kind` one it stays
 * `out_of_scope`. A new exclude group without an entry here fails when the rule tables load.
 */
export const EXCLUDE_GROUP_KINDS: Readonly<Record<string, ExcludeKind>> = {
  graphic: 'design-kind',
  brand: 'design-kind',
  'motion-art': 'design-kind',
  physical: 'design-kind',
  'other-design': 'design-kind',
  game: 'design-kind',
  engineering: 'non-design',
  sales: 'non-design',
  marketing: 'non-design',
  recruiting: 'non-design',
  'product-management': 'non-design',
  science: 'non-design',
  admin: 'non-design',
  'non-design-role': 'non-design',
  quality: 'non-design',
  analytics: 'non-design',
  people: 'non-design',
  assistant: 'non-design',
  customer: 'non-design',
  education: 'non-design',
  study: 'non-design',
  records: 'non-design',
  'physical-evidence': 'non-design',
};
