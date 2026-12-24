/**
 * The remote-region vocabulary (row D10b), as DATA. A remote marker may carry the allowed region (`Remote - EMEA`, `Remote, Europe`, `Europe (Remote)`,
 * `Anywhere`, `weltweit`) or a group of countries (`DACH`, `Nordics`). The closed key list is `REMOTE_REGIONS` in `types.ts`.
 *
 * Every phrase is a human string; the code reads its folded phrase key (case, accents and punctuation ignored). The local words of the nine
 * languages (EN, ES, DE, FR, NL, PT, IT, PL, SV) are UNVERIFIED until the D11 gold set measures them. The phrases are deliberately EXACT: a wider or a narrower
 * area is never mapped to a region it does not equal (`South America` is not `latin-america`, `MENA` is not `middle-east-africa`, `EEA` is not `eu`), because
 * an eligibility that is too wide is a false claim (principle 1).
 */
import type { RemoteRegion } from '../types.ts';

export const REGION_PHRASES: Readonly<Record<RemoteRegion, readonly string[]>> = {
  worldwide: [
    'worldwide', 'world wide', 'global', 'globally', 'anywhere', 'anywhere in the world', 'around the world', 'whole world', 'work from anywhere',
    'weltweit', 'mondial', 'monde entier', 'dans le monde entier', 'partout dans le monde', 'wereldwijd', 'over de hele wereld',
    'en todo el mundo', 'todo el mundo', 'mundial', 'em todo o mundo', 'no mundo todo', 'in tutto il mondo', 'na calym swiecie', 'na swiecie',
    'hela varlden', 'globalt', 'over hela varlden',
  ],
  europe: ['europe', 'european', 'europa', 'europeen', 'europeo', 'europeu', 'in europe', 'europe wide'],
  eu: ['eu', 'e u', 'european union', 'ue', 'union europeenne', 'europaische union', 'union europea', 'unione europea', 'europese unie', 'unia europejska', 'europeiska unionen', 'uniao europeia', 'eu 27'],
  emea: ['emea', 'europe middle east and africa', 'europe middle east africa', 'europe the middle east and africa'],
  'north-america': ['north america', 'northamerica', 'nordamerika', 'america del norte', 'norteamerica', 'amerique du nord', 'noord amerika', 'ameryka polnocna', 'america del nord', 'america do norte', 'nordamerika'],
  'latin-america': ['latin america', 'latam', 'lat am', 'latin american', 'lateinamerika', 'america latina', 'latinoamerica', 'amerique latine', 'latijns amerika', 'ameryka lacinska', 'latinamerika', 'america latina'],
  americas: ['americas', 'the americas', 'north and south america', 'las americas', 'les ameriques', 'de amerikas', 'north south america'],
  'asia-pacific': ['apac', 'asia pacific', 'asia pac', 'asia and pacific', 'asien pazifik', 'asia pacifico', 'asie pacifique', 'azie pacific', 'azja pacyfik'],
  'middle-east-africa': ['mea', 'middle east and africa', 'middle east africa', 'naher osten und afrika', 'oriente medio y africa', 'moyen orient et afrique', 'midden oosten en afrika', 'medio oriente e africa', 'medio oriente e africa'],
};

/** A group of countries that one word names, as ISO alpha-2 codes (every member is checked against the country table by a test). */
export const MULTI_COUNTRY_PHRASES: Readonly<Record<string, readonly string[]>> = {
  dach: ['DE', 'AT', 'CH'],
  'dach region': ['DE', 'AT', 'CH'],
  'deutschland osterreich schweiz': ['DE', 'AT', 'CH'],
  nordics: ['DK', 'FI', 'IS', 'NO', 'SE'],
  'the nordics': ['DK', 'FI', 'IS', 'NO', 'SE'],
  'nordic countries': ['DK', 'FI', 'IS', 'NO', 'SE'],
  norden: ['DK', 'FI', 'IS', 'NO', 'SE'],
  scandinavia: ['DK', 'NO', 'SE'],
  benelux: ['BE', 'NL', 'LU'],
  'uk and ireland': ['GB', 'IE'],
  'uk ireland': ['GB', 'IE'],
  'uk and i': ['GB', 'IE'],
  'united kingdom and ireland': ['GB', 'IE'],
  baltics: ['EE', 'LV', 'LT'],
  'baltic states': ['EE', 'LV', 'LT'],
  iberia: ['ES', 'PT'],
  anz: ['AU', 'NZ'],
  'us and canada': ['US', 'CA'],
  'us canada': ['US', 'CA'],
  'usa and canada': ['US', 'CA'],
  'united states and canada': ['US', 'CA'],
  'canada and us': ['CA', 'US'],
  'canada and the us': ['CA', 'US'],
  'us and mexico': ['US', 'MX'],
};

/**
 * What a region covers (itself excluded): the CONTAINMENT table D14a reads. `worldwide` covers every other region, `emea` covers `europe`, `eu` and
 * `middle-east-africa`, `europe` covers `eu`, `americas` covers `north-america` and `latin-america`. D14a decides how the `Region` and `Remote from`
 * filters use it (spec §4.1): this package only states what each phrase means and which region contains which.
 */
export const REGION_COVERS: Readonly<Record<RemoteRegion, readonly RemoteRegion[]>> = {
  worldwide: ['europe', 'eu', 'emea', 'north-america', 'latin-america', 'americas', 'asia-pacific', 'middle-east-africa'],
  emea: ['europe', 'eu', 'middle-east-africa'],
  europe: ['eu'],
  americas: ['north-america', 'latin-america'],
  eu: [],
  'north-america': [],
  'latin-america': [],
  'asia-pacific': [],
  'middle-east-africa': [],
};

/** `true` when `outer` is `inner` or covers it (`REGION_COVERS`). */
export function regionCovers(outer: RemoteRegion, inner: RemoteRegion): boolean {
  return outer === inner || REGION_COVERS[outer].includes(inner);
}
