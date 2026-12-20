import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;
const INPUT_NAME = 'Describe the role you want, or search title and company';

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

function barRoot(page: Page): Locator {
  return page.locator('[data-sticky-bar]').first();
}

function barSurface(page: Page): Locator {
  return page.locator('[data-sticky-bar-surface]').first();
}

function searchWrapper(page: Page): Locator {
  return page.locator('[data-sticky-bar-search]').first();
}

function askInput(page: Page): Locator {
  return page.getByRole('searchbox', { name: INPUT_NAME });
}

async function surfaceMetrics(page: Page) {
  return barSurface(page).evaluate((node) => {
    const style = getComputedStyle(node);
    const before = getComputedStyle(node, '::before');
    const after = getComputedStyle(node, '::after');
    const rect = node.getBoundingClientRect();
    return {
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom,
      },
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
      borderRadius: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ],
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      beforeContent: before.content,
      afterContent: after.content,
      beforeBackground: before.backgroundImage,
      afterBackground: after.backgroundImage,
    };
  });
}

async function chipRowMetrics(page: Page) {
  return page.locator('[data-sticky-chips-row]').first().evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: rect.height };
  });
}

async function searchMetrics(page: Page) {
  return searchWrapper(page).evaluate((node) => {
    const style = getComputedStyle(node);
    const root = document.querySelector<HTMLElement>('[data-sticky-bar]');
    return {
      opacity: style.opacity,
      transform: style.transform,
      visibility: style.visibility,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
      position: style.position,
      flowHeight: root
        ? getComputedStyle(root).minHeight
        : null,
    };
  });
}

type StoryState = {
  filters: { roles: string[]; region: string; modes: string[] };
  query: string;
  commits: number;
  alertClicks: number;
  railOpens: number;
};

async function readStoryState(page: Page): Promise<StoryState> {
  const text = await page
    .locator('[data-sticky-demo-state]')
    .first()
    .textContent();
  return JSON.parse(text ?? '{}') as StoryState;
}

async function waitForHiddenCompact(page: Page) {
  const root = barRoot(page);
  await expect(root).toHaveAttribute('data-search-hidden', 'true');
  await expect(root).toHaveAttribute('data-search-layout', 'compact');
  await expect
    .poll(() => searchMetrics(page).then((metrics) => metrics.visibility))
    .toBe('hidden');
}

async function openHiddenControls(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await openStory(page, 'product-stickybar--hidden-controls');
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
  await waitForHiddenCompact(page);
}

async function pressDown(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Control has no bounding box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(40);
  return async () => {
    await page.mouse.up();
  };
}

type FrameSample = {
  t: number;
  chipTop: number;
  chipBottom: number;
  chipLeft: number;
  chipRight: number;
  searchTop: number;
  searchBottom: number;
  searchLeft: number;
  searchRight: number;
  opacity: number;
  visibility: string;
};

