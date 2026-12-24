/**
 * The human spot checks of AC-F5 (row D22): 10 postings drawn from the sample by the SAME seeded shuffle (its own stream, `checklist`), written as a Markdown checklist a person or an agent
 * fills in by hand. PURE.
 *
 * The file holds no title and no description: the ATS name, the board's slug and the public apply link (https only, query string stripped, never a LinkedIn host: `publicApplyUrl`). A
 * posting with no such link cannot be spot-checked and is left out of the draw. NOTHING READS THIS FILE BACK: no code in this row parses it, counts it or computes a rate from it, and
 * its footer computes nothing. The founder (or an agent) writes the answers and counts them.
 */
import { seededShuffle } from './shuffle.ts';
import { CHECKLIST_SIZE, type SampledPosting } from './types.ts';

/** The stream label of the checklist's draw: the same seed as the sample, an independent order. */
export const CHECKLIST_STREAM = 'checklist';

export interface ChecklistDraw {
  /** The drawn postings, in the order of the shuffle. */
  readonly chosen: readonly SampledPosting[];
  /** Sampled postings with no public apply link: never drawn. */
  readonly withoutLink: number;
}

export function drawChecklist(sample: readonly SampledPosting[], seed: string, size: number = CHECKLIST_SIZE): ChecklistDraw {
  const eligible = [...sample].filter((posting) => posting.applyUrl !== null).sort((a, b) => a.postingId - b.postingId);
  return { chosen: seededShuffle(eligible, seed, CHECKLIST_STREAM).slice(0, size), withoutLink: sample.length - eligible.length };
}

export interface ChecklistInput {
  readonly sample: readonly SampledPosting[];
  readonly seed: string;
  /** The ISO week and the instant of the sample, as in the result file. */
  readonly week: string;
  readonly generatedAt: string;
  readonly size?: number;
}

const stamp = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export function renderChecklist(input: ChecklistInput): string {
  const draw = drawChecklist(input.sample, input.seed, input.size ?? CHECKLIST_SIZE);
  const out: string[] = [
    '# ancora freshness checklist (human spot check, AC-F5)',
    '',
    `Week ${input.week}. Sample drawn ${stamp(input.generatedAt)}. Seed "${input.seed}", stream "${CHECKLIST_STREAM}" (the same seeded shuffle as the automated sample, an independent order).`,
    '',
    `${draw.chosen.length} postings of the ${input.sample.length} the automated check looked at. Open each apply link in a browser and write what you see. Do not log in anywhere; if a page asks for it, or you cannot tell, write "cannot tell".`,
    '',
  ];
  if (draw.chosen.length === 0) out.push('No sampled posting has a public apply link, so there is nothing to check by hand this week.', '');
  for (const posting of draw.chosen) {
    out.push(
      `- [ ] ${posting.ats} board ${posting.slug}: open the apply link, is it still open? (yes / no / cannot tell)`,
      `  - Apply link: ${posting.applyUrl as string}`,
      '  - Result: ______',
      '  - Date checked: ____-__-__',
      '',
    );
  }
  if (draw.withoutLink > 0) out.push(`${draw.withoutLink} sampled posting${draw.withoutLink === 1 ? ' has' : 's have'} no public apply link (not https, or not ours to link) and ${draw.withoutLink === 1 ? 'was' : 'were'} not drawn.`, '');
  out.push('---', '', 'Still open, by hand: ___ of ___ (written by the person who checks; nothing reads this file back or computes from it).', '');
  return out.join('\n');
}
