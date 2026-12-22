import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Shared axe helper for the page-level accessibility matrix (W13, AC-A1).
 * Existing component/story axe checks stay in their own specs.
 */
export async function expectNoSeriousAxe(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) =>
      violation.impact === 'serious' || violation.impact === 'critical',
  );
  const notes = results.violations.filter(
    (violation) =>
      violation.impact !== 'serious' && violation.impact !== 'critical',
  );
  for (const note of notes) {
    const targets = note.nodes
      .slice(0, 3)
      .map((node) => node.target.join(' '))
      .join(', ');
    console.log(
      `[a11y-note] ${label}: ${note.id} (${note.impact ?? 'unrated'}) — ${note.help}${targets ? ` [${targets}]` : ''}`,
    );
  }
  for (const violation of serious) {
    const nodes = violation.nodes
      .slice(0, 5)
      .map(
        (node) =>
          `${node.target.join(' ')} :: ${node.failureSummary?.replace(/\s+/g, ' ') ?? ''}`,
      )
      .join(' || ');
    console.log(
      `[a11y-serious] ${label}: ${violation.id} (${violation.impact}) — ${violation.help}${nodes ? ` :: ${nodes}` : ''}`,
    );
  }
  expect(
    serious.map((violation) => `${violation.id}: ${violation.help}`),
    `${label} axe serious/critical`,
  ).toEqual([]);
  console.log(
    `[a11y-pages] ${label}: violations=${results.violations.length} serious=${serious.length} moderate/minor=${notes.length}`,
  );
}

/** One h1 and one main landmark (AC-A1); no nested main. */
export async function expectPageLandmarks(page: Page, label: string): Promise<void> {
  expect(await page.locator('h1').count(), `${label} h1 count`).toBe(1);
  expect(await page.locator('main').count(), `${label} main count`).toBe(1);
  expect(await page.locator('main main').count(), `${label} nested main`).toBe(0);
  expect(
    await page.getByRole('contentinfo').count(),
    `${label} contentinfo count`,
  ).toBe(1);
}

/** No horizontal scroll at 320 px on the current page. */
export async function expectNoHorizontalScroll(
  page: Page,
  label: string,
): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow, `${label} horizontal overflow at 320`).toBeLessThanOrEqual(0);
  console.log(`[a11y-pages] ${label} @320: horizontal overflow=${overflow}`);
}

/**
 * First real Tab stop receives keyboard focus and draws a visible focus
 * indicator (the token focus ring on ::before, an outline, or a ring shadow).
 */
export async function expectFirstTabFocusRing(
  page: Page,
  label: string,
): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.keyboard.press('Tab');
  const info = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) {
      return { tag: 'BODY', name: '', indicator: '', focusVisible: false };
    }
    const style = getComputedStyle(active);
    const before = getComputedStyle(active, '::before');
    const beforeRing =
      before.boxShadow && before.boxShadow !== 'none' ? before.boxShadow : '';
    const shadow =
      style.boxShadow && style.boxShadow !== 'none' ? style.boxShadow : '';
    const outline =
      style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
        ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`
        : '';
    const indicator = beforeRing || outline || shadow;
    const name =
      active.getAttribute('aria-label') ||
      (active.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) ||
      active.tagName;
    return {
      tag: active.tagName,
      name,
      indicator,
      focusVisible: active.matches(':focus-visible'),
    };
  });
  expect(info.tag, `${label} first Tab stop must not be body`).not.toBe('BODY');
  expect(info.focusVisible, `${label} first Tab stop :focus-visible`).toBe(true);
  expect(info.indicator, `${label} first Tab stop visible focus ring`).not.toBe('');
  console.log(
    `[a11y-pages] ${label} first Tab stop: ${info.tag} "${info.name}" ring="${info.indicator}"`,
  );
}

/** Dark/light media is actually applied before axe (surface shell colour). */
export async function waitForColorScheme(
  page: Page,
  colorScheme: 'light' | 'dark',
): Promise<void> {
  const expected = colorScheme === 'dark' ? 'rgb(17, 18, 20)' : 'rgb(246, 247, 248)';
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe(expected);
}
