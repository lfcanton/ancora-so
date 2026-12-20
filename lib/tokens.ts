/**
 * Parser and colour maths for styles/tokens.css.
 *
 * Used by the token unit tests and by the Foundations catalogue stories, so
 * the catalogue shows the real values from the token file rather than copies.
 */

export type TokenValues = Record<string, string>;

export interface ParsedTokens {
  /** Values declared in `@theme`, keyed by Tailwind theme key (e.g. `color-surface-panel`). */
  base: TokenValues;
  /** Colour overrides from `@media (prefers-color-scheme: dark)`. */
  mediaDark: TokenValues;
  /** Explicit overrides from `:root[data-theme="dark"]`. */
  explicitDark: TokenValues;
  /** Explicit overrides from `:root[data-theme="light"]`. */
  explicitLight: TokenValues;
  /** Resolved light-theme values. */
  light: TokenValues;
  /** Resolved dark-theme values. */
  dark: TokenValues;
  /** All comments in the file, joined by newlines. */
  comments: string;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function findBlockEnd(css: string, openBrace: number): number {
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    const char = css[i];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractBlock(css: string, pattern: RegExp): string | null {
  const match = pattern.exec(css);
  if (!match) return null;
  const openBrace = match.index + match[0].lastIndexOf('{');
  const end = findBlockEnd(css, openBrace);
  if (end === -1) return null;
  return css.slice(openBrace + 1, end);
}

function parseDeclarations(body: string): TokenValues {
  const values: TokenValues = {};
  const declaration = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match = declaration.exec(body);
  while (match) {
    const rawName = match[1].toLowerCase();
    const name = rawName.startsWith('jb-') ? rawName.slice(3) : rawName;
    values[name] = match[2].trim().replace(/\s+/g, ' ');
    match = declaration.exec(body);
  }
  return values;
}

export function parseTokens(css: string): ParsedTokens {
  const comments = [...css.matchAll(/\/\*([\s\S]*?)\*\//g)]
    .map((match) => match[1].trim())
    .join('\n');
  const cleaned = stripComments(css);

  const themeBody = extractBlock(cleaned, /@theme\b[^{]*\{/);
  if (!themeBody) throw new Error('No @theme block found in tokens.css');
  const base = parseDeclarations(themeBody);

  const mediaBody = extractBlock(
    cleaned,
    /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/,
  );
  const mediaDark = mediaBody ? parseDeclarations(mediaBody) : {};

  const explicitDarkBody = extractBlock(
    cleaned,
    /:root\[data-theme=["']dark["']\]\s*\{/,
  );
  const explicitLightBody = extractBlock(
    cleaned,
    /:root\[data-theme=["']light["']\]\s*\{/,
  );
  const explicitDark = explicitDarkBody ? parseDeclarations(explicitDarkBody) : {};
  const explicitLight = explicitLightBody ? parseDeclarations(explicitLightBody) : {};

  return {
    base,
    mediaDark,
    explicitDark,
    explicitLight,
    light: { ...base, ...explicitLight },
    dark: { ...base, ...mediaDark, ...explicitDark },
    comments,
  };
}

export function colorRoles(values: TokenValues): TokenValues {
  const colours: TokenValues = {};
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith('color-')) colours[key.slice('color-'.length)] = value;
  }
  return colours;
}

export interface RGB {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseColor(value: string): RGB {
  const trimmed = value.trim();
  const match = /^#([0-9a-f]{3,8})$/i.exec(trimmed);
  if (!match) throw new Error(`Not a hex colour: ${value}`);
  const hex = match[1];
  if (hex.length === 3 || hex.length === 4) {
    const channels = hex.split('').map((char) => parseInt(char + char, 16));
    return {
      r: channels[0],
      g: channels[1],
      b: channels[2],
      a: hex.length === 4 ? channels[3] / 255 : 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    const channels: number[] = [];
    for (let i = 0; i < hex.length; i += 2) {
      channels.push(parseInt(hex.slice(i, i + 2), 16));
    }
    return {
      r: channels[0],
      g: channels[1],
      b: channels[2],
      a: hex.length === 8 ? channels[3] / 255 : 1,
    };
  }
  throw new Error(`Unsupported hex colour: ${value}`);
}

function compositeOver(foreground: RGB, background: RGB): RGB {
  const alpha = foreground.a;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    a: 1,
  };
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: RGB): number {
  return (
    0.2126 * channelLuminance(rgb.r) +
    0.7152 * channelLuminance(rgb.g) +
    0.0722 * channelLuminance(rgb.b)
  );
}

/** WCAG 2.2 contrast ratio between two hex colours (foreground may carry alpha). */
export function contrastRatio(foreground: string, background: string): number {
  const bg = parseColor(background);
  const fg = parseColor(foreground);
  const composed = fg.a < 1 ? compositeOver(fg, bg) : fg;
  const l1 = relativeLuminance(composed);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function formatContrast(ratio: number): string {
  return `${ratio.toFixed(2)}:1`;
}
