import { expect, test } from '@playwright/test';
import { focusRingMetrics } from './focus-ring';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: import('@playwright/test').Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

test('Menu opens with the keyboard, picks two items, and Esc returns focus to the trigger', async ({
  page,
}) => {
  await openStory(page, 'primitives-menu--multi-select');
  const trigger = page.locator('[data-menu-trigger]');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const checkboxes = page.locator(
    '[data-menu-panel]:not([hidden]) [data-menu-item] input[type="checkbox"]',
  );
  await expect(checkboxes).toHaveCount(3);
  await expect(checkboxes.nth(0)).toBeFocused();

  await page.keyboard.press('Space');
  await expect(checkboxes.nth(0)).toBeChecked();
  await expect(checkboxes.nth(0)).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(checkboxes.nth(1)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(checkboxes.nth(1)).toBeChecked();
  await expect(checkboxes.nth(1)).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
});

test('single-select Menu item focus ring is fully visible on all four sides inside the scrolling list', async ({
  page,
}) => {
  await openStory(page, 'primitives-menu--with-search');
  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  const search = panel.locator('[data-menu-search] input');
  await expect(search).toBeFocused();

  const measureFocusedItem = () =>
    page.evaluate(() => {
      const item = document.activeElement as HTMLElement | null;
      const list = item?.closest('[role="radiogroup"]') as HTMLElement | null;
      if (!item || !list) return null;
      const itemRect = item.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      const ring = getComputedStyle(item, '::before');
      const rootStyle = getComputedStyle(document.documentElement);
      const ringWidth = parseFloat(
        rootStyle.getPropertyValue('--jb-focus-ring-width'),
      );
      const ringOffset = parseFloat(
        rootStyle.getPropertyValue('--jb-focus-ring-offset'),
      );
      const inset = parseFloat(ring.inset);
      const clip = {
        left: listRect.left + list.clientLeft,
        top: listRect.top + list.clientTop,
        right: listRect.left + list.clientLeft + list.clientWidth,
        bottom: listRect.top + list.clientTop + list.clientHeight,
      };
      return {
        label: item.getAttribute('data-value'),
        ring: ring.boxShadow,
        inset: ring.inset,
        ringExtent: Math.abs(inset),
        ringWidth,
        ringOffset,
        item: {
          left: itemRect.left,
          top: itemRect.top,
          right: itemRect.right,
          bottom: itemRect.bottom,
        },
        clip,
        gaps: {
          left: itemRect.left - clip.left,
          top: itemRect.top - clip.top,
          right: clip.right - itemRect.right,
          bottom: clip.bottom - itemRect.bottom,
        },
        overflowY: getComputedStyle(list).overflowY,
      };
    });

  const assertRingInsideList = async (step: string, log = false) => {
    const measured = await measureFocusedItem();
    expect(measured, `${step} focused item`).not.toBeNull();
    if (!measured) return;
    expect(measured.ring, `${step} ring`).toContain('1.5px');
    expect(measured.ring, `${step} ring`).toContain('inset');
    expect(measured.overflowY).toBe('auto');
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      expect(
        measured.gaps[side],
        `${step} ${side} gap to the clip edge (item ${JSON.stringify(measured.item)}, clip ${JSON.stringify(measured.clip)})`,
      ).toBeGreaterThanOrEqual(measured.ringExtent - 0.01);
    }
    const ringGap = await focusRingMetrics(page.locator(':focus'));
    expect(ringGap.borderWidths).toEqual([0, 0, 0, 0]);
    for (const gap of ringGap.gaps) expect(gap).toBeCloseTo(1, 2);
    if (log) {
      console.log(
        `[geometry] Menu single-select focus ${step}: item=${measured.label} ring=${measured.ring} extent=${measured.ringExtent}px gaps t/r/b/l=${measured.gaps.top.toFixed(2)}/${measured.gaps.right.toFixed(2)}/${measured.gaps.bottom.toFixed(2)}/${measured.gaps.left.toFixed(2)}px clip=${measured.clip.left.toFixed(1)},${measured.clip.top.toFixed(1)}-${measured.clip.right.toFixed(1)},${measured.clip.bottom.toFixed(1)}`,
      );
    }
  };

  await page.keyboard.press('ArrowDown');
  const firstItem = panel.locator('[data-menu-item][role="radio"]').first();
  await expect(firstItem).toBeFocused();
  await assertRingInsideList('first item', true);

  for (let step = 1; step < 30; step += 1) {
    await page.keyboard.press('ArrowDown');
    await assertRingInsideList(
      `item ${step + 1}`,
      step === 12 || step === 29,
    );
  }
  const lastItem = panel.locator('[data-menu-item][role="radio"]').last();
  await expect(lastItem).toBeFocused();

  await page.keyboard.press('Home');
  await expect(firstItem).toBeFocused();
  await assertRingInsideList('first item after Home', true);

  await page.keyboard.press('End');
  await expect(lastItem).toBeFocused();
  await assertRingInsideList('last item after End', true);
});

