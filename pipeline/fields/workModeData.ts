/**
 * The work-mode vocabulary (row D10b), as DATA. Three sources, in this order of precedence (`workMode.ts`): the structured field of the feed, a
 * work-mode SEGMENT of the title, the location list.
 *
 * STRUCTURED (`STRUCTURED_ROWS`): the real vocabularies of the feeds, matched on the SQUASHED text (lower case, letters only: `OnSite`, `on_site`, `On-site`
 * and `onsite` are one key). Seen in the recorded samples: Lever `hybrid` and `onsite` (`remote` and `unspecified` are in its docs, unverified here), Ashby
 * `Remote`, `Hybrid`, `OnSite`, Recruitee the NAME of the one true flag (`remote`, `hybrid`, `on_site`; two flags true gives null in the adapter, never a pick).
 * Greenhouse and Personio have no field. `unspecified` is an explicit row with no value: no signal. Any other string is no signal too.
 *
 * PHRASES (`MODE_PHRASES`): the words a title segment or a location part may consist of, in the nine languages (EN, ES, DE, FR, NL, PT, IT, PL, SV). A phrase
 * counts only as a WHOLE parenthesised or bracketed group or a whole segment, never as an inner word: `Remote Sensing Engineer` and `Hybrid Cloud Architect` are
 * no signal. The local words are UNVERIFIED until the D11 gold set measures them.
 */
import type { WorkMode } from './types.ts';

export const STRUCTURED_ROWS: readonly (readonly [string, WorkMode | 'none'])[] = [
  ['remote', 'remote'],
  ['hybrid', 'hybrid'],
  ['onsite', 'onsite'],
  ['inoffice', 'onsite'],
  ['unspecified', 'none'],
  ['notspecified', 'none'],
  ['unknown', 'none'],
];

export const MODE_PHRASES: Readonly<Record<WorkMode, readonly string[]>> = {
  remote: [
    // EN
    'remote', 'remotely', 'fully remote', 'full remote', '100% remote', 'remote first', 'remote only', 'remote work', 'work from home', 'working from home', 'wfh',
    'home office', 'homeoffice', 'home based', 'telecommute', 'telecommuting', 'virtual', 'distributed', 'work from anywhere', 'anywhere', 'anywhere in the world',
    // ES
    'remoto', 'remota', 'a distancia', 'teletrabajo', 'trabajo remoto', 'trabajo a distancia', '100% remoto', 'totalmente remoto', 'desde casa', 'trabajo desde casa',
    // DE
    'mobiles arbeiten', 'mobile arbeit', 'ortsunabhängig', 'arbeiten von zuhause', 'von zuhause', 'vollständig remote', 'komplett remote', 'fernarbeit', 'telearbeit',
    // FR
    'à distance', 'télétravail', 'télétravail complet', '100% télétravail', 'travail à distance', 'entièrement à distance',
    // NL
    'thuiswerk', 'thuiswerken', 'op afstand', 'werken op afstand', 'werk op afstand', 'volledig remote', 'remote werken',
    // PL
    'zdalnie', 'zdalna', 'zdalny', 'praca zdalna', 'w pełni zdalnie', 'całkowicie zdalnie',
    // SV
    'distans', 'på distans', 'distansarbete', 'hemarbete', 'arbeta hemifrån', 'helt remote', 'fjärrarbete',
    // IT
    'da remoto', 'lavoro da remoto', 'smart working', 'telelavoro', '100% remoto', 'da casa',
    // PT
    'trabalho remoto', 'teletrabalho', 'totalmente remoto', 'trabalho a distância', 'trabalho em casa',
  ],
  hybrid: [
    'hybrid', 'hybrid work', 'hybrid working', 'hybrid model', 'hybride', 'hybride werken', 'hybrides arbeiten', 'hybrides arbeitsmodell', 'híbrido', 'híbrida',
    'modelo híbrido', 'ibrido', 'modello ibrido', 'hybrydowo', 'hybrydowa', 'praca hybrydowa', 'hybrydowy', 'hybridarbete', 'hybrid arbete', 'trabajo híbrido', 'trabalho híbrido',
    'télétravail hybride', 'lavoro ibrido',
  ],
  onsite: [
    'onsite', 'on site', 'on-site', 'in office', 'in the office', 'office based', 'on location', 'presencial', 'trabajo presencial', 'présentiel', 'sur site', 'sur place',
    'präsenz', 'vor ort', 'präsenzarbeit', 'ter plaatse', 'op locatie', 'stacjonarnie', 'stacjonarna', 'praca stacjonarna', 'stacjonarny', 'på plats', 'in sede', 'in presenza',
    'presenza', 'lavoro in sede', 'trabalho presencial',
  ],
};

