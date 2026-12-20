import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-peek]')).toBeVisible();
  await expect(page.locator('[data-peek]')).toHaveAttribute(
    'data-peek-ready',
    'true',
  );
}

function peek(page: Page): Locator {
  return page.locator('[data-peek]');
}

function head(page: Page): Locator {
  return page.locator('[data-peek-head]');
}

async function setPeekScroll(page: Page, top: number) {
  await peek(page).evaluate((node, value) => {
    node.scrollTop = value;
    node.dispatchEvent(new Event('scroll'));
  }, top);
  await expect
    .poll(() => peek(page).evaluate((node) => Math.round(node.scrollTop)))
    .toBe(top);
}

async function measurePeek(page: Page) {
  return peek(page).evaluate((root) => {
    const headEl = root.querySelector<HTMLElement>('[data-peek-head]')!;
    const title = headEl.querySelector<HTMLElement>('[data-facts-title]')!;
    const logo = headEl.querySelector<HTMLElement>('[data-fhead] [data-mark]')!;
    const fsub = headEl.querySelector<HTMLElement>('[data-fsub]')!;
    const receiptWrap = headEl.querySelector<HTMLElement>(
      '[data-ph-main] [data-hcol]',
    )!;
    const receiptChild = receiptWrap.firstElementChild as HTMLElement;
    const primary = headEl.querySelector<HTMLElement>('[data-acts-row] a')!;
    const headStyle = getComputedStyle(headEl);
    const titleStyle = getComputedStyle(title);
    const headRect = headEl.getBoundingClientRect();
    const titleRect = title.getBoundingClientRect();
    const logoRect = logo.getBoundingClientRect();
    const fsubRect = fsub.getBoundingClientRect();
    const primaryRect = primary.getBoundingClientRect();
    const receiptStyle = getComputedStyle(receiptChild);
    const receiptWrapStyle = getComputedStyle(receiptWrap);
    const rootStyle = getComputedStyle(root);
    const rootRect = root.getBoundingClientRect();
    const matrix = titleStyle.transform;
    const scale =
      matrix && matrix !== 'none'
        ? Number(matrix.split('(')[1]?.split(',')[0] ?? '1')
        : 1;
    const fontSize = parseFloat(titleStyle.fontSize);
    return {
      scrollTop: root.scrollTop,
      compress: Number(
        getComputedStyle(root).getPropertyValue('--jb-peek-compress') || '0',
      ),
      compact: root.getAttribute('data-peek-compact'),
      stuck: root.getAttribute('data-peek-stuck'),
      headPaddingTop: headStyle.paddingTop,
      headPaddingBottom: headStyle.paddingBottom,
      headHeight: headRect.height,
      headBoxShadow: headStyle.boxShadow,
      headPosition: headStyle.position,
      rootWidth: rootRect.width,
      rootHeight: rootRect.height,
      rootPosition: rootStyle.position,
      rootTop: rootStyle.top,
      rootX: rootRect.x,
      rootBorderRadius: rootStyle.borderTopLeftRadius,
      rootBoxShadow: rootStyle.boxShadow,
      logoWidth: logoRect.width,
      logoHeight: logoRect.height,
      titleFontSize: fontSize,
      titleLineHeight: titleStyle.lineHeight,
      titleTransform: matrix,
      titleScale: scale,
      titleVisualFontSize: fontSize * scale,
      titleRectHeight: titleRect.height,
      titleWhiteSpace: titleStyle.whiteSpace,
      titleTextOverflow: titleStyle.textOverflow,
      titleHeight: titleStyle.height,
      titleScrollWidth: title.scrollWidth,
      titleClientWidth: title.clientWidth,
      titleScrollHeight: title.scrollHeight,
      titleClientHeight: title.clientHeight,
      titleRectRight: titleRect.right,
      fsubPaddingLeft: getComputedStyle(fsub).paddingLeft,
      fsubHeight: fsubRect.height,
      fsubRectRight: fsubRect.right,
      fsubTextOverflow: getComputedStyle(fsub).textOverflow,
      fsubWhiteSpace: getComputedStyle(fsub).whiteSpace,
      receiptHeight: receiptWrapStyle.height,
      receiptWrapRectHeight: receiptWrap.getBoundingClientRect().height,
      receiptWrapBottom: receiptWrap.getBoundingClientRect().bottom,
      receiptChildHeight: receiptChild.getBoundingClientRect().height,
      receiptChildBottom: receiptChild.getBoundingClientRect().bottom,
      receiptOpacity: receiptStyle.opacity,
      receiptVisibility: receiptWrapStyle.visibility,
      primaryWidth: primaryRect.width,
      primaryHeight: primaryRect.height,
      primaryLeft: primaryRect.left,
      primaryRight: primaryRect.right,
      primaryTop: primaryRect.top,
      navButtonSize: (() => {
        const button = root.querySelector<HTMLElement>(
          '[data-peek-bar] button',
        )!;
        const rect = button.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })(),
      closeButtonSize: (() => {
        const button = root.querySelector<HTMLElement>(
          '[data-peek-bar] button:last-of-type',
        )!;
        const rect = button.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })(),
    };
  });
}

