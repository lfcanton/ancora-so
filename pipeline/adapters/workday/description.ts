/**
 * The description of a Workday posting, decided in ONE place so the parser (which must reject a feed fault) and the mapping
 * (which builds the text) can never disagree (the D8c-3 rule, with one source). PURE.
 *
 * The source is `jobPostingInfo.jobDescription`, real HTML. It is turned into text ONCE (`htmlToText`, never decoded twice) and judged:
 * - BLANK: nothing is left after the conversion and a trim (`''`, `<p> </p>`): a confirmed empty description, `''`;
 * - USABLE: `usablePlainText` finds text once NUL is dropped, a lone surrogate is repaired and every U+FFFD is removed: the
 *   repaired, trimmed text, cut to the shared 100,000-character limit;
 * - UNUSABLE: non-blank text that is only NUL, lone surrogates or U+FFFD. That is a damaged feed: never an empty description (it
 *   would erase a stored one) and never a stored U+FFFD. The parser answers `schema_changed`.
 */
import { finishDescription, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

export type JobDescription = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'unusable' };

export function jobDescription(html: string): JobDescription {
  const text = htmlToText(html);
  if (text.trim() === '') return { kind: 'text', text: '' };
  const usable = usablePlainText(text);
  if (usable === null) return { kind: 'unusable' };
  return { kind: 'text', text: finishDescription(usable) };
}
