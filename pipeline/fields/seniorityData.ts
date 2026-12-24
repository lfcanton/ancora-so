/**
 * The seniority vocabulary (row D10b), as DATA. Title words only, read on word boundaries over the folded title (`seniority.ts`): `Senior` inside another word,
 * `Seniority` and `Sr` in `Srinagar` are no match. The words are in the nine languages (EN, ES, DE, FR, NL, PT, IT, PL, SV); a word that several languages share
 * (`junior`, `senior`, `director`, `trainee`) sits in the row of the language that uses it most, and matches in every language. The local words are UNVERIFIED until the
 * D11 gold set measures them.
 *
 * POLICIES, all in the tables below:
 * - An intern, a trainee, an apprentice and a graduate are the ENTRY-LEVEL bucket: `junior` (a policy, reported). The internship forms are the shared table `internshipData.ts`
 *   (the same one `employment.ts` reads, so the two cannot disagree); here stay the entry-level words that are not an internship (`junior`, `graduate`, `apprentice` ...).
 * - `lead` alone is NOT mapped to a level (a Lead is an IC at senior or above, or a team lead, depending on the company). `responsable`, `chef`, `confirmé` and `gerente` are not
 *   mapped either (too many meanings).
 * - `manager` is a people-manager level ONLY on POSITIVE evidence (fix round D10b-4): the head `manager` tied, as a WHOLE segment, to a discipline phrase of the taxonomy
 *   (`disciplines.ts`, derived from `lib/taxonomy.ts`) or to a neutral people-management phrase (`PEOPLE_MANAGER_PHRASES`), in either order (`<phrase> manager`, `manager of <phrase>`,
 *   `manager, <phrase>`). The heads that are never people-managers (`program`, `project`, `product`, `account`, `community`, `delivery`, `operations` ...) are the `exclude` rows and a
 *   discipline phrase never rescues them. Anything else with `manager` gives NO level and no track, and a rank adjective that modifies an UNVERIFIED manager head (`Senior Manager`,
 *   `Senior Manager (London)`) is no level either; it counts only when it modifies a role noun that is not an unverified manager head (`Senior Program Manager` is `senior`).
 * - `staff`, `principal`, `head` and `chief` are RANKS only in head position (the first word of the role phrase, or right after another rank word) and with a ROLE NOUN after them
 *   (`ROLE_NOUNS`, at most two words later), `of` for `head`, `officer` for `chief` (`RANK_ROWS`): `Staff Product Designer` and `Head of Design` are ranks, `Staff Registered Nurse`,
 *   `Head Cook`, `Principal Staff` and `Oficina Principal` are not; `principal` is read as an English rank only.
 * - An INERT phrase consumes its words and gives no level (`Head Start`, `Junior Achievement`, `Director of Photography`, `Senior Living`).
 * - A roman numeral is a level only as the LAST word of the FIRST (job) segment and only after a role noun or a discipline word: `Product Designer II` is `mid`, `III` is `senior`
 *   (`I` and `IV` are not read; `Research Associate - Study II` and `Designer - Project Phoenix II` are nothing).
 * - Two different levels in one title resolve by `SENIORITY_PRECEDENCE`: management beats IC, higher beats lower, `staff` and `principal` beat `senior`, any other
 *   pair of IC levels (`Principal Staff`, `Mid-Senior`, `Junior/Mid`) is a conflict and gives null.
 */
import type { Seniority } from './types.ts';

export type SeniorityLanguage = 'en' | 'es' | 'de' | 'fr' | 'nl' | 'pt' | 'it' | 'pl' | 'sv';

export interface LevelRow {
  readonly id: string;
  readonly level: Seniority;
  readonly language: SeniorityLanguage;
  /** Whole-word phrases (folded when read: `Mid-level` is `mid level`, `estagiário` is `estagiario`). */
  readonly phrases: readonly string[];
}

