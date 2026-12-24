/**
 * The plan of a sample (row D22): which method each drawn posting would be checked with and what would be shared, with NO request made and no URL printed. It is all the CLI shows in dry
 * mode (without `--live`). PURE.
 */
import { planOne } from './methods.ts';
import type { PlannedCheck, SampledPosting } from './types.ts';

export function planChecks(sample: readonly SampledPosting[]): PlannedCheck[] {
  const perBoard = new Map<number, number>();
  for (const posting of sample) perBoard.set(posting.boardId, (perBoard.get(posting.boardId) ?? 0) + 1);
  return [...sample]
    .sort((a, b) => a.postingId - b.postingId)
    .map((posting) => {
      const plan = planOne(posting);
      return {
        postingId: posting.postingId,
        ats: posting.ats,
        boardId: posting.boardId,
        host: posting.host,
        slug: posting.slug,
        method: plan.method,
        sharedBy: plan.method === 'board_list' ? (perBoard.get(posting.boardId) ?? 1) : 1,
        reason: plan.reason,
      };
    });
}

/** The plan as plain text: one line per posting, then the request count the plan implies. No URL, no title. */
export function renderPlan(plan: readonly PlannedCheck[]): string {
  const lines = plan.map((item) => {
    const how =
      item.reason !== null
        ? `cannot be checked (${item.reason})`
        : item.method === 'board_list'
          ? `board_list: one request for the board's public list, shared by ${item.sharedBy} sampled posting${item.sharedBy === 1 ? '' : 's'}`
          : 'single_job: one request to the ATS for this posting';
    return `posting ${item.postingId}  ${item.ats} board ${item.boardId} (${item.host}, ${item.slug})  ${how}`;
  });
  const boards = new Set(plan.filter((item) => item.method === 'board_list' && item.reason === null).map((item) => item.boardId));
  const singles = plan.filter((item) => item.method === 'single_job' && item.reason === null).length;
  return [...lines, '', `${plan.length} postings; ${singles + boards.size} requests would be made (${singles} single_job, ${boards.size} board_list), plus one robots.txt per host.`, ''].join('\n');
}