async function startFrameSampler(page: Page) {
  await page.evaluate(() => {
    const chipRow = document.querySelector<HTMLElement>(
      '[data-sticky-chips-row]',
    )!;
    const search = document.querySelector<HTMLElement>(
      '[data-sticky-bar-search]',
    )!;
    const store = {
      samples: [] as FrameSample[],
      stop: false,
    };
    (
      window as unknown as { __stickySampler: typeof store }
    ).__stickySampler = store;
    const tick = (time: number) => {
      const chips = chipRow.getBoundingClientRect();
      const searchRect = search.getBoundingClientRect();
      const style = getComputedStyle(search);
      store.samples.push({
        t: time,
        chipTop: chips.top,
        chipBottom: chips.bottom,
        chipLeft: chips.left,
        chipRight: chips.right,
        searchTop: searchRect.top,
        searchBottom: searchRect.bottom,
        searchLeft: searchRect.left,
        searchRight: searchRect.right,
        opacity: Number(style.opacity),
        visibility: style.visibility,
      });
      if (!store.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrameSampler(page: Page): Promise<FrameSample[]> {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __stickySampler: { samples: FrameSample[]; stop: boolean };
      }
    ).__stickySampler;
    store.stop = true;
    return store.samples;
  });
}

function analyseFrames(
  samples: FrameSample[],
  direction: 'hide' | 'show',
): {
  offsets: number[];
  overlaps: number;
  maxStep: number;
  monotonic: boolean;
  start: number;
  end: number;
} {
  const offsets = samples.map((sample) => sample.chipTop);
  let maxStep = 0;
  let monotonic = true;
  for (let index = 1; index < offsets.length; index += 1) {
    const delta = offsets[index] - offsets[index - 1];
    if (Math.abs(delta) > maxStep) maxStep = Math.abs(delta);
    if (direction === 'hide' && delta > 0.05) monotonic = false;
    if (direction === 'show' && delta < -0.05) monotonic = false;
  }
  let overlaps = 0;
  for (const sample of samples) {
    const verticalOverlap =
      sample.searchTop < sample.chipBottom - 0.5 &&
      sample.searchBottom > sample.chipTop + 0.5;
    const horizontalOverlap =
      sample.searchLeft < sample.chipRight - 0.5 &&
      sample.searchRight > sample.chipLeft + 0.5;
    if (verticalOverlap && horizontalOverlap) overlaps += 1;
  }
  return {
    offsets,
    overlaps,
    maxStep,
    monotonic,
    start: offsets[0],
    end: offsets[offsets.length - 1],
  };
}

for (const width of [1280, 390] as const) {
  test(`quick return: scrolling down hides the search, scrolling up returns it, and the layout does not shift at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    const root = barRoot(page);
    const search = searchWrapper(page);
    const input = askInput(page);
    await expect(root).toHaveAttribute('data-stuck', 'false');
    await expect(root).toHaveAttribute('data-search-hidden', 'false');

    await page.evaluate(() => window.scrollTo(0, 300));
    await expect(root).toHaveAttribute('data-stuck', 'true');
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
    await expect(search).toHaveAttribute('data-hidden', 'true');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.visibility))
      .toBe('hidden');
    const hidden = await searchMetrics(page);
    expect(hidden.opacity).toBe('0');
    expect(hidden.transform).not.toBe('none');
    expect(await input.isVisible()).toBe(false);

    const rowAt300 = await page
      .locator('[data-sticky-demo-row]')
      .nth(8)
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return { y: rect.y, scrollY: window.scrollY };
      });
    expect(rowAt300.scrollY).toBe(300);

    const compact = await surfaceMetrics(page);
    const compactChips = await chipRowMetrics(page);
    expect(Math.abs(compactChips.top - compact.rect.y - 12)).toBeLessThanOrEqual(1);
    expect(Math.abs(compact.rect.bottom - compactChips.bottom - 12)).toBeLessThanOrEqual(1);

    await page.evaluate(() => window.scrollTo(0, 240));
    await expect(root).toHaveAttribute('data-stuck', 'true');
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await expect(search).toHaveAttribute('data-hidden', 'false');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.opacity))
      .toBe('1');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.transform))
      .toBe('none');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.visibility))
      .toBe('visible');

    const rowAt240 = await page
      .locator('[data-sticky-demo-row]')
      .nth(8)
      .evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return { y: rect.y, scrollY: window.scrollY };
      });
    // Returning the search must not shift the page: the row 60 px lower in
    // the document keeps the same viewport-relative position (J56).
    expect(rowAt240.scrollY).toBe(240);
    expect(
      Math.abs((rowAt240.y - 60) - rowAt300.y),
    ).toBeLessThanOrEqual(1);

    const rootBox = await root.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        position: style.position,
        top: style.top,
        viewportTop: node.getBoundingClientRect().top,
      };
    });
    expect(rootBox.position).toBe('sticky');
    expect(rootBox.top).toBe('44px');
    expect(Math.abs(rootBox.viewportTop - 44)).toBeLessThanOrEqual(1);
    console.log(
      `[geometry] StickyBar quick return ${width}: hidden opacity=${hidden.opacity} transform=${hidden.transform} visibility=${hidden.visibility}; compact surface=${compact.rect.height}px chips top=${Math.round(compactChips.top - compact.rect.y)} bottom=${Math.round(compact.rect.bottom - compactChips.bottom)}; stuck at top=${rootBox.viewportTop}px position=${rootBox.position}`,
    );
  });

  test(`focus in the search keeps it visible while scrolling down at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    const input = askInput(page);
    await input.focus();
    await page.evaluate(() => window.scrollTo(0, 320));
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'false');
    await expect(searchWrapper(page)).toHaveAttribute('data-hidden', 'false');
    await expect(input).toBeFocused();
    await page.waitForTimeout(250);
    await expect(input).toBeFocused();
    await expect(searchWrapper(page)).toHaveAttribute('data-hidden', 'false');
    const metrics = await searchMetrics(page);
    expect(metrics.opacity).toBe('1');
    expect(metrics.visibility).toBe('visible');

    await openStory(page, 'product-stickybar--search-focused');
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'false');
    await expect(askInput(page)).toBeFocused();
    console.log(
      `[geometry] StickyBar focus keeps search visible ${width}: opacity=${metrics.opacity} visibility=${metrics.visibility} focused=true`,
    );
  });

  test(`stuck look: 12/12 bar-inset, hairline only when stuck, radius 12 with ground corners at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'false');
    const rest = await surfaceMetrics(page);
    expect(rest.boxShadow).toBe('none');
    expect(rest.paddingTop).toBe('16px');
    expect(rest.paddingBottom).toBe('16px');
    expect(rest.borderRadius).toEqual(['12px', '12px', '0px', '0px']);
    expect(rest.beforeContent).not.toBe('none');
    expect(rest.afterContent).not.toBe('none');
    expect(rest.beforeBackground).toContain('rgb(246, 247, 248)');
    expect(rest.afterBackground).toContain('rgb(246, 247, 248)');

    await openStory(page, 'product-stickybar--stuck');
    const root = barRoot(page);
    await expect(root).toHaveAttribute('data-stuck', 'true');
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    const stuck = await surfaceMetrics(page);
    expect(stuck.paddingTop).toBe('12px');
    expect(stuck.paddingBottom).toBe('12px');
    expect(stuck.boxShadow).not.toBe('none');
    expect(stuck.boxShadow).toContain('1px');
    expect(stuck.boxShadow).toContain('rgb(235, 237, 240)');
    expect(stuck.borderRadius).toEqual(['12px', '12px', '0px', '0px']);
    expect(stuck.beforeBackground).toContain('rgb(246, 247, 248)');
    expect(stuck.afterBackground).toContain('rgb(246, 247, 248)');
    const chips = await chipRowMetrics(page);
    expect(
      Math.abs(stuck.rect.bottom - chips.bottom - 12),
    ).toBeLessThanOrEqual(1);

    const geometry = await page.evaluate(() => {
      const surface = document.querySelector<HTMLElement>(
        '[data-sticky-bar-surface]',
      )!;
      const field = document.querySelector<HTMLElement>(
        '[data-sticky-bar] [data-field-control]',
      )!;
      const chip = document.querySelector<HTMLElement>('[data-chip="filter"]')!;
      const fieldStyle = getComputedStyle(field);
      const chipStyle = getComputedStyle(chip);
      const panel = document.querySelector<HTMLElement>(
        '[data-sticky-demo-panel]',
      )!;
      return {
        surfaceWidth: surface.getBoundingClientRect().width,
        panelWidth: panel.getBoundingClientRect().width,
        fieldHeight: field.getBoundingClientRect().height,
        fieldRadius: fieldStyle.borderTopLeftRadius,
        chipHeight: chip.getBoundingClientRect().height,
        chipRadius: chipStyle.borderTopLeftRadius,
      };
    });
    expect(Math.abs(geometry.surfaceWidth - geometry.panelWidth)).toBeLessThanOrEqual(1);
    expect(geometry.fieldHeight).toBe(36);
    expect(geometry.fieldRadius).toBe('9999px');
    expect(geometry.chipHeight).toBe(28);
    expect(geometry.chipRadius).toBe('9999px');
    console.log(
      `[geometry] StickyBar stuck look ${width}: rest padding=${rest.paddingTop}/${rest.paddingBottom} shadow=${rest.boxShadow}; stuck padding=${stuck.paddingTop}/${stuck.paddingBottom} shadow="${stuck.boxShadow}" radius=${stuck.borderRadius.join(' ')} corners=${stuck.beforeBackground.includes('rgb(246, 247, 248)') && stuck.afterBackground.includes('rgb(246, 247, 248)')}; chips-bottom-to-bar=${Math.round(stuck.rect.bottom - chips.bottom)}; surface/panel width=${Math.round(geometry.surfaceWidth)}/${Math.round(geometry.panelWidth)}`,
    );
  });

  test(`compact alert slot appears only with the flag, at the end of the chip row at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    await expect(
      page.getByRole('button', { name: 'Email me these roles' }),
    ).toHaveCount(0);

    await openStory(page, 'product-stickybar--with-compact-alert');
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'false');
    const button = page.getByRole('button', {
      name: 'Email me these roles',
    });
    await expect(button).toBeVisible();
    const placement = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>(
        '[data-sticky-chips-row]',
      )!;
      const slot = row.querySelector<HTMLElement>(
        '[data-sticky-compact-alert]',
      )!;
      const chips = row.querySelector('[data-filter-chips]');
      const btn = slot.querySelector('button')!;
      const rect = btn.getBoundingClientRect();
      return {
        isLastChild: row.lastElementChild === slot,
        afterChips: chips
          ? Boolean(
              chips.compareDocumentPosition(slot) &
                Node.DOCUMENT_POSITION_FOLLOWING,
            )
          : false,
        height: rect.height,
        right: rect.right,
        viewport: window.innerWidth,
      };
    });
    expect(placement.isLastChild).toBe(true);
    expect(placement.afterChips).toBe(true);
    expect(Math.round(placement.height)).toBe(28);
    expect(placement.right).toBeLessThanOrEqual(placement.viewport);
    console.log(
      `[geometry] StickyBar compact alert ${width}: height=${Math.round(placement.height)}px lastChild=${placement.isLastChild} afterChips=${placement.afterChips} right=${Math.round(placement.right)}<=${placement.viewport}`,
    );
  });

  test(`normal motion uses 180 ms transform and opacity, reduced motion is instant at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    const normal = await searchMetrics(page);
    expect(normal.transitionProperty).toContain('transform');
    expect(normal.transitionProperty).toContain('opacity');
    expect(normal.transitionDuration).toContain('0.18s');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openStory(page, 'product-stickybar--at-rest');
    const reduced = await searchMetrics(page);
    expect(reduced.transitionDuration).not.toContain('0.18s');
    expect(
      reduced.transitionDuration
        .split(',')
        .map((value) => value.trim())
        .every((value) => value === '0s'),
    ).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 300));
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'true');
    const hiddenNow = await searchMetrics(page);
    expect(hiddenNow.opacity).toBe('0');
    expect(hiddenNow.visibility).toBe('hidden');
    expect(hiddenNow.transform).not.toBe('none');
    await page.evaluate(() => window.scrollTo(0, 240));
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'false');
    const shownNow = await searchMetrics(page);
    expect(shownNow.opacity).toBe('1');
    expect(shownNow.visibility).toBe('visible');
    expect(shownNow.transform).toBe('none');
    console.log(
      `[geometry] StickyBar motion ${width}: normal transition="${normal.transitionProperty} ${normal.transitionDuration}"; reduced transition="${reduced.transitionDuration}" hidden opacity=${hiddenNow.opacity} visibility=${hiddenNow.visibility} shown opacity=${shownNow.opacity}`,
    );
  });

  test(`states and geometry hold at ${width} without horizontal overflow`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--search-hidden');
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'true');
    await expect(searchWrapper(page)).toHaveAttribute('data-hidden', 'true');

    await openStory(page, 'product-stickybar--search-returning');
    await expect(barRoot(page)).toHaveAttribute('data-stuck', 'true');
    await expect(barRoot(page)).toHaveAttribute('data-search-hidden', 'false');
    await expect(searchWrapper(page)).toHaveAttribute('data-hidden', 'false');

    await openStory(page, 'product-stickybar--loading');
    await expect(askInput(page)).toHaveAttribute('aria-busy', 'true');
    await expect(askInput(page)).toBeVisible();

    await openStory(page, 'product-stickybar--dark');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      )
      .toBe('dark');
    const dark = await surfaceMetrics(page);
    expect(dark.backgroundColor).toBe('rgb(23, 24, 27)');
    expect(dark.beforeBackground).toContain('rgb(17, 18, 20)');
    expect(dark.afterBackground).toContain('rgb(17, 18, 20)');

    await openStory(page, 'product-stickybar--narrow-390');
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    const narrow = await surfaceMetrics(page);
    expect(narrow.borderRadius).toEqual(['12px', '12px', '0px', '0px']);
    console.log(
      `[geometry] StickyBar ${width}: dark surface=${dark.backgroundColor} corners=${dark.beforeBackground.includes('rgb(17, 18, 20)') && dark.afterBackground.includes('rgb(17, 18, 20)')}; narrow overflow=${overflow.scrollWidth}/${overflow.innerWidth} radius=${narrow.borderRadius.join(' ')}`,
    );
  });

  test(`hide and return slide the search and chips together without overlap at ${width} (10b-2)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--stuck');
    const root = barRoot(page);
    await page.waitForTimeout(520);
    await expect(root).toHaveAttribute('data-stuck', 'true');
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await expect(root).toHaveAttribute('data-search-anim', 'none');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.opacity))
      .toBe('1');

    await startFrameSampler(page);
    await page.evaluate(() => window.scrollTo(0, 340));
    await waitForHiddenCompact(page);
    await page.waitForTimeout(60);
    const hideSamples = await stopFrameSampler(page);
    const hide = analyseFrames(hideSamples, 'hide');
    const hideOffset = hide.start - hide.end;
    expect(hide.start - hide.end).toBeGreaterThan(20);
    expect(hide.monotonic).toBe(true);
    expect(hide.overlaps).toBe(0);
    expect(hide.maxStep).toBeLessThan(hideOffset / 2);
    console.log(
      `[geometry] StickyBar hide frames ${width}: tops=${hide.offsets
        .map((value) => Math.round(value * 10) / 10)
        .join(', ')}; maxStep=${Math.round(hide.maxStep * 100) / 100}px offset=${Math.round(hideOffset * 10) / 10}px overlaps=${hide.overlaps} monotonic=${hide.monotonic}`,
    );

    await startFrameSampler(page);
    await page.evaluate(() => window.scrollTo(0, 280));
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await expect(root).toHaveAttribute('data-search-anim', 'none');
    await expect
      .poll(() => searchMetrics(page).then((metrics) => metrics.opacity))
      .toBe('1');
    await page.waitForTimeout(60);
    const showSamples = await stopFrameSampler(page);
    const show = analyseFrames(showSamples, 'show');
    const showOffset = show.end - show.start;
    expect(showOffset).toBeGreaterThan(20);
    expect(show.monotonic).toBe(true);
    expect(show.overlaps).toBe(0);
    expect(show.maxStep).toBeLessThan(showOffset / 2);
    console.log(
      `[geometry] StickyBar return frames ${width}: tops=${show.offsets
        .map((value) => Math.round(value * 10) / 10)
        .join(', ')}; maxStep=${Math.round(show.maxStep * 100) / 100}px offset=${Math.round(showOffset * 10) / 10}px overlaps=${show.overlaps} monotonic=${show.monotonic}`,
    );
  });

  test(`the outer bar height and the list stay put when sticking and returning at ${width} (10b-3)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--at-rest');
    const root = barRoot(page);
    const rowTop = () =>
      page
        .locator('[data-sticky-demo-row]')
        .first()
        .evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
    await expect(root).toHaveAttribute('data-stuck', 'false');
    const before = await rowTop();
    const rootBefore = await root.evaluate(
      (node) => node.getBoundingClientRect().height,
    );

    await page.evaluate(() => window.scrollTo(0, 25));
    await expect(root).toHaveAttribute('data-stuck', 'true');
    await page.waitForTimeout(70);
    const after = await rowTop();
    const rootAfter = await root.evaluate(
      (node) => node.getBoundingClientRect().height,
    );
    expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
    expect(Math.abs(rootAfter - rootBefore)).toBeLessThanOrEqual(1);

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(root).toHaveAttribute('data-stuck', 'false');
    await page.waitForTimeout(70);
    const returned = await rowTop();
    expect(Math.abs(returned - before)).toBeLessThanOrEqual(1);
    console.log(
      `[geometry] StickyBar list hop ${width}: row top rest=${Math.round(before)} stuck=${Math.round(after)} returned=${Math.round(returned)}; root height rest=${Math.round(rootBefore)} stuck=${Math.round(rootAfter)}`,
    );
  });

  test(`scroll direction has a ±2 px dead band at ${width} (10b-4)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, 'product-stickybar--stuck');
    const root = barRoot(page);
    await page.waitForTimeout(520);
    await expect(root).toHaveAttribute('data-search-hidden', 'false');

    await page.evaluate(() => window.scrollTo(0, 340));
    await waitForHiddenCompact(page);
    await page.evaluate(() => window.scrollTo(0, 338));
    await page.waitForTimeout(80);
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
    await page.evaluate(() => window.scrollTo(0, 336));
    await page.waitForTimeout(80);
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
    await page.evaluate(() => window.scrollTo(0, 330));
    await expect(root).toHaveAttribute('data-search-hidden', 'false');

    await page.waitForTimeout(260);
    await page.evaluate(() => window.scrollTo(0, 332));
    await page.waitForTimeout(80);
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await page.evaluate(() => window.scrollTo(0, 334));
    await page.waitForTimeout(80);
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await page.evaluate(() => window.scrollTo(0, 340));
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
  });
}

