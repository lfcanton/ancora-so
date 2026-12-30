/**
 * Layout-shift diagnostics for the Lighthouse budget run (row CI-FIX1, round 5).
 *
 * The budget only fails on a number (CLS). This turns the shift itself into
 * data: when it happened, how big it was, and which elements moved, so a CI
 * artifact names the culprit on the platform that shows it (Linux fonts differ
 * from the Mac's). Pure functions over the Lighthouse result (`lhr`) and the
 * gathered artifacts, so they are unit-tested without a browser.
 */

const MAX_SHIFTS = 10;
const MAX_NODES_PER_SHIFT = 6;

function nodeSummary(node) {
  if (!node) return null;
  return {
    selector: node.selector ?? null,
    snippet: node.snippet ?? null,
    nodeLabel: node.nodeLabel ?? null,
  };
}

function roundRect(rect) {
  if (!Array.isArray(rect) || rect.length !== 4) return null;
  // Trace rects are [x, y, width, height].
  return rect.map((value) => Math.round(Number(value) * 10) / 10);
}

function navigationStartTs(events) {
  const starts = events
    .filter((event) => event?.name === 'navigationStart' && typeof event.ts === 'number')
    .map((event) => event.ts);
  return starts.length > 0 ? Math.min(...starts) : null;
}

/**
 * @param {object} lhr Lighthouse result.
 * @param {object} [artifacts] Lighthouse artifacts (Trace, TraceElements).
 */
export function layoutShiftSummary(lhr, artifacts) {
  const events = Array.isArray(artifacts?.Trace?.traceEvents)
    ? artifacts.Trace.traceEvents
    : [];
  const origin = navigationStartTs(events);

  const elementByNodeId = new Map();
  for (const element of Array.isArray(artifacts?.TraceElements)
    ? artifacts.TraceElements
    : []) {
    if (element?.traceEventType !== 'layout-shift') continue;
    elementByNodeId.set(element.nodeId, nodeSummary(element.node));
  }

  const shifts = events
    .filter(
      (event) =>
        event?.name === 'LayoutShift' &&
        event.args?.data &&
        typeof event.args.data.score === 'number',
    )
    .map((event) => {
      const data = event.args.data;
      return {
        startMs:
          origin !== null && typeof event.ts === 'number'
            ? Math.round((event.ts - origin) / 1000)
            : null,
        score: data.score,
        hadRecentInput: data.had_recent_input ?? null,
        impactedNodes: (Array.isArray(data.impacted_nodes) ? data.impacted_nodes : [])
          .slice(0, MAX_NODES_PER_SHIFT)
          .map((impacted) => ({
            element: elementByNodeId.get(impacted.node_id) ?? null,
            nodeId: impacted.node_id ?? null,
            oldRect: roundRect(impacted.old_rect),
            newRect: roundRect(impacted.new_rect),
          })),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SHIFTS);

  const tableItems = (id) => {
    const items = lhr?.audits?.[id]?.details?.items;
    return Array.isArray(items) ? items : [];
  };
  // `layout-shifts` (Lighthouse 12+) lists each shift with its biggest element
  // and root causes; `layout-shift-elements` (older) lists elements by score.
  const audit = tableItems('layout-shifts')
    .slice(0, MAX_SHIFTS)
    .map((item) => ({
      score: typeof item.score === 'number' ? item.score : null,
      element: nodeSummary(item.node),
      rootCauses: (Array.isArray(item.subItems?.items) ? item.subItems.items : []).map(
        (sub) => ({
          cause: typeof sub.cause === 'string' ? sub.cause : (sub.cause?.formattedDefault ?? null),
          extra: sub.extra?.type === 'url' ? sub.extra.value : nodeSummary(sub.extra),
        }),
      ),
    }));
  const elements = tableItems('layout-shift-elements')
    .slice(0, MAX_SHIFTS)
    .map((item) => ({
      score: typeof item.score === 'number' ? item.score : null,
      element: nodeSummary(item.node),
    }));

  return { shifts, audit, elements };
}

/** One short log line per shift, for the CI log: `+640 ms 0.121 <selector> [oldRect -> newRect]`. */
export function describeShifts(summary, limit = 3) {
  return summary.shifts.slice(0, limit).map((shift) => {
    const first = shift.impactedNodes[0];
    const where = first?.element?.selector ?? first?.element?.snippet ?? `node ${first?.nodeId ?? '?'}`;
    const move = first?.oldRect && first?.newRect
      ? ` ${JSON.stringify(first.oldRect)} -> ${JSON.stringify(first.newRect)}`
      : '';
    return `+${shift.startMs ?? '?'} ms score=${shift.score.toFixed(3)}${shift.hadRecentInput ? ' (recent input)' : ''} ${where}${move}`;
  });
}
