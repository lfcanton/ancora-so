import type { Locator } from '@playwright/test';

export interface FocusRingMetrics {
  inset: string;
  ringWidth: number;
  borderWidths: number[];
  /** Spread of each outer box-shadow drawn by the host itself (for example ring-1). */
  shadowWidths: number[];
  /** Visible gaps between each border/shadow outer edge and the ring inner edge, px. */
  gaps: number[];
  ring: string;
  outlineStyle: string;
}

/** Measure the rendered focus ring gap of the host element drawing the ::before ring. */
export async function focusRingMetrics(host: Locator): Promise<FocusRingMetrics> {
  return host.evaluate((node) => {
    const style = getComputedStyle(node);
    const ring = getComputedStyle(node, '::before');
    const rootStyle = getComputedStyle(document.documentElement);
    const ringWidth = parseFloat(
      rootStyle.getPropertyValue('--jb-focus-ring-width'),
    );
    const insetValue = parseFloat(ring.inset);
    const borderWidths = [
      style.borderTopWidth,
      style.borderRightWidth,
      style.borderBottomWidth,
      style.borderLeftWidth,
    ].map(parseFloat);
    const ownShadow = style.boxShadow;
    let shadowEdge = 0;
    if (ownShadow && ownShadow !== 'none') {
      // Split top-level shadow layers so rgb(...) commas stay inside a layer.
      const layers: string[] = [];
      let depth = 0;
      let current = '';
      for (const char of ownShadow) {
        if (char === '(') depth += 1;
        else if (char === ')') depth = Math.max(0, depth - 1);
        if (char === ',' && depth === 0) {
          layers.push(current);
          current = '';
        } else {
          current += char;
        }
      }
      layers.push(current);
      for (const layer of layers) {
        if (/\binset\b/.test(layer)) continue;
        const lengths = layer.match(/-?\d*\.?\d+px/g) ?? [];
        const spread = lengths.length >= 4 ? parseFloat(lengths[3]) : 0;
        if (spread > shadowEdge) shadowEdge = spread;
      }
    }
    const shadowWidths = [shadowEdge, shadowEdge, shadowEdge, shadowEdge];
    return {
      inset: ring.inset,
      ringWidth,
      borderWidths,
      shadowWidths,
      gaps: borderWidths.map(
        (border, index) =>
          -insetValue - ringWidth - border - shadowWidths[index],
      ),
      ring: ring.boxShadow,
      outlineStyle: style.outlineStyle,
    };
  });
}
