/**
 * A BambooHR posting (its list item plus its detail) becomes a `RawPosting` (D28b, the Lead's mapping table). The list says WHO and WHAT KIND (name, department, employment type, remote flag, the stamp); the
 * detail says WHAT and WHERE (the description, the place, the day it was posted, the public URL).
 *
 * What the feed does not say stays null; nothing is guessed:
 * - `url` and `applyUrl` are the detail's `jobOpeningShareUrl` WHEN it is the posting's own public URL (rule `share`: `https`, the board's host `{slug}.bamboohr.com`, no port, no credentials, the path exactly
 *   `/careers/{id}`, no query, no fragment), else `https://{slug}.bamboohr.com/careers/{id}` built from the validated slug and the list id (rule `built`). The two are the same text, so a share URL that passes
 *   changes nothing; one that points anywhere else (another host, another tenant, another id, a query) is never followed or stored;
 * - `titleRaw` is the detail's `jobOpeningName` VERBATIM, the list's only when the detail has none;
 * - `locationRaw` is built from the DETAIL's place, city and country: from ONE object of the detail only, never a city of one object with a country of the other (the feed has the place in `location` for one
 *   posting and in `atsLocation` for the other, never seen both filled; a pair mixed across the two could name a place that is nowhere). The first object that has BOTH a city and a country wins (`location.city`
 *   with `location.addressCountry`, then `atsLocation.city` with `atsLocation.country`); failing that, the first object that has one of them, alone. A part equal to the one before it is dropped (`Singapore,
 *   Singapore` is `Singapore`). The STATE (`location.state`, `atsLocation.state`) and the postal code are NOT stored: the place parser reads `City, Country` and `Country` alone (a state next to a country is
 *   context it does not need, and a state invites a wrong reading of a code such as `GA`). `locationsRaw` is `[]`: the feed names one place a posting;
 * - `workplaceRaw` is `remote` ONLY when the LIST's `isRemote` is the boolean `true` (null on both captures; `false` means "not remote", never "on site", and every other value is UNVERIFIED): any other value is
 *   null. `locationType` (`"1"`, `"2"`) is never mapped: its meaning is UNVERIFIED;
 * - `employmentTypeRaw` is the list's `employmentType` when it is a non-blank string (null on the captures), else the vendor's label `employmentStatusLabel` (`Full Time`), the list's then the detail's: two vocabularies,
 *   both verbatim, the more specific first;
 * - `departmentRaw` is the list's `departmentLabel` (the detail's only when the list's is blank); `teamRaw` is null (no such field);
 * - `postedAt` is the detail's `datePosted`, a DAY: a valid `YYYY-MM-DD` (a real calendar day) is that day at 00:00:00 UTC with `day` precision, and only when it is not later than the observation day plus one day
 *   (`../common/postedDate.ts`); a blank, malformed or future one is NO date (`unknown`), never a failure and never a guess;
 * - `salaryRaw` and `salary` are ALWAYS null: `compensation` is null on both captures and its filled shape was never seen (UNVERIFIED), and the description's own text is never parsed for a pay;
 * - `requisitionId` is null (no such field); `descriptionText` is the detail's description as text, cut to the shared 100,000 characters (`''` for a body with nothing in it but markup);
 * - `revision` is the content stamp of the LIST item (`listStamp`, `parse.ts`). Never null;
 * - `listed` is true: a posting whose detail says it is not `Open` is NOT built at all (`isOpen`, principle 1): the adapter counts it as skipped.
 *
 * NOT READ ON PURPOSE: the application form, `compensation`, `minimumExperience`, `jobCategoryId`, `seekPromoted`, `aiProcessingDisclosureEnabled`, the postal code and the states.
 */
import { buildRawPosting } from '../../core/normalize.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { isPlausiblePostedDate } from '../common/postedDate.ts';
import { parseDay } from '../workable/parse.ts';
import type { BambooHrDetail, BambooHrListItem } from './parse.ts';
import { BAMBOOHR_SOURCE, bamboohrHost } from './tenants.ts';