export const LEVEL_ROWS: readonly LevelRow[] = [
  // ---- junior (the entry-level bucket; the internship forms are `internshipData.ts`)
  { id: 'en-junior', level: 'junior', language: 'en', phrases: ['junior', 'jr', 'jnr', 'entry level', 'new grad', 'new graduate', 'graduate', 'apprentice', 'apprenticeship', 'early career'] },
  { id: 'es-junior', level: 'junior', language: 'es', phrases: ['júnior', 'aprendiz', 'recién graduado', 'recién graduada'] },
  { id: 'de-junior', level: 'junior', language: 'de', phrases: ['berufseinsteiger', 'berufseinsteigerin', 'berufseinstieg', 'absolvent', 'absolventin', 'auszubildende', 'auszubildender', 'azubi', 'ausbildung', 'volontär', 'volontärin', 'volontariat', 'duales studium', 'dualer student'] },
  { id: 'fr-junior', level: 'junior', language: 'fr', phrases: ['débutant', 'débutante', 'apprenti', 'apprentie', 'apprentissage', 'jeune diplômé', 'jeune diplômée'] },
  { id: 'pt-junior', level: 'junior', language: 'pt', phrases: ['jovem aprendiz', 'recém formado', 'recém formada'] },
  { id: 'it-junior', level: 'junior', language: 'it', phrases: ['apprendista', 'neolaureato', 'neolaureata'] },
  { id: 'pl-junior', level: 'junior', language: 'pl', phrases: ['młodszy', 'młodsza'] },
  { id: 'sv-junior', level: 'junior', language: 'sv', phrases: ['nyutexaminerad'] },
  // ---- mid
  { id: 'en-mid', level: 'mid', language: 'en', phrases: ['mid', 'mid level', 'midlevel', 'intermediate'] },
  { id: 'es-mid', level: 'mid', language: 'es', phrases: ['semi senior', 'semisenior', 'semi sénior', 'intermedio', 'intermedia'] },
  { id: 'nl-mid', level: 'mid', language: 'nl', phrases: ['medior'] },
  { id: 'pt-mid', level: 'mid', language: 'pt', phrases: ['pleno', 'plena', 'semi sênior'] },
  // ---- senior
  { id: 'en-senior', level: 'senior', language: 'en', phrases: ['senior', 'sr', 'snr'] },
  { id: 'es-senior', level: 'senior', language: 'es', phrases: ['sénior'] },
  { id: 'pt-senior', level: 'senior', language: 'pt', phrases: ['sênior'] },
  { id: 'pl-senior', level: 'senior', language: 'pl', phrases: ['starszy', 'starsza'] },
  // ---- director and above (the ranks `chief` and the C-titles are `RANK_ROWS`: they need a head position)
  { id: 'en-director', level: 'director_plus', language: 'en', phrases: ['director', 'vp', 'svp', 'evp', 'vice president', 'managing director'] },
  { id: 'es-director', level: 'director_plus', language: 'es', phrases: ['directora', 'vicepresidente', 'vicepresidenta', 'vice presidente'] },
  { id: 'de-director', level: 'director_plus', language: 'de', phrases: ['direktor', 'direktorin', 'vizepräsident', 'vizepräsidentin', 'geschäftsführer', 'geschäftsführerin'] },
  { id: 'fr-director', level: 'director_plus', language: 'fr', phrases: ['directeur', 'directrice', 'vice président', 'vice présidente'] },
  { id: 'nl-director', level: 'director_plus', language: 'nl', phrases: ['directeur'] },
  { id: 'pt-director', level: 'director_plus', language: 'pt', phrases: ['diretor', 'diretora'] },
  { id: 'it-director', level: 'director_plus', language: 'it', phrases: ['direttore', 'direttrice'] },
  { id: 'pl-director', level: 'director_plus', language: 'pl', phrases: ['dyrektor', 'dyrektorka'] },
  { id: 'sv-director', level: 'director_plus', language: 'sv', phrases: ['direktör'] },
];