async function measureCompressText(page: Page) {
  return peek(page).evaluate((root) => {
    const measure = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(element);
      const textRect = range.getBoundingClientRect();
      const width = Math.max(
        0,
        Math.min(textRect.right, rect.right) - Math.max(textRect.left, rect.left),
      );
      let visible = '';
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent ?? '';
        for (let index = 0; index < text.length; index += 1) {
          const charRange = document.createRange();
          charRange.setStart(node, index);
          charRange.setEnd(node, index + 1);
          const charRect = charRange.getBoundingClientRect();
          if (
            charRect.width > 0 &&
            charRect.left >= rect.left - 0.5 &&
            charRect.right <= rect.right + 0.5
          ) {
            visible += text[index];
          }
        }
        node = walker.nextNode();
      }
      return { width, visible };
    };
    return {
      title: measure(
        root.querySelector<HTMLElement>('[data-facts-title]')!,
      ),
      fsub: measure(root.querySelector<HTMLElement>('[data-fsub]')!),
    };
  });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`compress progress at 0, 48 and 96 px: logo, title, head height, insets, hairline and full-page shell at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-peek--at-rest');
    const root = peek(page);

    const rest = await measurePeek(page);
    expect(rest.scrollTop).toBe(0);
    expect(rest.compress).toBe(0);
    expect(rest.compact).toBe('false');
    expect(rest.headPosition).toBe('sticky');
    expect(rest.headPaddingTop).toBe('16px');
    expect(rest.headPaddingBottom).toBe('16px');
    expect(rest.headBoxShadow).toBe('none');
    expect(Math.round(rest.logoWidth)).toBe(44);
    expect(Math.round(rest.logoHeight)).toBe(44);
    expect(rest.titleFontSize).toBe(24);
    expect(rest.titleScale).toBe(1);
    // The receipt is fully visible at rest, including the fuse bar.
    expect(rest.receiptWrapRectHeight).toBeCloseTo(rest.receiptChildHeight, 1);
    expect(rest.receiptChildBottom).toBeLessThanOrEqual(
      rest.receiptWrapBottom + 0.5,
    );

    if (viewport.width === 1280) {
      expect(Math.round(rest.rootWidth)).toBe(420);
      expect(rest.rootBorderRadius).toBe('12px');
      expect(rest.rootBoxShadow).toContain('1px');
    } else {
      expect(Math.round(rest.rootWidth)).toBe(390);
      expect(Math.round(rest.rootX)).toBe(0);
      expect(rest.rootBorderRadius).toBe('0px');
      expect(rest.rootBoxShadow).toBe('none');
    }

    await setPeekScroll(page, 48);
    await expect
      .poll(() =>
        peek(page).evaluate((node) =>
          node.style.getPropertyValue('--jb-peek-compress'),
        ),
      )
      .toBe('0.8750');
    const mid = await measurePeek(page);
    expect(mid.compress).toBeCloseTo(0.875, 2);
    expect(mid.headPaddingTop).toBe('12.5px');
    expect(mid.headPaddingBottom).toBe('12.5px');
    expect(Math.round(mid.logoWidth)).toBe(27);
    expect(Math.round(mid.logoHeight)).toBe(27);
    // No font-size reflow: the title stays 24 px and scales by transform.
    expect(mid.titleFontSize).toBe(24);
    expect(mid.titleTransform).not.toBe('none');
    expect(mid.titleScale).toBeCloseTo(0.671875, 3);
    expect(mid.titleVisualFontSize).toBeCloseTo(16.125, 1);
    expect(mid.headBoxShadow).not.toBe('none');
    expect(mid.headHeight).toBeLessThan(rest.headHeight);

    await setPeekScroll(page, 96);
    await expect
      .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-compact')))
      .toBe('true');
    const compact = await measurePeek(page);
    expect(compact.scrollTop).toBe(96);
    expect(compact.compress).toBe(1);
    expect(compact.headPaddingTop).toBe('12px');
    expect(compact.headPaddingBottom).toBe('12px');
    expect(compact.headBoxShadow).not.toBe('none');
    expect(compact.headBoxShadow).toContain('1px');
    expect(compact.headBoxShadow).toContain('rgb(235, 237, 240)');
    expect(Math.round(compact.logoWidth)).toBe(24);
    expect(Math.round(compact.logoHeight)).toBe(24);
    // The title keeps its 24 px layout font and full line height and reaches
    // 15 px by transform only; the box no longer slices descenders (backlog 79).
    expect(compact.titleFontSize).toBe(24);
    expect(compact.titleLineHeight).toBe('32px');
    expect(compact.titleTransform).not.toBe('none');
    expect(compact.titleScale).toBeCloseTo(0.625, 3);
    expect(compact.titleVisualFontSize).toBeCloseTo(15, 1);
    expect(compact.titleWhiteSpace).toBe('nowrap');
    expect(compact.titleTextOverflow).toBe('ellipsis');
    expect(compact.titleHeight).toBe('32px');
    expect(compact.titleClientHeight).toBeGreaterThanOrEqual(32);
    expect(compact.titleScrollHeight).toBeLessThanOrEqual(
      compact.titleClientHeight,
    );
    expect(compact.fsubTextOverflow).toBe('ellipsis');
    expect(compact.fsubWhiteSpace).toBe('nowrap');
    expect(compact.receiptVisibility).toBe('hidden');
    expect(compact.receiptOpacity).toBe('0');
    expect(compact.headHeight).toBeLessThan(mid.headHeight);
    expect(compact.headHeight).toBeLessThan(rest.headHeight);
    // The primary sits on the right of the same row, clear of the left stack,
    // and keeps its size; the nav buttons keep theirs.
    expect(compact.primaryHeight).toBe(28);
    expect(compact.primaryWidth).toBeCloseTo(rest.primaryWidth, 1);
    expect(compact.titleRectRight).toBeLessThanOrEqual(compact.primaryLeft);
    expect(compact.fsubRectRight).toBeLessThanOrEqual(compact.primaryLeft);
    expect(compact.primaryRight).toBeLessThanOrEqual(
      (await root.boundingBox())!.x +
        (await root.boundingBox())!.width -
        16,
    );
    expect(compact.navButtonSize).toEqual({ width: 28, height: 28 });
    expect(compact.closeButtonSize).toEqual({ width: 28, height: 28 });
    expect(rest.navButtonSize).toEqual(compact.navButtonSize);
    expect(rest.primaryWidth).toBeCloseTo(compact.primaryWidth, 1);

    // Scrolling back to the top restores the rest layout and hides the hairline.
    await setPeekScroll(page, 0);
    await expect
      .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-stuck')))
      .toBe('false');
    const back = await measurePeek(page);
    expect(back.headPaddingTop).toBe('16px');
    expect(back.headPaddingBottom).toBe('16px');
    expect(back.headBoxShadow).toBe('none');
    expect(Math.round(back.logoWidth)).toBe(44);
    expect(back.titleFontSize).toBe(24);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] Peek compress @${viewport.width}: rest logo=${rest.logoWidth}x${rest.logoHeight} title=${rest.titleFontSize}/${rest.titleLineHeight} head=${rest.headHeight.toFixed(1)} pad=${rest.headPaddingTop}/${rest.headPaddingBottom} shadow=${rest.headBoxShadow}; mid logo=${mid.logoWidth.toFixed(1)} title=${mid.titleFontSize}x${mid.titleScale.toFixed(4)}=${mid.titleVisualFontSize.toFixed(1)} head=${mid.headHeight.toFixed(1)} pad=${mid.headPaddingTop}/${mid.headPaddingBottom}; compact logo=${compact.logoWidth}x${compact.logoHeight} title=${compact.titleFontSize}x${compact.titleScale.toFixed(4)}=${compact.titleVisualFontSize.toFixed(1)}/${compact.titleLineHeight} box=${compact.titleClientHeight}/${compact.titleScrollHeight} head=${compact.headHeight.toFixed(1)} pad=${compact.headPaddingTop}/${compact.headPaddingBottom} shadow="${compact.headBoxShadow}" primary=${compact.primaryWidth.toFixed(1)}x${compact.primaryHeight} nav=${compact.navButtonSize.width}x${compact.navButtonSize.height}; root=${Math.round(rest.rootWidth)}x${Math.round(rest.rootHeight)} radius=${rest.rootBorderRadius} overflow=${overflow}`,
    );
  });
}

