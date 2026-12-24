/**
 * The description of a Workable job, decided in ONE place (D26a-4, D26a-6) so the parser (which must reject a feed fault) and the mapping (which builds the
 * text) can never disagree. PURE.
 *
 * Three sources, all HTML, all in the detail: `description`, `requirements`, `benefits`. Each is turned into text (`htmlToText`) and judged (the D8c rule):
 * - BLANK: nothing is left after the conversion and a trim (`''`, `<p> </p>`, `<div></div>`): a confirmed empty part, dropped;
 * - USABLE: `usablePlainText` finds text once NUL is dropped, a lone surrogate is repaired and every U+FFFD is removed (`common/description.ts`): the repaired,
 *   trimmed text is the part;
 * - UNUSABLE: non-blank text that is only NUL, lone surrogates or U+FFFD. That is a damaged feed, never an empty description (it would erase a stored one) and
 *   never a stored `�`.
 * The description is the usable parts, in the order description, requirements, benefits, joined by a blank line. An unusable part next to a usable one is dropped.
 * When NO part is usable: the first unusable source is a fault (the caller names its path); otherwise every present source was blank and the text is `''`.
 * An absent source (`null`) contributes nothing: that every job has at least one source that is a STRING is a parse rule (`parse.ts`), not decided here.
 */
import { finishDescription, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

/** The three HTML sources, in the order they are joined. */
export const DESCRIPTION_SOURCES = ['description', 'requirements', 'benefits'] as const;
export type DescriptionSource = (typeof DESCRIPTION_SOURCES)[number];

export type JobDescription =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unusable'; readonly source: DescriptionSource };

export function jobDescription(sources: Readonly<Record<DescriptionSource, string | null>>): JobDescription {
  const parts: string[] = [];
  let unusable: DescriptionSource | null = null;
  for (const source of DESCRIPTION_SOURCES) {
    const html = sources[source];
    if (html === null) continue;
    const text = htmlToText(html);
    if (text.trim() === '') continue;
    const usable = usablePlainText(text);
    if (usable === null) unusable ??= source;
    else parts.push(usable);
  }
  if (parts.length === 0 && unusable !== null) return { kind: 'unusable', source: unusable };
  return { kind: 'text', text: finishDescription(parts.join('\n\n')) };
}
