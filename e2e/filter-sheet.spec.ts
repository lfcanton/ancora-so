import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function focusableState(page: Page) {
  return page.evaluate((selector) => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) {
      return { labels: [] as string[], activeIndex: -1, activeInside: false };
    }
    const elements = Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(
      (element) => {
        if (element.tabIndex < 0) return false;
        if (element.hasAttribute('disabled')) return false;
        if (element.getAttribute('aria-disabled') === 'true') return false;
        if (element.closest('[hidden]')) return false;
        if (element.closest('[inert]')) return false;
        return true;
      },
    );
    const labels = elements.map((element) => {
      const labelledBy = element.getAttribute('aria-labelledby');
      const labelledText = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
            .trim()
        : '';
      const labelsText =
        element instanceof HTMLInputElement
          ? Array.from(element.labels ?? [])
              .map((label) => (label.textContent ?? '').trim())
              .join(' ')
          : '';
      return (
        element.getAttribute('aria-label') ||
        labelledText ||
        labelsText ||
        (element.textContent ?? '').trim()
      );
    });
    const active = document.activeElement;
    return {
      labels,
      activeIndex:
        active instanceof HTMLElement ? elements.indexOf(active) : -1,
      activeInside: Boolean(active && dialog.contains(active)),
    };
  }, FOCUSABLE_SELECTOR);
}

async function samplePixels(
  page: Page,
  points: Array<{ x: number; y: number }>,
) {
  const png = await page.screenshot();
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  return page.evaluate(
    async ({ url, samples }) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D context unavailable');
      context.drawImage(image, 0, 0);
      const scaleX = image.naturalWidth / window.innerWidth;
      const scaleY = image.naturalHeight / window.innerHeight;
      return samples.map(({ x, y }) => {
        const data = context.getImageData(
          Math.round(x * scaleX),
          Math.round(y * scaleY),
          1,
          1,
        ).data;
        return [data[0], data[1], data[2]] as [number, number, number];
      });
    },
    { url: dataUrl, samples: points },
  );
}

