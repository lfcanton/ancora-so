/**
 * The Lever Postings API, parsed (D8a). PURE: text in, a typed value or a typed problem out; no
 * request, no clock, no randomness. What the real feed looks like is recorded in `fixtures/README.md`
 * (captured 2026-12-22) and the rules below are the Lead's schema rules (row D8a, decision 2).
 *
 * ONE shape: `GET /v0/postings/{slug}?mode=json` answers a bare JSON ARRAY of postings, each WITH its
 * description (there is no index-then-detail step and no change stamp). A board that does not exist
 * answers `404 {"ok":false,"error":"Document not found"}`; an empty board is `[]`.
 *
 * A body that is not JSON is `malformed`; JSON of the wrong shape is `schema_changed`, and its message
 * names the first problem by PATH and index and never quotes a value (a value is the feed's text and may
 * be long, private to a posting or hostile). Unknown extra keys are ignored on purpose: a field Lever
 * adds must not fail every board. A field we need that disappears does.
 */

export type ParseResult<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'malformed'; readonly message: string }
  | { readonly kind: 'schema_changed'; readonly message: string };

/** One `lists` entry: a heading and its bullet list (HTML). Either may be absent. */
export interface LeverList {
  readonly text: string | null;
  /** HTML (`<li>...`), real HTML and not entity-escaped like Greenhouse's. */
  readonly content: string | null;
}

/** A posting in the shape the rest of the adapter uses. Every optional text is a string or null. */
export interface LeverPosting {
  /** Lever's posting id (a uuid string); the posting's external id. */
  readonly id: string;
  /** `text`: the title, verbatim. */
  readonly title: string;
  readonly hostedUrl: string;
  readonly applyUrl: string;
  /** `createdAt` (ms since the epoch) as an instant. */
  readonly createdAt: Date;
  readonly location: string | null;
  /** `categories.allLocations`, as the feed wrote it (the mapping de-duplicates). */
  readonly allLocations: readonly string[];
  readonly team: string | null;
  readonly department: string | null;
  readonly commitment: string | null;
  /** `workplaceType` verbatim (`hybrid`, `onsite`, and by the docs `remote` and `unspecified`). */
  readonly workplaceType: string | null;
  /** The description as plain text (`descriptionPlain`: the opening plus the body). */
  readonly descriptionPlain: string | null;
  /** The description as HTML (`description`), used only when the plain text is absent. */
  readonly descriptionHtml: string | null;
  readonly lists: readonly LeverList[];
  readonly additionalPlain: string | null;
  readonly additionalHtml: string | null;
}

/** 9999-12-31T23:59:59.999Z in epoch milliseconds: the last instant a Postgres `timestamptz` text input accepts in ISO form. */
export const MAX_CREATED_AT_MS = 253_402_300_799_999;

type Problem = { readonly kind: 'schema_changed'; readonly message: string };

const schema = (message: string): Problem => ({ kind: 'schema_changed', message });

const isProblem = (value: unknown): value is Problem => typeof value === 'object' && value !== null && 'kind' in value;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string, or null when the key is absent or null; `undefined` marks a wrong type (the caller names the path). */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

/**
 * One posting. `where` is the path prefix for messages (`postings[3]`). Returns the posting or the
 * first problem. The text fields are read by one table so every one gets the same rule.
 */
