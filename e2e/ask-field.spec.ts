import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;
const INPUT_NAME = 'Describe the role you want, or search title and company';

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

function askInput(page: Page) {
  return page.getByRole('searchbox', { name: INPUT_NAME });
}

async function readState(page: Page) {
  const text = await page.locator('[data-ask-state]').first().textContent();
  return JSON.parse(text ?? '{}') as {
    filters: Record<string, unknown> & { modes: string[]; roles: string[] };
    query: string;
  };
}

async function readCommits(page: Page) {
  return Number(
    (await page.locator('[data-ask-commits]').first().textContent()) ?? '0',
  );
}

async function focusedLabel(page: Page) {
  return page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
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
      borderRadius: style.borderTopLeftRadius,
      backgroundColor: style.backgroundColor,
    };
  });
}

async function effectiveHitArea(element: Locator) {
  return element.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const after = getComputedStyle(node, '::after');
    const px = (value: string) =>
      value === 'auto' || value === '' ? 0 : parseFloat(value) || 0;
    const left = rect.left + px(after.left);
    const right = rect.right - px(after.right);
    const top = rect.top + px(after.top);
    const bottom = rect.bottom - px(after.bottom);
    return {
      content: after.content,
      width: right - left,
      height: bottom - top,
      left,
      right,
      top,
      bottom,
      visibleWidth: rect.width,
      visibleHeight: rect.height,
    };
  });
}

