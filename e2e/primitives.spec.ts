import { expect, test } from '@playwright/test';
import { focusRingMetrics } from './focus-ring';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: import('@playwright/test').Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

test('tabs through a Button, a Tab and a Checkbox with a visible focus ring', async ({
  page,
}) => {
  await openStory(page, 'primitives-button--focus-order');
  await expect(page.getByRole('button', { name: 'Focus button' })).toBeVisible();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  const focused: Array<{
    tag: string;
    type: string | null;
    text: string;
    ariaLabel: string | null;
    ring: string;
  }> = [];

  for (let step = 0; step < 4; step += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element) return null;
      const ringNode =
        element.matches('input[type="checkbox"]') && element.parentElement
          ? element.parentElement
          : element;
      return {
        tag: element.tagName.toLowerCase(),
        type: element.getAttribute('type'),
        text: (element.textContent ?? '').trim(),
        ariaLabel: element.getAttribute('aria-label'),
        ring: getComputedStyle(ringNode, '::before').boxShadow,
      };
    });
    if (info) focused.push(info);
  }

  expect(focused.map((item) => item.text || item.type)).toEqual([
    'Focus button',
    'Roles',
    'Companies',
    'checkbox',
  ]);

  for (const item of focused) {
    expect(item.ring, `${item.text || item.tag} focus ring`).toContain('1.5px');
    expect(item.ring, `${item.text || item.tag} focus ring`).toContain('inset');
    expect(item.ring, `${item.text || item.tag} focus ring`).toContain(
      'rgb(133, 139, 148)',
    );
  }

  const checkbox = page.getByRole('checkbox', { name: 'Focus checkbox' });
  const box = await checkbox.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  expect(box.width).toBe(14);
  expect(box.height).toBe(14);
  await expect(checkbox).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(checkbox).toBeChecked();
});

test('a mouse click on a Field shows no ring and keeps its border; Tab focus on a Button shows the 1.5 px ring in the new colour', async ({
  page,
}) => {
  await openStory(page, 'primitives-field--all-states');
  const cell = page.locator(
    '[data-cell-kind="text"][data-cell-size="md"][data-cell-state="rest"]',
  );
  const input = cell.locator('input');
  const control = cell.locator('[data-field-control]');
  await input.scrollIntoViewIfNeeded();
  const measureField = () =>
    control.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        borderColor: style.borderTopColor,
        ring: getComputedStyle(node, '::before').boxShadow,
        outlineStyle: style.outlineStyle,
      };
    });
  const before = await measureField();
  await input.click();
  const after = await measureField();
  expect(after.borderColor).toBe(before.borderColor);
  expect(after.borderColor).toBe('rgb(128, 134, 143)');
  expect(after.ring).toBe('none');
  expect(after.outlineStyle).toBe('none');
  console.log(
    `[geometry] Field mouse click: ring=${after.ring} outline=${after.outlineStyle}; border before=${before.borderColor} after=${after.borderColor}`,
  );

  await openStory(page, 'primitives-button--focus-order');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  const measureRing = () =>
    page.evaluate(() => {
      const node = document.activeElement as HTMLElement | null;
      if (!node) return null;
      return {
        text: (node.textContent ?? '').trim(),
        outlineStyle: getComputedStyle(node).outlineStyle,
        ring: getComputedStyle(node, '::before').boxShadow,
      };
    });
  const lightRing = await measureRing();
  expect(lightRing?.text).toBe('Focus button');
  expect(lightRing?.outlineStyle).toBe('none');
  expect(lightRing?.ring).toContain('1.5px');
  expect(lightRing?.ring).toContain('inset');
  expect(lightRing?.ring).toContain('rgb(133, 139, 148)');

  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  const darkRing = await measureRing();
  expect(darkRing?.ring).toContain('1.5px');
  expect(darkRing?.ring).toContain('inset');
  expect(darkRing?.ring).toContain('rgb(106, 111, 120)');
  console.log(
    `[geometry] Focus ring light: ${lightRing?.ring}; dark: ${darkRing?.ring}`,
  );
});