function readPosting(record: Record<string, unknown>, where: string): LeverPosting | Problem {
  const { id, text: title, hostedUrl, applyUrl, createdAt, categories } = record;
  if (typeof id !== 'string' || id.trim() === '') return schema(`${where}.id is not a non-blank string`);
  if (typeof title !== 'string' || title.trim() === '') return schema(`${where}.text is not a non-blank string`);
  if (typeof hostedUrl !== 'string') return schema(`${where}.hostedUrl is not a string`);
  if (typeof applyUrl !== 'string') return schema(`${where}.applyUrl is not a string`);
  // Epoch milliseconds: a finite, non-negative integer that is a real instant (a string, a float or a number past the Date range is a feed change).
  if (typeof createdAt !== 'number' || !Number.isInteger(createdAt) || createdAt < 0) return schema(`${where}.createdAt is not a non-negative integer`);
  // Postgres stores years up to 9999 (D8a-4): the extended-year form JavaScript prints above it (`+010000-...`) is not a
  // `timestamptz` input, so the first instant of year 10000 and everything above is a feed change here, never a poll
  // that rolls back at the commit. Epoch 0 and every instant up to the end of year 9999 stay valid.
  if (createdAt > MAX_CREATED_AT_MS) return schema(`${where}.createdAt is not a date up to the end of year 9999`);
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return schema(`${where}.createdAt is not a date`);
  if (!isRecord(categories)) return schema(`${where}.categories is not an object`);

  const category = (name: 'location' | 'team' | 'department' | 'commitment'): string | null | Problem => {
    const value = optionalText(categories[name]);
    return value === undefined ? schema(`${where}.categories.${name} is not a string`) : value;
  };
  const location = category('location');
  if (isProblem(location)) return location;
  const team = category('team');
  if (isProblem(team)) return team;
  const department = category('department');
  if (isProblem(department)) return department;
  const commitment = category('commitment');
  if (isProblem(commitment)) return commitment;

  const allLocations: string[] = [];
  const listedLocations = categories.allLocations;
  // ABSENT is fine, `null` is not (D8a-2): an array that turned into null is a feed change, never "no places".
  if (listedLocations !== undefined) {
    if (!Array.isArray(listedLocations)) return schema(`${where}.categories.allLocations is not an array`);
    for (let index = 0; index < listedLocations.length; index += 1) {
      const entry: unknown = listedLocations[index];
      if (typeof entry !== 'string') return schema(`${where}.categories.allLocations[${index}] is not a string`);
      allLocations.push(entry);
    }
  }

  const TEXT_FIELDS = ['workplaceType', 'description', 'descriptionPlain', 'opening', 'openingPlain', 'additional', 'additionalPlain', 'descriptionBody', 'descriptionBodyPlain'] as const;
  const texts: Record<(typeof TEXT_FIELDS)[number], string | null> = {
    workplaceType: null, description: null, descriptionPlain: null, opening: null, openingPlain: null, additional: null, additionalPlain: null, descriptionBody: null, descriptionBodyPlain: null,
  };
  for (const field of TEXT_FIELDS) {
    const value = optionalText(record[field]);
    if (value === undefined) return schema(`${where}.${field} is not a string`);
    texts[field] = value;
  }

  const lists: LeverList[] = [];
  const listed = record.lists;
  // ABSENT is fine, `null` is not (D8a-2): the bullets are part of the description, and a `lists: null` must never be
  // read as "the description lost its bullets" (the poll would erase them and change the hash).
  if (listed !== undefined) {
    if (!Array.isArray(listed)) return schema(`${where}.lists is not an array`);
    for (let index = 0; index < listed.length; index += 1) {
      const entry: unknown = listed[index];
      if (!isRecord(entry)) return schema(`${where}.lists[${index}] is not an object`);
      if (entry.text !== undefined && typeof entry.text !== 'string') return schema(`${where}.lists[${index}].text is not a string`);
      if (entry.content !== undefined && typeof entry.content !== 'string') return schema(`${where}.lists[${index}].content is not a string`);
      lists.push({ text: entry.text ?? null, content: entry.content ?? null });
    }
  }

  // D8b-1 (the same rule as Ashby): Lever always sends the description parts, so a posting with NONE of them as a
  // string and no list that says anything is a feed fault, not an erased description (the commit would overwrite the
  // stored text with ''). An empty string is a confirmed empty part and counts as present.
  const hasText = TEXT_FIELDS.some((field) => field !== 'workplaceType' && texts[field] !== null);
  const hasList = lists.some((list) => list.text !== null || list.content !== null);
  if (!hasText && !hasList) {
    return schema(`${where} has no description (none of description, descriptionPlain, opening, openingPlain, descriptionBody, descriptionBodyPlain, additional, additionalPlain is a string, and no list has text)`);
  }

  return {
    id,
    title,
    hostedUrl,
    applyUrl,
    createdAt: created,
    location,
    allLocations,
    team,
    department,
    commitment,
    workplaceType: texts.workplaceType,
    descriptionPlain: texts.descriptionPlain,
    descriptionHtml: texts.description,
    lists,
    additionalPlain: texts.additionalPlain,
    additionalHtml: texts.additional,
  };
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** `GET /v0/postings/{slug}?mode=json`. */
export function parseBoard(text: string): ParseResult<readonly LeverPosting[]> {
  const json = parseJson(text);
  if (!json.ok) return { kind: 'malformed', message: 'the body is not valid JSON' };
  const body = json.value;
  if (!Array.isArray(body)) return schema('the body is not an array');

  const postings: LeverPosting[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < body.length; index += 1) {
    const entry: unknown = body[index];
    if (!isRecord(entry)) return schema(`postings[${index}] is not an object`);
    const posting = readPosting(entry, `postings[${index}]`);
    if (isProblem(posting)) return posting;
    if (seen.has(posting.id)) return schema(`postings[${index}].id repeats an earlier posting`);
    seen.add(posting.id);
    postings.push(posting);
  }
  return { kind: 'ok', value: postings };
}