for (const width of [1280, 390] as const) {
  test(`typing "senior ux remote from spain" key by key ends with the right chips at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('senior ux remote from spain', { delay: 20 });

    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Remove Remote from Spain' }),
    ).toBeVisible();
    const state = await readState(page);
    expect(state.filters.levels).toEqual(['Senior']);
    expect(state.filters.modes).toEqual(['remote']);
    expect(state.filters.remoteFrom).toEqual(['Spain']);
    // lib/ask rule 6: "ux" is free text, so the parser's rest is "ux" (row 9 accepted contract).
    expect(state.query).toBe('ux');
    await expect(input).toHaveValue('ux');
    const liveText = await page.locator('[data-ask-live]').textContent();
    expect(
      liveText === 'Added Level Senior' || liveText === 'Added Remote from Spain',
      `live region ended on the last net-true term, got ${liveText}`,
    ).toBe(true);
    console.log(
      `[geometry] flagship ${width}: input=${JSON.stringify(await input.inputValue())} query=${JSON.stringify(state.query)} chips=Level Senior + Remote from Spain pending=empty`,
    );
  });

  test(`a growable term waits, then resolves after the 1 s pause at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('remote', { delay: 15 });
    await expect(input).toHaveValue('remote');
    expect((await readState(page)).filters.modes).toEqual([]);
    await expect(page.locator('[data-ask-hint]')).toHaveCount(0);
    expect(await page.locator('[data-ask-live]').textContent()).toBe('');

    const start = Date.now();
    await expect(
      page.getByRole('button', { name: 'Remove Work mode Remote' }),
    ).toBeVisible({ timeout: 2500 });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(850);
    await expect(input).toHaveValue('');
    expect((await readState(page)).filters.modes).toEqual(['remote']);
    console.log(
      `[geometry] pause ${width}: resolved after ~${elapsed}ms of 1 s pause, input cleared`,
    );
  });

  test(`pause keeps "figma " + "design" as "figma design" at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('figma ', { delay: 15 });
    await expect(input).toHaveValue('figma ');
    await page.waitForTimeout(1200);
    await expect(input).toHaveValue('figma ');
    await input.type('design', { delay: 15 });
    await expect(input).toHaveValue('figma design');
  });

  test(`pause keeps "figma in " + "berlin" apart at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('figma in ', { delay: 15 });
    await expect(input).toHaveValue('figma in ');
    await page.waitForTimeout(1200);
    await expect(input).toHaveValue('figma in ');
    await input.type('berlin', { delay: 15 });
    await expect(input).toHaveValue('figma in berlin');
  });

  test(`pause keeps "senior ux " + "designer" apart at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('senior ux ', { delay: 15 });
    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toBeVisible();
    await expect(input).toHaveValue('ux ');
    await page.waitForTimeout(1200);
    await expect(input).toHaveValue('ux ');
    await input.type('designer', { delay: 15 });
    await expect(input).toHaveValue('ux designer');
  });

  test(`pause keeps "remote from " + "spain" as Remote from Spain at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('remote from ', { delay: 15 });
    await expect(input).toHaveValue('remote from ');
    await page.waitForTimeout(1200);
    await expect(input).toHaveValue('remote from ');
    await input.type('spain', { delay: 15 });
    await expect(
      page.getByRole('button', { name: 'Remove Remote from Spain' }),
    ).toBeVisible();
    const state = await readState(page);
    expect(state.filters.modes).toEqual(['remote']);
    expect(state.filters.remoteFrom).toEqual(['Spain']);
    await expect(input).toHaveValue('');
  });

  test(`Enter and blur resolve waiting terms at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    let input = askInput(page);
    await input.click();
    await input.type('remote', { delay: 10 });
    const urlBefore = page.url();
    await input.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Remove Work mode Remote' }),
    ).toBeVisible();
    expect(page.url()).toBe(urlBefore);
    await expect(input).toHaveValue('');

    await openStory(page, 'product-askfield--empty');
    input = askInput(page);
    await input.click();
    await input.type('senior', { delay: 10 });
    expect(await readCommits(page)).toBe(0);
    expect((await readState(page)).filters.levels).toEqual([]);
    await page.mouse.click(4, 4);
    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toBeVisible();
    expect(await readCommits(page)).toBe(1);
    await expect(input).toHaveValue('');
  });

  test(`Clear and Tab then Enter on Clear never commit pending text at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    let input = askInput(page);
    await input.click();
    await input.type('remote from spa', { delay: 10 });
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(input).toHaveValue('');
    expect((await readState(page)).filters.modes).toEqual([]);
    expect((await readState(page)).query).toBe('');
    await page.mouse.click(4, 4);
    expect((await readState(page)).filters.modes).toEqual([]);
    expect(await readCommits(page)).toBe(0);

    await openStory(page, 'product-askfield--empty');
    input = askInput(page);
    await input.click();
    await input.type('remote from spa', { delay: 10 });
    await page.keyboard.press('Tab');
    const clear = page.getByRole('button', { name: 'Clear' });
    await expect(clear).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    expect((await readState(page)).filters.modes).toEqual([]);
    expect(await readCommits(page)).toBe(0);
  });

  test(`input -> Clear -> outside blur commits nothing; outside blur alone commits once at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--empty');
    const input = askInput(page);
    await input.click();
    await input.type('remote', { delay: 10 });
    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(input).toHaveValue('');
    expect(await readCommits(page)).toBe(0);
    await page.mouse.click(4, 4);
    expect(await readCommits(page)).toBe(0);
    expect((await readState(page)).filters.modes).toEqual([]);

    await openStory(page, 'product-askfield--empty');
    const secondInput = askInput(page);
    await secondInput.click();
    await secondInput.type('remote', { delay: 10 });
    await page.mouse.click(4, 4);
    await expect(
      page.getByRole('button', { name: 'Remove Work mode Remote' }),
    ).toBeVisible();
    expect(await readCommits(page)).toBe(1);
  });

  test(`remove-chip focus moves to the next chip and to search when none is left at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-filterchips--after-remove-focus');
    await expect(
      page.getByRole('button', { name: 'Remove Level Senior' }),
    ).toHaveCount(0);
    await expect
      .poll(() => focusedLabel(page))
      .toBe('Remove Work mode Remote');

    await openStory(page, 'product-filterchips--several-kinds');
    const first = page.getByRole('button', {
      name: 'Remove Region Europe · from your location',
    });
    await first.focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => focusedLabel(page))
      .toBe('Remove Level Individual contributor');

    await openStory(page, 'product-filterchips--default-region');
    const region = page.getByRole('button', {
      name: 'Remove Region Europe · from your location',
    });
    await region.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.locator('[data-chip="filter"]'),
    ).toHaveCount(0);
    await expect(askInput(page)).toBeFocused();
  });
}

