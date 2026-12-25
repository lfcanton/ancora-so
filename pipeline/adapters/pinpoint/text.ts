/**
 * The description of a Pinpoint posting, decided in ONE place (D28a-5) so the parser (which must reject a feed fault) and the mapping (which builds the text) can never disagree. PURE.
 *
 * Four sources, all HTML, all in the same posting object: `description`, `key_responsibilities`, `skills_knowledge_expertise`, `benefits`. Three of them have a label next to them
 * (`key_responsibilities_header`: "What you'll do", `skills_knowledge_expertise_header`: "What you'll bring", `benefits_header`: "What we offer"); `description` has none in the capture, but a
 * `description_header` is read the same way when a tenant has one. Each body goes through `htmlToText` and is judged like Workable's parts (D26a-4):
 * - BLANK: nothing is left after the conversion and a trim (`''`, `<p> </p>`, `<div></div>`, only comments): a confirmed empty part, dropped together with its label (a label with no text under it says nothing);
 * - USABLE: `usablePlainText` finds text once NUL is dropped, a lone surrogate is repaired and every U+FFFD is removed: the repaired, trimmed text is the part;
 * - UNUSABLE: non-blank text that is only NUL, lone surrogates or U+FFFD. That is a damaged feed, never an empty description (it would erase a stored one) and never a stored `�`.
 * A usable part is `{label}\n{text}` when it has a label and `{text}` when it has none; the parts are joined by a blank line, in the order above, and the whole is trimmed and cut to the shared 100,000
 * characters. An unusable part next to a usable one is dropped. When NO part is usable: the first unusable source is a fault (the caller names its path); otherwise every present source was blank and the
 * text is `''`. An absent source (`null`) contributes nothing: that at least ONE of the four is a STRING is a parse rule (`parse.ts`), not decided here.
 */
import { finishDescription, usablePlainText } from '../common/description.ts';
import { htmlToText } from '../common/htmlText.ts';

/** The four HTML sources, in the order they are joined, each with the key of its label. */
export const DESCRIPTION_SOURCES = [
  { body: 'description', header: 'description_header' },
  { body: 'key_responsibilities', header: 'key_responsibilities_header' },
  { body: 'skills_knowledge_expertise', header: 'skills_knowledge_expertise_header' },
  { body: 'benefits', header: 'benefits_header' },
] as const;
export type DescriptionSource = (typeof DESCRIPTION_SOURCES)[number]['body'];

/** What the feed gave for one source: the HTML body and its label (plain text), each a string or null (absent). */
export interface DescriptionPart {
  readonly html: string | null;
  readonly header: string | null;
}

export type JobDescription =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'unusable'; readonly source: DescriptionSource };

/** A label as one line of plain text: NUL dropped, a lone surrogate repaired, U+FFFD removed, white space runs collapsed; null when nothing is left. */
function labelOf(header: string | null): string | null {
  if (header === null) return null;
  const usable = usablePlainText(header);
  if (usable === null) return null;
  const line = usable.replaceAll('\uFFFD', '').replace(/\s+/gu, ' ').trim();
  return line === '' ? null : line;
}

export function jobDescription(parts: Readonly<Record<DescriptionSource, DescriptionPart>>): JobDescription {
  const texts: string[] = [];
  let unusable: DescriptionSource | null = null;
  for (const { body } of DESCRIPTION_SOURCES) {
    const { html, header } = parts[body];
    if (html === null) continue;
    const text = htmlToText(html);
    if (text.trim() === '') continue;
    const usable = usablePlainText(text);
    if (usable === null) {
      unusable ??= body;
      continue;
    }
    const label = labelOf(header);
    texts.push(label === null ? usable : `${label}\n${usable}`);
  }
  if (texts.length === 0 && unusable !== null) return { kind: 'unusable', source: unusable };
  return { kind: 'text', text: finishDescription(texts.join('\n\n')) };
}