export { isOpen, OPEN_STATUS } from './parse.ts';

/** The URL of a posting built from the validated pieces: the board's own host and the list's id, nothing the detail says. */
export const postingUrl = (slug: string, id: string): string => `https://${bamboohrHost(slug)}/careers/${encodeURIComponent(id)}`;

/** Which rule gave the URL: the detail's share URL (`share`) or the one built from the slug and the id (`built`). */
export type UrlRule = 'share' | 'built';

/** The URL of a posting and the rule that gave it (see the file comment). Total: it never throws and never returns a URL off the board's host. */
export function resolveUrl(slug: string, id: string, shareUrl: string | null): { readonly url: string; readonly rule: UrlRule } {
  const built = postingUrl(slug, id);
  if (shareUrl !== null) {
    try {
      const share = new URL(shareUrl);
      const own = share.protocol === 'https:' && share.hostname === bamboohrHost(slug) && share.port === '' && share.username === '' && share.password === '' && share.search === '' && share.hash === '' && share.pathname === `/careers/${encodeURIComponent(id)}`;
      if (own) return { url: share.href, rule: 'share' };
    } catch {
      // not a URL: the built one
    }
  }
  return { url: built, rule: 'built' };
}

const clean = (value: string | null): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/**
 * The text of the posting's place from ONE object of the detail (see the file comment): city, country, blanks dropped, a part equal to the one before it dropped, joined with ", ". Null when neither object has
 * a city or a country. Nothing is added: no country from a state, no state from a city.
 */
export function placeText(detail: Pick<BambooHrDetail, 'city' | 'addressCountry' | 'atsCity' | 'atsCountry'>): string | null {
  const candidates = [
    { city: clean(detail.city), country: clean(detail.addressCountry) },
    { city: clean(detail.atsCity), country: clean(detail.atsCountry) },
  ];
  const chosen = candidates.find((candidate) => candidate.city !== null && candidate.country !== null) ?? candidates.find((candidate) => candidate.city !== null || candidate.country !== null);
  if (chosen === undefined) return null;
  const parts: string[] = [];
  for (const part of [chosen.city, chosen.country]) {
    if (part === null || parts.at(-1) === part) continue;
    parts.push(part);
  }
  return parts.join(', ');
}

/** The posted day as an instant (a day, 00:00:00 UTC), or null when the text is no real day or is later than the observation day plus one day. */
export function postedDay(datePosted: string | null, observedAt: Date): Date | null {
  if (datePosted === null) return null;
  const day = parseDay(datePosted);
  return day !== null && isPlausiblePostedDate(day, observedAt) ? day : null;
}

/** `observedAt` is the observation instant (`ctx.now()`): a `datePosted` later than its day plus one day is no date. Call it only for an OPEN posting (`isOpen`). */
export function toRawPosting(slug: string, item: BambooHrListItem, detail: BambooHrDetail, observedAt: Date): RawPosting {
  const url = resolveUrl(slug, item.id, detail.shareUrl).url;
  const place = placeText(detail);
  const posted = postedDay(detail.datePosted, observedAt);
  return buildRawPosting({
    source: BAMBOOHR_SOURCE,
    externalId: item.id,
    url,
    applyUrl: url,
    titleRaw: detail.name ?? item.name,
    locationRaw: place,
    locationsRaw: [],
    workplaceRaw: item.isRemote === true ? 'remote' : null,
    employmentTypeRaw: item.employmentType ?? item.employmentStatusLabel ?? detail.employmentStatusLabel,
    salaryRaw: null,
    salary: null,
    departmentRaw: item.departmentLabel ?? detail.departmentLabel,
    teamRaw: null,
    descriptionText: detail.descriptionText,
    postedAt: posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'day' },
    requisitionId: null,
    listed: true,
    revision: item.revision,
  });
}
