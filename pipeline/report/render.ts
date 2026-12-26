/**
 * Markdown of the weekly report (row D20, AC-M4): `renderMarkdown(report)` is a pure function of the report. Plain English, short tables; every `unavailable` slot says why and every
 * failed section says `error: <code>`. Dates are UTC. No URL, no hash, no title: the report holds none.
 */
import { freshnessLines } from '../freshness/render.ts';
import { fmtDays } from './build.ts';
import { BLOB_SIMPLE_PER_DAY } from './constants.ts';
import type { Delta, Metric, MoneyReport, OutcomeCounts, PublicationReport, Slot, WeeklyReport } from './types.ts';

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
export const fmtInt = (n: number): string => (n < 0 ? `-${group(String(Math.round(-n)))}` : group(String(Math.round(n))));
const fmtNum = (n: number): string => (Number.isInteger(n) ? fmtInt(n) : String(n));
export const fmtUsd = (micro: number): string => `$${Number((micro / 1_000_000).toFixed(6))}`;
export const fmtBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
};
export const fmtAge = (hours: number): string => (hours >= 48 ? `${(hours / 24).toFixed(1)} days` : `${hours} h`);
const day = (iso: string): string => iso.slice(0, 10);
const stamp = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const cell = (value: string): string => value.replace(/\|/g, '/').replace(/\r?\n/g, ' ');
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');

const slot = <T>(value: Slot<T>, format: (v: T) => string): string => (value.state === 'ok' ? format(value.value) : `unavailable (${value.reason})`);
const sign = (n: number): string => (n > 0 ? '+' : '');
const fmtDelta = (value: Slot<Delta>, format: (n: number) => string): string =>
  slot(value, (d) => `${sign(d.abs)}${format(d.abs)}${d.pct === null ? '' : ` (${sign(d.pct)}${d.pct}%)`}`);
const metricRow = (label: string, metric: Metric, format: (n: number) => string = fmtNum): string[] => [label, slot(metric.current, format), slot(metric.previous, format), fmtDelta(metric.delta, format)];

const counts = (c: OutcomeCounts): string[] => [fmtInt(c.healthy), fmtInt(c.suspect), fmtInt(c.failed), fmtInt(c.notFound), fmtInt(c.total)];

function failed(code: string): string {
  return `**This section could not be read: error ${code}.** The other sections are not affected.`;
}

function renderMoney(money: MoneyReport): string {
  const out: string[] = [];
  out.push(
    table(
      ['Period (UTC month)', 'Billed', 'Reserved', 'Unattributed', 'Calls'],
      money.periods.length === 0 ? [[`${money.currentPeriod} (no model call yet)`, '$0', '$0', '$0', '0']] : money.periods.map((p) => [p.period === money.currentPeriod ? `${p.period} (current)` : p.period, fmtUsd(p.billedMicro), fmtUsd(p.reservedMicro), fmtUsd(p.unattributedMicro), fmtInt(p.calls)]),
    ),
  );
  out.push(
    '',
    `Headroom in ${money.currentPeriod}: what one more request of each kind could still reserve. Caps: ${fmtUsd(money.caps.totalMicro)} a month in total, ${fmtUsd(money.caps.optionalMicro)} for optional and eval together, ${fmtUsd(money.caps.coreReserveMicro)} kept for core, ${fmtUsd(money.caps.evalRunMicro)} per eval run.`,
    '',
    table(
      ['Kind', 'Billed', 'Reserved', 'Headroom'],
      Object.entries(money.byKind).map(([kind, figures]) => [kind, fmtUsd(figures.billedMicro), fmtUsd(figures.reservedMicro), fmtUsd(figures.headroomMicro)]),
    ),
  );
  out.push('', `**Held uncertain attempts older than 1 h:** ${money.holds.count === 0 ? 'none.' : `${fmtInt(money.holds.count)}, together ${fmtUsd(money.holds.amountMicro)} reserved.`}`);
  if (money.holds.rows.length > 0) {
    out.push('', 'An operator releases a hold with `releaseHold(attemptId, evidence)` after reading the provider console.', '', table(['Attempt', 'Kind', 'Period', 'Amount', 'Age'], money.holds.rows.map((row) => [row.attemptId, row.kind, row.period, fmtUsd(row.amountMicro), fmtAge(row.ageHours)])));
    if (money.holds.truncated) out.push('', `Only the oldest ${money.holds.rows.length} are listed; the count and the amount above cover all of them.`);
  }
  out.push('', `Uncertain attempts still held in ${money.currentPeriod} (the guard's status): ${fmtInt(money.uncertainCount)}. Attempts still marked sent after 1 h, not yet reconciled: ${fmtInt(money.staleSent.count)} (${fmtUsd(money.staleSent.amountMicro)} reserved).`);
  return out.join('\n');
}