test('the frozen bar height recomputes on resize while hidden (10b-5)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-stickybar--at-rest');
  const root = barRoot(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  await expect(root).toHaveAttribute('data-stuck', 'true');
  await waitForHiddenCompact(page);
  const read = () =>
    page.evaluate(() => {
      const rootNode = document.querySelector<HTMLElement>(
        '[data-sticky-bar]',
      )!;
      const surface = document.querySelector<HTMLElement>(
        '[data-sticky-bar-surface]',
      )!;
      const inner = document.querySelector<HTMLElement>(
        '[data-sticky-bar-search] > div',
      )!;
      const stackRelated =
        Number.parseFloat(
          getComputedStyle(surface).getPropertyValue('--jb-stack-related'),
        ) || 0;
      const rootPad = Number.parseFloat(getComputedStyle(rootNode).paddingBottom) || 0;
      const expected =
        surface.getBoundingClientRect().height +
        inner.getBoundingClientRect().height +
        stackRelated +
        rootPad;
      return {
        surface: surface.getBoundingClientRect().height,
        inner: inner.getBoundingClientRect().height,
        minHeight: Number.parseFloat(getComputedStyle(rootNode).minHeight) || 0,
        expected,
      };
    });
  const before = await read();
  expect(Math.abs(before.minHeight - before.expected)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const metrics = await read();
      return Math.abs(metrics.minHeight - metrics.expected) <= 1;
    })
    .toBe(true);
  const after = await read();
  expect(Math.abs(after.minHeight - after.expected)).toBeLessThanOrEqual(1);
  console.log(
    `[geometry] StickyBar resize while hidden: 1280 surface=${Math.round(before.surface)} flow=${Math.round(before.minHeight)}; 390 surface=${Math.round(after.surface)} flow=${Math.round(after.minHeight)} expected=${Math.round(after.expected)}`,
  );
});

