import { expect, test, type Locator, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function waitForRows(page: Page) {
  await expect
    .poll(
      () =>
        page
          .locator('[data-roles-list] [data-row]:not([data-loading="true"])')
          .count(),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(0);
}

function headerToggle(page: Page): Locator {
  return page.locator('[data-site-header-rail-toggle] button');
}

async function hoverWithMouse(page: Page, target: Locator, steps = 12) {
  const box = await target.boundingBox();
  if (!box) throw new Error('target has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
}

async function pressWithMouse(page: Page, target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error('target has no bounding box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
}

async function bubbleGeometry(page: Page) {
  return page.evaluate(() => {
    const bubble = document.querySelector<HTMLElement>('[role="tooltip"]');
    if (!bubble) return null;
    const rect = bubble.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(centerX, centerY);
    return {
      text: (bubble.textContent ?? '').trim(),
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      viewportWidth: document.documentElement.clientWidth || window.innerWidth,
      viewportHeight: document.documentElement.clientHeight || window.innerHeight,
      hitIsBubble: hit === bubble || (hit !== null && bubble.contains(hit)),
      hitTag: hit?.tagName ?? null,
      parentIsBody: bubble.parentElement === document.body,
      position: window.getComputedStyle(bubble).position,
    };
  });
}

async function expectBubbleUnclipped(page: Page, expectedText: string) {
  const bubble = page.getByRole('tooltip');
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveText(expectedText);
  const geometry = await bubbleGeometry(page);
  expect(geometry).not.toBeNull();
  if (!geometry) return;
  expect(geometry.parentIsBody).toBe(true);
  expect(geometry.position).toBe('fixed');
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.top).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight);
  expect(
    geometry.hitIsBubble,
    `bubble centre must hit the bubble, got ${geometry.hitTag}`,
  ).toBe(true);
  console.log(
    `[journeys] Q1 bubble "${geometry.text}" rect=[${geometry.left.toFixed(1)},${geometry.top.toFixed(1)},${geometry.width.toFixed(1)}x${geometry.height.toFixed(1)}] viewport=${geometry.viewportWidth}x${geometry.viewportHeight} hit=${geometry.hitTag} parent=${geometry.parentIsBody ? 'body' : 'trigger'} position=${geometry.position}`,
  );
}

test('Q1: header toggle bubble closes after a real mouse click and stays closed through five collapse/expand cycles', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForRows(page);
  const toggle = headerToggle(page);
  await expect(toggle).toBeVisible();
  await page.mouse.move(900, 600);

  for (let cycle = 1; cycle <= 5; cycle += 1) {
    for (const phase of ['collapse', 'expand'] as const) {
      const label = (await toggle.getAttribute('aria-label')) ?? '';
      const pressedBefore = await toggle.getAttribute('aria-pressed');
      await hoverWithMouse(page, toggle);
      const bubble = page.getByRole('tooltip');
      await expect(bubble).toBeVisible();
      await expect(bubble).toHaveText(label);

      await page.mouse.down();
      await page.waitForTimeout(60);
      await page.mouse.up();
      await page.mouse.move(900, 600, { steps: 12 });
      await page.waitForTimeout(600);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await expect(toggle).toHaveAttribute(
        'aria-pressed',
        pressedBefore === 'true' ? 'false' : 'true',
      );
      console.log(
        `[journeys] Q1 cycle ${cycle} ${phase}: clicked "${label}", bubble gone after 600 ms, aria-pressed=${pressedBefore === 'true' ? 'false' : 'true'}`,
      );
    }
  }
});

test('Q1: collapsed-rail header toggle bubble is fully inside the viewport and not covered by the sticky bar', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForRows(page);
  const toggle = headerToggle(page);
  await expect(toggle).toBeVisible();
  await page.mouse.move(900, 600);

  if ((await toggle.getAttribute('aria-pressed')) === 'true') {
    await pressWithMouse(page, toggle);
    await page.mouse.move(900, 600, { steps: 12 });
    await page.waitForTimeout(600);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  }
  await hoverWithMouse(page, toggle);
  await expectBubbleUnclipped(page, 'Show filters');
});

test('Q1: Peek Close bubble is fully inside the viewport and not clipped by the Peek scroll container', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForRows(page);
  const rowLink = page
    .locator('[data-roles-list] [data-row] [data-row-link]')
    .first();
  await expect(rowLink).toBeVisible();
  await rowLink.click();
  const peek = page.locator('[data-peek]');
  await expect(peek).toBeVisible();
  await expect(peek).toHaveAttribute('data-peek-ready', 'true');
  const close = peek.getByRole('button', { name: 'Close details' });
  await expect(close).toBeVisible();
  await hoverWithMouse(page, close);
  await expectBubbleUnclipped(page, 'Close (Esc)');
});

test('Q1: keyboard Tab shows the header toggle bubble and Escape hides it', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForRows(page);
  const toggle = headerToggle(page);

  let focusedToggle = false;
  for (let tab = 1; tab <= 6; tab += 1) {
    await page.keyboard.press('Tab');
    focusedToggle = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-site-header-rail-toggle]')),
    );
    if (focusedToggle) break;
  }
  expect(focusedToggle).toBe(true);
  const label = (await toggle.getAttribute('aria-label')) ?? '';
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(page.getByRole('tooltip')).toHaveText(label);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  console.log(
    `[journeys] Q1 keyboard: Tab focused toggle "${label}", bubble shown at once, Escape hid it`,
  );
});
