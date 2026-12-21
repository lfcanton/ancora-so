import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, test } from 'vitest';
import { colorRoles, contrastRatio, parseTokens } from '../lib/tokens';

const tokensCss = readFileSync(resolve(process.cwd(), 'styles/tokens.css'), 'utf8');
const tokens = parseTokens(tokensCss);

// Row 2 review 2-3: Tailwind's built-in keyword helpers restored after --color-*: initial.
const HELPER_COLOUR_ROLES = ['transparent', 'current'];
const HELPER_COLOUR_KEYS = HELPER_COLOUR_ROLES.map((role) => `color-${role}`);

// docs/design-system.md §0.1 and §4, pinned so a wrong hex fails the suite.
const COLOUR_VALUES: Record<string, { light: string; dark: string }> = {
  'surface-shell': { light: '#f6f7f8', dark: '#111214' },
  'surface-panel': { light: '#fff', dark: '#17181b' },
  'surface-raised': { light: '#fff', dark: '#1d1f23' },
  'surface-well': { light: '#f1f2f4', dark: '#222429' },
  'surface-chosen': { light: '#fff', dark: '#1d1f23' },
  'border-panel': { light: '#ebedf0', dark: '#26282d' },
  'border-hairline': { light: '#e3e6ea', dark: '#2c2e34' },
  'border-float': { light: '#e3e6ea', dark: '#2c2e34' },
  divider: { light: '#ebedf0', dark: '#26282d' },
  'border-field': { light: '#80868f', dark: '#6c717a' },
  'fill-hover': { light: '#f7f8f9', dark: '#1d1f23' },
  'fill-hover-solid': { light: '#f7f8f9', dark: '#1d1f23' },
  'fill-selected': { light: '#eff1f3', dark: '#23252a' },
  'text-primary': { light: '#23262b', dark: '#e6e7e9' },
  'text-secondary': { light: '#565c66', dark: '#a8adb5' },
  'text-tertiary': { light: '#646a74', dark: '#8d929b' },
  'text-placeholder': { light: '#646a74', dark: '#8d929b' },
  'text-destructive': { light: '#c43b3b', dark: '#f07a7a' },
  primary: { light: '#2b2f36', dark: '#e6e7e9' },
  'primary-hover': { light: '#3a3f47', dark: '#d2d4d8' },
  'primary-active': { light: '#1f2227', dark: '#c4c7cc' },
  'primary-foreground': { light: '#fff', dark: '#17181b' },
  'accent-moment': { light: '#6246d6', dark: '#a99bff' },
  'accent-moment-subtle': { light: '#f2effd', dark: '#25213d' },
  'accent-moment-foreground': { light: '#6246d6', dark: '#a99bff' },
  link: { light: '#23262b', dark: '#e6e7e9' },
  'brand-mark': { light: '#0A9396', dark: '#0A9396' },
  'status-green': { light: '#1f7a4a', dark: '#5cc08a' },
  'status-amber': { light: '#9a5b00', dark: '#e0a24a' },
  'status-neutral': { light: '#9aa0a8', dark: '#6c717a' },
  'status-working': { light: '#9aa0a8', dark: '#6c717a' },
  'status-done': { light: '#1f7a4a', dark: '#5cc08a' },
  'status-waiting': { light: '#9a5b00', dark: '#e0a24a' },
  'status-error': { light: '#c43b3b', dark: '#f07a7a' },
  'status-working-foreground': { light: '#17181b', dark: '#fff' },
  'status-done-foreground': { light: '#fff', dark: '#17181b' },
  'status-waiting-foreground': { light: '#fff', dark: '#17181b' },
  'status-error-foreground': { light: '#fff', dark: '#17181b' },
  'freshness-fill': { light: '#9aa0a8', dark: '#6c717a' },
  'focus-ring': { light: '#858b94', dark: '#6a6f78' },
  'focus-halo-cta': { light: '#858b94', dark: '#6a6f78' },
  'focus-field-border': { light: '#80868f', dark: '#6c717a' },
  overlay: { light: '#23262b33', dark: '#00000080' },
};

