import { expect, test, type Locator, type Page } from '@playwright/test';
import { focusRingMetrics } from './focus-ring';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function computed(element: Locator) {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      borderRadius: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ],
      borderWidth: [
        style.borderTopWidth,
        style.borderRightWidth,
        style.borderBottomWidth,
        style.borderLeftWidth,
      ],
      borderColor: [
        style.borderTopColor,
        style.borderRightColor,
        style.borderBottomColor,
        style.borderLeftColor,
      ],
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      color: style.color,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      position: style.position,
      whiteSpace: style.whiteSpace,
    };
  });
}

test('Surface is radius 12; raised draws its hairline as a shadow with no border; well and selected use their fills', async ({
  page,
}) => {
  await openStory(page, 'primitives-surface--raised');
  const raised = await computed(page.locator('[data-surface]'));
  expect(raised.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
  expect(raised.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(raised.boxShadow).not.toBe('none');
  expect(raised.boxShadow).toContain('1px');
  expect(raised.boxShadow).toContain('rgb(227, 230, 234)');
  expect(raised.backgroundColor).toBe('rgb(255, 255, 255)');
  console.log(
    `[geometry] Surface raised: radius=${raised.borderRadius[0]} border=${raised.borderWidth[0]} box-shadow=${raised.boxShadow}`,
  );

  await openStory(page, 'primitives-surface--well');
  const well = await computed(page.locator('[data-surface]'));
  expect(well.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
  expect(well.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(well.boxShadow).toBe('none');
  expect(well.backgroundColor).toBe('rgb(241, 242, 244)');

  await openStory(page, 'primitives-surface--selected');
  const selected = await computed(page.locator('[data-surface]'));
  expect(selected.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
  expect(selected.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(selected.backgroundColor).toBe('rgb(239, 241, 243)');
  console.log(
    `[geometry] Surface well=${well.backgroundColor} selected=${selected.backgroundColor}`,
  );

  await openStory(page, 'primitives-surface--dark');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('dark');
  const dark = await page.locator('[data-surface]').evaluateAll((nodes) =>
    nodes.map((node) => ({
      tone: node.getAttribute('data-tone'),
      selected: node.getAttribute('data-selected'),
      background: getComputedStyle(node).backgroundColor,
    })),
  );
  expect(dark).toEqual([
    { tone: 'raised', selected: null, background: 'rgb(29, 31, 35)' },
    { tone: 'well', selected: null, background: 'rgb(34, 36, 41)' },
    { tone: 'raised', selected: 'true', background: 'rgb(35, 37, 42)' },
  ]);
});

test('Line quiet has no box; notice has a 12/8 hairline box and a 6 px amber dot; it wraps at 390 px', async ({
  page,
}) => {
  await openStory(page, 'primitives-line--quiet');
  const quiet = await computed(page.locator('[data-line]').first());
  expect(quiet.fontSize).toBe('13px');
  expect(quiet.lineHeight).toBe('20px');
  expect(quiet.color).toBe('rgb(86, 92, 102)');
  expect(quiet.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(quiet.boxShadow).toBe('none');
  expect(quiet.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(quiet.rect.height).toBe(20);

  await openStory(page, 'primitives-line--notice');
  const notice = await computed(page.locator('[data-line]'));
  expect(notice.paddingTop).toBe('8px');
  expect(notice.paddingBottom).toBe('8px');
  expect(notice.paddingLeft).toBe('12px');
  expect(notice.paddingRight).toBe('12px');
  expect(notice.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(notice.boxShadow).not.toBe('none');
  expect(notice.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(notice.rect.height).toBe(36);

  const dot = await computed(page.locator('[data-line-dot]'));
  expect(Math.round(dot.rect.width)).toBe(6);
  expect(Math.round(dot.rect.height)).toBe(6);
  expect(dot.borderRadius[0]).toBe('9999px');
  expect(dot.backgroundColor).toBe('rgb(154, 91, 0)');
  expect(await page.locator('[data-line-dot]').getAttribute('aria-hidden')).toBe('true');
  console.log(
    `[geometry] Line quiet height=${quiet.rect.height}px; notice height=${notice.rect.height}px padding=${notice.paddingTop}/${notice.paddingLeft} dot=${dot.rect.width}x${dot.rect.height}`,
  );

  await page.setViewportSize({ width: 390, height: 800 });
  await openStory(page, 'primitives-line--wrapped-at-narrow');
  const wrapped = await computed(page.locator('[data-line]'));
  expect(wrapped.rect.width).toBeLessThanOrEqual(390);
  expect(wrapped.rect.height).toBeGreaterThan(36);
  const wrappedDot = await computed(page.locator('[data-line-dot]'));
  const lineHeight = parseFloat(wrapped.lineHeight);
  const firstLineTop = wrapped.rect.y + parseFloat(wrapped.paddingTop);
  const firstLineBottom = firstLineTop + lineHeight;
  expect(wrapped.lineHeight).toBe('20px');
  expect(wrappedDot.rect.y).toBeGreaterThanOrEqual(firstLineTop);
  expect(wrappedDot.rect.y + wrappedDot.rect.height).toBeLessThanOrEqual(firstLineBottom);
  expect(
    Math.abs(
      wrappedDot.rect.y +
        wrappedDot.rect.height / 2 -
        (firstLineTop + lineHeight / 2),
    ),
  ).toBeLessThan(1);
  console.log(
    `[geometry] Line wrapped at 390: height=${wrapped.rect.height}px first-line=${firstLineTop}-${firstLineBottom} dot-top=${wrappedDot.rect.y} dot-bottom=${wrappedDot.rect.y + wrappedDot.rect.height}`,
  );
});

test('Section levels use the right heading, type and group header padding 12/16', async ({
  page,
}) => {
  await openStory(page, 'primitives-section--roles-header');
  const header = page.locator('[data-section="group"] [data-section-header]');
  const headerStyle = await computed(header);
  expect(headerStyle.paddingTop).toBe('12px');
  expect(headerStyle.paddingBottom).toBe('12px');
  expect(headerStyle.paddingLeft).toBe('16px');
  expect(headerStyle.paddingRight).toBe('16px');
  expect(headerStyle.borderWidth[2]).toBe('0px');
  expect(headerStyle.boxShadow).not.toBe('none');
  const rolesHeading = page.getByRole('heading', { level: 2, name: /Roles.*27/ });
  await expect(rolesHeading).toBeVisible();
  await expect(page.getByText(/Every role here was checked at its source/)).toBeVisible();
  const rolesType = await computed(rolesHeading);
  expect(rolesType.fontSize).toBe('15px');
  expect(rolesType.lineHeight).toBe('22px');
  console.log(
    `[geometry] Section group header padding=${headerStyle.paddingTop}/${headerStyle.paddingLeft} heading=${rolesType.fontSize}/${rolesType.lineHeight}`,
  );

  await openStory(page, 'primitives-section--page-level');
  const pageHeading = page.getByRole('heading', { level: 1, name: 'Senior product designer' });
  const pageType = await computed(pageHeading);
  expect(pageType.fontSize).toBe('24px');
  expect(pageType.lineHeight).toBe('32px');

  await openStory(page, 'primitives-section--group-level');
  await expect(page.getByRole('heading', { level: 2, name: 'The basics' })).toBeVisible();
  const basicsHeader = await computed(
    page.locator('[data-section="group"] [data-section-header]'),
  );
  expect(basicsHeader.rect.height).toBe(46);
  expect(basicsHeader.borderWidth[2]).toBe('0px');
  expect(basicsHeader.boxShadow).toContain('rgb(235, 237, 240)');
  console.log(
    `[geometry] Section group header: height=${basicsHeader.rect.height}px border-bottom=${basicsHeader.borderWidth[2]} box-shadow=${basicsHeader.boxShadow}`,
  );

  await openStory(page, 'primitives-section--quiet');
  const quietRoot = page.locator('[data-section="group"][data-quiet="true"]');
  const quietHeader = await computed(quietRoot.locator('[data-section-header]'));
  expect(quietHeader.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(quietHeader.boxShadow).toBe('none');
  const quietHeading = quietRoot.getByRole('heading', { level: 2, name: 'The basics' });
  const quietColour = await quietHeading.evaluate((node) => getComputedStyle(node).color);
  expect(quietColour).toBe('rgb(35, 38, 43)');
  console.log(
    `[geometry] Section quiet header: height=${quietHeader.rect.height}px border-bottom=${quietHeader.borderWidth[2]} box-shadow=${quietHeader.boxShadow} colour=${quietColour}`,
  );

  await openStory(page, 'primitives-section--label-level');
  const labelHeading = page.getByRole('heading', { level: 3, name: 'Missing a company?' });
  const labelType = await computed(labelHeading);
  expect(labelType.fontSize).toBe('12px');
  expect(labelType.lineHeight).toBe('16px');

  await openStory(page, 'primitives-section--with-count');
  const countHeading = page.getByRole('heading', { level: 2, name: /Level.*27/ });
  await expect(countHeading).toBeVisible();
  const countColor = await page
    .locator('[data-section="group"] h2 span')
    .last()
    .evaluate((node) => getComputedStyle(node).color);
  expect(countColor).toBe('rgb(100, 106, 116)');

  await openStory(page, 'primitives-section--with-actions');
  const reset = page.getByRole('button', { name: 'Reset' });
  await expect(reset).toBeVisible();
  const headingBox = await page.locator('[data-section="group"] h2').boundingBox();
  const resetBox = await reset.boundingBox();
  expect(resetBox!.x).toBeGreaterThan(headingBox!.x);
});

test('EmptyState is centred, at most 360 px wide, with a decorative 32 px icon and actions in reading order', async ({
  page,
}) => {
  await openStory(page, 'primitives-emptystate--no-match');
  const state = page.locator('[data-empty-state]');
  const box = await state.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(360);
  expect(Math.round(box!.width)).toBe(360);

  const centring = await state.evaluate((node) => {
    const parent = node.parentElement as HTMLElement;
    const parentRect = parent.getBoundingClientRect();
    const parentStyle = getComputedStyle(parent);
    const contentLeft = parentRect.left + parseFloat(parentStyle.paddingLeft);
    const contentRight = parentRect.right - parseFloat(parentStyle.paddingRight);
    const rect = node.getBoundingClientRect();
    return {
      elementCentre: rect.left + rect.width / 2,
      contentCentre: (contentLeft + contentRight) / 2,
    };
  });
  expect(Math.abs(centring.elementCentre - centring.contentCentre)).toBeLessThan(1);
  console.log(
    `[geometry] EmptyState width=${box!.width}px centre=${centring.elementCentre} content-centre=${centring.contentCentre}`,
  );

  const iconWrapper = page.locator('[data-empty-icon]');
  expect(await iconWrapper.getAttribute('aria-hidden')).toBe('true');
  const icon = page.locator('[data-empty-icon] svg');
  const iconBox = await icon.boundingBox();
  expect(Math.round(iconBox!.width)).toBe(32);
  expect(Math.round(iconBox!.height)).toBe(32);
  expect(await icon.evaluate((node) => getComputedStyle(node).color)).toBe(
    'rgb(100, 106, 116)',
  );

  const title = page.getByRole('heading', { level: 3, name: 'No roles match' });
  const titleStyle = await computed(title);
  expect(titleStyle.fontSize).toBe('15px');
  expect(titleStyle.lineHeight).toBe('22px');

  const buttons = page.getByRole('button');
  await expect(buttons).toHaveCount(2);
  await expect(buttons.nth(0)).toHaveAccessibleName('Clear all filters');
  await expect(buttons.nth(1)).toHaveAccessibleName('Clear level');
  const secondary = await computed(buttons.nth(0));
  const primary = await computed(buttons.nth(1));
  expect(secondary.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(primary.backgroundColor).toBe('rgb(43, 47, 54)');

  await openStory(page, 'primitives-emptystate--only-primary');
  await expect(page.getByRole('button')).toHaveCount(1);
  const only = page.getByRole('button', { name: 'Clear all filters' });
  await expect(only).toBeVisible();
  expect((await computed(only)).backgroundColor).toBe('rgb(43, 47, 54)');

  await openStory(page, 'primitives-emptystate--delayed-empty');
  await expect(
    page.getByRole('heading', { level: 3, name: 'Nothing we can vouch for right now' }),
  ).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  await expect(page.locator('[data-empty-actions]')).toHaveCount(0);

  await openStory(page, 'primitives-emptystate--error');
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Roles could not load' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  await openStory(page, 'primitives-emptystate--gone');
  await expect(
    page.getByRole('heading', { level: 1, name: 'This role has closed' }),
  ).toBeVisible();
  const back = page.getByRole('link', { name: 'see all roles' });
  await expect(back).toHaveAttribute('href', '#roles');
  await expect(page.getByRole('button')).toHaveCount(0);
});

test('Page gutter is 20 px at 1280 and 900, 16 px at 390; reading width is 640', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-page--full');
  const main = page.locator('main[data-page]');
  const panel = main.locator('> [data-surface]');

  const at1280 = await computed(panel);
  expect(at1280.paddingTop).toBe('16px');
  expect(at1280.paddingLeft).toBe('20px');
  expect(at1280.paddingRight).toBe('20px');
  expect(at1280.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(at1280.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
  expect(at1280.boxShadow).not.toBe('none');
  expect(Math.round(at1280.rect.width)).toBe(1280);
  expect(Math.round(at1280.rect.height)).toBe(800 - 44 - 16);
  const firstBlockOffset = await main.evaluate((node) => {
    const surface = node.querySelector('[data-surface]') as HTMLElement;
    const first = surface.firstElementChild as HTMLElement;
    const surfaceRect = surface.getBoundingClientRect();
    const firstRect = first.getBoundingClientRect();
    return {
      top: firstRect.top - surfaceRect.top,
      left: firstRect.left - surfaceRect.left,
    };
  });
  expect(firstBlockOffset.top).toBe(16);
  expect(firstBlockOffset.left).toBe(20);

  await page.setViewportSize({ width: 900, height: 800 });
  await expect
    .poll(() => panel.evaluate((node) => getComputedStyle(node).paddingLeft))
    .toBe('20px');

  await page.setViewportSize({ width: 390, height: 800 });
  await expect
    .poll(() => panel.evaluate((node) => getComputedStyle(node).paddingLeft))
    .toBe('16px');
  const at390 = await computed(panel);
  expect(at390.paddingTop).toBe('16px');
  expect(at390.paddingRight).toBe('16px');
  expect(at390.borderRadius).toEqual(['0px', '0px', '0px', '0px']);
  expect(at390.boxShadow).toBe('none');
  expect(Math.round(at390.rect.width)).toBe(390);
  console.log(
    `[geometry] Page gutter: 1280=${at1280.paddingLeft} 900=20 390=${at390.paddingLeft}; top=${at1280.paddingTop}; panel 1280 radius=${at1280.borderRadius[0]} shadow=${at1280.boxShadow} height=${at1280.rect.height}px; 390 radius=${at390.borderRadius[0]} shadow=${at390.boxShadow} height=${at390.rect.height}px`,
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-page--reading');
  const reading = await computed(page.locator('main[data-page]'));
  expect(Math.round(reading.rect.width)).toBe(640);
  expect(Math.abs(reading.rect.x + reading.rect.width / 2 - 640)).toBeLessThan(1);
});

test('SiteHeader is 44 px, sticky, never wraps at 320 px with a 16-character name, and gains a hairline only when scrolled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openStory(page, 'primitives-toolbar--site-header');
  const header = page.locator('header[data-site-header]');
  const headerBox = await header.boundingBox();
  expect(headerBox).not.toBeNull();
  expect(Math.round(headerBox!.height)).toBe(44);
  const headerStyle = await computed(header);
  expect(headerStyle.position).toBe('sticky');
  expect(headerStyle.borderColor[2]).toBe('rgba(0, 0, 0, 0)');

  const toggle = page.getByRole('button', { name: 'Show filters' });
  const name = page.getByRole('link', { name: 'Job Board Europe' });
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(toggle).toBeVisible();
  await expect(name).toBeVisible();
  await expect(nav).toBeVisible();
  expect((await name.textContent())?.trim()).toHaveLength(16);

  const layout = await header.evaluate((node) => {
    const headerRect = node.getBoundingClientRect();
    const toggleEl = node.querySelector('button') as HTMLElement;
    const nameEl = node.querySelector('a') as HTMLElement;
    const navEl = node.querySelector('nav') as HTMLElement;
    const links = Array.from(navEl.querySelectorAll('a')).map((link) => {
      const rect = link.getBoundingClientRect();
      return { top: rect.top, height: rect.height, right: rect.right };
    });
    const nameRect = nameEl.getBoundingClientRect();
    const toggleRect = toggleEl.getBoundingClientRect();
    const navRect = navEl.getBoundingClientRect();
    return {
      overflow: node.scrollWidth - node.clientWidth,
      inlineOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      toggle: { x: toggleRect.x, right: toggleRect.right, top: toggleRect.top },
      name: {
        x: nameRect.x,
        top: nameRect.top,
        height: nameRect.height,
        right: nameRect.right,
        whiteSpace: getComputedStyle(nameEl).whiteSpace,
      },
      nav: { x: navRect.x, top: navRect.top, right: navRect.right, height: navRect.height },
      links,
      headerRight: headerRect.right,
    };
  });
  expect(layout.overflow).toBeLessThanOrEqual(0);
  expect(layout.inlineOverflow).toBeLessThanOrEqual(0);
  expect(layout.name.whiteSpace).toBe('nowrap');
  expect(layout.name.height).toBeLessThanOrEqual(24);
  expect(layout.toggle.x).toBeLessThan(layout.name.x);
  expect(layout.name.right).toBeLessThanOrEqual(layout.nav.x + 1);
  expect(layout.links.every((link) => Math.abs(link.top - layout.links[0].top) < 1)).toBe(true);
  expect(layout.links.every((link) => link.height === 28)).toBe(true);
  expect(layout.links.every((link) => link.right <= layout.headerRight)).toBe(true);
  console.log(
    `[geometry] SiteHeader at 320: height=${headerBox!.height}px name-height=${layout.name.height}px name-width=${Math.round(layout.name.right - layout.name.x)}px nav=${Math.round(layout.nav.right - layout.nav.x)}px overflow=${layout.overflow}`,
  );

  const nameWidths: Array<{ viewport: number; width: number }> = [];
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 640 });
    const nameBox = await name.boundingBox();
    expect(nameBox).not.toBeNull();
    nameWidths.push({ viewport: width, width: Math.round(nameBox!.width) });
    if (width === 390) {
      expect(nameBox!.width).toBeGreaterThanOrEqual(72);
    }
  }
  console.log(
    `[geometry] SiteHeader name width: ${nameWidths.map((entry) => `${entry.viewport}=${entry.width}px`).join(' ')}`,
  );
  await page.setViewportSize({ width: 320, height: 640 });

  // Keyboard focus reaches the rail toggle first and shows the neutral ring.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await page.keyboard.press('Tab');
  expect(await toggle.evaluate((node) => document.activeElement === node)).toBe(true);
  const focusRing = await focusRingMetrics(toggle);
  expect(focusRing.ring).toContain('1.5px');
  expect(focusRing.ring).toContain('inset');
  expect(focusRing.ring).toContain('rgb(133, 139, 148)');
  expect(focusRing.borderWidths).toEqual([1, 1, 1, 1]);
  for (const gap of focusRing.gaps) expect(gap).toBeCloseTo(1, 2);
  expect(focusRing.outlineStyle).toBe('none');
  console.log(
    `[geometry] Rail toggle focus ring: border=${focusRing.borderWidths[0]}px inset=${focusRing.inset} gap=${focusRing.gaps[0]}px`,
  );

  await page.evaluate(() => window.scrollTo(0, 400));
  await expect
    .poll(() => header.getAttribute('data-scrolled'))
    .toBe('true');
  await expect
    .poll(() => header.evaluate((node) => getComputedStyle(node).borderBottomColor))
    .toBe('rgb(235, 237, 240)');
  const stuckBox = await header.boundingBox();
  expect(Math.round(stuckBox!.y)).toBe(0);
  expect(Math.round(stuckBox!.height)).toBe(44);
});