test('StickyBar trims the trailing typed space from the free-text search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await openStory(page, 'product-stickybar--at-rest');
  const input = askInput(page);
  await input.click();
  await input.type('figma ', { delay: 15 });
  await expect(input).toHaveValue('figma ');
  await expect
    .poll(() =>
      page.locator('[data-sticky-demo-state]').first().textContent(),
    )
    .toContain('"query":"figma"');
});

for (const width of [1280, 390] as const) {
  test(`a real mouse press removes a chip while the search is hidden at ${width} (10b-1)`, async ({
    page,
  }) => {
    await openHiddenControls(page, width);
    const root = barRoot(page);
    const remove = page.getByRole('button', {
      name: 'Remove Role Product design',
    });
    await expect(remove).toBeVisible();
    const beforeTop = (await chipRowMetrics(page)).top;
    const up = await pressDown(page, remove);
    expect(await root.getAttribute('data-search-hidden')).toBe('true');
    expect(await root.getAttribute('data-search-layout')).toBe('compact');
    expect(
      Math.abs((await chipRowMetrics(page)).top - beforeTop),
    ).toBeLessThanOrEqual(1);
    expect((await readStoryState(page)).filters.roles).toEqual(['product']);
    await up();
    await expect
      .poll(async () => (await readStoryState(page)).filters.roles)
      .toEqual([]);
    expect((await readStoryState(page)).commits).toBe(1);
    await expect(root).toHaveAttribute('data-search-hidden', 'true');

    // Removing the last chip moves focus to the search after the click: the
    // search then returns and takes focus.
    const removeLast = page.getByRole('button', {
      name: 'Remove Region Europe · from your location',
    });
    const upLast = await pressDown(page, removeLast);
    expect(await root.getAttribute('data-search-hidden')).toBe('true');
    await upLast();
    await expect(root).toHaveAttribute('data-search-hidden', 'false');
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
      .toBe(INPUT_NAME);
    expect((await readStoryState(page)).commits).toBe(2);
  });

  test(`a real mouse press on Filters while hidden opens the rail at ${width} (10b-1)`, async ({
    page,
  }) => {
    await openHiddenControls(page, width);
    const root = barRoot(page);
    const filters = page.getByRole('button', { name: 'Filters' });
    await expect(filters).toBeVisible();
    const up = await pressDown(page, filters);
    expect(await root.getAttribute('data-search-hidden')).toBe('true');
    expect(await root.getAttribute('data-search-layout')).toBe('compact');
    await up();
    await expect
      .poll(async () => (await readStoryState(page)).railOpens)
      .toBe(1);
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
  });

  test(`a real mouse press on the compact alert while hidden registers at ${width} (10b-1)`, async ({
    page,
  }) => {
    await openHiddenControls(page, width);
    const root = barRoot(page);
    const alert = page.getByRole('button', {
      name: 'Email me these roles',
    });
    await expect(alert).toBeVisible();
    const up = await pressDown(page, alert);
    expect(await root.getAttribute('data-search-hidden')).toBe('true');
    expect(await root.getAttribute('data-search-layout')).toBe('compact');
    await up();
    await expect
      .poll(async () => (await readStoryState(page)).alertClicks)
      .toBe(1);
    await expect(root).toHaveAttribute('data-search-hidden', 'true');
  });
}

