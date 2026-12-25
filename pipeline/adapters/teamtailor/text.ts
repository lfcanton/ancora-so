/**
 * The description of a Teamtailor item, decided in ONE place (D26b-5) so the parser (which must reject a feed fault) and the mapping (which builds the text) can never disagree. PURE.
 *
 * The feed's `<description>` is HTML written as ESCAPED TEXT (not CDATA): the XML layer (`xml.ts`) decodes its own entities once (`&lt;p&gt;` is `<p>`), and `htmlToText` decodes the HTML
 * layer once (`&amp;amp;` is `&amp;` after the XML layer and `&` after `htmlToText`): each layer exactly once (the D8d-6 rule). Judged like Workable's parts (D26a-4):
 * - BLANK: nothing is left after the conversion and a trim (`''`, white space, `<p> </p>`, `<br>`, `&nbsp;`): a confirmed empty description, the text is `''`. (The brief of D26b says a markup-only
 *   description is `''` "as in Personio"; Personio's own `text.ts` makes a markup-only source a feed fault when nothing usable sits beside it, Workable's makes it a confirmed empty part. This file follows
 *   the brief and Workable.)
 * - USABLE: `usablePlainText` finds text once NUL is dropped, a lone surrogate is repaired and every U+FFFD is removed: the repaired, trimmed text, cut to the shared 100,000 characters.
 * - UNUSABLE: non-blank text that is only NUL, lone surrogates or U+FFFD (it cannot be NUL in XML 1.0, but a numeric reference such as `&#xFFFD;` can be U+FFFD): a damaged feed, never an
 *   empty description (the commit would erase a stored one) and never a stored `�`.
 * That the `<description>` ELEMENT exists is a parse rule (`parse.ts`), not decided here.
 */
import { finishDescription, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

export type ItemDescription = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'unusable' };

export function itemDescription(html: string): ItemDescription {
  if (html.trim() === '') return { kind: 'text', text: '' };
  const text = htmlToText(html);
  if (text.trim() === '') return { kind: 'text', text: '' };
  const usable = usablePlainText(text);
  if (usable === null) return { kind: 'unusable' };
  return { kind: 'text', text: finishDescription(usable) };
}