const RADIUS_VALUES: Record<string, string> = {
  'radius-base': '12px',
  'radius-row': '8px',
  'radius-card': '12px',
  'radius-dialog': '12px',
  'radius-pill': '9999px',
  'radius-tooltip': '6px',
};

const HEIGHT_VALUES: Record<string, string> = {
  'control-height': '28px',
  'control-height-small': '24px',
  'control-height-large': '36px',
  'row-height-list': '44px',
  'row-height-dialog': '36px',
  'row-height-compact': '28px',
  'row-height-settings': '64px',
  'header-height': '44px',
};

const SPACING_STEP_VALUES: Record<string, string> = {
  'spacing-2': '2px',
  'spacing-4': '4px',
  'spacing-6': '6px',
  'spacing-8': '8px',
  'spacing-12': '12px',
  'spacing-16': '16px',
  'spacing-24': '24px',
  'spacing-32': '32px',
  'spacing-48': '48px',
};

const SPACING_ROLE_VALUES: Record<string, string> = {
  'page-top': '16px',
  'page-gutter': '20px',
  'stack-related': '8px',
  'stack-block': '16px',
  'stack-section': '24px',
  'inset-card': '16px',
  'inset-row': '12px',
  'inline-icon': '6px',
  'inline-pair': '4px',
};

// Every role in docs/design-system.md §0.1 that is not reserved or pending.
const COLOUR_ROLES = [
  'surface-shell',
  'surface-panel',
  'surface-raised',
  'surface-well',
  'surface-chosen',
  'border-panel',
  'border-hairline',
  'border-float',
  'divider',
  'fill-hover',
  'fill-hover-solid',
  'fill-selected',
  'text-primary',
  'text-secondary',
  'text-tertiary',
  'text-placeholder',
  'text-destructive',
  'primary',
  'primary-hover',
  'primary-active',
  'primary-foreground',
  'accent-moment',
  'accent-moment-subtle',
  'accent-moment-foreground',
  'link',
  'brand-mark',
  'status-green',
  'status-amber',
  'status-neutral',
  'status-working',
  'status-done',
  'status-waiting',
  'status-error',
  'status-working-foreground',
  'status-done-foreground',
  'status-waiting-foreground',
  'status-error-foreground',
  'freshness-fill',
  'border-field',
  'focus-ring',
  'focus-halo-cta',
  'focus-field-border',
  'overlay',
];

const RESERVED_COLOUR_ROLES = [
  'surface-inset',
  'surface-lifted',
  'surface-sheet',
  'quote-rule',
  'brand',
  'status-orange',
];

const SHADOW_ROLES = ['shadow-panel', 'shadow-raised', 'shadow-float'];
const TEXT_ROLES = [
  'text-2xs',
  'text-xs',
  'text-ui',
  'text-section',
  'text-button-label',
  'text-header-title',
  'text-page-title',
];
const RADIUS_ROLES = [
  'radius-base',
  'radius-row',
  'radius-card',
  'radius-dialog',
  'radius-pill',
  'radius-tooltip',
];
const SPACING_STEPS = ['2', '4', '6', '8', '12', '16', '24', '32', '48'];
const LAYOUT_ROLES = [
  'control-height',
  'control-height-small',
  'control-height-large',
  'row-height-list',
  'row-height-dialog',
  'row-height-compact',
  'row-height-settings',
  'header-height',
  'panel-inset',
  'page-gutter',
  'page-top',
  'measure-reading',
  'empty-width',
  'col-sm',
  'col-md',
  'col-lg',
  'col-xl',
  'col-short',
  'col-words',
  'rail-w',
  'peek-w',
];
const SPACING_ROLES = [
  'stack-related',
  'stack-block',
  'stack-section',
  'inset-card',
  'inset-row',
  'inline-icon',
  'inline-pair',
];
const MOTION_ROLES = ['motion-fast', 'motion-arrive'];
const FOCUS_RING_GEOMETRY: Record<string, string> = {
  'focus-ring-width': '1.5px',
  'focus-ring-offset': '1px',
  'focus-ring-border-width': '1px',
};
const Z_INDEX_ROLES: Record<string, string> = {
  'z-index-sticky': '10',
  'z-index-menu': '20',
  'z-index-sheet': '30',
  'z-index-tooltip': '40',
};

