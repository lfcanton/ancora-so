/**
 * The description text every adapter ends with (D7b, D8a). The core hashes and stores only the first
 * 8,000 characters (`DESC_EXCERPT_MAX`), so a longer text changes nothing downstream; the cut only keeps
 * a multi-megabyte body of markup from becoming a multi-megabyte string in memory and in the validator.
 */
import { firstCharacters } from '../../core/normalize.ts';

export const MAX_DESCRIPTION_CHARS = 100_000;

/**
 * Cuts the text to `MAX_DESCRIPTION_CHARS` characters and repairs what Postgres text cannot hold. The text
 * is ours (derived from the feed's), unlike the raw title: a NUL or a lone surrogate is repaired, not a
 * reason to fail the board.
 */
export function finishDescription(text: string): string {
  return firstCharacters(text, MAX_DESCRIPTION_CHARS).replaceAll('\u0000', '').toWellFormed();
}