test('long title keeps its full accessible name and shows one ellipsised 15 px line when compressed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-peek--long-title');
  const fullTitle =
    'Senior Product Designer, growth and monetisation platforms, remote across Europe and North America';
  const heading = page.getByRole('heading', { level: 2, name: fullTitle });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveAttribute('title', fullTitle);
  await expect(heading).toHaveText(fullTitle);
  const rest = await measurePeek(page);
  expect(rest.titleFontSize).toBe(24);
  expect(rest.titleRectHeight).toBeCloseTo(32, 0);
  expect(rest.titleWhiteSpace).toBe('nowrap');
  expect(rest.titleTextOverflow).toBe('ellipsis');
  expect(rest.titleScrollWidth).toBeGreaterThan(rest.titleClientWidth);

  await setPeekScroll(page, 96);
  await expect
    .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-compact')))
    .toBe('true');
  const compact = await measurePeek(page);
  expect(compact.titleFontSize).toBe(24);
  expect(compact.titleLineHeight).toBe('32px');
  expect(compact.titleClientHeight).toBeGreaterThanOrEqual(
    compact.titleScrollHeight,
  );
  expect(compact.titleScale).toBeCloseTo(0.625, 3);
  expect(compact.titleVisualFontSize).toBeCloseTo(15, 1);
  expect(compact.titleTextOverflow).toBe('ellipsis');
  expect(compact.titleWhiteSpace).toBe('nowrap');
  expect(compact.titleScrollWidth).toBeGreaterThan(compact.titleClientWidth);
  await expect(heading).toBeVisible();
  await expect(heading).toHaveText(fullTitle);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  console.log(
    `[geometry] Peek long title: rest=${rest.titleRectHeight.toFixed(1)}px compact title=${compact.titleFontSize}x${compact.titleScale.toFixed(4)}=${compact.titleVisualFontSize.toFixed(1)}/${compact.titleLineHeight} box=${compact.titleClientHeight} scrollH=${compact.titleScrollHeight} scroll=${compact.titleScrollWidth}>${compact.titleClientWidth} ellipsis=${compact.titleTextOverflow} overflow=${overflow}`,
  );
});