export type RankNeed = 'role-noun' | 'of-or-role-noun' | 'officer' | 'none';

export interface RankRow {
  readonly id: string;
  readonly level: Seniority;
  readonly words: readonly string[];
  /** What must follow: a role noun within `RANK_GAP` words, `of` or a role noun, the word `officer` within `RANK_OFFICER_GAP` words, or nothing. */
  readonly needs: RankNeed;
  /** Only the English role nouns count after this rank (`principal` means "main" in French, Spanish, Italian and Portuguese). */
  readonly english?: true;
}

/** The ranks that need a HEAD POSITION (first word of the role phrase, or right after another rank word) and, but the C-titles, a role noun after them. */
export const RANK_ROWS: readonly RankRow[] = [
  { id: 'en-staff', level: 'staff', words: ['staff'], needs: 'role-noun' },
  { id: 'en-principal', level: 'principal', words: ['principal'], needs: 'role-noun', english: true },
  { id: 'en-head', level: 'head', words: ['head'], needs: 'of-or-role-noun' },
  { id: 'en-chief', level: 'director_plus', words: ['chief'], needs: 'officer' },
  { id: 'en-c-title', level: 'director_plus', words: ['cdo', 'cxo', 'cpo', 'cto', 'ceo', 'coo', 'cmo', 'cfo', 'cio', 'ciso'], needs: 'none' },
];

/** The words that may stand in front of a rank word and still leave it in head position (`Senior Staff Engineer`, `Associate Head of ...`). */
export const RANK_PRECEDING_WORDS: readonly string[] = [
  'senior', 'sr', 'snr', 'junior', 'jr', 'associate', 'assistant', 'deputy', 'vice', 'lead', 'group', 'global', 'executive', 'interim', 'acting', 'regional', 'principal', 'staff', 'head', 'chief',
];

/** At most this many words between a rank word and its role noun (`Staff Motion Designer`), and between `chief` and `officer`. */
export const RANK_GAP = 2;
export const RANK_OFFICER_GAP = 3;

/** The ROLE NOUNS: a closed neutral list of what a rank word may be a rank OF (English), plus (in `seniority.ts`) every word of the taxonomy disciplines (`disciplines.ts`: `designer` comes from there, so this file names no family). */
export const ROLE_NOUNS: readonly string[] = [
  'engineer', 'researcher', 'scientist', 'developer', 'architect', 'manager', 'writer', 'analyst', 'strategist', 'consultant', 'producer', 'lead', 'specialist', 'product', 'program',
  'programme', 'technical', 'advisor', 'adviser', 'planner', 'editor', 'artist', 'illustrator', 'animator', 'copywriter', 'coordinator', 'engineering', 'data', 'software', 'hardware', 'security',
];

/** The same role nouns in the other languages (UNVERIFIED until D11). `principal` is read as an English rank ONLY, so it does not take these: `Principal Diseñador` is no rank. */
export const ROLE_NOUN_TRANSLATIONS: readonly string[] = [
  'ingeniero', 'ingeniera', 'ingenieur', 'ingenieure', 'entwickler', 'entwicklerin', 'disenador', 'disenadora', 'gestalter', 'gestalterin', 'concepteur', 'conceptrice', 'ontwerper', 'ontwikkelaar',
  'projektant', 'projetista', 'progettista', 'sviluppatore', 'desenvolvedor', 'desarrollador', 'investigador', 'forscher', 'chercheur', 'onderzoeker', 'pesquisador', 'ricercatore', 'badacz', 'forskare',
  'arquitecto', 'architekt', 'architecte', 'arquiteto', 'architetto', 'analista', 'analytiker', 'analyste', 'spezialist', 'especialista', 'specialiste', 'consultor', 'berater', 'rzeczoznawca',
];

export interface InertRow {
  readonly id: string;
  /** A run of words that is read as nothing: no level, and none of its words counts on its own. */
  readonly phrases: readonly string[];
}

