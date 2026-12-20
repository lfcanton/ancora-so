import type { FactsHeadingLevel } from './types';

export type SectionHeadingTag = 'h2' | 'h3';

/** Keep headings in order: h1 title -> h2 sections; h2 peek title -> h3 sections. */
export function sectionHeadingTag(level: FactsHeadingLevel = 'h1'): SectionHeadingTag {
  return level === 'h1' ? 'h2' : 'h3';
}

export const SECTION_HEADING_CLASSES =
  'jb:m-[0px] jb:mt-(--jb-stack-section) jb:text-button-label jb:font-medium jb:text-text-secondary';

export const NOTE_CLASSES = 'jb:text-xs jb:text-text-tertiary';

export function formatExperience(
  experience: { min: number; max?: number | null } | null | undefined,
): string | null {
  if (!experience) return null;
  const { min, max } = experience;
  if (typeof min !== 'number' || !Number.isFinite(min)) return null;
  if (max !== null && max !== undefined && Number.isFinite(max)) {
    return `${min}–${max} years`;
  }
  return `${min}+ years`;
}

export function joinList(
  value: readonly string[] | string | null | undefined,
): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value.trim() || null;
  const parts = value.map((item) => item.trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}