test.describe('touch presses on hidden chip-row controls', () => {
  test.use({ hasTouch: true });

  async function tap(page: Page, locator: Locator) {
    const box = await locator.boundingBox();
    if (!box) throw new Error('Control has no bounding box');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  }

  for (const width of [1280, 390] as const) {
    test(`a touch press removes a chip while the search is hidden at ${width} (10b-1)`, async ({
      page,
    }) => {
      await openHiddenControls(page, width);
      await tap(
        page,
        page.getByRole('button', { name: 'Remove Role Product design' }),
      );
      await expect
        .poll(async () => (await readStoryState(page)).filters.roles)
        .toEqual([]);
      expect((await readStoryState(page)).commits).toBe(1);
    });

    test(`a touch press on Filters while hidden opens the rail at ${width} (10b-1)`, async ({
      page,
    }) => {
      await openHiddenControls(page, width);
      await tap(page, page.getByRole('button', { name: 'Filters' }));
      await expect
        .poll(async () => (await readStoryState(page)).railOpens)
        .toBe(1);
    });

    test(`a touch press on the compact alert while hidden registers at ${width} (10b-1)`, async ({
      page,
    }) => {
      await openHiddenControls(page, width);
      await tap(
        page,
        page.getByRole('button', { name: 'Email me these roles' }),
      );
      await expect
        .poll(async () => (await readStoryState(page)).alertClicks)
        .toBe(1);
    });
  }
});

test('StickyBar has 0 axe serious or critical violations across stories and widths', async ({
  page,
}) => {
  test.setTimeout(180000);
  const stories = [
    'product-stickybar--at-rest',
    'product-stickybar--stuck',
    'product-stickybar--search-hidden',
    'product-stickybar--search-returning',
    'product-stickybar--search-focused',
    'product-stickybar--with-compact-alert',
    'product-stickybar--hidden-controls',
    'product-stickybar--loading',
    'product-stickybar--dark',
    'product-stickybar--narrow-390',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 844 });
    for (const id of stories) {
      await openStory(page, id);
      await page.waitForTimeout(350);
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