/** The remote phrases that also say the role is open to the whole world: `Anywhere` is a remote marker AND the region `worldwide`. */
export const REMOTE_IMPLIES_WORLDWIDE: readonly string[] = ['anywhere', 'work from anywhere', 'anywhere in the world'];

/** Words that may stand around a region or a country next to a work-mode phrase (`Remote in Canada`, `Remote from the EU`, `EU only`). */
export const FILLER_WORDS: readonly string[] = [
  'in', 'from', 'within', 'across', 'based', 'eligible', 'the', 'and', 'or', 'with', 'for', 'to', 'of', 'anywhere in', 'als', 'dans', 'en', 'desde', 'aus', 'in der', 'im',
];

/**
 * QUALIFIER words that close a region or a country without changing it (`US only`, `EU only`, `Nur Deutschland` is the other order and is not read): removed from the END of a part that has
 * more than one word, so the stated country or region is what is left and no fictitious city (`US only`) is made.
 */
export const QUALIFIER_WORDS: readonly string[] = ['only', 'nur', 'solo', 'solamente', 'soltanto', 'uniquement', 'alleen', 'tylko', 'enbart', 'apenas', 'somente'];

/**
 * `Anywhere` and `Worldwide` say "the whole world" ONLY on their own: followed by one of these words and a place they narrow to that place (`Anywhere in Europe` is `europe`, `Remote anywhere in
 * Canada` is `CA`, never also `worldwide`).
 */
export const WORLDWIDE_QUALIFIERS: readonly string[] = ['in', 'within', 'from', 'across', 'throughout', 'inside'];

/** The region-only words that say "the whole world" (`Worldwide`, `Global`): dropped when a qualifier and a place follow (`Worldwide in Europe`). */
export const WORLDWIDE_WORDS: readonly string[] = ['worldwide', 'global', 'globally', 'anywhere'];

/** A location part that is a marker of the place, not a place (`HQ`, `Primary`): removed before the place is read, never a work mode. */
export const HEADQUARTERS_PHRASES: readonly string[] = [
  'hq', 'headquarters', 'head office', 'hq office', 'main office', 'primary', 'primary location', 'main', 'main location', 'hauptsitz', 'siège', 'sede', 'sede central', 'siedziba',
];

/** A headquarters word written at the END of a place part, without brackets (`Berlin HQ`): removed with the word before it kept as the place. */
export const HEADQUARTERS_TRAILING_WORDS: readonly string[] = ['hq', 'headquarters', 'hauptsitz'];

/** A location text that names no place at all (`Multiple Locations`, `N/A`, `TBD`): it parses to nothing. */
export const NON_PLACE_PHRASES: readonly string[] = [
  'multiple locations', 'multiple location', 'multiple', 'various', 'various locations', 'several locations', 'several', 'all locations', 'any location', 'n/a', 'na', 'tbd', 'tba',
  'to be determined', 'flexible', 'other', 'not specified', 'unspecified', 'location tbd', 'multiple cities', 'nationwide', 'ubicaciones múltiples',
  // an AREA that no remote region equals: it names no place and is never mapped to a wider region (that would claim an eligibility the posting does not give)
  'south america', 'mena', 'eea', 'africa', 'asia', 'middle east', 'central europe', 'eastern europe', 'western europe', 'southern europe', 'northern europe', 'central asia',
  'southeast asia', 'south asia', 'east asia', 'oceania', 'caribbean', 'central america', 'cee', 'sub saharan africa', 'north africa', 'gcc', 'asean',
];

/** A time zone is no place and no country: a part that BEGINS with one of these words (`CET +/- 2`, `GMT+1 to GMT+3`, `EST timezone`) is read as nothing in v1 (backlog). Two-letter zones (`ET`, `PT`) are left out: they are state codes. */
export const TIME_ZONE_WORDS: readonly string[] = [
  'cet', 'cest', 'eet', 'eest', 'wet', 'west', 'gmt', 'utc', 'bst', 'est', 'edt', 'cst', 'cdt', 'mst', 'mdt', 'pst', 'pdt', 'ist', 'jst', 'aest', 'aedt', 'awst', 'nzst', 'nzdt', 'msk',
  'pacific time', 'eastern time', 'central time', 'mountain time', 'time zone', 'timezone', 'timezones', 'time zones',
];

/** After a time-zone word these words and numbers still read as the zone (`CET +/- 2`, `GMT+1 to GMT+3`, `EST timezone`); any other word makes it a place (`West Palm Beach`, `West London`). */
export const TIME_ZONE_REST_WORDS: readonly string[] = ['to', 'time', 'zone', 'zones', 'timezone', 'timezones', 'standard', 'plus', 'minus', 'or', 'and', 'only', 'based', 'hours', 'hrs', 'overlap'];