test('the live region announces at most once per 500 ms and never announces a pending tail', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--empty');
  await page.evaluate(() => {
    const target = document.querySelector('[data-ask-live]');
    if (!target) return;
    (window as unknown as { __live: Array<{ t: number; text: string }> }).__live =
      [];
    const observer = new MutationObserver(() => {
      (
        window as unknown as { __live: Array<{ t: number; text: string }> }
      ).__live.push({ t: Date.now(), text: target.textContent ?? '' });
    });
    observer.observe(target, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

  const input = askInput(page);
  await input.click();
  await input.type('senior ', { delay: 10 });
  await input.type('berlin ', { delay: 5 });
  await page.waitForTimeout(700);
  const live = await page.evaluate(
    () =>
      (
        window as unknown as { __live: Array<{ t: number; text: string }> }
      ).__live,
  );
  expect(live.length).toBeGreaterThanOrEqual(2);
  for (let index = 1; index < live.length; index += 1) {
    expect(live[index].t - live[index - 1].t).toBeGreaterThanOrEqual(480);
  }
  expect(live[0].text).toBe('Added Level Senior');
  expect(live[live.length - 1].text).toBe('Added City Berlin');
  console.log(
    `[geometry] live region: ${live
      .map((entry, index) =>
        index === 0 ? `${entry.text}@0ms` : `${entry.text}@+${entry.t - live[index - 1].t}ms`,
      )
      .join(' | ')}`,
  );

  await openStory(page, 'product-askfield--empty');
  const pendingInput = askInput(page);
  await pendingInput.click();
  await pendingInput.type('remote', { delay: 10 });
  await page.waitForTimeout(350);
  expect(await page.locator('[data-ask-live]').textContent()).toBe('');
  await expect(pendingInput).toHaveValue('remote');
  await expect(page.locator('[data-ask-hint]')).toHaveCount(0);
});

test('the live region announces a repeated add of the same term again', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--empty');
  await page.evaluate(() => {
    const target = document.querySelector('[data-ask-live]');
    if (!target) return;
    (window as unknown as { __live: Array<{ t: number; text: string }> }).__live =
      [];
    const observer = new MutationObserver(() => {
      (
        window as unknown as { __live: Array<{ t: number; text: string }> }
      ).__live.push({ t: Date.now(), text: target.textContent ?? '' });
    });
    observer.observe(target, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

  const input = askInput(page);
  await input.click();
  await input.type('senior ', { delay: 10 });
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Remove Level Senior' }).click();
  await input.click();
  await input.type('senior ', { delay: 10 });
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible();
  await page.waitForTimeout(700);
  const live = await page.evaluate(
    () =>
      (
        window as unknown as { __live: Array<{ t: number; text: string }> }
      ).__live,
  );
  const added = live.filter((entry) => entry.text === 'Added Level Senior');
  expect(added.length).toBeGreaterThanOrEqual(2);
  expect(added[1].t - added[0].t).toBeGreaterThanOrEqual(480);
  expect(live.some((entry) => entry.text === '')).toBe(true);
  expect(live[live.length - 1].text).toBe('Added Level Senior');
});

test('loading status shows a busy affordance while Clear and chips stay usable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--loading');
  const input = askInput(page);
  await expect(input).toHaveAttribute('aria-busy', 'true');
  const busy = page.locator('[data-ask-busy]');
  await expect(busy).toBeVisible();
  const busyBox = await busy.boundingBox();
  expect(busyBox?.width).toBeGreaterThan(0);
  expect(busyBox?.height).toBeGreaterThan(0);

  await openStory(page, 'product-askfield--loading');
  const loadingInput = askInput(page);
  await loadingInput.click();
  await loadingInput.type('figma', { delay: 10 });
  await expect(page.locator('[data-ask-hint]')).toHaveText(
    'Searching titles and companies for “figma”.',
  );
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(loadingInput).toHaveValue('');
  const chip = page.getByRole('button', { name: 'Remove Work mode Remote' });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(loadingInput).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('[data-ask-busy]')).toBeVisible();
});

test('an external query reset while focused is adopted after the echo window (10bR-1)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--external-query-reset');
  const input = askInput(page);
  await input.click();
  await input.type('figma', { delay: 20 });
  await expect(input).toHaveValue('figma');
  expect((await readState(page)).query).toBe('figma');
  await expect(input).toBeFocused();
  await page.waitForTimeout(1700);
  await page
    .getByRole('button', { name: 'Reset query' })
    .evaluate((node) => (node as HTMLButtonElement).click());
  await expect(input).toHaveValue('');
  expect((await readState(page)).query).toBe('');
  await expect(input).toBeFocused();
});

test('scripted story states land in their documented states', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--typing-recognised-term');
  await expect(
    page.getByRole('button', { name: 'Remove Level Senior' }),
  ).toBeVisible({ timeout: 3000 });
  await expect(page.locator('[data-ask-hint]')).toContainText(
    'Added Level Senior',
  );
  expect((await readState(page)).filters.levels).toEqual(['Senior']);

  await openStory(page, 'product-askfield--waiting-growable-term');
  const input = askInput(page);
  await expect
    .poll(async () => input.inputValue(), { timeout: 3000 })
    .toBe('remote from spa');
  expect((await readState(page)).query).toBe('');
  expect((await readState(page)).filters.modes).toEqual([]);
  await expect(page.locator('[data-ask-hint]')).toHaveCount(0);
  await expect(page.locator('[data-chip="filter"]')).toHaveCount(0);
});

test('CSS chooses the placeholder by viewport and the placeholder disappears while typing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-askfield--empty');
  const desktop = page.locator('[data-ask-placeholder="desktop"]');
  const phone = page.locator('[data-ask-placeholder="phone"]');
  await expect(desktop).toBeVisible();
  await expect(desktop).toContainText(
    'Search or describe a role, like “senior UX, remote from Spain”…',
  );
  await expect(phone).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(phone).toBeVisible();
  await expect(phone).toContainText('Search or describe a role…');
  await expect(desktop).toBeHidden();

  const input = askInput(page);
  await input.fill('f');
  await expect(page.locator('[data-ask-placeholder]')).toHaveCount(0);
  await input.fill('');
  await expect(phone).toBeVisible();
});