/** Phrases that look like a level and are not one (the TRAPS of the brief and the ones the real samples showed). Longer phrases win over the level word they contain. */
export const INERT_ROWS: readonly InertRow[] = [
  { id: 'inert-chief-of-staff', phrases: ['chief of staff'] },
  { id: 'inert-staff-noun', phrases: ['staff accountant', 'staff nurse', 'staff writer', 'staff attorney', 'staff physician', 'staff auditor', 'staff pharmacist', 'staff augmentation', 'staff development', 'staff training', 'staff meeting', 'staff member', 'staff members', 'staff of', 'staff room', 'staff only', 'staff discount', 'support staff', 'office staff', 'front office staff', 'medical staff', 'nursing staff', 'teaching staff', 'security staff', 'admin staff', 'kitchen staff', 'wait staff', 'retail staff', 'non staff'] },
  { id: 'inert-head-noun', phrases: ['head start', 'head office', 'head count', 'head hunter', 'head hunting', 'head of state', 'head to head', 'head up'] },
  { id: 'inert-junior-org', phrases: ['junior achievement', 'junior high', 'junior varsity', 'junior college'] },
  { id: 'inert-senior-noun', phrases: ['senior living', 'senior care', 'senior citizen', 'senior citizens', 'senior center', 'senior centre', 'senior housing', 'senior community', 'senior communities', 'senior discount', 'seniors'] },
  { id: 'inert-principal-noun', phrases: ['principal investigator', 'principal investigators', 'school principal', 'vice principal', 'assistant principal', 'principal of'] },
  { id: 'inert-director-craft', phrases: ['director of photography', 'art director', 'art directors', 'casting director', 'funeral director', 'directeur artistique', 'directrice artistique', 'direttore artistico', 'direttrice artistica', 'director de arte', 'directora de arte', 'diretor de arte', 'diretora de arte', 'assistant director', 'assistant directors'] },
  { id: 'inert-graduate-noun', phrases: ['graduate recruiter', 'graduate recruitment', 'graduate school', 'graduate studies', 'graduate admissions', 'post graduate', 'postgraduate'] },
  { id: 'inert-mid-noun', phrases: ['mid market', 'mid size', 'mid sized', 'mid atlantic', 'mid century', 'mid term', 'mid cap', 'mid funnel', 'mid stage', 'mid range', 'mid point', 'mid week', 'mid day', 'mid west', 'mid east', 'mid america', 'mid tier', 'mid segment', 'mid corporate', 'mid sized business', 'mid senior', 'mid to senior', 'mid senior level'] },
  { id: 'inert-intermediate-noun', phrases: ['intermediate school', 'intermediate care'] },
];

export interface RomanRow {
  readonly id: string;
  readonly numeral: string;
  readonly level: Seniority;
}

/** A roman numeral as the last word of the first (job) segment, after a role noun or a discipline word (`Product Designer II`). `I`, `IV` and the arabic numbers are not read. */
export const ROMAN_ROWS: readonly RomanRow[] = [
  { id: 'roman-ii', numeral: 'ii', level: 'mid' },
  { id: 'roman-iii', numeral: 'iii', level: 'senior' },
];

/** The words that are the head noun `manager` (an inclusive suffix such as `/in` is a separate word and does not matter). */
export const MANAGER_WORDS: readonly string[] = ['manager', 'managerin', 'gestor', 'gestora', 'menedżer', 'menedżerka'];

/** Rank or scope words that may stand between a discipline and `manager`, or before it, without being the discipline (`Senior Manager, Research`). */
export const MANAGER_MODIFIERS: readonly string[] = ['senior', 'sr', 'associate', 'assistant', 'deputy', 'junior', 'jr', 'regional', 'global', 'area', 'district', 'executive', 'interim', 'acting', 'lead', 'principal', 'staff', 'vice'];