async function boxAndStyle(element: Locator) {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      },
      borderRadius: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ],
      backgroundColor: style.backgroundColor,
      boxShadow: style.boxShadow,
      position: style.position,
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test('opens from the Filters button as a modal dialog with the bottom-sheet geometry at 390', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  const opener = page.getByRole('button', { name: 'Filters' });
  await expect(opener).toBeVisible();
  await opener.click();

  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(page.getByRole('heading', { name: 'Filters' })).toBeVisible();
  const closeButton = dialog.getByRole('button', { name: 'Close filters' });
  await expect(closeButton).toBeVisible();
  const footButton = dialog.getByRole('button', { name: 'Show 42 roles' });
  await expect(footButton).toBeVisible();
  await expect
    .poll(async () => Math.round((await dialog.boundingBox())!.y))
    .toBe(24);

  const dialogBox = await boxAndStyle(dialog);
  expect(Math.round(dialogBox.rect.x)).toBe(0);
  expect(Math.round(dialogBox.rect.width)).toBe(390);
  expect(Math.round(dialogBox.rect.y)).toBe(24);
  expect(Math.round(dialogBox.rect.height)).toBe(844 - 24);
  expect(dialogBox.borderRadius).toEqual(['12px', '12px', '0px', '0px']);
  expect(dialogBox.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(dialogBox.boxShadow).not.toBe('none');
  expect(dialogBox.overflowY).toBe('hidden');

  const head = dialog.locator('[data-filter-rail-head]');
  const headBox = await boxAndStyle(head);
  expect(Math.round(headBox.rect.height)).toBe(52);
  expect(headBox.position).toBe('sticky');

  const footButtonBox = await boxAndStyle(footButton);
  expect(Math.round(footButtonBox.rect.height)).toBe(44);

  const overflow = await dialog.evaluate((node) => {
    const scroll = node.querySelector('[data-filter-sheet-scroll]') as HTMLElement;
    return {
      dialog: node.scrollWidth - node.clientWidth,
      scroll: scroll.scrollWidth - scroll.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(overflow.dialog).toBeLessThanOrEqual(0);
  expect(overflow.scroll).toBeLessThanOrEqual(0);
  expect(overflow.page).toBeLessThanOrEqual(0);

  const hitArea = await closeButton.evaluate((node) => {
    const after = getComputedStyle(node, '::after');
    return {
      content: after.content,
      top: after.top,
      right: after.right,
      bottom: after.bottom,
      left: after.left,
      width: node.getBoundingClientRect().width,
      height: node.getBoundingClientRect().height,
    };
  });
  console.log(
    `[geometry] FilterSheet 390: dialog=${Math.round(dialogBox.rect.width)}x${Math.round(dialogBox.rect.height)} top=${Math.round(dialogBox.rect.y)} radius=${dialogBox.borderRadius.join('/')} head=${Math.round(headBox.rect.height)} footButton=${Math.round(footButtonBox.rect.height)} overflow=${overflow.dialog}/${overflow.scroll}/${overflow.page} close=${Math.round(hitArea.width)}x${Math.round(hitArea.height)}+${hitArea.content}(${hitArea.top}/${hitArea.right}/${hitArea.bottom}/${hitArea.left})`,
  );
});

test('the background is inert while open, Tab stays in the dialog, and focus returns to the opener', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  const opener = page.getByRole('button', { name: 'Filters' });
  const backgroundAction = page.locator('[data-background-action]');
  await expect(backgroundAction).toBeVisible();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();

  const inertState = await page.evaluate(() => {
    const root = document.getElementById('storybook-root');
    const action = document.querySelector('[data-background-action]');
    return {
      rootInert: Boolean(root?.hasAttribute('inert')),
      actionInert: Boolean(action?.closest('[inert]')),
    };
  });
  expect(inertState.rootInert).toBe(true);
  expect(inertState.actionInert).toBe(true);

  for (let index = 0; index < 30; index += 1) {
    await page.keyboard.press(index % 7 === 6 ? 'Shift+Tab' : 'Tab');
    const activeInside = await page.evaluate(() => {
      const dialogEl = document.querySelector('[role="dialog"]');
      const active = document.activeElement;
      return {
        inside: Boolean(dialogEl && active && dialogEl.contains(active)),
        background: active?.hasAttribute('data-background-action') ?? false,
      };
    });
    expect(activeInside.inside).toBe(true);
    expect(activeInside.background).toBe(false);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(
    await page.evaluate(() =>
      Boolean(document.getElementById('storybook-root')?.hasAttribute('inert')),
    ),
  ).toBe(false);
});

test('scroll lock freezes the page behind the sheet and restores scroll position, padding and styles on close', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  await page.evaluate(() => window.scrollTo(0, 260));
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(260);

  const before = await page.evaluate(() => ({
    paddingRight: document.body.style.paddingRight,
    actionY: Math.round(
      document.querySelector('[data-background-action]')!.getBoundingClientRect().y,
    ),
  }));
  const opener = page.getByRole('button', { name: 'Filters' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();

  const locked = await page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return {
      position: style.position,
      top: style.top,
      overflow: style.overflow,
      paddingRight: document.body.style.paddingRight,
    };
  });
  expect(locked.position).toBe('fixed');
  expect(locked.top).toBe('-260px');
  expect(locked.overflow).toBe('hidden');

  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(80);
  const afterWheel = await page.evaluate(() => ({
    bodyTop: document.body.style.top,
    scrollY: Math.round(window.scrollY),
    actionY: Math.round(
      document.querySelector('[data-background-action]')!.getBoundingClientRect().y,
    ),
  }));
  expect(afterWheel.bodyTop).toBe('-260px');
  expect(afterWheel.scrollY).toBe(0);
  expect(afterWheel.actionY).toBe(before.actionY);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(260);
  const restored = await page.evaluate(() => ({
    position: document.body.style.position,
    top: document.body.style.top,
    overflow: document.body.style.overflow,
    paddingRight: document.body.style.paddingRight,
  }));
  expect(restored.position).toBe('');
  expect(restored.top).toBe('');
  expect(restored.overflow).toBe('');
  expect(restored.paddingRight).toBe(before.paddingRight);
  console.log(
    `[geometry] scroll lock: scrollY 260→locked top=${locked.top} wheelScroll=${afterWheel.scrollY} restored=${await page.evaluate(() => Math.round(window.scrollY))} padding=${JSON.stringify(before.paddingRight)}→${JSON.stringify(locked.paddingRight)}→${JSON.stringify(restored.paddingRight)}`,
  );
});

test('Tab and Shift+Tab cycle inside the dialog', async ({ page }) => {
  await openStory(page, 'product-filtersheet--open-ready');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const closeButton = dialog.getByRole('button', { name: 'Close filters' });
  const footButton = dialog.getByRole('button', { name: 'Show 42 roles' });

  await footButton.focus();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();

  await closeButton.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(footButton).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  const focusedInside = await page.evaluate(() => {
    const dialogEl = document.querySelector('[role="dialog"]');
    return Boolean(dialogEl && dialogEl.contains(document.activeElement));
  });
  expect(focusedInside).toBe(true);
});

test('real forward Tab from Close visits every control to the foot button and wraps; Shift+Tab walks back', async ({
  page,
}) => {
  const stories = [
    ['product-filtersheet--open-ready', 'Show 42 roles'],
    ['product-filtersheet--long-content-scrolling', 'Show 7 roles'],
  ] as const;

  for (const [storyId, footName] of stories) {
    await openStory(page, storyId);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    const initial = await focusableState(page);
    expect(initial.labels.length).toBeGreaterThan(10);
    const closeIndex = initial.labels.indexOf('Close filters');
    expect(closeIndex).toBeGreaterThanOrEqual(0);
    expect(initial.labels).toContain(footName);
    expect(initial.labels.some((label) => label.startsWith('Country'))).toBe(true);
    expect(initial.labels.some((label) => label.includes('All roles'))).toBe(true);

    for (let step = 0; step <= closeIndex; step += 1) {
      await page.keyboard.press('Tab');
      const state = await focusableState(page);
      expect(state.activeInside).toBe(true);
      expect(state.activeIndex).toBe(step);
    }
    await expect(dialog.getByRole('button', { name: 'Close filters' })).toBeFocused();
    await expect(page.getByRole('tooltip')).toBeVisible();

    const forward: string[] = [initial.labels[closeIndex]];
    for (let step = 1; step <= initial.labels.length; step += 1) {
      await page.keyboard.press('Tab');
      const state = await focusableState(page);
      const previous = forward[forward.length - 1];
      const expected = (closeIndex + step) % initial.labels.length;
      expect(state.activeInside, `Tab ${step} after ${previous} stayed inside`).toBe(true);
      expect(state.activeIndex, `Tab ${step} after ${previous}`).toBe(expected);
      forward.push(state.labels[state.activeIndex]);
    }
    expect(forward[forward.length - 1]).toBe('Close filters');
    expect(new Set(forward.slice(0, -1)).size).toBe(initial.labels.length);

    const backward: string[] = ['Close filters'];
    for (let step = 1; step <= initial.labels.length; step += 1) {
      await page.keyboard.press('Shift+Tab');
      const state = await focusableState(page);
      const expected =
        (closeIndex - step + initial.labels.length * 2) % initial.labels.length;
      expect(state.activeInside).toBe(true);
      expect(state.activeIndex).toBe(expected);
      backward.push(state.labels[state.activeIndex]);
    }
    expect(backward[backward.length - 1]).toBe('Close filters');
    expect(new Set(backward.slice(0, -1)).size).toBe(initial.labels.length);
    console.log(
      `[geometry] real Tab ${storyId}: focusables=${initial.labels.length} closeIndex=${closeIndex} forward=Close..${footName}..Close backward=Close..${footName}..Close`,
    );
  }
});

test('Escape closes the inline Menu first, then the sheet, returning focus to its trigger then the opener', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  const opener = page.getByRole('button', { name: 'Filters' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();

  const countryTrigger = dialog.locator(
    '[data-filter-menu="country"] [data-menu-trigger]',
  );
  await countryTrigger.scrollIntoViewIfNeeded();
  await countryTrigger.click();
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'true');
  const panel = dialog.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('searchbox', { name: 'Search country' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(countryTrigger).toBeFocused();
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('an inline Menu closes on click so a lower trigger opens on the first tap', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--open-ready');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const remoteTrigger = dialog.locator(
    '[data-filter-menu="remoteFrom"] [data-menu-trigger]',
  );
  await remoteTrigger.scrollIntoViewIfNeeded();
  await remoteTrigger.click();
  await expect(remoteTrigger).toHaveAttribute('aria-expanded', 'true');
  const remotePanel = dialog.locator(
    '[data-filter-menu="remoteFrom"] [data-menu-panel]:not([hidden])',
  );
  await expect(remotePanel).toBeVisible();

  const postedTrigger = dialog.locator(
    '[data-filter-menu="posted"] [data-menu-trigger]',
  );
  await postedTrigger.scrollIntoViewIfNeeded();
  await postedTrigger.click();
  await expect(postedTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(remoteTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(
    dialog.locator('[data-filter-menu="posted"] [data-menu-panel]:not([hidden])'),
  ).toBeVisible();
});

test('an expanded inline Menu is capped in height with its search staying visible, and the sheet scrolls under the sticky head', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--menu-expanded-inline');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const panel = dialog.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();

  const panelBox = await boxAndStyle(panel);
  expect(panelBox.rect.height).toBeLessThanOrEqual(336);
  const search = panel.locator('[data-menu-search]');
  const searchBox = await search.boundingBox();
  const list = panel.locator('[id$="-list"]');
  const scrollState = await list.evaluate((node) => {
    const el = node as HTMLElement;
    el.scrollTop = el.scrollHeight;
    return {
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: el.scrollTop,
    };
  });
  expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.clientHeight);
  expect(scrollState.scrollTop).toBeGreaterThan(0);
  const searchAfter = await search.boundingBox();
  expect(Math.round(searchAfter!.y)).toBe(Math.round(searchBox!.y));
  await expect(search.locator('input')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  await openStory(page, 'product-filtersheet--long-content-scrolling');
  const longDialog = page.getByRole('dialog', { name: 'Filters' });
  const longDialogBox = await boxAndStyle(longDialog);
  const head = longDialog.locator('[data-filter-rail-head]');
  const headBefore = await head.boundingBox();
  const scroll = longDialog.locator('[data-filter-sheet-scroll]');
  const scrolled = await scroll.evaluate((node) => {
    const el = node as HTMLElement;
    el.scrollTop = 360;
    return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  });
  expect(scrolled.scrollTop).toBeGreaterThan(0);
  const headAfter = await head.boundingBox();
  expect(Math.round(headAfter!.y)).toBe(Math.round(headBefore!.y));
  expect(Math.round(headAfter!.y)).toBe(Math.round(longDialogBox.rect.y));
  const footButton = longDialog.getByRole('button', { name: 'Show 7 roles' });
  const footBox = await boxAndStyle(footButton);
  expect(Math.round(footBox.rect.y + footBox.rect.height)).toBeLessThanOrEqual(844);
  expect(Math.round(footBox.rect.height)).toBe(44);
  console.log(
    `[geometry] inline menu: panelHeight=${Math.round(panelBox.rect.height)} searchY=${Math.round(searchBox!.y)}→${Math.round(searchAfter!.y)} list=${scrollState.scrollTop}/${scrollState.scrollHeight}-${scrollState.clientHeight}; sheet scroll=${scrolled.scrollTop}/${scrolled.scrollHeight}-${scrolled.clientHeight} headY=${Math.round(headBefore!.y)}→${Math.round(headAfter!.y)} foot=${Math.round(footBox.rect.height)}`,
  );
});

test('Reset keeps focus in the sheet, Tab stays inside, and Escape closes an open Menu first then the sheet', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--long-content-scrolling');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const opener = page.getByRole('button', { name: 'Filters' });
  const reset = dialog.getByRole('button', { name: 'Reset', exact: true });
  await expect(reset).toBeVisible();
  await reset.click();
  await expect(reset).toHaveCount(0);

  const focusInside = () =>
    page.evaluate(() => {
      const dialogEl = document.querySelector('[role="dialog"]');
      const active = document.activeElement as HTMLElement | null;
      return {
        tag: active?.tagName ?? null,
        isBody: active === document.body,
        inside: Boolean(dialogEl && active && dialogEl.contains(active)),
      };
    });

  await expect
    .poll(
      async () => {
        const state = await focusInside();
        return !state.isBody && state.inside;
      },
      { timeout: 500, intervals: [10, 20, 50] },
    )
    .toBe(true);
  const afterReset = await focusInside();
  expect(afterReset.isBody).toBe(false);
  expect(afterReset.inside).toBe(true);
  await expect
    .poll(
      async () => {
        const state = await focusableState(page);
        return state.labels[state.activeIndex] ?? '';
      },
      { timeout: 500, intervals: [10, 20, 50] },
    )
    .toContain('All roles');

  await page.keyboard.press('Tab');
  const afterTab = await focusInside();
  expect(afterTab.isBody).toBe(false);
  expect(afterTab.inside).toBe(true);
  await page.keyboard.press('Tab');
  const afterSecondTab = await focusableState(page);
  expect(afterSecondTab.activeInside).toBe(true);
  expect(afterSecondTab.activeIndex).toBeGreaterThanOrEqual(0);

  const countryTrigger = dialog.locator(
    '[data-filter-menu="country"] [data-menu-trigger]',
  );
  await countryTrigger.scrollIntoViewIfNeeded();
  await countryTrigger.click();
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeVisible();
  await expect(countryTrigger).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  console.log(
    `[geometry] reset focus: afterReset=${afterReset.tag}/${afterReset.inside} afterTab=${afterTab.tag}/${afterTab.inside}`,
  );
});

test('the dialog never scrolls itself and head and foot stay pinned when inner content scrolls into view, light and dark', async ({
  page,
}) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await openStory(page, 'product-filtersheet--menu-expanded-inline');
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-menu-panel]:not([hidden])')).toBeVisible();

    const result = await page.evaluate(() => {
      const dialogEl = document.querySelector('[data-filter-sheet]') as HTMLElement;
      const scroll = dialogEl.querySelector('[data-filter-sheet-scroll]') as HTMLElement;
      const control = scroll.querySelector(
        '[data-filter-menu="sources"] [data-menu-trigger]',
      ) as HTMLElement;
      const head = dialogEl.querySelector('[data-filter-rail-head]') as HTMLElement;
      const foot = dialogEl.querySelector('[data-filter-sheet-foot]') as HTMLElement;
      control.scrollIntoView({ block: 'center' });
      const dialogRect = dialogEl.getBoundingClientRect();
      return {
        dialogScrollTop: dialogEl.scrollTop,
        dialogScrollHeight: dialogEl.scrollHeight,
        dialogClientHeight: dialogEl.clientHeight,
        scrollScrollTop: scroll.scrollTop,
        scrollPosition: getComputedStyle(scroll).position,
        dialogTop: dialogRect.top,
        dialogBottom: dialogRect.bottom,
        headTop: head.getBoundingClientRect().top,
        footBottom: foot.getBoundingClientRect().bottom,
      };
    });
    expect(result.scrollPosition).toBe('relative');
    expect(result.dialogScrollTop).toBe(0);
    expect(result.dialogScrollHeight).toBe(result.dialogClientHeight);
    expect(result.scrollScrollTop).toBeGreaterThan(0);
    expect(Math.round(result.headTop)).toBe(Math.round(result.dialogTop));
    expect(Math.round(result.footBottom)).toBe(Math.round(result.dialogBottom));
    expect(Math.round(result.footBottom)).toBe(844);
    console.log(
      `[geometry] scroll containment ${colorScheme}: dialogScroll=${result.dialogScrollTop} dialog=${result.dialogScrollHeight}/${result.dialogClientHeight} innerScroll=${Math.round(result.scrollScrollTop)} head=${Math.round(result.headTop)}/${Math.round(result.dialogTop)} footBottom=${Math.round(result.footBottom)} position=${result.scrollPosition}`,
    );
  }
  await page.emulateMedia({ colorScheme: 'light' });
});

test('Close and Reset touch hit areas are at least 44 px and do not overlap', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--long-content-scrolling');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const reset = dialog.getByRole('button', { name: 'Reset', exact: true });
  const closeButton = dialog.getByRole('button', { name: 'Close filters' });
  await expect(reset).toBeVisible();
  await expect(closeButton).toBeVisible();

  const metrics = await page.evaluate(() => {
    function measure(element: Element) {
      const rect = element.getBoundingClientRect();
      const after = getComputedStyle(element, '::after');
      const px = (value: string) =>
        value === 'auto' || value === '' ? 0 : parseFloat(value) || 0;
      const left = rect.left + px(after.left);
      const right = rect.right - px(after.right);
      const top = rect.top + px(after.top);
      const bottom = rect.bottom - px(after.bottom);
      return {
        visible: {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        },
        hit: { left, right, top, bottom, width: right - left, height: bottom - top },
      };
    }
    const resetEl = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Reset',
    );
    const closeEl = document.querySelector('button[aria-label="Close filters"]');
    return {
      reset: measure(resetEl as Element),
      close: measure(closeEl as Element),
    };
  });
  expect(metrics.reset.hit.width).toBeGreaterThanOrEqual(44);
  expect(metrics.reset.hit.height).toBeGreaterThanOrEqual(44);
  expect(metrics.close.hit.width).toBeGreaterThanOrEqual(44);
  expect(metrics.close.hit.height).toBeGreaterThanOrEqual(44);
  expect(metrics.reset.hit.right).toBeLessThanOrEqual(metrics.close.hit.left);

  const edgeHit = await page.evaluate(() => {
    const resetEl = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Reset',
    );
    if (!resetEl) return null;
    const rect = resetEl.getBoundingClientRect();
    const el = document.elementFromPoint(
      rect.right - 2,
      rect.top + rect.height / 2,
    );
    return el?.closest('button')?.textContent?.trim() ?? null;
  });
  expect(edgeHit).toBe('Reset');
  console.log(
    `[geometry] hit areas: reset=${Math.round(metrics.reset.hit.width)}x${Math.round(metrics.reset.hit.height)} [${metrics.reset.hit.left.toFixed(1)},${metrics.reset.hit.right.toFixed(1)}] close=${Math.round(metrics.close.hit.width)}x${Math.round(metrics.close.hit.height)} [${metrics.close.hit.left.toFixed(1)},${metrics.close.hit.right.toFixed(1)}]`,
  );
});

