/**
 * Markdown of one freshness result (row D22): `renderFreshnessMarkdown(result)` is a pure function of the result. Plain English, one short table per ATS, every unverifiable reason on the
 * page, the weaker method named in one sentence, every closed posting listed with its board and ages. No URL, no title, no description. Times are UTC.
 */
import { summarise, type FreshnessSummary } from './summary.ts';
import { TARGET_OPEN_PERCENT, WEAK_METHOD_SENTENCE, type FreshnessResult } from './types.ts';

const cell = (value: string): string => value.replace(/\|/g, '/').replace(/\r?\n/g, ' ');
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');
const stamp = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** An age in plain units: minutes under 90, hours under 48, days beyond. */
export function fmtSeconds(seconds: number): string {
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  const hours = seconds / 3600;
  if (hours < 48) return `${Number(hours.toFixed(1))} h`;
  return `${Number((hours / 24).toFixed(1))} days`;
}

const reasons = (counts: FreshnessSummary['byReason']): string => {
  const parts = Object.entries(counts).map(([reason, n]) => `${reason} ${n}`);
  return parts.length === 0 ? 'none' : parts.join(', ');
};

function headlineLine(summary: FreshnessSummary): string {
  const h = summary.headline;
  if (h.state === 'unavailable') return `**Headline: unavailable: ${h.reason}.** A percentage of so few checks would read as a measurement and is not one.`;
  return `**Headline: ${h.openPercent} % open (${h.open} open of ${h.verified} verified). Target ${TARGET_OPEN_PERCENT} %: ${h.met ? 'met' : 'not met'}.**`;
}

/** The body of the sample, with headings one level under `level` (the standalone file uses 1, the weekly report 2). */
export function freshnessLines(result: FreshnessResult, level: number): string[] {
  const summary = summarise(result);
  const sub = '#'.repeat(level + 1);
  const out: string[] = [];
  const all = result.sampledAll ? `every one of the ${summary.sampled} visible postings was checked (fewer than ${result.sampleSize} were visible)` : `${summary.sampled} of ${result.visibleCount} visible postings were drawn`;
  out.push(`Sampled ${stamp(result.generatedAt)} (week ${result.week}, seed "${result.seed}"): ${all}. The drawing is stratified by source and seeded, so the same seed and data give the same sample.`, '');
  out.push(headlineLine(summary), '');
  out.push(`Verified ${summary.verified} of ${summary.sampled}. ${summary.unverifiable === 0 ? 'Every posting could be verified.' : `${summary.unverifiable} could not be verified and are counted neither as open nor as closed (${reasons(summary.byReason)}).`}`, '');
  out.push(
    table(
      ['Source', 'Method', 'Sampled', 'Verified', 'Open', 'Closed', 'Unverifiable (by reason)'],
      [
        ...summary.perAts.map((row) => [row.ats, row.methods.join(', '), String(row.sampled), String(row.verified), String(row.open), String(row.closed), row.unverifiable === 0 ? '0' : `${row.unverifiable} (${reasons(row.byReason)})`]),
        ['All', '', String(summary.sampled), String(summary.verified), String(summary.open), String(summary.closed), String(summary.unverifiable)],
      ],
    ),
    '',
    `\`single_job\` asks the ATS's own endpoint for that posting. ${WEAK_METHOD_SENTENCE} A source with no recorded single-posting endpoint uses it, one request per board.`,
    '',
    `${sub} Closed postings`,
    '',
  );
  if (summary.closedFindings.length === 0) out.push('None: no sampled posting was found closed.');
  else {
    out.push(
      'These are visible on the site and the ATS says they are gone. Check the board and its last fetch.',
      '',
      table(
        ['Board', 'Source', 'Method', 'Posting (ATS id)', 'Last seen by us', 'Board last healthy'],
        summary.closedFindings.map((row) => [`${row.boardId} (${row.slug})`, row.ats, row.method, row.externalId, `${fmtSeconds(row.lastSeenAgeSeconds)} ago`, `${fmtSeconds(row.boardHealthyAgeSeconds)} ago`]),
      ),
    );
  }
  out.push(
    '',
    `Requests: ${result.checkRequests} for the checks, ${result.networkRequests} on the network in all (robots.txt files included). Time budget ${Math.round(result.budgetMs / 60000)} min${result.budgetExhausted ? ': it ran out, the postings not reached are unverifiable (budget)' : ''}. Finished ${stamp(result.finishedAt)}.`,
  );
  return out;
}

export function renderFreshnessMarkdown(result: FreshnessResult): string {
  return ['# ancora freshness sample', '', ...freshnessLines(result, 1), ''].join('\n');
}