test('mid-compress, compressed, first, last, closed, dark and 390 story states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });

  await openStory(page, 'product-peek--compressed');
  await expect
    .poll(() => peek(page).evaluate((node) => Math.round(node.scrollTop)))
    .toBe(96);
  await expect
    .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-compact')))
    .toBe('true');
  const compressed = await measurePeek(page);
  expect(compressed.headPaddingTop).toBe('12px');
  expect(compressed.headPaddingBottom).toBe('12px');
  expect(Math.round(compressed.logoWidth)).toBe(24);

  await openStory(page, 'product-peek--mid-compress');
  await expect
    .poll(() => peek(page).evaluate((node) => Math.round(node.scrollTop)))
    .toBe(48);
  await expect
    .poll(() =>
      peek(page).evaluate((node) =>
        node.style.getPropertyValue('--jb-peek-compress'),
      ),
    )
    .toBe('0.8750');
  const mid = await measurePeek(page);
  expect(mid.compress).toBeCloseTo(0.875, 2);
  expect(mid.compact).toBe('false');
  expect(mid.headPaddingTop).toBe('12.5px');

  await openStory(page, 'product-peek--first-role');
  await expect(page.locator('[data-peek-position]')).toHaveText('1 of 3');
  await expect(
    page.getByRole('button', { name: 'Previous role' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next role' })).toBeEnabled();

  await openStory(page, 'product-peek--last-role');
  await expect(page.locator('[data-peek-position]')).toHaveText('3 of 3');
  await expect(page.getByRole('button', { name: 'Next role' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Previous role' })).toBeEnabled();

  await openStory(page, 'product-peek--closed-job');
  await expect(
    page.getByRole('heading', { level: 2, name: /Senior Product Designer, Checkout/ }),
  ).toBeVisible();
  await expect(page.locator('[data-peek-position]')).toHaveText('1 of 1');
  await expect(page.getByRole('link', { name: /Open posting/ })).toHaveCount(0);

  await openStory(page, 'product-peek--dark');
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute('data-theme')),
    )
    .toBe('dark');
  const darkHead = await head(page).evaluate((node) => {
    const style = getComputedStyle(node);
    const title = getComputedStyle(
      node.querySelector('[data-facts-title]')!,
    );
    const root = getComputedStyle(
      document.querySelector('[data-peek]')!,
    );
    return {
      background: style.backgroundColor,
      titleColor: title.color,
      rootBackground: root.backgroundColor,
      rootShadow: root.boxShadow,
    };
  });
  expect(darkHead.background).toBe('rgb(29, 31, 35)');
  expect(darkHead.rootBackground).toBe('rgb(29, 31, 35)');
  expect(darkHead.titleColor).toBe('rgb(230, 231, 233)');
  expect(darkHead.rootShadow).toContain('rgb(44, 46, 52)');
  console.log(
    `[geometry] Peek stories: compressed logo=${compressed.logoWidth} pad=${compressed.headPaddingTop}/${compressed.headPaddingBottom}; mid c=${mid.compress} logo=${mid.logoWidth.toFixed(1)}; dark bg=${darkHead.rootBackground} shadow=${darkHead.rootShadow}`,
  );
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`aria names, tooltips, Tab order, no trap, J/K and Esc with focus return at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-peek--at-rest');
    const aside = page.getByRole('complementary', { name: 'Role details' });
    await expect(aside).toBeVisible();
    await expect(page.locator('[data-peek-position]')).toHaveText('2 of 3');
    await expect(page.getByRole('button', { name: 'Previous role' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next role' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close details' })).toBeVisible();

    for (const [name, tooltipText] of [
      ['Previous role', 'Previous (K)'],
      ['Next role', 'Next (J)'],
      ['Close details', 'Close (Esc)'],
    ] as const) {
      const button = page.getByRole('button', { name });
      await button.focus();
      await expect(page.getByRole('tooltip')).toHaveText(tooltipText);
    }

    // Opening focuses the heading programmatically with no focus ring.
    await openStory(page, 'product-peek--at-rest');
    const focusedTitle = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (!active) return null;
      const style = getComputedStyle(active);
      return {
        isTitle: active.matches('[data-facts-title]'),
        tabIndex: active.getAttribute('tabindex'),
        outlineStyle: style.outlineStyle,
      };
    });
    expect(focusedTitle).toEqual({
      isTitle: true,
      tabIndex: '-1',
      outlineStyle: 'none',
    });

    // Tab order: nav, close, primary, body; the list stays reachable.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Previous role' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Next role' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Close details' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Open posting · Berlin' })).toBeFocused();

    await openStory(page, 'product-peek--at-rest');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Previous role' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(
      page.locator('[data-row-list] a[data-row-link]'),
    ).toHaveCount(3);
    const activeAfterShiftTab = await page.evaluate(() =>
      Boolean(
        (document.activeElement as HTMLElement | null)?.closest(
          '[data-row-list] a[data-row-link]',
        ),
      ),
    );
    expect(activeAfterShiftTab).toBe(true);

    // J and K from the peek heading move through the list and focus the new heading.
    await openStory(page, 'product-peek--at-rest');
    await page.keyboard.press('j');
    await expect(page.locator('[data-peek-position]')).toHaveText('3 of 3');
    await expect(page.locator('[data-peek-position-status]')).toHaveText(
      'Role 3 of 3',
    );
    await expect(
      page.getByRole('heading', { level: 2, name: /Senior Product Designer, growth/ }),
    ).toBeFocused();
    await page.keyboard.press('j');
    await expect(page.locator('[data-peek-position]')).toHaveText('3 of 3');
    await page.keyboard.press('k');
    await expect(page.locator('[data-peek-position]')).toHaveText('2 of 3');
    await page.keyboard.press('k');
    await expect(page.locator('[data-peek-position]')).toHaveText('1 of 3');
    await expect(page.getByRole('button', { name: 'Previous role' })).toBeDisabled();
    await page.keyboard.press('k');
    await expect(page.locator('[data-peek-position]')).toHaveText('1 of 3');

    // From the list row: J advances and Esc closes, returning focus to the row link.
    await openStory(page, 'product-peek--at-rest');
    await page.locator('[data-row-list] a[data-row-link]').nth(1).focus();
    await page.keyboard.press('j');
    await expect(page.locator('[data-peek-position]')).toHaveText('3 of 3');
    const selectedRowTitle = await page
      .locator('[data-row-list] [data-row][aria-current="true"]')
      .textContent();
    expect(selectedRowTitle).toContain('Senior Product Designer, growth');
    await page.keyboard.press('Escape');
    await expect(peek(page)).toHaveCount(0);
    const returnedFocus = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      return {
        rowLink: Boolean(active?.matches('a[data-row-link]')),
        inList: Boolean(active?.closest('[data-row-list]')),
        text: active?.textContent?.trim() ?? '',
      };
    });
    expect(returnedFocus.rowLink).toBe(true);
    expect(returnedFocus.inList).toBe(true);
    expect(returnedFocus.text).toContain('Senior Product Designer, growth');

    // Close button also returns focus to the row link.
    await openStory(page, 'product-peek--at-rest');
    await page.getByRole('button', { name: 'Close details' }).click();
    await expect(peek(page)).toHaveCount(0);
    const closeFocus = await page.evaluate(() =>
      Boolean(
        (document.activeElement as HTMLElement | null)?.matches('a[data-row-link]'),
      ),
    );
    expect(closeFocus).toBe(true);
    console.log(
      `[geometry] Peek keyboard @${viewport.width}: focus heading tabindex=-1 outline=none; Tab order prev>next>close>primary>body; Shift+Tab reaches list row; J/K/Esc update and return focus to row link`,
    );
  });

  test(`no J/K or Esc while typing in an input at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-peek--at-rest');
    const input = page.getByRole('searchbox', { name: 'Search roles' });
    await input.focus();
    await page.keyboard.type('jk');
    expect(await input.inputValue()).toBe('jk');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-peek-position]')).toHaveText('2 of 3');
    await expect(peek(page)).toHaveCount(1);
    await expect(
      page.getByRole('heading', { level: 2, name: /Staff Product Designer, Design Systems/ }),
    ).toBeVisible();

    await page.locator('[data-facts-title]').focus();
    await page.keyboard.press('j');
    await expect(page.locator('[data-peek-position]')).toHaveText('3 of 3');
    await page.keyboard.press('Escape');
    await expect(peek(page)).toHaveCount(0);
    const focusReturned = await page.evaluate(() =>
      Boolean(
        (document.activeElement as HTMLElement | null)?.matches('a[data-row-link]'),
      ),
    );
    expect(focusReturned).toBe(true);
    console.log(
      `[geometry] Peek typing @${viewport.width}: input kept "jk", peek stayed open at 2 of 3; J and Esc work from heading and focus returns to row link`,
    );
  });

  test(`reduced motion compresses instantly at the 96 px end state at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openStory(page, 'product-peek--at-rest');
    await setPeekScroll(page, 48);
    const half = await measurePeek(page);
    expect(half.compress).toBe(0);
    expect(half.compact).toBe('false');
    expect(Math.round(half.logoWidth)).toBe(44);
    expect(half.titleFontSize).toBe(24);

    await setPeekScroll(page, 96);
    await expect
      .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-compact')))
      .toBe('true');
    const compact = await measurePeek(page);
    expect(compact.compress).toBe(1);
    expect(Math.round(compact.logoWidth)).toBe(24);
    expect(compact.titleFontSize).toBe(24);
    expect(compact.titleScale).toBeCloseTo(0.625, 3);
    expect(compact.titleVisualFontSize).toBeCloseTo(15, 1);
    expect(compact.headPaddingTop).toBe('12px');
    expect(compact.headPaddingBottom).toBe('12px');

    await setPeekScroll(page, 0);
    await expect
      .poll(() => peek(page).evaluate((node) => node.getAttribute('data-peek-compact')))
      .toBe('false');
    const rest = await measurePeek(page);
    expect(Math.round(rest.logoWidth)).toBe(44);
    expect(rest.titleFontSize).toBe(24);
    console.log(
      `[geometry] Peek reduced motion @${viewport.width}: @48 compress=${half.compress} logo=${half.logoWidth.toFixed(1)} title=${half.titleFontSize}; @96 compress=${compact.compress} logo=${compact.logoWidth} title=${compact.titleVisualFontSize.toFixed(1)}; @0 logo=${rest.logoWidth}`,
    );
  });
}


for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  for (const story of [
    { id: 'product-peek--long-title', label: 'long title' },
    { id: 'product-peek--at-rest', label: 'standard' },
  ] as const) {
    test(`compress text is continuous at 88, 92, 95 and 96 px at ${viewport.width} (${story.label})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await openStory(page, story.id);
      const samples: Array<{
        top: number;
        title: { width: number; visible: string };
        fsub: { width: number; visible: string };
      }> = [];
      for (const top of [88, 92, 95, 96]) {
        await setPeekScroll(page, top);
        await peek(page).evaluate(
          () =>
            new Promise<void>((resolve) => {
              window.requestAnimationFrame(() =>
                window.requestAnimationFrame(() => resolve()),
              );
            }),
        );
        const measured = await measureCompressText(page);
        samples.push({ top, ...measured });
      }
      for (const key of ['title', 'fsub'] as const) {
        for (let index = 1; index < samples.length; index += 1) {
          const delta = Math.abs(
            samples[index][key].width - samples[index - 1][key].width,
          );
          expect(
            delta,
            `${key} visible width changed ${delta.toFixed(2)} px from ${samples[index - 1].top} to ${samples[index].top} px`,
          ).toBeLessThan(4);
        }
        expect(samples[2][key].visible).toBe(samples[3][key].visible);
        expect(samples[2][key].visible.length).toBeGreaterThan(0);
      }
      console.log(
        `[geometry] Peek compress text @${viewport.width} ${story.label}: ${samples
          .map(
            (sample) =>
              `@${sample.top} title=${sample.title.width.toFixed(2)} "${sample.title.visible}" company=${sample.fsub.width.toFixed(2)} "${sample.fsub.visible}"`,
          )
          .join(' | ')}`,
      );
    });
  }
}