/** The exclude rows: a head noun that is NOT a people-manager of a discipline (`Program Manager`, `Account Manager`). Single words. */
export const NON_PEOPLE_MANAGER_HEADS: readonly string[] = [
  'program', 'programme', 'programs', 'programmes', 'project', 'projects', 'product', 'products', 'account', 'accounts', 'community', 'delivery', 'operations', 'operation', 'ops', 'release',
  'engagement', 'customer', 'customers', 'client', 'clients', 'success', 'sales', 'marketing', 'brand', 'content', 'social', 'media', 'growth', 'partnership', 'partnerships', 'partner', 'partners',
  'store', 'stores', 'office', 'hiring', 'recruiting', 'recruitment', 'talent', 'event', 'events', 'campaign', 'campaigns', 'procurement', 'purchasing', 'vendor', 'supply', 'inventory', 'facilities',
  'facility', 'property', 'case', 'relationship', 'territory', 'field', 'business', 'general', 'technical', 'solution', 'solutions', 'support', 'service', 'services', 'data', 'finance',
  'financial', 'risk', 'compliance', 'quality', 'safety', 'security', 'legal', 'regulatory', 'tax', 'payroll', 'hr', 'learning', 'training', 'knowledge', 'localization', 'localisation',
  'documentation', 'infrastructure', 'studio', 'production', 'print', 'category', 'merchandising', 'buyer', 'trade', 'channel', 'lifecycle', 'crm', 'seo', 'pr', 'press', 'communications',
  'communication', 'comms', 'internal', 'external', 'stakeholder', 'it', 'dev', 'devops', 'sprint', 'scrum', 'agile', 'change', 'transformation', 'strategy', 'strategic', 'revenue', 'pricing',
  'intern', 'internship', 'fulfillment', 'logistics', 'warehouse', 'shift', 'floor', 'restaurant', 'hotel', 'retail',
  'producto', 'produto', 'prodotto', 'produit', 'produkt', 'projekt', 'proyecto', 'projeto', 'progetto', 'projet', 'programa', 'programm', 'vertrieb', 'ventas', 'vendas', 'vendite',
];

/** Two-word heads that are not people-managers (the single words above cover the most; these keep a word that is fine alone, like `media`, out of the way). */
export const NON_PEOPLE_MANAGER_PHRASES: readonly string[] = ['customer success', 'key account', 'supply chain', 'human resources', 'information security', 'social media', 'business development', 'quality assurance'];

/**
 * The neutral PEOPLE-MANAGEMENT phrases a `manager` may be tied to besides the taxonomy disciplines (`<phrase> manager`, `manager of <phrase>`, `manager, <phrase>`), with the equivalents in the
 * other languages that are stated with confidence (the rest is unmeasured until D11).
 */
export const PEOPLE_MANAGER_PHRASES: readonly string[] = [
  'engineering', 'software engineering', 'engineers', 'people', 'team', 'teams', 'managers', 'group', 'tech lead',
  'ingenieria', 'equipo', 'equipos', 'personas', 'equipe', 'equipes', 'ingenierie', 'engenharia', 'pessoas', 'ingegneria', 'squadra', 'persone', 'mensen', 'mitarbeiter',
];

/** The words that join `manager` to its discipline: `manager of X`, `manager for X`, `gestor de X`. */
export const MANAGER_CONNECTORS: readonly string[] = ['of', 'for', 'de', 'di', 'da', 'do', 'van', 'voor', 'für', 'fur', 'pour', 'para', 'per', 'av', 'för', 'dla', 'w', 'of the'];

/** Precedence between the levels one title names (see the header). Rows in order: the first that applies decides. */
export const SENIORITY_PRECEDENCE: readonly string[] = [
  'management beats ic',
  'director_plus beats head beats manager',
  'staff and principal beat senior',
  'any other pair of ic levels is a conflict: null',
];

/** The management levels, highest first (`track` is `management` for these, `ic` for the others). */
export const MANAGEMENT_LEVELS: readonly Seniority[] = ['director_plus', 'head', 'manager'];