test('Close tooltip stays inside the viewport and the dialog clip box on hover and focus', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--open-ready');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const closeButton = dialog.getByRole('button', { name: 'Close filters' });

  const measure = async () => {
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    const data = await page.evaluate(() => {
      const dialogEl = document.querySelector('[data-filter-sheet]') as HTMLElement;
      const tip = document.querySelector('[role="tooltip"]') as HTMLElement;
      const dialogRect = dialogEl.getBoundingClientRect();
      const tipRect = tip.getBoundingClientRect();
      const centerX = tipRect.left + tipRect.width / 2;
      const centerY = tipRect.top + tipRect.height / 2;
      const hit = document.elementFromPoint(centerX, centerY);
      const style = getComputedStyle(tip);
      return {
        dialog: {
          left: dialogRect.left,
          top: dialogRect.top,
          right: dialogRect.right,
          bottom: dialogRect.bottom,
        },
        tooltip: {
          left: tipRect.left,
          top: tipRect.top,
          right: tipRect.right,
          bottom: tipRect.bottom,
          width: tipRect.width,
          height: tipRect.height,
        },
        viewport: { width: window.innerWidth, height: window.innerHeight },
        visible:
          style.visibility !== 'hidden' &&
          style.display !== 'none' &&
          Number(style.opacity) > 0,
        hitInsideTooltip: Boolean(hit && (hit === tip || tip.contains(hit))),
      };
    });
    expect(data.tooltip.width).toBeGreaterThan(0);
    expect(data.tooltip.height).toBeGreaterThan(0);
    expect(data.tooltip.left).toBeGreaterThanOrEqual(data.dialog.left);
    expect(data.tooltip.top).toBeGreaterThanOrEqual(data.dialog.top);
    expect(data.tooltip.right).toBeLessThanOrEqual(data.dialog.right);
    expect(data.tooltip.bottom).toBeLessThanOrEqual(data.dialog.bottom);
    expect(data.tooltip.left).toBeGreaterThanOrEqual(0);
    expect(data.tooltip.top).toBeGreaterThanOrEqual(0);
    expect(data.tooltip.right).toBeLessThanOrEqual(data.viewport.width);
    expect(data.tooltip.bottom).toBeLessThanOrEqual(data.viewport.height);
    expect(data.visible).toBe(true);
    expect(data.hitInsideTooltip).toBe(true);
    return data;
  };

  await closeButton.hover();
  const hover = await measure();

  await page.mouse.move(195, 500);
  await expect(page.getByRole('tooltip')).toHaveCount(0, { timeout: 1500 });
  await closeButton.focus();
  const focus = await measure();

  const box = (rect: { left: number; top: number; right: number; bottom: number }) =>
    `[${rect.left.toFixed(1)},${rect.top.toFixed(1)}]-[${rect.right.toFixed(1)},${rect.bottom.toFixed(1)}]`;
  console.log(
    `[geometry] Close tooltip: hover=${box(hover.tooltip)} focus=${box(focus.tooltip)} dialogClip=${box(focus.dialog)} viewport=${focus.viewport.width}x${focus.viewport.height}`,
  );
});