test('primary never covers the title or company line during the compress at 320, 390 and 1280', async ({
  page,
}) => {
  for (const width of [320, 390, 1280] as const) {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-peek--at-rest');
    const result = await peek(page).evaluate(async (root) => {
      const overlaps: Array<{
        top: number;
        overlapCompany: number;
        overlapTitle: number;
      }> = [];
      for (let top = 0; top <= 96; top += 4) {
        root.scrollTop = top;
        root.dispatchEvent(new Event('scroll'));
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() =>
            window.requestAnimationFrame(() => resolve()),
          );
        });
        const primary = root
          .querySelector<HTMLElement>('[data-acts-row] a')!
          .getBoundingClientRect();
        const company = root
          .querySelector<HTMLElement>('[data-fsub]')!
          .getBoundingClientRect();
        const title = root
          .querySelector<HTMLElement>('[data-facts-title]')!
          .getBoundingClientRect();
        const area = (a: DOMRect, b: DOMRect) => {
          const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return width > 0.05 && height > 0.05 ? width * height : 0;
        };
        const overlapCompany = area(primary, company);
        const overlapTitle = area(primary, title);
        if (overlapCompany > 0 || overlapTitle > 0) {
          overlaps.push({
            top,
            overlapCompany: Number(overlapCompany.toFixed(1)),
            overlapTitle: Number(overlapTitle.toFixed(1)),
          });
        }
      }
      return {
        overlaps,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      };
    });
    expect(result.overlaps).toEqual([]);
    expect(result.scrollWidth).toBeLessThanOrEqual(result.clientWidth);
    console.log(
      `[geometry] Peek primary overlap sweep @${width}: overlaps=${result.overlaps.length} overflow=${result.scrollWidth - result.clientWidth}`,
    );
  }
});

