/**
 * Small tables of the place parser (row D10b), as DATA.
 *
 * `CITY_PREFIXES` and `CITY_SUFFIXES` are tried ONLY when the city text as written finds no candidate in the place index (`Greater London`, `London Area`): the affix is removed and the
 * rest looked up again. `AMBIGUITY_RATIO` is the written rule for a bare city (`Berlin`, `Cambridge`): its country is taken from the index only when ONE country is unambiguous, that is
 * when the city has exactly one candidate country, or the most populous candidate has at least this many times the population of the most populous candidate of ANOTHER country.
 * Otherwise the country is null and so is the city id (no guess).
 */
export const CITY_PREFIXES: readonly string[] = ['greater', 'great', 'metropolitan'];
export const CITY_SUFFIXES: readonly string[] = ['metropolitan area', 'metro area', 'area', 'metro', 'region'];
export const AMBIGUITY_RATIO = 5;