test('Field md and sm heights are 36 and 28, search is fully round, and Menu item height is 28', async ({
  page,
}) => {
  await openStory(page, 'primitives-field--all-states');

  for (const kind of ['text', 'search', 'select']) {
    for (const expected of [
      { size: 'md', height: 36 },
      { size: 'sm', height: 28 },
    ]) {
      const control = page.locator(
        `[data-cell-kind="${kind}"][data-cell-size="${expected.size}"][data-cell-state="rest"] [data-field-control]`,
      );
      await control.waitFor();
      const box = await control.boundingBox();
      expect(box, `${kind} ${expected.size} bounding box`).not.toBeNull();
      const height = Math.round(box?.height ?? 0);
      const style = await control.evaluate((element) => {
        const computed = getComputedStyle(element);
        return {
          radiusTopLeft: computed.borderTopLeftRadius,
          radiusTopRight: computed.borderTopRightRadius,
          radiusBottomLeft: computed.borderBottomLeftRadius,
          radiusBottomRight: computed.borderBottomRightRadius,
          background: computed.backgroundColor,
        };
      });
      expect(height, `${kind} ${expected.size} height`).toBe(expected.height);
      if (kind === 'search') {
        for (const radius of [
          style.radiusTopLeft,
          style.radiusTopRight,
          style.radiusBottomLeft,
          style.radiusBottomRight,
        ]) {
          expect(
            parseFloat(radius),
            `${kind} ${expected.size} corner radius (${radius})`,
          ).toBeGreaterThanOrEqual(height / 2);
        }
      }
      console.log(
        `[geometry] Field ${kind} ${expected.size}: height=${height}px radius=${style.radiusTopLeft} background=${style.background}`,
      );
    }
  }

  await openStory(page, 'primitives-menu--with-search');
  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();
  const firstItem = panel.locator('[data-menu-item]').first();
  await firstItem.waitFor();
  const itemBox = await firstItem.boundingBox();
  expect(itemBox, 'menu item bounding box').not.toBeNull();
  const itemHeight = Math.round(itemBox?.height ?? 0);
  expect(itemHeight, 'menu item height').toBe(28);
  const radii = await firstItem.evaluate((element) => {
    const item = getComputedStyle(element);
    const menu = getComputedStyle(element.closest('[data-menu-panel]') as Element);
    return {
      itemRadius: item.borderTopLeftRadius,
      panelRadius: menu.borderTopLeftRadius,
      panelBackground: menu.backgroundColor,
    };
  });
  expect(parseFloat(radii.itemRadius), 'menu item radius').toBe(8);
  expect(parseFloat(radii.panelRadius), 'menu panel radius').toBe(12);
  const itemCount = await panel.locator('[data-menu-item]').count();
  expect(itemCount).toBe(30);
  const scroll = await panel.locator('[role="radiogroup"]').evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(scroll.scrollHeight, '30-country list scrolls').toBeGreaterThan(scroll.clientHeight);
  console.log(
    `[geometry] Menu item: height=${itemHeight}px radius=${radii.itemRadius}; panel radius=${radii.panelRadius} background=${radii.panelBackground}; items=${itemCount}; list=${scroll.clientHeight}/${scroll.scrollHeight}`,
  );
});