test('Prev, Next and Close have 44 x 44 touch hit boxes at 390 and Prev/Next do not overlap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, 'product-peek--at-rest');
  const metrics = await page.evaluate(() => {
    const root = document.querySelector('[data-peek]')!;
    function measure(label: string) {
      const element = root.querySelector(
        `[data-peek-bar] button[aria-label="${label}"]`,
      );
      if (!element) throw new Error(`missing ${label}`);
      const rect = element.getBoundingClientRect();
      const after = getComputedStyle(element, '::after');
      const px = (value: string) =>
        value === 'auto' || value === '' ? 0 : parseFloat(value) || 0;
      const left = rect.left + px(after.left);
      const right = rect.right - px(after.right);
      const top = rect.top + px(after.top);
      const bottom = rect.bottom - px(after.bottom);
      return {
        visual: { width: rect.width, height: rect.height },
        hit: {
          left,
          right,
          top,
          bottom,
          width: right - left,
          height: bottom - top,
        },
      };
    }
    return {
      prev: measure('Previous role'),
      next: measure('Next role'),
      close: measure('Close details'),
    };
  });
  for (const key of ['prev', 'next', 'close'] as const) {
    expect(metrics[key].hit.width).toBeGreaterThanOrEqual(44);
    expect(metrics[key].hit.height).toBeGreaterThanOrEqual(44);
    expect(metrics[key].visual).toEqual({ width: 28, height: 28 });
  }
  expect(metrics.prev.hit.right).toBeLessThanOrEqual(metrics.next.hit.left);
  console.log(
    `[geometry] Peek touch hit areas @390: prev=${metrics.prev.hit.width}x${metrics.prev.hit.height} [${metrics.prev.hit.left.toFixed(1)},${metrics.prev.hit.right.toFixed(1)}] next=${metrics.next.hit.width}x${metrics.next.hit.height} [${metrics.next.hit.left.toFixed(1)},${metrics.next.hit.right.toFixed(1)}] close=${metrics.close.hit.width}x${metrics.close.hit.height} gap=${(metrics.next.hit.left - metrics.prev.hit.right).toFixed(1)}`,
  );
});

