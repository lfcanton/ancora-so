import { describe, expect, test } from 'vitest';
import { describeShifts, layoutShiftSummary } from '../scripts/lighthouse-shifts.mjs';

const node = (selector: string) => ({
  selector,
  snippet: `<${selector}>`,
  nodeLabel: selector,
});

describe('Lighthouse layout-shift diagnostics', () => {
  test('names each shift with its time, score and moved elements', () => {
    const artifacts = {
      Trace: {
        traceEvents: [
          { name: 'navigationStart', ts: 1_000_000 },
          {
            name: 'LayoutShift',
            ts: 1_640_000,
            args: {
              data: {
                score: 0.12,
                had_recent_input: false,
                impacted_nodes: [
                  { node_id: 7, old_rect: [0, 100, 412, 40], new_rect: [0, 140, 412, 40] },
                ],
              },
            },
          },
          {
            name: 'LayoutShift',
            ts: 2_000_000,
            args: { data: { score: 0.01, had_recent_input: true, impacted_nodes: [] } },
          },
          { name: 'Other', ts: 1_700_000 },
        ],
      },
      TraceElements: [
        { traceEventType: 'layout-shift', nodeId: 7, node: node('main > p.freshness') },
        { traceEventType: 'largest-contentful-paint', nodeId: 9, node: node('h1') },
      ],
    };
    const lhr = {
      audits: {
        'layout-shifts': {
          details: {
            items: [
              {
                score: 0.12,
                node: node('main > p.freshness'),
                subItems: { items: [{ cause: 'Web font loaded', extra: { type: 'url', value: 'https://x/f.woff2' } }] },
              },
            ],
          },
        },
      },
    };
    const summary = layoutShiftSummary(lhr, artifacts);
    expect(summary.shifts).toHaveLength(2);
    expect(summary.shifts[0]).toMatchObject({
      startMs: 640,
      score: 0.12,
      hadRecentInput: false,
      impactedNodes: [
        {
          element: { selector: 'main > p.freshness' },
          oldRect: [0, 100, 412, 40],
          newRect: [0, 140, 412, 40],
        },
      ],
    });
    expect(summary.shifts[1]).toMatchObject({ startMs: 1000, hadRecentInput: true });
    expect(summary.audit[0]).toMatchObject({
      score: 0.12,
      element: { selector: 'main > p.freshness' },
      rootCauses: [{ cause: 'Web font loaded', extra: 'https://x/f.woff2' }],
    });
    const [line] = describeShifts(summary);
    expect(line).toContain('+640 ms');
    expect(line).toContain('score=0.120');
    expect(line).toContain('main > p.freshness');
    expect(line).toContain('[0,100,412,40] -> [0,140,412,40]');
  });

  test('no trace, no audits: an empty summary, never a throw', () => {
    expect(layoutShiftSummary({ audits: {} }, undefined)).toEqual({
      shifts: [],
      audit: [],
      elements: [],
    });
    expect(describeShifts({ shifts: [], audit: [], elements: [] })).toEqual([]);
  });
});