test('a phrase naming the current region drops stop words, region all included, and plural role words leave no stray "s"', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-filterchips--default-region');
  let input = askInput(page);
  await input.click();
  await input.type('europe jobs', { delay: 15 });
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('');
  expect((await readState(page)).query).toBe('');

  await openStory(page, 'product-askfield--empty');
  input = askInput(page);
  await input.click();
  await input.type('europe jobs', { delay: 15 });
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('');
  const allState = await readState(page);
  expect(allState.query).toBe('');
  expect(allState.filters.region).toBe('Europe');

  await openStory(page, 'product-askfield--empty');
  input = askInput(page);
  await input.click();
  await input.type('service designers', { delay: 15 });
  const plural = await readState(page);
  expect(plural.filters.roles).toEqual([]);
  expect(plural.query).toBe('service designers');
  await expect(page.locator('[data-chip="filter"]')).toHaveCount(0);
});

test('geometry: md field, pill radius, chip heights, touch targets at 390 and wrapping', async ({
  page,
}) => {
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-askfield--with-chips');
    const field = page.locator('[data-ask-field] [data-field-control]');
    const fieldBox = await boxAndStyle(field);
    expect(Math.round(fieldBox.rect.height)).toBe(36);
    expect(fieldBox.borderRadius).toBe('9999px');
    expect(fieldBox.backgroundColor).toBe('rgb(241, 242, 244)');

    const chips = page.locator('[data-chip="filter"]');
    const count = await chips.count();
    expect(count).toBeGreaterThan(5);
    for (let index = 0; index < count; index += 1) {
      const chipBox = await boxAndStyle(chips.nth(index));
      expect(Math.round(chipBox.rect.height)).toBe(28);
      expect(chipBox.borderRadius).toBe('9999px');
    }
    if (width === 390) {
      for (let index = 0; index < count; index += 1) {
        const remove = chips.nth(index).locator('button');
        const hit = await effectiveHitArea(remove);
        expect(hit.width).toBeGreaterThanOrEqual(44);
        expect(hit.height).toBeGreaterThanOrEqual(44);
      }
    }
    const chipRadius = await chips
      .first()
      .evaluate((node) => getComputedStyle(node).borderTopLeftRadius);
    console.log(
      `[geometry] AskField ${width}: field=${Math.round(fieldBox.rect.height)} radius=${fieldBox.borderRadius} fill=${fieldBox.backgroundColor} chips=${count}x28 radius=${chipRadius}`,
    );
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, 'product-askfield--narrow-390');
  const narrowChips = page.locator('[data-chip="filter"]');
  const boxes = await narrowChips.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { x: Math.round(rect.x), y: Math.round(rect.y) };
    }),
  );
  const rows = new Set(boxes.map((box) => box.y)).size;
  expect(rows).toBeGreaterThan(1);
  const filtersButton = page.getByRole('button', { name: 'Filters' });
  await expect(filtersButton).toBeVisible();
  const filtersHit = await effectiveHitArea(filtersButton);
  expect(filtersHit.width).toBeGreaterThanOrEqual(44);
  expect(filtersHit.height).toBeGreaterThanOrEqual(44);
  const removeHit = await effectiveHitArea(narrowChips.first().locator('button'));
  expect(removeHit.width).toBeGreaterThanOrEqual(44);
  expect(removeHit.height).toBeGreaterThanOrEqual(44);
  console.log(
    `[geometry] 390 narrow: chipRows=${rows} chips=${boxes.length} filtersHit=${Math.round(filtersHit.width)}x${Math.round(filtersHit.height)} removeHit=${Math.round(removeHit.width)}x${Math.round(removeHit.height)} (visible ${Math.round(removeHit.visibleWidth)}x${Math.round(removeHit.visibleHeight)})`,
  );
});

test('AskField and FilterChips have 0 axe serious or critical violations across stories and widths', async ({
  page,
}) => {
  test.setTimeout(180000);
  const stories = [
    'product-askfield--empty',
    'product-askfield--typing-recognised-term',
    'product-askfield--waiting-growable-term',
    'product-askfield--free-text-only',
    'product-askfield--with-chips',
    'product-askfield--after-remove-focus',
    'product-askfield--loading',
    'product-askfield--dark',
    'product-askfield--narrow-390',
    'product-filterchips--empty',
    'product-filterchips--several-kinds',
    'product-filterchips--default-region',
    'product-filterchips--after-remove-focus',
    'product-filterchips--rail-folded',
    'product-filterchips--dark',
    'product-filterchips--narrow-390-wrap',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 844 });
    for (const id of stories) {
      await openStory(page, id);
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
});