// Colour words that must not appear in a role name. The sister's semantic status
// roles are the one documented exception because §0.1 fixes those names.
const COLOUR_WORDS = [
  'red',
  'orange',
  'amber',
  'yellow',
  'green',
  'blue',
  'indigo',
  'violet',
  'purple',
  'pink',
  'brown',
  'grey',
  'gray',
  'black',
  'white',
  'teal',
  'cyan',
  'magenta',
  'lime',
  'rose',
  'slate',
  'zinc',
  'neutral',
  'stone',
];
const SISTER_STATUS_NAMES = new Set([
  'status-green',
  'status-amber',
  'status-orange',
  'status-neutral',
]);

describe('tokens.css', () => {
  test('defines every non-reserved §0.1 role and all §0.2 scale values', () => {
    for (const role of COLOUR_ROLES) {
      expect(tokens.base[`color-${role}`], `light value for ${role}`).toBeTruthy();
      expect(tokens.dark[`color-${role}`], `dark value for ${role}`).toBeTruthy();
    }

    for (const role of SHADOW_ROLES) expect(tokens.base[role], role).toBeTruthy();
    for (const role of TEXT_ROLES) {
      expect(tokens.base[role], role).toBeTruthy();
      expect(tokens.base[`${role}--line-height`], `${role} line height`).toBeTruthy();
    }
    for (const role of RADIUS_ROLES) expect(tokens.base[role], role).toBeTruthy();
    for (const step of SPACING_STEPS) expect(tokens.base[`spacing-${step}`], `spacing-${step}`).toBeTruthy();
    for (const role of [...LAYOUT_ROLES, ...SPACING_ROLES, ...MOTION_ROLES]) {
      expect(tokens.base[role], role).toBeTruthy();
    }
    for (const [role, value] of Object.entries(FOCUS_RING_GEOMETRY)) {
      expect(tokens.base[role], role).toBe(value);
    }
    for (const [role, value] of Object.entries(Z_INDEX_ROLES)) {
      expect(tokens.base[role], role).toBe(value);
    }
    expect(tokens.base['font-weight-regular']).toBe('400');
    expect(tokens.base['font-weight-medium']).toBe('500');
    expect(tokens.base['font-sans']).toContain('Inter');
    expect(tokens.base['font-brand']).toBe('"Montserrat", var(--jb-font-sans)');
    expect(tokens.base['font-weight-bold']).toBe('700');
    expect(tokens.base['tracking-brand']).toBe('-0.01em');
    expect(tokens.base['color-brand-mark']).toBe('#0A9396');
  });

  test('reserved roles are TODO comments, not invented values', () => {
    for (const role of RESERVED_COLOUR_ROLES) {
      expect(tokens.base[`color-${role}`], role).toBeUndefined();
    }
    expect(tokens.base['shadow-dialog']).toBeUndefined();
    expect(tokens.base['text-display']).toBeUndefined();
    expect(tokens.comments).toContain('TODO');
    expect(tokens.comments).toContain('reserved');
    expect(tokens.comments).toContain('pending J18');
  });

  test('no role name contains a colour word (except sister status hue names)', () => {
    const colourNames = Object.keys(colorRoles(tokens.base));
    const offenders = colourNames.filter((role) => {
      if (SISTER_STATUS_NAMES.has(role)) return false;
      return role.split('-').some((part) => COLOUR_WORDS.includes(part.toLowerCase()));
    });
    expect(offenders).toEqual([]);
  });

  test('text-primary on surface-panel meets WCAG AA in light and dark', () => {
    for (const mode of ['light', 'dark'] as const) {
      const colours = colorRoles(tokens[mode]);
      const ratio = contrastRatio(colours['text-primary'], colours['surface-panel']);
      expect(ratio, `${mode} contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('dark and light overrides cover every colour role with matching values', () => {
    const colourKeys = Object.keys(tokens.base)
      .filter((key) => key.startsWith('color-') && !HELPER_COLOUR_KEYS.includes(key))
      .sort();
    expect(Object.keys(tokens.explicitDark).sort()).toEqual(colourKeys);
    expect(Object.keys(tokens.mediaDark).sort()).toEqual(colourKeys);
    expect(Object.keys(tokens.explicitLight).sort()).toEqual(colourKeys);
    expect(tokens.mediaDark).toEqual(tokens.explicitDark);
    for (const role of COLOUR_ROLES) {
      expect(tokens.explicitLight[`color-${role}`]).toBe(tokens.base[`color-${role}`]);
    }
  });

  test('pins every §0.1 colour role in light and dark', () => {
    for (const [role, expected] of Object.entries(COLOUR_VALUES)) {
      expect(tokens.light[`color-${role}`], `${role} light §0.1`).toBe(expected.light);
      expect(tokens.dark[`color-${role}`], `${role} dark §0.1`).toBe(expected.dark);
      expect(tokens.explicitLight[`color-${role}`], `${role} explicit light`).toBe(
        expected.light,
      );
      expect(tokens.explicitDark[`color-${role}`], `${role} explicit dark`).toBe(
        expected.dark,
      );
      expect(tokens.mediaDark[`color-${role}`], `${role} media dark`).toBe(expected.dark);
    }
    expect(Object.keys(COLOUR_VALUES).sort()).toEqual([...COLOUR_ROLES].sort());
    expect(tokens.base['color-transparent']).toBe('transparent');
    expect(tokens.base['color-current']).toBe('currentColor');
  });

  test('pins every §0.2 radius, height, spacing step and spacing role', () => {
    for (const [role, value] of Object.entries(RADIUS_VALUES)) {
      expect(tokens.base[role], role).toBe(value);
    }
    for (const [role, value] of Object.entries(HEIGHT_VALUES)) {
      expect(tokens.base[role], role).toBe(value);
    }
    for (const [step, value] of Object.entries(SPACING_STEP_VALUES)) {
      expect(tokens.base[step], step).toBe(value);
    }
    for (const [role, value] of Object.entries(SPACING_ROLE_VALUES)) {
      expect(tokens.base[role], role).toBe(value);
    }
    // 20 and 40 leave the spacing scale; page-gutter is the only 20 px role,
    // and it drops to 16 px under 760 px.
    expect(tokens.base['spacing-20']).toBeUndefined();
    expect(tokens.base['spacing-40']).toBeUndefined();
    expect(tokens.base['page-gutter']).toBe('20px');
    expect(tokensCss).toMatch(
      /@media\s*\(max-width:\s*760px\)\s*\{[\s\S]*--jb-page-gutter:\s*16px/,
    );
  });

  test('restores transparent and current and generates their prefixed utilities', async () => {
    const root = process.cwd();
    const compiler = await compile(
      '@import "tailwindcss" prefix(jb);\n@import "./styles/tokens.css";\n@tailwind utilities;',
      {
        base: root,
        loadStylesheet: async (id, base) => {
          const file =
            id === 'tailwindcss'
              ? join(root, 'node_modules/tailwindcss/index.css')
              : resolve(base, id);
          return {
            path: file,
            base: dirname(file),
            content: readFileSync(file, 'utf8'),
          };
        },
      },
    );
    const css = compiler.build(['jb:bg-transparent', 'jb:text-current', 'jb:bg-current']);
    expect(css).toContain('--jb-color-transparent: transparent');
    expect(css).toContain('--jb-color-current: currentColor');
    expect(css).toContain('.jb\\:bg-transparent');
    expect(css).toContain('.jb\\:text-current');
    expect(css).toContain('.jb\\:bg-current');
    expect(css).toMatch(/\.jb\\:bg-transparent\s*\{[^}]*background-color:\s*(transparent|var\(--jb-color-transparent\))/);
    expect(css).toMatch(/\.jb\\:text-current\s*\{[^}]*color:\s*(currentcolor|var\(--jb-color-current\))/i);
    expect(css).toMatch(/\.jb\\:bg-current\s*\{[^}]*background-color:\s*(currentcolor|var\(--jb-color-current\))/i);
  });
});
