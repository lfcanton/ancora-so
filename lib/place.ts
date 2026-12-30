/**
 * Shared place text for cards, rows, the peek and the job facts page.
 *
 * One rule for every surface: a posting with at least one city shows those
 * cities (as before); a remote-only posting with no city shows
 * "Remote · <where>", where `<where>` is the posting's stated remote
 * countries (ISO country names, at most three then "+N"), else the region /
 * eligibility label of `remote_from` ("Anywhere" reads "Worldwide"), else
 * the exact words "Not stated". A non-remote posting with no city and
 * non-empty `place_countries` shows those ISO country names (at most three
 * then "+N"), with no "Remote ·" prefix (LOC2, J207 O2). Never a bare
 * "Remote" and never a guessed place. Pure, no `next/*`, no clock.
 */
import { REGIONS, regionLabel } from './filters';

export const MAX_PLACE_CITIES = 3;
export const MAX_REMOTE_COUNTRIES = 3;
export const MAX_PLACE_COUNTRIES = 3;
export const REMOTE_NOT_STATED = 'Remote · Not stated';

export interface PlaceInput {
  /** City names in display order. Empty means no city. */
  cities?: readonly string[] | null;
  workMode?: string | null;
  remoteFrom?: string | null;
  /** ISO 3166 alpha-2 remote-eligibility country codes. */
  remoteCountries?: readonly string[] | null;
  /** ISO 3166 alpha-2 country-only place codes (LOC2, J207 O2). */
  placeCountries?: readonly string[] | null;
}

export interface PlaceTextOptions {
  /** Cities shown before "+N" (default 3). */
  maxCities?: number;
  /** City that matched the active filter; it goes first. */
  matchedCity?: string | null;
}

let regionDisplayNames: Intl.DisplayNames | null | undefined;

function countryDisplayNames(): Intl.DisplayNames | null {
  if (regionDisplayNames !== undefined) return regionDisplayNames;
  try {
    regionDisplayNames = new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    regionDisplayNames = null;
  }
  return regionDisplayNames;
}

/** ISO English country name for an alpha-2 code; falls back to the code. */
export function countryDisplayName(code: string): string {
  const clean = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return code;
  const display = countryDisplayNames();
  if (!display) return clean;
  try {
    const name = display.of(clean);
    return !name || name === 'Unknown Region' ? clean : name;
  } catch {
    return clean;
  }
}

/** City names trimmed, non-blank, with the filter-matched city first. */
export function orderPlaceCities(
  cities: readonly string[] | null | undefined,
  matchedCity?: string | null,
): string[] {
  const ordered = (cities ?? [])
    .map((city) => city.trim())
    .filter((city) => city.length > 0);
  if (!matchedCity) return ordered;
  const needle = matchedCity.trim().toLowerCase();
  if (!needle) return ordered;
  const index = ordered.findIndex((city) => city.toLowerCase() === needle);
  if (index > 0) {
    const [match] = ordered.splice(index, 1);
    ordered.unshift(match);
  }
  return ordered;
}

/**
 * The region / eligibility label of `remote_from`. "Anywhere" (and
 * "Worldwide") use the region label "Worldwide"; every other stated value is
 * kept verbatim (a country name is not promoted to a guessed region).
 * Missing and "Not stated" answer null.
 */
export function remoteFromLabel(remoteFrom: string | null | undefined): string | null {
  const trimmed = typeof remoteFrom === 'string' ? remoteFrom.trim() : '';
  if (!trimmed || trimmed.toLowerCase() === 'not stated') return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'anywhere' || lower === 'worldwide') {
    return regionLabel('all');
  }
  const region = REGIONS.find((item) => item.toLowerCase() === lower);
  return region ?? trimmed;
}

function remoteCountriesText(
  remoteCountries: readonly string[] | null | undefined,
): string | null {
  const codes = [
    ...new Set(
      (remoteCountries ?? [])
        .map((code) => code.trim().toUpperCase())
        .filter((code) => /^[A-Z]{2}$/.test(code)),
    ),
  ].sort();
  if (codes.length === 0) return null;
  const names = codes.map((code) => countryDisplayName(code));
  const shown = names.slice(0, MAX_REMOTE_COUNTRIES);
  const extra = names.length - shown.length;
  return `${shown.join(', ')}${extra > 0 ? ` +${extra}` : ''}`;
}

function placeCountriesText(
  placeCountries: readonly string[] | null | undefined,
): string | null {
  const codes: string[] = [];
  for (const raw of placeCountries ?? []) {
    const code = raw.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || codes.includes(code)) continue;
    codes.push(code);
  }
  if (codes.length === 0) return null;
  const names = codes.map((code) => countryDisplayName(code));
  const shown = names.slice(0, MAX_PLACE_COUNTRIES);
  const extra = names.length - shown.length;
  return `${shown.join(', ')}${extra > 0 ? ` +${extra}` : ''}`;
}

/**
 * Place text for one posting. Cities win (a remote role with cities reads as
 * today); otherwise a remote role reads "Remote · <where>", a non-remote role
 * with no city and `place_countries` reads the country names, and any other
 * non-remote role with no city has no place text (null).
 */
export function placeText(
  input: PlaceInput,
  options: PlaceTextOptions = {},
): string | null {
  const maxCities = options.maxCities ?? MAX_PLACE_CITIES;
  const cities = orderPlaceCities(input.cities, options.matchedCity);
  if (cities.length > 0) {
    const shown = cities.slice(0, maxCities);
    const extra = cities.length - shown.length;
    return `${shown.join(', ')}${extra > 0 ? ` +${extra}` : ''}`;
  }
  if (input.workMode === 'remote') {
    const countries = remoteCountriesText(input.remoteCountries);
    if (countries) return `Remote · ${countries}`;
    const region = remoteFromLabel(input.remoteFrom);
    return region ? `Remote · ${region}` : REMOTE_NOT_STATED;
  }
  return placeCountriesText(input.placeCountries);
}