/** The details still owed of a source's converging boards: the sum over the boards that know it, and how many do not (the list did not finish). */
function owedText(owed: number, unknown: number, boards: number): string {
  if (unknown >= boards) return 'not known';
  return unknown === 0 ? fmtInt(owed) : `${fmtInt(owed)} (not known for ${fmtInt(unknown)} of ${fmtInt(boards)} boards)`;
}

export function renderMarkdown(report: WeeklyReport): string {
  const w = report.window;
  const out: string[] = [];
  out.push(
    '# ancora weekly report',
    '',
    `Week: ${stamp(w.start)} to ${stamp(w.end)} (168 elapsed hours). Previous week: ${stamp(w.previousStart)} to ${stamp(w.start)}. Built at ${stamp(w.now)}. All times are UTC.`,
    '',
    'Every figure comes from a table or says why it is unavailable. Nothing is estimated.',
    '',
    '## Needs a human',
    '',
  );
  const attention = report.needsHuman.filter((item) => item.state === 'attention');
  const unchecked = report.needsHuman.filter((item) => item.state === 'unchecked');
  const fine = report.needsHuman.filter((item) => item.state === 'ok');
  if (attention.length === 0 && unchecked.length === 0) out.push('Nothing needs a human this week.');
  for (const item of attention) out.push(`- **${item.text}**`);
  for (const item of unchecked) out.push(`- ${item.text}`);
  if (fine.length > 0) out.push('', `Checked and fine: ${fine.map((item) => item.text).join(' ')}`);

  // (a) Engagement
  out.push('', '## Views, clicks and alert interest', '');
  if (report.engagement.status === 'error') out.push(failed(report.engagement.code));
  else {
    const e = report.engagement.data;
    out.push(
      `Daily counters of the ${fmtInt(7)} complete UTC days ${e.counterDays.from} to ${day(new Date(Date.parse(`${e.counterDays.toExclusive}T00:00:00Z`) - 1).toISOString())} (the day in progress is not counted).`,
      '',
      table(['Measure', 'This week', 'Previous week', 'Change'], [
        metricRow('Results views', e.views),
        metricRow('Click-outs', e.clicks),
        metricRow('Clicks per view', e.clicksPerView, String),
        metricRow('Alert interest (clicks on the alert button)', e.alertInterest),
        metricRow('Distinct alert filters', e.alertFilters),
      ]),
      '',
      '### Views by region',
      '',
    );
    if (e.viewsByRegion.state === 'ok') out.push(table(['Region', 'This week', 'Previous week', 'Change'], e.viewsByRegion.value.map((row) => metricRow(row.region, row.views))));
    else out.push(`Unavailable: ${e.viewsByRegion.reason}.`);
    out.push('', `Click-outs by region: unavailable (${e.clicksByRegion.reason}).`, '');
    out.push(`Views over the last 30 complete UTC days: ${slot(e.monthViews, fmtInt)}.`);
    out.push(`Cost per view (monthly cost divided by those views; the product keeps no identifier, so a "user" is a results view): ${slot(e.costPerView, (c) => `${c.eur} EUR (${c.monthlyCostEur} EUR over ${fmtInt(c.views)} views)`)}.`);
  }

  // (b) Ingest
  out.push('', '## Ingest health', '', '### Boards', '');
  if (report.boards.status === 'error') out.push(failed(report.boards.code));
  else {
    const b = report.boards.data;
    out.push(`${fmtInt(b.total)} boards by tier:`, '', table(['Tier', 'Boards'], b.byTier.map((row) => [row.tier, fmtInt(row.n)])));
    out.push('', 'Oldest healthy fetch of the active boards, per source:', '');
    out.push(b.receipts.length === 0 ? 'No source has an active board.' : table(['Source', 'Active boards', 'Never healthy', 'Oldest healthy fetch', 'Age'], b.receipts.map((r) => [r.ats, fmtInt(r.activeBoards), fmtInt(r.neverHealthy), r.oldestHealthyAt === null ? 'none yet' : stamp(r.oldestHealthyAt), r.oldestAgeHours === null ? 'none yet' : fmtAge(r.oldestAgeHours)])));
    const u = b.unreachable;
    out.push(
      '',
      `Unreachable boards (AC-P5): ${fmtInt(u.over24h)} without a healthy fetch for more than 24 h, ${fmtInt(u.over7d)} for more than 7 days (gone boards are counted apart). By reason: ${fmtInt(u.failing)} failing, ${fmtInt(u.notFound)} not found, ${fmtInt(u.robotsBlocked)} blocked by robots.txt, ${fmtInt(u.gone)} gone.`,
    );
    if (u.list.length > 0) {
      out.push('', table(['Board', 'Source', 'Tier', 'Reasons', 'Failures in a row', 'Since a healthy fetch'], u.list.map((row) => [String(row.boardId), row.ats, row.tier, row.reasons.join(', '), fmtInt(row.consecutiveFailures), row.neverHealthy ? `${fmtAge(row.ageHours)} (never healthy: counted from creation)` : fmtAge(row.ageHours)])));
      if (u.listTruncated) out.push('', `Only the first ${u.list.length} are listed (oldest first, gone last); the counts above cover all of them.`);
    }
    if (b.switches.length > 0) {
      out.push(
        '',
        'Source switches (`npm run source`): a source that is off is not fetched and none of its postings is shown. "Open postings" counts the open postings on its boards, an upper bound of what was visible.',
        '',
        table(['Source', 'Switch', 'Since', 'Reason', 'Open postings hidden'], b.switches.map((row) => [row.ats, row.enabled ? 'on' : 'off', row.disabledAt === null ? '' : stamp(row.disabledAt), row.disabledReason ?? '', row.enabled ? '' : fmtInt(row.openPostings)])),
      );
    }
    if (b.fleetHolds.length > 0) {
      out.push(
        '',
        'Fleet guard (a definitive "not found" is held, not made gone, while a quarter of the source answers it too): boards held per source.',
        '',
        table(['Source', 'Boards held', 'Oldest hold', 'Days left before it expires'], b.fleetHolds.map((row) => [row.ats, fmtInt(row.boards), fmtAge(row.oldestAgeHours), fmtDays(row.daysLeft)])),
      );
    }
    if (b.goneRecent.length > 0) out.push('', `Boards that went gone in the last 7 days: ${b.goneRecent.map((row) => `${row.ats} ${fmtInt(row.n)}`).join(', ')}.`);
    if (b.converging.length > 0) {
      out.push(
        '',
        'Converging boards: a big board is fetched a slice at a time (a capped run, `details_deferred`) and shows no posting until its last slice. It is not an outage. Stalled: the latest two capped runs both made no progress (neither newly completed postings, nor moved the details owed or the postings kept from the run before): needs a human.',
        '',
        table(['Source', 'Converging boards', 'Stalled', 'Details still owed'], b.converging.map((row) => [row.ats, fmtInt(row.boards), fmtInt(row.stalled), owedText(row.owed, row.owedUnknown, row.boards)])),
      );
    }
    out.push('', b.overdue.total === 0 ? `Overdue boards: none (a board is overdue when it is more than ${b.overdue.afterHours} h past its due time).` : `Overdue boards: ${fmtInt(b.overdue.total)} more than ${b.overdue.afterHours} h past their due time (${b.overdue.byTier.map((row) => `${row.n} ${row.tier}, worst ${row.worstLateHours} h late`).join('; ')}).`);
  }

  out.push('', '### Fetches', '');
  if (report.fetches.status === 'error') out.push(failed(report.fetches.code));
  else {
    const f = report.fetches.data;
    out.push(
      'Outcomes of this week, per source:',
      '',
      f.perSource.length === 0 ? 'No fetch was recorded this week.' : table(['Source', 'Healthy', 'Suspect', 'Failed', 'Not found', 'Total', 'HTTP 429', 'Non-2xx statuses', 'Healthy in last 24 h'], f.perSource.map((r) => [r.source, ...counts(r.current), fmtInt(r.status429), Object.entries(r.nonOk).map(([status, n]) => `${status}: ${n}`).join(', ') || 'none', fmtInt(r.healthyLast24h)])),
      '',
      `Previous week, all sources: ${fmtInt(f.previousTotal.healthy)} healthy, ${fmtInt(f.previousTotal.suspect)} suspect, ${fmtInt(f.previousTotal.failed)} failed, ${fmtInt(f.previousTotal.notFound)} not found (${fmtInt(f.previousTotal.total)} in all).`,
      '',
      'Per UTC day (the first and last day are cut by the edges of the week):',
      '',
      table(['Day', 'Healthy', 'Suspect', 'Failed', 'Not found', 'Total'], f.perDay.map((r) => [r.partial ? `${r.day} (partial)` : r.day, ...counts(r.counts)])),
    );
  }

  out.push('', '### Postings', '');
  if (report.postings.status === 'error') out.push(failed(report.postings.code));
  else {
    const p = report.postings.data;
    out.push(
      `Visible now (through the one visibility rule): ${fmtInt(p.visibleNow)} postings in ${fmtInt(p.cards)} cards; ${fmtInt(p.visibleFirstSeenInWindow)} of them were first seen this week.`,
      `Visible seven days ago: unavailable (${p.visibleSevenDaysAgo.reason}).`,
      '',
      table(['Measure', 'This week', 'Previous week', 'Change'], [metricRow('Postings first seen', p.firstSeen), metricRow('Closed in the week and still closed', p.closedStillClosed)]),
      '',
      'A posting that closed and then reopened is not counted, because no close event is stored: only postings that are closed now count, in the week of their last close.',
      '',
      `Postings reopened: unavailable (${p.reopened.reason}).`,
    );
  }

  // (b2) Freshness sample (row D22): a section only when a sample of this week was given; otherwise the "Not available yet" list below says why there is none.
  if (report.freshness.state === 'ok') out.push('', '## Freshness sample (AC-F5)', '', ...freshnessLines(report.freshness.value.result, 2));

  // (c) Money
  out.push('', '## Money', '');
  if (report.money.status === 'error') out.push(failed(report.money.code));
  else out.push(renderMoney(report.money.data));

  // (d) Retention
  out.push('', '## Retention and growth', '');
  if (report.retention.status === 'error') out.push(failed(report.retention.code));
  else {
    const r = report.retention.data;
    out.push(
      `Database size: ${fmtBytes(r.database.bytes)} of ${fmtBytes(r.database.limitBytes)} (${r.database.pct}%).`,
      '',
      'Biggest tables (rows are the planner\'s estimate, not a count):',
      '',
      table(['Table', 'Rows (estimated)', 'Size'], r.biggest.map((t) => [t.name, t.estimatedRows === null ? 'not analyzed yet' : fmtInt(t.estimatedRows), fmtBytes(t.bytes)])),
      '',
      'Tables the purge does not purge (the growth figures the purge reports):',
      '',
      table(['Table', 'Rows (estimated)', 'Size'], r.growth.tables.map((t) => [t.name, t.estimatedRows === null ? 'not analyzed yet' : fmtInt(t.estimatedRows), fmtBytes(t.bytes)])),
      '',
      `Hosts in the robots.txt cache: ${fmtInt(r.growth.robotsCacheHosts.count)}${r.growth.robotsCacheHosts.capped ? ' or more' : ''}.`,
      `Rows purged: unavailable (${r.rowsPurged.reason}).`,
    );
  }

  out.push('', '## Classification version', '');
  if (report.policy.status === 'error') out.push(failed(report.policy.code));
  else {
    const p = report.policy.data;
    out.push(`Active version: ${p.activeVersion}, since ${stamp(p.activeSince)}. Activations this week: ${p.activationsThisWeek.length === 0 ? 'none' : p.activationsThisWeek.map((a) => `${stamp(a.activatedAt)} ${a.kind} ${a.previousVersion} to ${a.version}`).join('; ')}. Previous week: ${p.activationsPreviousWeek}.`);
  }

  // (d2) The Blob publication (row D14b-4), only when it was asked for
  if (report.publication !== undefined) {
    out.push('', '## Blob publication (D14b)', '');
    if (report.publication.status === 'error') out.push(failed(report.publication.code));
    else out.push(...publicationLines(report.publication.data));
  }

  // (e) Unavailable
  out.push('', '## Not available yet', '', 'These need an account, a network or a row that is not built. Each says what supplies it.', '');
  for (const item of report.unavailable) out.push(`- **${item.label}:** unavailable (${item.reason}).`);
  out.push('');
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (g) The Blob publication lines (row D14b-4, AC-PUB-22)
// ---------------------------------------------------------------------------------------------------------------------------------------


/** The lines of the section, Markdown bullets, one per figure (the renderer prints them as they are). Pure. */
export function publicationLines(report: PublicationReport): string[] {
  return [
    `- **Advanced Blob operations, rolling 31 days:** ${slot(report.window, (w) => `${fmtInt(w.advanced)} of ${fmtInt(w.allowance)} (puts ${fmtInt(w.byOp.put)}, lists ${fmtInt(w.byOp.list)}); deletes ${fmtInt(w.deletes)} are not advanced operations; ${fmtInt(w.failedCalls)} failed calls counted${w.degraded ? '; OVER the degrade line (1,450)' : w.alert ? '; over the alert line (1,200)' : ''}.`)}`,
    `- **Projection for 31 days** (this week's calls, scaled): ${slot(report.projection, (p) => `${fmtInt(p.advanced)} advanced (puts ${fmtInt(p.byOp.put)}, lists ${fmtInt(p.byOp.list)}), ${fmtInt(p.deletes)} deletes, from ${p.basedOnDays} ${p.basedOnDays === 1 ? 'day' : 'days'} of data${p.overAllowance ? '; OVER the 2,000 allowance' : ''}.`)}`,
    `- **Bytes uploaded this week:** ${slot(report.uploaded, (u) => `${fmtBytes(u.bytes)} in ${fmtInt(u.blobs)} files.`)}`,
    `- **Storage estimate** (the ledger's files not deleted; the plan allows 1 GB): ${slot(report.storage, (s) => `${fmtBytes(s.bytes)} in ${fmtInt(s.blobs)} files.`)}`,
    `- **Reader fetches a day** (the drained blobget counters; ${fmtInt(BLOB_SIMPLE_PER_DAY)} cache misses a day are allowed): ${slot(report.readerFetches, (f) => `${f.perDayAverage} a day on average, ${fmtInt(f.maxDay)} on the busiest, over ${f.days} ${f.days === 1 ? 'day' : 'days'} with data.`)}`,
    `- **Publishes served this week:** ${slot(report.served, fmtInt)}. **Abandoned:** ${slot(report.abandoned, fmtInt)}. **Skipped:** unavailable (${report.skipped.state === 'unavailable' ? report.skipped.reason : ''}). **Degraded:** unavailable (${report.degraded.state === 'unavailable' ? report.degraded.reason : ''}); over the degrade line now: ${slot(report.degradedNow, (d) => (d ? 'yes' : 'no'))}.`,
    `- **Monthly checklist:** ${report.checklist}`,
  ];
}