test('breakpoint is under 900 px exactly: 899 is full page and 900 is the sticky 420 panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 899, height: 900 });
  await openStory(page, 'product-peek--at-rest');
  const under = await measurePeek(page);
  expect(under.rootPosition).toBe('static');
  expect(under.rootBorderRadius).toBe('0px');
  expect(under.rootBoxShadow).toBe('none');
  expect(Math.round(under.rootWidth)).toBe(899);

  await page.setViewportSize({ width: 900, height: 900 });
  await openStory(page, 'product-peek--at-rest');
  const at = await measurePeek(page);
  expect(at.rootPosition).toBe('sticky');
  expect(at.rootTop).toBe('52px');
  expect(at.rootBorderRadius).toBe('12px');
  expect(at.rootBoxShadow).toContain('1px');
  expect(Math.round(at.rootWidth)).toBe(420);
  console.log(
    `[geometry] Peek breakpoint: @899 position=${under.rootPosition} width=${Math.round(under.rootWidth)} radius=${under.rootBorderRadius} shadow=${under.rootBoxShadow}; @900 position=${at.rootPosition} top=${at.rootTop} width=${Math.round(at.rootWidth)} radius=${at.rootBorderRadius} shadow=${at.rootBoxShadow}`,
  );
});

test('axe reports 0 serious/critical across Peek stories at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const stories = [
    'product-peek--at-rest',
    'product-peek--compressed',
    'product-peek--mid-compress',
    'product-peek--first-role',
    'product-peek--last-role',
    'product-peek--closed-job',
    'product-peek--long-title',
    'product-peek--dark',
    'product-peek--width-390',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of stories) {
      await openStory(page, id);
      if (id === 'product-peek--dark') {
        await expect
          .poll(() =>
            page.evaluate(() =>
              document.documentElement.getAttribute('data-theme'),
            ),
          )
          .toBe('dark');
      }
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter(
        (violation) =>
          violation.impact === 'serious' || violation.impact === 'critical',
      );
      expect(
        serious.map((violation) => `${violation.id}: ${violation.help}`),
        `${id} @${width} axe serious/critical`,
      ).toEqual([]);
      if (results.violations.length > 0) {
        console.log(
          `[axe] ${id} @${width}: ${results.violations
            .map((violation) => `${violation.id}(${violation.impact})`)
            .join(', ')}`,
        );
      }
    }
  }
  console.log('[axe] Peek stories @1280 and @390: 0 serious/critical');
});