test('Tab out of the 30-country menu closes it within two presses', async ({ page }) => {
  await openStory(page, 'primitives-menu--with-search');
  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const panel = page.locator('[data-menu-panel]:not([hidden])');
  const search = panel.locator('[data-menu-search] input');
  await expect(search).toBeFocused();
  await expect(panel.locator('[data-menu-item]')).toHaveCount(30);

  await page.keyboard.press('Tab');
  const radios = panel.locator('[data-menu-item][role="radio"]');
  await expect(radios.first()).toBeFocused();
  expect(await radios.evaluateAll((items) => items.filter((item) => item.tabIndex === 0).length)).toBe(1);
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Tab');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
});

test('typing in the menu search then pressing Home keeps focus and caret in the input', async ({
  page,
}) => {
  await openStory(page, 'primitives-menu--with-search');
  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  const search = panel.locator('[data-menu-search] input');
  await expect(search).toBeFocused();

  await page.keyboard.type('ra');
  await expect(search).toHaveValue('ra');
  await page.keyboard.press('Home');
  await expect(search).toBeFocused();
  expect(await search.evaluate((element) => (element as HTMLInputElement).selectionStart)).toBe(0);
  await page.keyboard.type('F');
  await expect(search).toHaveValue('Fra');
  await expect(search).toBeFocused();
  await expect(panel.locator('[data-menu-item][role="radio"]')).toHaveCount(1);
});

test('a real outside click closes the menu and focuses the clicked button', async ({
  page,
}) => {
  await openStory(page, 'primitives-menu--with-search');
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'outside-target';
    button.textContent = 'Outside target';
    button.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999';
    button.addEventListener('click', () => {
      button.dataset.clicked = 'true';
    });
    document.body.appendChild(button);
  });

  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const outside = page.locator('#outside-target');
  await outside.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(outside).toBeFocused();
  await expect(outside).toHaveAttribute('data-clicked', 'true');
});

test('a multi-select row toggles from its 8 px edge and names the count', async ({ page }) => {
  await openStory(page, 'primitives-menu--multi-select');
  const trigger = page.locator('[data-menu-trigger]');
  await trigger.click();

  const checkbox = page.getByRole('checkbox', { name: 'Remote, 12' });
  await expect(checkbox).toBeVisible();
  const row = page.locator('[data-menu-panel]:not([hidden]) [data-menu-item]').first();
  const box = await row.boundingBox();
  expect(box, 'first multi-select row bounding box').not.toBeNull();
  if (box) {
    await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  }
  await expect(checkbox).toBeChecked();
});

test('inline Menu inside a dialog stays in the flow, contains focus, returns focus and closes before the dialog on Escape', async ({
  page,
}) => {
  await openStory(page, 'primitives-menu--inline-in-dialog');
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  const triggers = dialog.locator('[data-menu-trigger]');
  const countryTrigger = triggers.nth(0);

  await countryTrigger.click();
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'true');
  const panel = dialog.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-menu-inline', 'true');
  expect(
    await panel.evaluate((node) => Boolean(node.closest('[role="dialog"]'))),
    'inline panel is inside the dialog DOM',
  ).toBe(true);
  expect(
    await page.locator('body > [data-menu-panel]').count(),
    'inline menu is not portalled to body',
  ).toBe(0);

  const triggerBox = await countryTrigger.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(triggerBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(
    panelBox!.y,
    'inline panel sits below its trigger in the flow',
  ).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height);

  const search = panel.locator('[data-menu-search] input');
  await expect(search).toBeFocused();
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);

  await page.keyboard.press('Tab');
  const radios = panel.locator('[data-menu-item][role="radio"]');
  await expect(radios.first()).toBeFocused();
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);

  // Escape closes the innermost open control: the Menu, not the dialog.
  await page.keyboard.press('Escape');
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(countryTrigger).toBeFocused();
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);

  // A second Escape is not handled by a Menu, so it bubbles to the dialog.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open filters' })).toBeFocused();
  await expect(page.getByText('Filters closed')).toBeVisible();
});

test('disabled Field and select controls do not change background on hover', async ({
  page,
}) => {
  await openStory(page, 'primitives-field--all-states');
  for (const kind of ['text', 'search', 'select']) {
    const control = page.locator(
      `[data-cell-kind="${kind}"][data-cell-size="md"][data-cell-state="disabled"] [data-field-control]`,
    );
    await control.scrollIntoViewIfNeeded();
    const before = await control.evaluate((element) => getComputedStyle(element).backgroundColor);
    await control.hover();
    const after = await control.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(after, `${kind} disabled hover background`).toBe(before);
  }
});