test('light sheet keeps shadow.float', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openStory(page, 'product-filtersheet--open-ready');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const light = await dialog.evaluate((node) => ({
    dialogShadow: getComputedStyle(node).boxShadow,
    overlayShadow: getComputedStyle(node, '::after').boxShadow,
  }));
  expect(light.dialogShadow).not.toBe('none');
  expect(light.dialogShadow).toContain('12px');
  expect(light.dialogShadow).not.toContain('inset');
  expect(light.overlayShadow).toBe('none');
  console.log(
    `[geometry] light float edge: dialog=${light.dialogShadow} overlay=${light.overlayShadow}`,
  );
});

test('dark sheet draws the float hairline above head and foot on all four edges for OS dark and data-theme dark', async ({
  page,
}) => {
  const cases = [
    {
      name: 'OS dark',
      story: 'product-filtersheet--open-ready',
      colorScheme: 'dark' as const,
      expectTheme: null,
    },
    {
      name: 'data-theme=dark',
      story: 'product-filtersheet--dark',
      colorScheme: 'light' as const,
      expectTheme: 'dark',
    },
  ];

  for (const item of cases) {
    await page.emulateMedia({ colorScheme: item.colorScheme });
    await openStory(page, item.story);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    await dialog.evaluate(async (node) => {
      await Promise.all(
        node.getAnimations().map((animation) => animation.finished.catch(() => undefined)),
      );
    });
    expect(
      await page.evaluate(() => document.documentElement.getAttribute('data-theme')),
    ).toBe(item.expectTheme);

    const computed = await dialog.evaluate((node) => {
      const overlay = getComputedStyle(node, '::after');
      const head = node.querySelector('[data-filter-rail-head]') as HTMLElement;
      const foot = node.querySelector('[data-filter-sheet-foot]') as HTMLElement;
      const rect = node.getBoundingClientRect();
      const footButton = foot.querySelector('button') as HTMLElement;
      const buttonRect = footButton.getBoundingClientRect();
      const hit = document.elementFromPoint(
        buttonRect.left + buttonRect.width / 2,
        buttonRect.top + buttonRect.height / 2,
      );
      return {
        dialogShadow: getComputedStyle(node).boxShadow,
        backgroundColor: getComputedStyle(node).backgroundColor,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        overlay: {
          content: overlay.content,
          position: overlay.position,
          top: overlay.top,
          right: overlay.right,
          bottom: overlay.bottom,
          left: overlay.left,
          borderRadius: overlay.borderRadius,
          pointerEvents: overlay.pointerEvents,
          boxShadow: overlay.boxShadow,
          zIndex: Number(overlay.zIndex),
        },
        headZIndex: getComputedStyle(head).zIndex,
        footZIndex: getComputedStyle(foot).zIndex,
        footButton: {
          text: footButton.textContent?.trim() ?? '',
          hitText: hit?.closest('button')?.textContent?.trim() ?? null,
        },
      };
    });

    expect(computed.backgroundColor).toBe('rgb(29, 31, 35)');
    expect(computed.dialogShadow).toBe('none');
    expect(computed.overlay.content).not.toBe('none');
    expect(computed.overlay.position).toBe('absolute');
    expect([
      computed.overlay.top,
      computed.overlay.right,
      computed.overlay.bottom,
      computed.overlay.left,
    ]).toEqual(['0px', '0px', '0px', '0px']);
    expect(computed.overlay.borderRadius).toContain('12px');
    expect(computed.overlay.pointerEvents).toBe('none');
    expect(computed.overlay.boxShadow).toContain('rgb(44, 46, 52)');
    expect(computed.overlay.boxShadow).toContain('1px');
    expect(computed.overlay.boxShadow).toContain('inset');
    expect(Number(computed.headZIndex)).toBe(10);
    expect(computed.overlay.zIndex).toBeGreaterThan(Number(computed.headZIndex));
    const footZIndex =
      computed.footZIndex === 'auto' ? 0 : Number(computed.footZIndex);
    expect(computed.overlay.zIndex).toBeGreaterThan(footZIndex);
    expect(computed.footButton.hitText).toBe(computed.footButton.text);
    expect(Math.round(computed.rect.x)).toBe(0);
    expect(Math.round(computed.rect.y)).toBe(24);
    expect(Math.round(computed.rect.width)).toBe(390);
    expect(Math.round(computed.rect.height)).toBe(820);

    const [top, bottom, left, right, fill] = await samplePixels(page, [
      { x: 195, y: 24 },
      { x: 195, y: 843 },
      { x: 0, y: 430 },
      { x: 389, y: 430 },
      { x: 195, y: 30 },
    ]);
    const edge = [44, 46, 52];
    const surface = [29, 31, 35];
    for (const [name, pixel] of [
      ['top', top],
      ['bottom', bottom],
      ['left', left],
      ['right', right],
    ] as const) {
      edge.forEach((channel, index) => {
        expect(
          Math.abs(pixel[index] - channel),
          `${item.name} ${name} edge pixel ${JSON.stringify(pixel)}`,
        ).toBeLessThanOrEqual(1);
      });
    }
    surface.forEach((channel, index) => {
      expect(
        Math.abs(fill[index] - channel),
        `${item.name} fill pixel ${JSON.stringify(fill)}`,
      ).toBeLessThanOrEqual(1);
    });
    console.log(
      `[geometry] dark float ${item.name}: dialogShadow=${computed.dialogShadow} overlay z=${computed.overlay.zIndex} > head=${computed.headZIndex}/foot=${computed.footZIndex} pointerEvents=${computed.overlay.pointerEvents} overlayShadow=${computed.overlay.boxShadow} px top=${JSON.stringify(top)} bottom=${JSON.stringify(bottom)} left=${JSON.stringify(left)} right=${JSON.stringify(right)} fill=${JSON.stringify(fill)}`,
    );
  }
  await page.emulateMedia({ colorScheme: 'light' });
});

