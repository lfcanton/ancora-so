/**
 * The description of a Recruitee offer, decided in ONE place (D8c-3) so the parser (which must reject a feed fault) and
 * the mapping (which builds the text) can never disagree. PURE.
 *
 * Two sources, both HTML: `description` and `requirements`. Each is turned into text (`htmlToText`) and judged:
 * - BLANK: nothing is left after the conversion and a trim (`''`, `<p> </p>`, `<div></div>`): a confirmed empty part;
 * - USABLE: `usablePlainText` finds text once NUL is dropped, a lone surrogate is repaired and every U+FFFD is
 *   removed (`common/description.ts`): the repaired, trimmed text is the part;
 * - UNUSABLE: non-blank text that is only NUL, lone surrogates or U+FFFD. That is a damaged feed, never an empty
 *   description (it would erase a stored one) and never a stored `�`.
 * The description is the usable parts joined by a blank line, a part identical (trimmed) to an earlier one dropped.
 * An unusable part next to a usable one is dropped (no `�` prefix). When NO part is usable: the first unusable source
 * is a fault (the caller names its path); otherwise every source was blank and the description is `''`.
 */
import { finishDescription, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

export type OfferDescription =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unusable'; readonly source: 'description' | 'requirements' };

export function offerDescription(sources: { readonly description: string | null; readonly requirements: string | null }): OfferDescription {
  const parts: string[] = [];
  let unusable: 'description' | 'requirements' | null = null;
  for (const source of ['description', 'requirements'] as const) {
    const html = sources[source];
    if (html === null) continue;
    const text = htmlToText(html);
    if (text.trim() === '') continue;
    const usable = usablePlainText(text);
    if (usable === null) {
      unusable ??= source;
    } else if (!parts.includes(usable)) {
      parts.push(usable);
    }
  }
  if (parts.length === 0 && unusable !== null) return { kind: 'unusable', source: unusable };
  return { kind: 'text', text: finishDescription(parts.join('\n\n')) };
}