test('bordered controls keep the 1 px ring gap outside the border; borderless controls keep it outside the edge', async ({
  page,
}) => {
  await openStory(page, 'primitives-button--focus-order');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  const buttonFocus = page.locator(':focus');
  await expect(buttonFocus).toHaveText('Focus button');
  const buttonRing = await focusRingMetrics(buttonFocus);
  expect(buttonRing.ring).toContain('1.5px');
  expect(buttonRing.borderWidths).toEqual([1, 1, 1, 1]);
  for (const gap of buttonRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Focus ring secondary Button: border=${buttonRing.borderWidths[0]}px inset=${buttonRing.inset} gap=${buttonRing.gaps[0]}px`,
  );

  await page.keyboard.press('Tab');
  const tabFocus = page.locator(':focus');
  await expect(tabFocus).toHaveText('Roles');
  const tabRing = await focusRingMetrics(tabFocus);
  expect(tabRing.ring).toContain('1.5px');
  expect(tabRing.borderWidths).toEqual([0, 0, 0, 0]);
  expect(tabRing.shadowWidths).toEqual([1, 1, 1, 1]);
  for (const gap of tabRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Focus ring Tab: border=${tabRing.borderWidths[0]}px shadow=${tabRing.shadowWidths[0]}px inset=${tabRing.inset} gap=${tabRing.gaps[0]}px`,
  );

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const checkbox = page.getByRole('checkbox', { name: 'Focus checkbox' });
  await expect(checkbox).toBeFocused();
  const checkboxRing = await focusRingMetrics(checkbox.locator('..'));
  expect(checkboxRing.ring).toContain('1.5px');
  expect(checkboxRing.borderWidths).toEqual([0, 0, 0, 0]);
  for (const gap of checkboxRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Focus ring Checkbox: border=${checkboxRing.borderWidths[0]}px inset=${checkboxRing.inset} gap=${checkboxRing.gaps[0]}px`,
  );

  await openStory(page, 'primitives-field--all-states');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const activeCell = () =>
    page.evaluate(() => {
      const element = document.activeElement;
      const cell = element?.closest('[data-cell-kind]');
      return cell
        ? `${cell.getAttribute('data-cell-kind')}-${cell.getAttribute('data-cell-size')}-${cell.getAttribute('data-cell-state')}`
        : null;
    });

  await page.keyboard.press('Tab');
  expect(await activeCell()).toBe('text-md-rest');
  const textControl = page.locator(
    '[data-cell-kind="text"][data-cell-size="md"][data-cell-state="rest"] [data-field-control]',
  );
  await expect(textControl).toHaveAttribute('data-keyboard-focus', 'true');
  const textRing = await focusRingMetrics(textControl);
  expect(textRing.ring).toContain('1.5px');
  expect(textRing.borderWidths).toEqual([1, 1, 1, 1]);
  for (const gap of textRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Focus ring Field text: border=${textRing.borderWidths[0]}px inset=${textRing.inset} gap=${textRing.gaps[0]}px`,
  );

  let reachedSearch = false;
  for (let step = 0; step < 60 && !reachedSearch; step += 1) {
    await page.keyboard.press('Tab');
    if ((await activeCell()) === 'search-md-rest') reachedSearch = true;
  }
  expect(reachedSearch, 'Tab reached the search Field').toBe(true);
  const searchControl = page.locator(
    '[data-cell-kind="search"][data-cell-size="md"][data-cell-state="rest"] [data-field-control]',
  );
  await expect(searchControl).toHaveAttribute('data-keyboard-focus', 'true');
  const searchRing = await focusRingMetrics(searchControl);
  expect(searchRing.ring).toContain('1.5px');
  expect(searchRing.borderWidths).toEqual([0, 0, 0, 0]);
  expect(searchRing.shadowWidths).toEqual([0, 0, 0, 0]);
  for (const gap of searchRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Focus ring Field search: border=${searchRing.borderWidths[0]}px shadow=${searchRing.shadowWidths[0]}px inset=${searchRing.inset} gap=${searchRing.gaps[0]}px`,
  );
});

test('filled, expanded and error Fields keep the 1 px focus ring gap outside their shadow edge', async ({
  page,
}) => {
  await openStory(page, 'primitives-field--focus-ring-edges');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const expected = [
    { cell: 'select-rest', border: 0, shadow: 0 },
    { cell: 'select-filled', border: 0, shadow: 1 },
    { cell: 'select-expanded', border: 0, shadow: 1 },
    { cell: 'select-error', border: 0, shadow: 1 },
    { cell: 'select-forced-error', border: 0, shadow: 1 },
    { cell: 'search-error', border: 0, shadow: 1 },
    { cell: 'search-forced-error', border: 0, shadow: 1 },
    { cell: 'text-error', border: 1, shadow: 0 },
    { cell: 'text-forced-error', border: 1, shadow: 1 },
  ];
  for (const item of expected) {
    await page.keyboard.press('Tab');
    const activeCell = await page.evaluate(() => {
      const active = document.activeElement;
      return active?.closest('[data-ring-cell]')?.getAttribute('data-ring-cell') ?? null;
    });
    expect(activeCell, `Tab reached ${item.cell}`).toBe(item.cell);
    const control = page.locator(`[data-ring-cell="${item.cell}"] [data-field-control]`);
    const metrics = await focusRingMetrics(control);
    expect(metrics.ring, `${item.cell} focus ring`).toContain('1.5px');
    expect(metrics.borderWidths, `${item.cell} border`).toEqual([
      item.border,
      item.border,
      item.border,
      item.border,
    ]);
    expect(metrics.shadowWidths, `${item.cell} shadow edge`).toEqual([
      item.shadow,
      item.shadow,
      item.shadow,
      item.shadow,
    ]);
    for (const gap of metrics.gaps) {
      expect(gap, `${item.cell} ring gap`).toBeCloseTo(1, 2);
    }
    console.log(
      `[geometry] Focus ring ${item.cell}: border=${metrics.borderWidths[0]}px shadow=${metrics.shadowWidths[0]}px inset=${metrics.inset} gap=${metrics.gaps[0]}px`,
    );
  }
});

test('prefers-reduced-motion disables the Button press scale and the select chevron transition', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openStory(page, 'primitives-button--default');
  const activeButton = page.locator(
    '[data-cell-variant="primary"][data-cell-size="default"][data-cell-state="active"] button',
  );
  const measureButton = () =>
    activeButton.evaluate((node) => {
      const style = getComputedStyle(node);
      return { scale: style.scale, transform: style.transform };
    });
  const normalButton = await measureButton();
  expect(
    normalButton.scale === 'none' && normalButton.transform === 'none',
    'normal Button active state is scaled',
  ).toBe(false);

  await openStory(page, 'primitives-field--all-states');
  const chevron = page.locator(
    '[data-cell-kind="select"][data-cell-size="md"][data-cell-state="rest"] [data-field-chevron]',
  );
  const measureChevron = () =>
    chevron.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        transitionProperty: style.transitionProperty,
        transitionDuration: style.transitionDuration,
      };
    });
  const normalChevron = await measureChevron();
  expect(parseFloat(normalChevron.transitionDuration)).toBeGreaterThan(0);
  expect(normalChevron.transitionProperty).toContain('transform');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openStory(page, 'primitives-button--default');
  const reducedButton = await measureButton();
  expect(
    reducedButton.scale === 'none' || reducedButton.scale === '1' || reducedButton.transform === 'none',
    `Button press scale under reduced motion: ${JSON.stringify(reducedButton)}`,
  ).toBe(true);

  await openStory(page, 'primitives-field--all-states');
  const reducedChevron = await measureChevron();
  expect(
    reducedChevron.transitionProperty === 'none' ||
      parseFloat(reducedChevron.transitionDuration) === 0,
    `chevron transition under reduced motion: ${JSON.stringify(reducedChevron)}`,
  ).toBe(true);
  console.log(
    `[geometry] Reduced motion: Button normal=${JSON.stringify(normalButton)} reduced=${JSON.stringify(reducedButton)}; chevron normal=${JSON.stringify(normalChevron)} reduced=${JSON.stringify(reducedChevron)}`,
  );
});

test('Button rendered heights and pill radii match 28/24/36/28', async ({ page }) => {
  await openStory(page, 'primitives-button--default');
  await page
    .locator('[data-cell-variant="primary"][data-cell-size="default"][data-cell-state="rest"] button')
    .waitFor();

  const expected: Array<{ size: string; height: number; circle?: boolean }> = [
    { size: 'default', height: 28 },
    { size: 'small', height: 24 },
    { size: 'large', height: 36 },
    { size: 'icon', height: 28, circle: true },
  ];

  for (const item of expected) {
    const button = page.locator(
      `[data-cell-variant="primary"][data-cell-size="${item.size}"][data-cell-state="rest"] button`,
    );
    const box = await button.boundingBox();
    expect(box, `${item.size} bounding box`).not.toBeNull();
    const style = await button.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        borderRadius: computed.borderTopLeftRadius,
        width: computed.width,
        height: computed.height,
      };
    });
    const height = Math.round(box?.height ?? 0);
    const width = Math.round(box?.width ?? 0);
    const radius = parseFloat(style.borderRadius);

    expect(height, `${item.size} height`).toBe(item.height);
    expect(radius, `${item.size} radius`).toBeGreaterThanOrEqual(item.height / 2);
    if (item.circle) expect(width, `${item.size} width`).toBe(item.height);
    console.log(
      `[geometry] ${item.size}: height=${height}px width=${width}px border-radius=${style.borderRadius}`,
    );
  }
});

test('Tooltip opens on focus at once, via aria-describedby, and Esc closes it', async ({
  page,
}) => {
  await openStory(page, 'primitives-tooltip--default');
  const iconTrigger = page.getByRole('button', { name: 'Email alerts' });
  await iconTrigger.focus();
  await expect(page.getByRole('tooltip')).toHaveText('Email alerts');
  expect(await iconTrigger.getAttribute('aria-describedby')).toBeNull();
  await iconTrigger.blur();

  const trigger = page.getByRole('button', { name: 'Hover or focus me' });
  await trigger.focus();

  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText('Standalone tooltip');
  const describedBy = await trigger.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  await expect(page.locator(`#${describedBy}`)).toHaveText('Standalone tooltip');

  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);

  await trigger.blur();
  const box = await trigger.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  }
  await expect(page.getByRole('tooltip')).toBeVisible({ timeout: 1500 });
});