test('growing past 900 px closes the open sheet and shrinking back does not reopen it', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  const opener = page.getByRole('button', { name: 'Filters' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();

  await page.setViewportSize({ width: 899, height: 844 });
  await expect(dialog).toBeVisible();

  await page.setViewportSize({ width: 900, height: 844 });
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(120);
  await expect(dialog).toHaveCount(0);
});

test('loading story shows Close with no counts', async ({ page }) => {
  await openStory(page, 'product-filtersheet--open-loading');
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Show \d+ roles/ })).toHaveCount(0);
  const text = (await dialog.textContent()) ?? '';
  expect(text).not.toContain('42');
  expect(text).not.toContain('19');
});

test('transitions use the Motion arrive token and are instant under reduced motion', async ({
  page,
}) => {
  await openStory(page, 'product-filtersheet--closed-with-opener');
  const opener = page.getByRole('button', { name: 'Filters' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog).toBeVisible();
  const normal = await dialog.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      animationTimingFunction: style.animationTimingFunction,
    };
  });
  expect(normal.animationName).toContain('jb-sheet-up');
  expect(normal.animationDuration).toBe('0.18s');
  expect(normal.animationTimingFunction).toBe('ease-out');
  console.log(
    `[geometry] motion: name=${normal.animationName} duration=${normal.animationDuration} easing=${normal.animationTimingFunction}`,
  );

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await opener.click();
  await expect(dialog).toBeVisible();
  const reduced = await dialog.evaluate((node) => {
    const style = getComputedStyle(node);
    const scrim = getComputedStyle(
      document.querySelector('[data-filter-sheet-scrim]') as HTMLElement,
    );
    return {
      animationName: style.animationName,
      transform: style.transform,
      opacity: style.opacity,
      scrimAnimationName: scrim.animationName,
    };
  });
  expect(reduced.animationName).toBe('none');
  expect(reduced.transform).toBe('none');
  expect(reduced.opacity).toBe('1');
  expect(reduced.scrimAnimationName).toBe('none');
});

test('FilterSheet has no axe serious or critical violations across states and themes', async ({
  page,
}) => {
  const stories = [
    'product-filtersheet--closed-with-opener',
    'product-filtersheet--open-ready',
    'product-filtersheet--open-loading',
    'product-filtersheet--menu-expanded-inline',
    'product-filtersheet--long-content-scrolling',
    'product-filtersheet--dark',
  ];
  for (const id of stories) {
    await openStory(page, id);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(
      serious.map((violation) => `${violation.id}: ${violation.help}`),
      `${id} axe serious/critical`,
    ).toEqual([]);
    if (results.violations.length > 0) {
      console.log(
        `[axe] ${id}: ${results.violations.map((v) => `${v.id}(${v.impact})`).join(', ')}`,
      );
    }
  }
});
