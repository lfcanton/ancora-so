import { ESLint, type Linter } from 'eslint';
import { parser } from 'typescript-eslint';
import { describe, expect, test } from 'vitest';
import { tokenCheckConfigs } from '../eslint/token-check.mjs';

const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: tokenCheckConfigs.map((config) => ({
    ...config,
    files: ['lint-fixtures/**/*.{ts,tsx}'],
    languageOptions: { parser },
  })) as unknown as Linter.Config[],
});

async function lintFixture(file: string) {
  const [result] = await eslint.lintFiles([`lint-fixtures/${file}`]);
  return result;
}

describe('token check', () => {
  test('bad fixture fails with arbitrary values, palette classes and inline style literals', async () => {
    const result = await lintFixture('bad-fixture.tsx');
    const messages = result.messages;
    const ruleIds = new Set(messages.map((message) => message.ruleId));
    expect(ruleIds.has('token-check/no-raw-token-values')).toBe(true);

    const byMessage = (pattern: RegExp) =>
      messages.filter((message) => pattern.test(message.message));

    const arbitrary = byMessage(/arbitrary utility value/);
    expect(arbitrary.length).toBeGreaterThanOrEqual(5);
    for (const classValue of [
      'jb:p-[13px]',
      'jb:rounded-[10px]',
      'jb:bg-[#fff]',
      'jb:text-[rgb(35,38,43)]',
      'jb:w-[37px]',
    ]) {
      expect(arbitrary.some((message) => message.message.includes(`"${classValue}"`))).toBe(
        true,
      );
    }

    const palette = byMessage(/raw Tailwind palette class/);
    for (const classValue of ['jb:bg-red-500', 'jb:text-gray-700', 'jb:border-slate-200']) {
      expect(palette.some((message) => message.message.includes(`"${classValue}"`))).toBe(true);
    }

    // 1b-1: strings outside className/cn — variant maps, module constants,
    // templates in variables, arrays joined with .join(), .concat() and cva().
    const classStringCases = [
      { pattern: /arbitrary utility value/, value: 'jb:p-[7px]' },
      { pattern: /raw Tailwind palette class/, value: 'jb:bg-lime-500' },
      { pattern: /arbitrary utility value/, value: 'jb:rounded-[11px]' },
      { pattern: /arbitrary utility value/, value: 'jb:gap-[11px]' },
      { pattern: /arbitrary utility value/, value: 'jb:mt-[9px]' },
      { pattern: /raw Tailwind palette class/, value: 'jb:text-cyan-500' },
      { pattern: /arbitrary utility value/, value: 'jb:border-[1.5px]' },
      { pattern: /arbitrary utility value/, value: 'jb:mb-[5px]' },
      { pattern: /arbitrary utility value/, value: 'jb:p-[15px]' },
      { pattern: /raw Tailwind palette class/, value: 'jb:bg-violet-500' },
    ];
    for (const { pattern, value } of classStringCases) {
      expect(
        byMessage(pattern).some((message) => message.message.includes(`"${value}"`)),
      ).toBe(true);
    }

    // 1b-5: arbitrary var() utility names the Tailwind 4 theme-variable form.
    const themeVar = byMessage(/theme-variable form/);
    expect(
      themeVar.some(
        (message) =>
          message.message.includes('"jb:bg-[var(--x)]"') &&
          message.message.includes('"jb:bg-(--x)"'),
      ),
    ).toBe(true);

    // 1b-2: named colours, transparent and currentColor in inline style.
    const inlineStyle = byMessage(/inline style/);
    expect(inlineStyle.length).toBeGreaterThanOrEqual(5);
    expect(inlineStyle.some((message) => /raw colour/.test(message.message))).toBe(true);
    expect(inlineStyle.some((message) => /raw px value/.test(message.message))).toBe(true);

    const inlineColour = byMessage(/raw colour/);
    for (const colourValue of [
      '"#23262b"',
      '"rgb(255, 255, 255)"',
      '"hsl(210 10% 50%)"',
      '"red"',
      '"white"',
      '"black"',
      '"rebeccapurple"',
      '"transparent"',
      '"currentColor"',
      '"beige"',
    ]) {
      expect(inlineColour.some((message) => message.message.includes(colourValue))).toBe(
        true,
      );
    }

    // 1b-2: non-zero numeric values for raw size/spacing properties fail.
    const numericStyleCases = [
      { property: 'gap', value: '8' },
      { property: 'width', value: '18' },
      { property: 'height', value: '18' },
      { property: 'inset', value: '4' },
      { property: 'fontSize', value: '14' },
      { property: 'lineHeight', value: '1.5' },
      { property: 'borderRadius', value: '8' },
      { property: 'borderWidth', value: '2' },
    ];
    for (const { property, value } of numericStyleCases) {
      expect(
        inlineStyle.some(
          (message) =>
            message.message.includes(`"${value}"`) &&
            message.message.includes(`"${property}"`) &&
            /raw px value/.test(message.message),
        ),
      ).toBe(true);
    }

    // 1b-3: SVG colour attributes.
    const svgColour = byMessage(/SVG/);
    const svgCases = [
      { attribute: 'fill', value: '"#fff"' },
      { attribute: 'stroke', value: '"red"' },
      { attribute: 'fill', value: '"rgb(1, 2, 3)"' },
      { attribute: 'color', value: '"hsl(0 0% 0%)"' },
      { attribute: 'fill', value: '"rebeccapurple"' },
      { attribute: 'stopColor', value: '"#000"' },
    ];
    for (const { attribute, value } of svgCases) {
      expect(
        svgColour.some(
          (message) =>
            message.message.includes(`"${attribute}"`) &&
            message.message.includes(value),
        ),
      ).toBe(true);
    }
  });

  test('good fixture passes cleanly', async () => {
    const result = await lintFixture('good-fixture.tsx');
    expect(result.messages).toEqual([]);
    expect(result.errorCount).toBe(0);
    expect(result.warningCount).toBe(0);
  });
});
