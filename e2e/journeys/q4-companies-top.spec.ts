import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

async function waitCompaniesPage(page: Page) {
  await expect(
    page.locator('[data-coverage-list] [data-row]').first(),
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByRole('heading', { name: /Companies\s*20/ }),
  ).toBeVisible();
}

async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

type TopGeometry = {
  scrollY: number;
  barTop: number;
  barBottom: number;
  surfaceBottom: number;
  fieldBottom: number;
  cardTop: number;
};

function measureTop(page: Page): Promise<TopGeometry> {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const node = document.querySelector<HTMLElement>(selector);
      if (!node) throw new Error(`missing ${selector}`);
      return node.getBoundingClientRect();
    };
    const bar = rect('[data-companies-bar]');
    const surface = rect('[data-companies-bar-surface]');
    const field = rect(
      '[data-companies-bar] input[type="search"], [data-companies-bar] input[name="company-search"]',
    );
    const card = rect('[data-companies-cta] [data-alert-card="cta"]');
    return {
      scrollY: window.scrollY,
      barTop: bar.top,
      barBottom: bar.bottom,
      surfaceBottom: surface.bottom,
      fieldBottom: field.bottom,
      cardTop: card.top,
    };
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`Q4: Companies CTA card top border clears the sticky search bar at ${viewport.width}`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await page.goto('/companies');
    await waitCompaniesPage(page);
    const card = page.locator('[data-companies-cta] [data-alert-card="cta"]');

    const rest = await measureTop(page);
    // The card's outer hairline is a 1 px ring outside its border box, so the
    // border box must sit at least 1 px below the sticky wrapper's bottom edge
    // and clear of the painted bar surface (0.5 px rounding tolerance).
    expect(rest.cardTop - rest.barBottom).toBeGreaterThanOrEqual(1 - 0.5);
    expect(rest.cardTop - rest.surfaceBottom).toBeGreaterThanOrEqual(1 - 0.5);
    // The visual gap search field -> card stays stack-block (16 px).
    expect(rest.cardTop - rest.fieldBottom).toBeGreaterThanOrEqual(15.5);
    expect(rest.cardTop - rest.fieldBottom).toBeLessThanOrEqual(16.5);
    await expect(card).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 100));
    await nextFrames(page);
    await expect
      .poll(() =>
        page.locator('[data-companies-bar]').getAttribute('data-stuck'),
      )
      .toBe('true');
    const scrolled = await measureTop(page);
    expect(scrolled.scrollY).toBeGreaterThanOrEqual(99);
    expect(scrolled.barTop).toBe(rest.barTop);
    // At 100 px the card is in the flow and scrolls under the sticky bar
    // (AC-K16): it is fully behind the bar, never clipped into the gap.
    expect(scrolled.cardTop).toBeLessThan(scrolled.barTop);
    expect(scrolled.cardTop).toBeLessThan(rest.cardTop - 99);
    const compact = page.locator('[data-companies-compact]');
    if (viewport.width >= 760) {
      await expect(compact).toBeVisible();
      await expect(
        compact.getByRole('button', { name: 'Suggest a company' }),
      ).toBeVisible();
    } else {
      await expect(compact).toBeHidden();
    }

    await page.evaluate(() => window.scrollTo(0, 0));
    await nextFrames(page);
    await expect
      .poll(() =>
        page.locator('[data-companies-bar]').getAttribute('data-stuck'),
      )
      .toBe('false');
    const back = await measureTop(page);
    expect(back.cardTop - back.barBottom).toBeGreaterThanOrEqual(1 - 0.5);
    expect(back.cardTop - back.surfaceBottom).toBeGreaterThanOrEqual(1 - 0.5);
    expect(back.cardTop - back.fieldBottom).toBeGreaterThanOrEqual(15.5);
    expect(back.cardTop - back.fieldBottom).toBeLessThanOrEqual(16.5);

    console.log(
      `[journeys] Q4 companies top @${viewport.width}: rest barBottom=${rest.barBottom.toFixed(1)} surfaceBottom=${rest.surfaceBottom.toFixed(1)} cardTop=${rest.cardTop.toFixed(1)} gap=${(rest.cardTop - rest.barBottom).toFixed(1)} fieldToCard=${(rest.cardTop - rest.fieldBottom).toFixed(1)}; scroll100 cardTop=${scrolled.cardTop.toFixed(1)} barTop=${scrolled.barTop.toFixed(1)} compact=${viewport.width >= 760 ? 'visible' : 'hidden'}; back gap=${(back.cardTop - back.barBottom).toFixed(1)}`,
    );
  });
}
