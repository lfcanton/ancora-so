/**
 * The description text every adapter ends with (D7b, D8a). The core hashes and stores only the first
 * 8,000 characters (`DESC_EXCERPT_MAX`), so a longer text changes nothing downstream; the cut only keeps
 * a multi-megabyte body of markup from becoming a multi-megabyte string in memory and in the validator.
 */
import { firstCharacters } from '../../core/normalize.ts';

export const MAX_DESCRIPTION_CHARS = 100_000;

/**
 * Repairs what Postgres text cannot hold: NUL is dropped and a lone surrogate becomes U+FFFD (the core's
 * validator refuses both). Adapters use it to decide whether a field has usable text (a NUL-only plain
 * description is blank), and `finishDescription` uses it on the final text.
 */
export function repairText(text: string): string {
  return text.replaceAll('\u0000', '').toWellFormed();
}

/**
 * A plain-text description field after sanitizing, or null when nothing usable remains: `repairText` first
 * (NUL dropped, a lone surrogate becomes U+FFFD), then every U+FFFD removed and trimmed. A plain field that
 * is only NULs or only repair artifacts (U+FFFD) is blank, so its adapter falls back to the HTML twin.
 * A usable field keeps the repaired text (U+FFFD characters included), trimmed.
 */
export function usablePlainText(text: string): string | null {
  const repaired = repairText(text);
  return repaired.replaceAll('\uFFFD', '').trim() === '' ? null : repaired.trim();
}

/**
 * Cuts the text to `MAX_DESCRIPTION_CHARS` characters and repairs what Postgres text cannot hold. The text
 * is ours (derived from the feed's), unlike the raw title: a NUL or a lone surrogate is repaired, not a
 * reason to fail the board.
 */
export function finishDescription(text: string): string {
  return repairText(firstCharacters(text, MAX_DESCRIPTION_CHARS));
}
