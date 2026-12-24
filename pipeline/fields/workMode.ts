/**
 * Work mode (row D10b): `onsite`, `hybrid` or `remote`, or nothing. Pure, total, and INDEPENDENT of the place index (clustering reads it: `workModeOf` in
 * `pipeline/clustering/recompute.ts`).
 *
 * PRECEDENCE, a table, first step with a signal wins:
 *   1. STRUCTURED: `workplaceRaw` through the closed table of the real vocabularies (`workModeData.ts` `STRUCTURED_ROWS`), confidence 0.95. `unspecified` and any
 *      unknown string are no signal.
 *   2. TITLE: a work-mode SEGMENT of the title, confidence 0.9. A segment is a whole parenthesised or bracketed group, or the LAST text segment after ` - `, ` – `, ` — `,
 *      `,` or `|`, and it must consist of work-mode words, fillers and at most a region or a country (`(Remote)`, `- Hybrid`, `(Remote - UK)`, `(m/w/d) – Hybrid` once the
 *      gender marker is gone). NEVER an inner word: `Remote Sensing Engineer`, `Remote Support Specialist` and `Hybrid Cloud Architect` are no signal.
 *   3. LOCATION LIST: `remote` or `hybrid` only when EVERY sub-location of the list is a marker of that one mode (`Remote`, `Remote (US)`, `Remote - EMEA`, `Anywhere`,
 *      `Home Office`, `London (Hybrid)`), confidence 0.85. A list that mixes places and remote markers gives no signal. `onsite` is never read here.
 * A structured value always wins; text that contradicts it is ignored and recorded as a `conflict.*` rule. Two different signals in one step conflict to null and the
 * cascade STOPS there (an ambiguous title is not a reason to trust the location). `onsite` is never inferred from the absence of a remote marker, nor from a city.
 */
import { CONFIDENCE_LOCATION, CONFIDENCE_STRUCTURED, CONFIDENCE_TITLE } from './confidence.ts';
import { readable, splitSegments, stripGenderMarkers } from './normalise.ts';
import { scanPart, scanSub, splitSubLocations } from './location/markers.ts';
import { STRUCTURED_ROWS } from './workModeData.ts';
import type { Fact, FieldInput, RemoteRegion, WorkMode } from './types.ts';

const STRUCTURED = new Map<string, WorkMode | 'none'>(STRUCTURED_ROWS);

/** The squashed key of a structured value: lower case, letters only (`OnSite`, `on_site` and `On-site` are `onsite`). */
function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z]+/gu, '');
}

/** What the title says about the work mode, with the region or the countries it names. */
export interface TitleSignal {
  readonly mode: WorkMode;
  readonly regions: readonly RemoteRegion[];
  readonly countries: readonly string[];
}

/** One candidate segment read as a whole: its mode (or a conflict) and what it names. `null` when it is not a work-mode segment. */
function readCandidate(text: string): { mode: WorkMode | 'conflict'; regions: RemoteRegion[]; countries: string[] } | null {
  const modes: WorkMode[] = [];
  const regions: RemoteRegion[] = [];
  const countries: string[] = [];
  const parts = splitSegments(text);
  if (parts.length === 0) return null;
  for (const part of parts) {
    const scan = scanPart(part.text);
    if (!scan.pure) return null;
    for (const mode of scan.modes) if (!modes.includes(mode)) modes.push(mode);
    for (const region of scan.regions) if (!regions.includes(region)) regions.push(region);
    for (const country of scan.countries) if (!countries.includes(country)) countries.push(country);
  }
  if (modes.length === 0) return null;
  return { mode: modes.length === 1 ? modes[0] : 'conflict', regions, countries };
}

/**
 * The title step: the signal, `'conflict'` when two tail segments or two words of one disagree, or `null`. EVERY tail segment is read (all groups, and every text segment after the
 * first one, which is the job itself), so `Designer - Remote / On-site` and `Designer - Hybrid / Remote` are conflicts, not the mode of their last half. A mode written twice
 * (`Remote/Homeoffice`) is one mode: the classes are the phrase tables of `workModeData.ts`.
 */
export function titleSignal(titleRaw: unknown): TitleSignal | 'conflict' | null {
  if (!readable(titleRaw)) return null;
  const segments = splitSegments(stripGenderMarkers(titleRaw));
  if (segments.length < 2) return null;
  const job = segments.findIndex((segment) => !segment.group);
  const modes: WorkMode[] = [];
  const regions: RemoteRegion[] = [];
  const countries: string[] = [];
  segments.forEach((segment, position) => {
    if (position === job) return;
    const read = readCandidate(segment.text);
    if (read === null) return;
    if (read.mode === 'conflict') {
      modes.push('remote', 'hybrid');
      return;
    }
    if (!modes.includes(read.mode)) modes.push(read.mode);
    for (const region of read.regions) if (!regions.includes(region)) regions.push(region);
    for (const country of read.countries) if (!countries.includes(country)) countries.push(country);
  });
  if (modes.length === 0) return null;
  if (new Set(modes).size > 1) return 'conflict';
  return { mode: modes[0], regions, countries };
}

