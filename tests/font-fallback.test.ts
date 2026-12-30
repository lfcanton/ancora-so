// CI-FIX1 (round 5): the Linux Lighthouse run measured CLS 0.121 on `/`. The cause is the Inter web font (font-display: swap): wherever the font stack reaches Inter
// (no -apple-system / SF Pro), text first renders in a fallback of different width and line height, then re-lays out when Inter arrives. The Mac never reaches Inter, so no
// browser test here can show it; this test pins the contract that removes the shift: a fallback face scaled to Inter's metrics, placed right after Inter in the stack.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokens = readFileSync(path.join(root, 'styles', 'tokens.css'), 'utf8');
const globals = readFileSync(path.join(root, 'app', 'globals.css'), 'utf8');
const metrics = JSON.parse(
  readFileSync(path.join(root, 'node_modules', 'next', 'dist', 'server', 'capsize-font-metrics.json'), 'utf8'),
) as Record<string, { ascent: number; descent: number; lineGap: number; unitsPerEm: number; xWidthAvg: number }>;

function percent(block: string, property: string): number {
  const match = new RegExp(`${property}:\\s*([0-9.]+)%`).exec(block);
  if (!match) throw new Error(`${property} missing from the Inter Fallback @font-face`);
  return Number(match[1]);
}

describe('Inter Fallback keeps the font swap from moving the page', () => {
  test('the sans stack puts Inter Fallback right after Inter, before system-ui', () => {
    const stack = /--font-sans:\s*([^;]+);/.exec(tokens)?.[1] ?? '';
    const families = stack.split(',').map((family) => family.trim());
    const inter = families.indexOf('Inter');
    expect(inter).toBeGreaterThan(-1);
    expect(families[inter + 1]).toBe('"Inter Fallback"');
    expect(families.indexOf('system-ui')).toBeGreaterThan(inter + 1);
  });

  test('the fallback face is a local Arial scaled to Inter with the exact metric overrides', () => {
    const block = /@font-face\s*\{[^}]*font-family:\s*"Inter Fallback"[^}]*\}/.exec(globals)?.[0] ?? '';
    expect(block, 'Inter Fallback @font-face is in app/globals.css').not.toBe('');
    expect(block).toContain('local("Arial")');
    expect(block).not.toMatch(/url\(/);
    const inter = metrics.inter;
    const arial = metrics.arial;
    const sizeAdjust = inter.xWidthAvg / inter.unitsPerEm / (arial.xWidthAvg / arial.unitsPerEm);
    const ascent = inter.ascent / inter.unitsPerEm / sizeAdjust;
    const descent = Math.abs(inter.descent) / inter.unitsPerEm / sizeAdjust;
    expect(percent(block, 'size-adjust')).toBeCloseTo(sizeAdjust * 100, 1);
    expect(percent(block, 'ascent-override')).toBeCloseTo(ascent * 100, 1);
    expect(percent(block, 'descent-override')).toBeCloseTo(descent * 100, 1);
    expect(percent(block, 'line-gap-override')).toBe(0);
    expect(inter.lineGap).toBe(0);
  });
});
