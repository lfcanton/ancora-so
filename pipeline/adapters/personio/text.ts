/**
 * The description of a Personio position, decided in ONE place (D8d decision 5, the D8b-1, D8c-3, D8c-8 and D8d-5 rules) so
 * the parser (which must reject a feed fault) and the mapping (which builds the text) can never disagree. PURE.
 *
 * The feed carries the same text twice: `jobDescriptions` (named sections, each `value` a CDATA block of real HTML) and
 * `jobDescriptionCombined` (all of them in one CDATA block). NEVER both:
 * - when the sections give usable text, the description is the sections: each section with text is its `name` (when it has
 *   one) as a line, then `htmlToText(value)`; sections are joined by a blank line;
 * - otherwise, `htmlToText(jobDescriptionCombined)` (the twin);
 * - a source is judged on its RAW text first (D8d-5): blank or white space only is BLANK (a confirmed empty part, nothing to
 *   convert); anything else is converted (`htmlToText`) and counts only if something remains after the core's repair (NUL
 *   dropped, a lone surrogate repaired) and the removal of U+FFFD (`usablePlainText`): USABLE. A non-blank source that
 *   yields no usable text (`<p></p>`, `<br>`, `&nbsp;`, only NUL or U+FFFD) is UNUSABLE; an identical part is kept once;
 * - at least one source must be a STRING (an empty one is a confirmed empty description), or the `jobDescriptions`
 *   element must be present with NO `jobDescription` inside it (the real board `personio.jobs.personio.de` sends
 *   `<jobDescriptions></jobDescriptions>` on every position, row PERS1: an explicit empty description, never an absent
 *   one); with neither, the feed is `schema_changed` (an absent description must never become `''`: the commit would
 *   erase the stored text); a container holding only sections without a `value` is still absent;
 * - when no source is usable: if some string source is unusable the feed is a fault naming it (`unusable`: never an erasure
 *   and never a stored U+FFFD); if every string source is blank the description is `''` (a confirmed empty one).
 *
 * THE DECODING RULE (D8d-6): each layer is decoded exactly ONCE. The XML layer (`xml.ts`) decodes its own entities and
 * nothing else; the content it hands over is HTML, and `htmlToText` decodes the HTML layer once. In CDATA there is no XML
 * layer, so `&amp;lt;` stays `&amp;lt;` and comes out as `&lt;`; escaped markup in a plain text node (`&lt;p&gt;`) is `<p>`
 * after the XML layer and `htmlToText` handles it as the tag it is. Both spellings of one paragraph give one description.
 *
 * Assembly is LINEAR (D8d-2): a part is kept once through a `Set` (first occurrence, order preserved), and assembly stops as
 * soon as the kept parts hold enough for the shared cut of `MAX_DESCRIPTION_CHARS` code points, so later sections are not
 * even converted. The cut counts code points exactly as the final cut does, so the final text is byte for byte what joining
 * everything and cutting would give.
 */
import { finishDescription, MAX_DESCRIPTION_CHARS, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

/** Kept as a public constant: the old UTF-16 bound that the code-point stop replaces. */
export const ASSEMBLY_STOP_UNITS = 2 * MAX_DESCRIPTION_CHARS;

/** The number of code points in `text`, counted exactly as `firstCharacters` walks it. */
function codePointLength(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; ) {
    const code = text.codePointAt(index) ?? 0;
    index += code > 0xffff ? 2 : 1;
    count += 1;
  }
  return count;
}

export interface DescriptionSection {
  /** The section's `name` element text, or null when absent. */
  readonly name: string | null;
  /** The section's `value` element text (an HTML string), or null when the element is absent. */
  readonly value: string | null;
}

export interface DescriptionSources {
  readonly sections: readonly DescriptionSection[];
  /** The `jobDescriptions` element is present in the feed (even with no `jobDescription` child). Absent when not given. */
  readonly sectionsPresent?: boolean;
  /** The `jobDescriptionCombined` element text, or null when absent. */
  readonly combined: string | null;
}

export type PositionDescription =
  | { readonly kind: 'text'; readonly text: string }
  /** No source is a string at all: the caller names the path (`jobDescriptions` and `jobDescriptionCombined`). */
  | { readonly kind: 'absent' }
  /** A non-blank source with no usable text and nothing usable beside it; `source` is `combined` or a section index. */
  | { readonly kind: 'unusable'; readonly source: 'combined' | number };

type Judged = { readonly kind: 'blank' } | { readonly kind: 'unusable' } | { readonly kind: 'usable'; readonly text: string };

/** One source (HTML) judged: blank on its RAW text, else usable or not after `htmlToText` and the core's repair. */
function judge(html: string): Judged {
  if (html.trim() === '') return { kind: 'blank' };
  const usable = usablePlainText(htmlToText(html));
  return usable === null ? { kind: 'unusable' } : { kind: 'usable', text: usable };
}

export function positionDescription(sources: DescriptionSources): PositionDescription {
  const present =
    sources.combined !== null ||
    sources.sections.some((section) => section.value !== null) ||
    (sources.sectionsPresent === true && sources.sections.length === 0);
  if (!present) return { kind: 'absent' };

  let unusable: 'combined' | number | null = null;
  const parts: string[] = [];
  const seen = new Set<string>();
  let codePoints = 0;
  const keep = (part: string): void => {
    if (seen.has(part)) return;
    seen.add(part);
    codePoints += codePointLength(part) + (parts.length === 0 ? 0 : 2);
    parts.push(part);
  };
  for (const [index, section] of sources.sections.entries()) {
    if (codePoints >= MAX_DESCRIPTION_CHARS) break;
    if (section.value === null) continue;
    const judged = judge(section.value);
    if (judged.kind === 'blank') continue;
    if (judged.kind === 'unusable') {
      unusable ??= index;
      continue;
    }
    const heading = section.name === null ? null : usablePlainText(section.name);
    keep(heading === null ? judged.text : `${heading}\n${judged.text}`);
  }

  if (parts.length === 0 && sources.combined !== null) {
    const judged = judge(sources.combined);
    if (judged.kind === 'unusable') unusable ??= 'combined';
    else if (judged.kind === 'usable') keep(judged.text);
  }

  if (parts.length === 0 && unusable !== null) return { kind: 'unusable', source: unusable };
  return { kind: 'text', text: finishDescription(parts.join('\n\n')) };
}