/** The location step: the one mode every sub-location is a marker of, `'conflict'` when remote and hybrid both appear, `'mixed'` when only some entries are markers, or `null` (no list). */
export function locationSignal(entries: readonly unknown[]): 'remote' | 'hybrid' | 'conflict' | 'mixed' | null {
  let seen = 0;
  let remote = 0;
  let hybrid = 0;
  for (const entry of entries) {
    if (!readable(entry)) {
      if (typeof entry === 'string' && entry.trim() === '') continue;
      seen += 1;
      continue;
    }
    const subs = splitSubLocations(entry);
    for (const sub of subs) {
      seen += 1;
      const scan = scanSub(sub);
      if (scan.conflict) return 'conflict';
      if (scan.mode === 'remote') remote += 1;
      else if (scan.mode === 'hybrid') hybrid += 1;
    }
  }
  if (seen === 0) return null;
  if (remote > 0 && hybrid > 0) return 'conflict';
  if (remote === seen) return 'remote';
  if (hybrid === seen) return 'hybrid';
  if (remote + hybrid > 0) return 'mixed';
  return null;
}

/** The location entries the work mode and the locations read: the list when it has entries, else the single `locationRaw`. */
export function locationEntries(locationRaw: unknown, locationsRaw: unknown): readonly unknown[] {
  if (Array.isArray(locationsRaw) && locationsRaw.length > 0) return locationsRaw;
  return typeof locationRaw === 'string' && locationRaw.trim() !== '' ? [locationRaw] : [];
}

/** The work mode with its evidence: what the title named (for the remote regions) and the rule ids that fired. */
export interface WorkModeDetail {
  readonly fact: Fact<WorkMode> | null;
  readonly title: TitleSignal | null;
  readonly rules: readonly string[];
}

type WorkModeInput = Pick<FieldInput, 'titleRaw' | 'locationRaw' | 'locationsRaw' | 'workplaceRaw'>;

export function workModeDetail(input: WorkModeInput): WorkModeDetail {
  const rules: string[] = [];
  const fact = (value: WorkMode, confidence: number, source: Fact<WorkMode>['source']): Fact<WorkMode> => ({ value, confidence, source });

  let structured: WorkMode | null = null;
  if (readable(input.workplaceRaw)) {
    const looked = STRUCTURED.get(squash(input.workplaceRaw));
    if (looked === undefined) rules.push('workmode.structured.unknown');
    else if (looked === 'none') rules.push('workmode.structured.none');
    else {
      structured = looked;
      rules.push('workmode.structured');
    }
  }
  const title = titleSignal(input.titleRaw);
  const location = locationSignal(locationEntries(input.locationRaw, input.locationsRaw));
  const titleRead: TitleSignal | null = title === 'conflict' || title === null ? null : title;

  if (location === 'conflict') rules.push('conflict.location');
  // What a title says about the REGION counts only when that title segment is the one that PRODUCED the accepted mode (source `title`): a title that lost to the structured field, or
  // that disagrees with it, contributes nothing (fix round D10b-2d).

  if (structured !== null) {
    if (title === 'conflict') rules.push('conflict.title');
    else if (titleRead !== null && titleRead.mode !== structured) rules.push('conflict.title');
    if ((location === 'remote' || location === 'hybrid') && location !== structured) rules.push('conflict.location');
    return { fact: fact(structured, CONFIDENCE_STRUCTURED, 'structured'), title: null, rules };
  }
  if (title === 'conflict') {
    rules.push('conflict.title');
    return { fact: null, title: null, rules };
  }
  if (titleRead !== null) {
    rules.push(`workmode.title.${titleRead.mode}`);
    if ((location === 'remote' || location === 'hybrid') && location !== titleRead.mode) rules.push('conflict.location');
    return { fact: fact(titleRead.mode, CONFIDENCE_TITLE, 'title'), title: titleRead, rules };
  }
  if (location === 'remote' || location === 'hybrid') {
    rules.push(`workmode.location.${location}`);
    return { fact: fact(location, CONFIDENCE_LOCATION, 'location'), title: null, rules };
  }
  if (location === 'mixed') rules.push('workmode.location.mixed');
  return { fact: null, title: null, rules };
}

/** The work mode of a posting, or `null`: the one function clustering reads (no place index needed). */
export function classifyWorkMode(input: WorkModeInput): Fact<WorkMode> | null {
  return workModeDetail(input).fact;
}