test('Tooltip stays open while the pointer moves from the trigger into the bubble across the gap', async ({
  page,
}) => {
  await openStory(page, 'primitives-tooltip--default');
  const trigger = page.getByRole('button', { name: 'Hover or focus me' });
  const triggerBox = await trigger.boundingBox();
  expect(triggerBox).not.toBeNull();
  if (!triggerBox) return;
  const triggerX = triggerBox.x + triggerBox.width / 2;
  const triggerY = triggerBox.y + triggerBox.height / 2;
  await page.mouse.move(triggerX, triggerY);
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible({ timeout: 1500 });
  const bubbleBox = await tooltip.boundingBox();
  expect(bubbleBox).not.toBeNull();
  if (!bubbleBox) return;

  // Move to the middle of the gap above the trigger, pause, then onto the bubble.
  const gapY = (triggerBox.y + bubbleBox.y + bubbleBox.height) / 2;
  await page.mouse.move(triggerX, gapY, { steps: 3 });
  await page.waitForTimeout(40);
  const bubbleX = bubbleBox.x + bubbleBox.width / 2;
  const bubbleY = bubbleBox.y + bubbleBox.height / 2;
  await page.mouse.move(bubbleX, bubbleY, { steps: 5 });
  await expect(tooltip).toBeVisible();
  // Persistent while hovered on the bubble, beyond the close grace delay.
  await page.waitForTimeout(350);
  await expect(tooltip).toBeVisible();
  console.log(
    `[geometry] Tooltip hover traversal: trigger=${Math.round(triggerBox.x + triggerBox.width / 2)},${Math.round(triggerY)} bubble=${Math.round(bubbleX)},${Math.round(bubbleY)} gap=${(triggerBox.y - (bubbleBox.y + bubbleBox.height)).toFixed(1)}px`,
  );

  await page.mouse.move(5, 5, { steps: 5 });
  await expect(tooltip).toHaveCount(0);
});

test('Tooltip stays open after the pointer leaves the trigger while the trigger still has focus', async ({
  page,
}) => {
  await openStory(page, 'primitives-tooltip--default');
  const trigger = page.getByRole('button', { name: 'Hover or focus me' });
  await trigger.focus();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  const box = await trigger.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(5, 5, { steps: 5 });
  await page.waitForTimeout(500);
  await expect(tooltip).toBeVisible();

  // Escape dismisses it even though focus and hover remain.
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);

  // Focus alone (without hover) also keeps it open after the pointer leaves.
  await trigger.blur();
  await trigger.focus();
  await expect(tooltip).toBeVisible();
  await page.waitForTimeout(500);
  await expect(tooltip).toBeVisible();
  await trigger.evaluate((node) => (node as HTMLElement).blur());
  await expect(tooltip).toHaveCount(0);
});
