import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { focusRingMetrics } from './focus-ring';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function headerMetrics(page: Page) {
  return page.locator('[data-site-header]').first().evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      y: rect.y,
      height: rect.height,
      right: rect.right,
      width: rect.width,
      position: style.position,
      top: style.top,
      boxShadow: style.boxShadow,
      borderBottomWidth: style.borderBottomWidth,
      backgroundColor: style.backgroundColor,
      scrolled: node.getAttribute('data-scrolled'),
    };
  });
}

async function boxOf(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      right: rect.right,
      bottom: rect.bottom,
      position: style.position,
      top: style.top,
      display: style.display,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      maxHeight: style.maxHeight,
    };
  });
}

async function assertVisibleFocusRing(host: Locator, label: string) {
  const ring = await focusRingMetrics(host);
  expect(ring.ring, `${label} focus ring`).toContain('1.5px');
  expect(ring.ring, `${label} focus ring`).toContain('inset');
  expect(ring.ring, `${label} focus ring`).toContain('rgb(133, 139, 148)');
  expect(ring.outlineStyle, `${label} outline`).toBe('none');
  const clipping = await host.evaluate((node) => {
    const header = node.closest('[data-site-header]');
    const chain: Array<{
      element: string;
      overflowX: string;
      overflowY: string;
    }> = [];
    let current: Element | null = node;
    while (current) {
      const style = getComputedStyle(current);
      chain.push({
        element: current.tagName.toLowerCase(),
        overflowX: style.overflowX,
        overflowY: style.overflowY,
      });
      if (current === header) break;
      current = current.parentElement;
    }
    return { reachesHeader: header !== null, chain };
  });
  expect(clipping.reachesHeader, `${label} inside the header`).toBe(true);
  for (const item of clipping.chain) {
    expect(item.overflowX, `${label} ${item.element} overflow-x`).toBe('visible');
    expect(item.overflowY, `${label} ${item.element} overflow-y`).toBe('visible');
  }
  return { ring, chain: clipping.chain.length };
}

test.describe('SiteHeader', () => {
  for (const width of [1280, 900, 390] as const) {
    test(`44 px, sticky, hairline only after scroll with no layout shift at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      await openStory(page, 'product-siteheader--roles-current');
      const header = page.locator('[data-site-header]');
      await expect(header).toHaveAttribute('data-scrolled', 'false');
      const rest = await headerMetrics(page);
      expect(Math.round(rest.height)).toBe(44);
      expect(rest.position).toBe('sticky');
      expect(rest.top).toBe('0px');
      expect(rest.boxShadow).toBe('none');
      expect(rest.borderBottomWidth).toBe('0px');

      const beforeScroll = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        contentTop:
          document
            .querySelector('[data-site-header-demo]')
            ?.getBoundingClientRect().top ?? 0,
        scrollY: window.scrollY,
      }));

      await page.evaluate(() => window.scrollTo(0, 480));
      await expect(header).toHaveAttribute('data-scrolled', 'true');
      await expect
        .poll(() => headerMetrics(page).then((metrics) => metrics.y))
        .toBe(0);
      const scrolled = await headerMetrics(page);
      expect(Math.round(scrolled.y)).toBe(0);
      expect(Math.round(scrolled.height)).toBe(44);
      expect(scrolled.boxShadow).toContain('1px');
      expect(scrolled.boxShadow).toContain('rgb(235, 237, 240)');
      expect(scrolled.borderBottomWidth).toBe('0px');

      const afterScroll = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        contentTop:
          document
            .querySelector('[data-site-header-demo]')
            ?.getBoundingClientRect().top ?? 0,
        scrollY: window.scrollY,
      }));
      expect(afterScroll.scrollHeight).toBe(beforeScroll.scrollHeight);
      expect(
        Math.abs(
          (afterScroll.contentTop + afterScroll.scrollY) -
            (beforeScroll.contentTop + beforeScroll.scrollY),
        ),
      ).toBeLessThanOrEqual(1);
      console.log(
        `[geometry] SiteHeader @${width}: height=${Math.round(rest.height)}px sticky-top=${rest.position}/${rest.top}; hairline rest="${rest.boxShadow}" scrolled="${scrolled.boxShadow}"; y=${Math.round(scrolled.y)}; layout shift=${Math.abs((afterScroll.contentTop + afterScroll.scrollY) - (beforeScroll.contentTop + beforeScroll.scrollY))}`,
      );
    });
  }

  test('nav aria-current follows the current section and is absent when null', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const nav = page.getByRole('navigation', { name: 'Main' });

    await openStory(page, 'product-siteheader--roles-current');
    await expect(nav.getByRole('link', { name: 'Roles' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: 'Companies' })).not.toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: 'About' })).not.toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      await nav.getByRole('link', { name: 'Roles' }).getAttribute('href'),
    ).toBe('/');
    expect(
      await nav.getByRole('link', { name: 'Companies' }).getAttribute('href'),
    ).toBe('/companies');
    expect(
      await nav.getByRole('link', { name: 'About' }).getAttribute('href'),
    ).toBe('/about');

    await openStory(page, 'product-siteheader--companies-current');
    await expect(nav.getByRole('link', { name: 'Companies' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: 'Roles' })).not.toHaveAttribute(
      'aria-current',
      'page',
    );

    await openStory(page, 'product-siteheader--no-rail-toggle');
    for (const label of ['Roles', 'Companies', 'About']) {
      await expect(nav.getByRole('link', { name: label })).not.toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  });

  for (const width of [1280, 390] as const) {
    test(`keyboard Tab order is toggle, name, nav and every focus ring is visible at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      await openStory(page, 'product-siteheader--rail-open');
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        window.scrollTo(0, 0);
      });
      const nav = page.getByRole('navigation', { name: 'Main' });
      const name = page.getByRole('link', { name: 'ancora' });
      const steps: Array<{ label: string; locator: Locator }> = [];
      if (width >= 900) {
        steps.push({
          label: 'toggle',
          locator: page.getByRole('button', { name: 'Hide filters' }),
        });
      }
      steps.push({ label: 'name', locator: name });
      for (const label of ['Roles', 'Companies', 'About'] as const) {
        steps.push({
          label: `nav:${label}`,
          locator: nav.getByRole('link', { name: label }),
        });
      }

      const report: string[] = [];
      for (const step of steps) {
        await page.keyboard.press('Tab');
        await expect(step.locator, `${step.label} focused in Tab order`).toBeFocused();
        const measured = await assertVisibleFocusRing(step.locator, step.label);
        report.push(
          `${step.label}(ring=${measured.ring.ring.includes('1.5px') ? '1.5px' : '?'} ancestors=${measured.chain} overflow=visible)`,
        );
      }
      console.log(
        `[geometry] SiteHeader Tab order + visible focus rings @${width}: ${report.join(' > ')}`,
      );
    });
  }

  for (const width of [1280, 900, 390] as const) {
    test(`toggle and name keep their x open, closed and without a rail at ${width}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 720 });
      await openStory(page, 'product-siteheader--rail-open');
      const toggle = page.getByRole('button', { name: 'Hide filters' });
      const name = page.getByRole('link', { name: 'ancora' });
      if (width < 900) {
        await expect(toggle).toBeHidden();
      } else {
        await expect(toggle).toBeVisible();
      }
      const openNameBox = (await name.boundingBox())!;
      expect(openNameBox).not.toBeNull();
      const openToggleBoxOrNull =
        width >= 900 ? await toggle.boundingBox() : null;
      if (width >= 900) {
        expect(openToggleBoxOrNull).not.toBeNull();
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await expect(toggle).toHaveAttribute('aria-controls', 'filters');
      }

      let toggleX = 'hidden';
      if (width >= 900) {
        const openToggleBox = openToggleBoxOrNull!;
        await toggle.click();
        const closedToggle = page.getByRole('button', { name: 'Show filters' });
        await expect(closedToggle).toHaveAttribute('aria-pressed', 'false');
        expect(await closedToggle.getAttribute('aria-controls')).toBe('filters');
        expect(
          await page.evaluate(() => Boolean(document.getElementById('filters'))),
        ).toBe(true);
        const clickedToggleBox = (await closedToggle.boundingBox())!;
        const clickedNameBox = await name.boundingBox();
        expect(
          Math.abs(clickedToggleBox.x - openToggleBox.x),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(clickedNameBox!.x - openNameBox.x),
        ).toBeLessThanOrEqual(1);

        await openStory(page, 'product-siteheader--rail-closed');
        const closedInitialToggle = page.getByRole('button', {
          name: 'Show filters',
        });
        const closedInitialBox = (await closedInitialToggle.boundingBox())!;
        const closedInitialName = await page
          .getByRole('link', { name: 'ancora' })
          .boundingBox();
        await expect(closedInitialToggle).toHaveAttribute('aria-pressed', 'false');
        const closedControls =
          await closedInitialToggle.getAttribute('aria-controls');
        expect(closedControls).toBeTruthy();
        expect(
          await page.evaluate(
            (id) => Boolean(document.getElementById(id)),
            closedControls!,
          ),
        ).toBe(true);
        expect(
          Math.abs(closedInitialBox.x - openToggleBox.x),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(closedInitialName!.x - openNameBox.x),
        ).toBeLessThanOrEqual(1);
        toggleX = `open=${Math.round(openToggleBox.x)} closed=${Math.round(closedInitialBox.x)} clicked=${Math.round(clickedToggleBox.x)}`;
      }

      await openStory(page, 'product-siteheader--no-rail-toggle');
      const spacerName = await page
        .getByRole('link', { name: 'ancora' })
        .boundingBox();
      expect(
        Math.abs(spacerName!.x - openNameBox.x),
      ).toBeLessThanOrEqual(1);
      expect(await page.locator('[data-site-header-spacer]').count()).toBe(1);
      expect(await page.getByRole('button', { name: /filters/i }).count()).toBe(0);
      console.log(
        `[geometry] SiteHeader controls @${width}: toggle-x ${toggleX}; name-x rail=${Math.round(openNameBox.x)} no-rail=${Math.round(spacerName!.x)}; toggle ${width < 900 ? 'hidden' : 'visible'}`,
      );
    });
  }

  test('never wraps at 320 px with a 16-character name', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openStory(page, 'product-siteheader--narrow-320');
    const metrics = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('[data-site-header]')!;
      const name = document.querySelector<HTMLElement>('[data-site-header-name]')!;
      const nav = header.querySelector<HTMLElement>('nav')!;
      const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('a')).map(
        (link) => {
          const rect = link.getBoundingClientRect();
          return { top: rect.top, height: rect.height, right: rect.right };
        },
      );
      const nameRect = name.getBoundingClientRect();
      const nameStyle = getComputedStyle(name);
      const nameText = document.querySelector<HTMLElement>(
        '[data-site-header-name-text]',
      )!;
      const navLink = nav.querySelector<HTMLAnchorElement>('a')!;
      const headerRect = header.getBoundingClientRect();
      return {
        headerHeight: headerRect.height,
        headerOverflow: header.scrollWidth - header.clientWidth,
        pageOverflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        nameText: name.textContent ?? '',
        nameWhiteSpace: nameStyle.whiteSpace,
        nameOverflowX: nameStyle.overflowX,
        nameOverflowY: nameStyle.overflowY,
        nameTextClientWidth: nameText.clientWidth,
        nameTextScrollWidth: nameText.scrollWidth,
        nameHeight: nameRect.height,
        nameTop: nameRect.top,
        nameRight: nameRect.right,
        navPaddingLeft: getComputedStyle(navLink).paddingLeft,
        navPaddingRight: getComputedStyle(navLink).paddingRight,
        navTop: nav.getBoundingClientRect().top,
        navRight: nav.getBoundingClientRect().right,
        links,
      };
    });
    expect(Math.round(metrics.headerHeight)).toBe(44);
    expect(metrics.headerOverflow).toBeLessThanOrEqual(0);
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    expect(metrics.nameText.trim()).toHaveLength(16);
    expect(metrics.nameWhiteSpace).toBe('nowrap');
    expect(metrics.nameOverflowX).toBe('visible');
    expect(metrics.nameOverflowY).toBe('visible');
    expect(metrics.navPaddingLeft).toBe('8px');
    expect(metrics.navPaddingRight).toBe('8px');
    expect(metrics.nameHeight).toBeLessThanOrEqual(24);
    expect(metrics.nameRight).toBeLessThanOrEqual(metrics.navRight);
    expect(
      metrics.links.every(
        (link) => Math.abs(link.top - metrics.links[0].top) < 1,
      ),
    ).toBe(true);
    expect(metrics.links.every((link) => link.height === 28)).toBe(true);
    expect(metrics.links.every((link) => link.right <= 320)).toBe(true);
    await expect(
      page.getByRole('button', { name: /filters/i }),
    ).toBeHidden();
    console.log(
      `[geometry] SiteHeader @320 16-char name: height=${Math.round(metrics.headerHeight)}px white-space=${metrics.nameWhiteSpace} name-height=${metrics.nameHeight}px name-text=${metrics.nameTextScrollWidth}/${metrics.nameTextClientWidth} truncating=${metrics.nameTextScrollWidth > metrics.nameTextClientWidth} nav-padding=${metrics.navPaddingLeft}/${metrics.navPaddingRight} header-overflow=${metrics.headerOverflow} page-overflow=${metrics.pageOverflow} nav-right=${Math.round(metrics.navRight)}<=320`,
    );
  });

  test('default name is not truncated at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openStory(page, 'product-siteheader--roles-current');
    const metrics = await page.evaluate(() => {
      const header = document.querySelector<HTMLElement>('[data-site-header]')!;
      const name = document.querySelector<HTMLElement>('[data-site-header-name]')!;
      const nameText = document.querySelector<HTMLElement>(
        '[data-site-header-name-text]',
      )!;
      const nav = header.querySelector<HTMLElement>('nav')!;
      const navLink = nav.querySelector<HTMLAnchorElement>('a')!;
      const links = Array.from(nav.querySelectorAll<HTMLAnchorElement>('a')).map(
        (link) => {
          const rect = link.getBoundingClientRect();
          return { top: rect.top, height: rect.height, right: rect.right };
        },
      );
      return {
        headerWidth: header.getBoundingClientRect().width,
        headerOverflow: header.scrollWidth - header.clientWidth,
        pageOverflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        nameText: nameText.textContent ?? '',
        nameTextClientWidth: nameText.clientWidth,
        nameTextScrollWidth: nameText.scrollWidth,
        nameOverflowX: getComputedStyle(name).overflowX,
        navPaddingLeft: getComputedStyle(navLink).paddingLeft,
        navRight: nav.getBoundingClientRect().right,
        links,
      };
    });
    expect(Math.round(metrics.headerWidth)).toBe(320);
    expect(metrics.headerOverflow).toBeLessThanOrEqual(0);
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    expect(metrics.nameText.trim()).toBe('ancora');
    expect(metrics.navPaddingLeft).toBe('8px');
    expect(metrics.nameOverflowX).toBe('visible');
    expect(metrics.nameTextScrollWidth).toBeLessThanOrEqual(
      metrics.nameTextClientWidth,
    );
    expect(metrics.links.every((link) => link.height === 28)).toBe(true);
    expect(metrics.links.every((link) => link.right <= 320)).toBe(true);
    expect(metrics.links.every((link) => Math.abs(link.top - metrics.links[0].top) < 1)).toBe(
      true,
    );
    console.log(
      `[geometry] SiteHeader @320 default name: text="${metrics.nameText.trim()}" width=${metrics.nameTextScrollWidth}/${metrics.nameTextClientWidth} truncated=${metrics.nameTextScrollWidth > metrics.nameTextClientWidth} nav-padding=${metrics.navPaddingLeft} header-overflow=${metrics.headerOverflow} page-overflow=${metrics.pageOverflow} nav-right=${Math.round(metrics.navRight)}<=320`,
    );
  });

  for (const width of [1280, 390] as const) {
    for (const theme of ['light', 'dark'] as const) {
      test(`brand lockup is the Laguna logomark and Montserrat 700 wordmark at ${width} ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 720 });
        await openStory(page, `product-siteheader--brand-lockup-${theme}`);
        await page.evaluate(() => document.fonts.ready);
        await expect
          .poll(() =>
            page.evaluate(() => document.fonts.check('700 28px Montserrat')),
          )
          .toBe(true);
        const metrics = await page.evaluate(() => {
          const header = document.querySelector<HTMLElement>('[data-site-header]')!;
          const link = document.querySelector<HTMLElement>('[data-site-header-name]')!;
          const mark = document.querySelector<SVGElement>('[data-site-header-mark]')!;
          const text = document.querySelector<HTMLElement>(
            '[data-site-header-name-text]',
          )!;
          const headerStyle = getComputedStyle(header);
          const markStyle = getComputedStyle(mark);
          const textStyle = getComputedStyle(text);
          const linkRect = link.getBoundingClientRect();
          const markRect = mark.getBoundingClientRect();
          return {
            background: headerStyle.backgroundColor,
            fill: markStyle.fill,
            markHeight: markRect.height,
            markWidth: markRect.width,
            linkHeight: linkRect.height,
            fontFamily: textStyle.fontFamily,
            fontWeight: textStyle.fontWeight,
            fontSize: textStyle.fontSize,
            letterSpacing: textStyle.letterSpacing,
            textColor: textStyle.color,
            ariaHidden: mark.getAttribute('aria-hidden'),
            viewBox: mark.getAttribute('viewBox'),
          };
        });
        const rgb = (value: string) => {
          const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          expect(match, value).not.toBeNull();
          return [Number(match![1]), Number(match![2]), Number(match![3])] as const;
        };
        const luminance = (channels: readonly [number, number, number]) => {
          const [r, g, b] = channels.map((channel) => {
            const value = channel / 255;
            return value <= 0.04045
              ? value / 12.92
              : ((value + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const contrast = (foreground: string, background: string) => {
          const [lighter, darker] = [luminance(rgb(foreground)), luminance(rgb(background))].sort(
            (a, b) => b - a,
          );
          return (lighter + 0.05) / (darker + 0.05);
        };
        const capHeight = Number.parseFloat(metrics.fontSize) * 0.7;
        expect(metrics.viewBox).toBe('0 0 340 340');
        expect(metrics.ariaHidden).toBe('true');
        expect(metrics.fontFamily).toContain('Montserrat');
        expect(metrics.fontWeight).toBe('700');
        expect(metrics.fontSize).toBe('28px');
        expect(metrics.letterSpacing).toBe('-0.28px');
        expect(Math.abs(metrics.markHeight - capHeight)).toBeLessThan(0.1);
        expect(metrics.markWidth).toBeCloseTo(metrics.markHeight, 1);
        expect(metrics.linkHeight).toBeGreaterThanOrEqual(metrics.markHeight);
        expect(metrics.linkHeight).toBeLessThanOrEqual(24);
        const markContrast = contrast(metrics.fill, metrics.background);
        expect(markContrast).toBeGreaterThanOrEqual(3);
        if (theme === 'light') {
          expect(metrics.textColor).toBe('rgb(35, 38, 43)');
        } else {
          expect(metrics.textColor).toBe('rgb(230, 231, 233)');
        }
        console.log(
          `[geometry] Brand lockup @${width} ${theme}: symbol=${metrics.markWidth.toFixed(1)}x${metrics.markHeight.toFixed(1)} cap=${capHeight.toFixed(1)} link=${metrics.linkHeight.toFixed(1)} wordmark=${metrics.fontFamily.split(',')[0].replaceAll('"', '')} ${metrics.fontWeight} ${metrics.fontSize} tracking=${metrics.letterSpacing} fill=${metrics.fill} on ${metrics.background} contrast=${markContrast.toFixed(2)}:1`,
        );
      });
    }
  }

  test('dark theme uses the dark shell surface and hairline', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-siteheader--dark');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      )
      .toBe('dark');
    const header = page.locator('[data-site-header]');
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(header).toHaveAttribute('data-scrolled', 'true');
    const dark = await headerMetrics(page);
    expect(dark.backgroundColor).toBe('rgb(17, 18, 20)');
    expect(dark.boxShadow).toContain('rgb(38, 40, 45)');
    console.log(
      `[geometry] SiteHeader dark: background=${dark.backgroundColor} hairline="${dark.boxShadow}"`,
    );
  });
});

test.describe('AppShell', () => {
  test('1280: rail 264 and peek 420 stick under the header and scroll on their own; one main and no nested aside', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-appshell--rail-list-peek');
    const header = page.locator('[data-site-header]');
    await expect(header).toHaveAttribute('data-scrolled', 'false');

    expect(await page.getByRole('main').count()).toBe(1);
    expect(await page.locator('aside aside').count()).toBe(0);
    expect(
      await page.getByRole('complementary', { name: 'Filters' }).count(),
    ).toBe(1);
    expect(
      await page.getByRole('complementary', { name: 'Role details' }).count(),
    ).toBe(1);
    await expect(page.getByRole('complementary', { name: 'Filters' })).toHaveAttribute(
      'id',
      'filters',
    );

    const rest = {
      header: await headerMetrics(page),
      rail: await boxOf(page, '[data-app-shell-rail]'),
      content: await boxOf(page, '[data-app-shell-content]'),
      peek: await boxOf(page, '[data-app-shell-peek]'),
      panel: await boxOf(page, '[data-app-shell-panel]'),
      gridColumns: await page
        .locator('[data-app-shell-grid]')
        .evaluate((node) => getComputedStyle(node).gridTemplateColumns),
    };
    expect(Math.round(rest.rail.width)).toBe(264);
    expect(Math.round(rest.peek.width)).toBe(420);
    expect(Math.round(rest.content.width)).toBe(556);
    expect(Math.round(rest.panel.width)).toBe(556);
    expect(Math.round(rest.rail.x)).toBe(8);
    expect(Math.round(rest.content.x)).toBe(280);
    expect(Math.round(rest.peek.x)).toBe(844);
    expect(Math.round(rest.rail.y)).toBe(52);
    expect(Math.round(rest.peek.y)).toBe(52);
    expect(rest.rail.position).toBe('sticky');
    expect(rest.peek.position).toBe('sticky');
    expect(rest.rail.top).toBe('52px');
    expect(rest.peek.top).toBe('52px');
    expect(rest.rail.overflowY).toBe('auto');
    expect(rest.peek.overflowY).toBe('auto');
    expect(rest.content.overflowX).toBe('visible');

    const scrollMetrics = await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const peek = document.querySelector<HTMLElement>('[data-app-shell-peek]')!;
      return {
        railScrollHeight: rail.scrollHeight,
        railClientHeight: rail.clientHeight,
        peekScrollHeight: peek.scrollHeight,
        peekClientHeight: peek.clientHeight,
      };
    });
    expect(scrollMetrics.railScrollHeight).toBeGreaterThan(
      scrollMetrics.railClientHeight,
    );
    expect(scrollMetrics.peekScrollHeight).toBeGreaterThan(
      scrollMetrics.peekClientHeight,
    );

    await page.evaluate(() => window.scrollTo(0, 520));
    await expect(header).toHaveAttribute('data-scrolled', 'true');
    const banner = await headerMetrics(page);
    const railScrolled = await boxOf(page, '[data-app-shell-rail]');
    const peekScrolled = await boxOf(page, '[data-app-shell-peek]');
    const panelScrolled = await boxOf(page, '[data-app-shell-panel]');
    expect(Math.round(banner.y)).toBe(0);
    expect(Math.round(railScrolled.y)).toBe(52);
    expect(Math.round(peekScrolled.y)).toBe(52);
    expect(panelScrolled.y).toBeLessThan(0);

    await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const peek = document.querySelector<HTMLElement>('[data-app-shell-peek]')!;
      rail.scrollTop = 180;
      peek.scrollTop = 220;
    });
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelector<HTMLElement>('[data-app-shell-rail]')!.scrollTop),
      )
      .toBe(180);
    const ownScroll = await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const peek = document.querySelector<HTMLElement>('[data-app-shell-peek]')!;
      return {
        railScrollTop: rail.scrollTop,
        peekScrollTop: peek.scrollTop,
        windowScrollY: window.scrollY,
      };
    });
    expect(ownScroll.railScrollTop).toBe(180);
    expect(ownScroll.peekScrollTop).toBe(220);
    expect(ownScroll.windowScrollY).toBe(520);

    console.log(
      `[geometry] AppShell @1280: grid="${rest.gridColumns}"; rail=${Math.round(rest.rail.width)}x y=${Math.round(rest.rail.y)}→${Math.round(railScrolled.y)}; list=${Math.round(rest.content.width)}; peek=${Math.round(rest.peek.width)}x y=${Math.round(rest.peek.y)}→${Math.round(peekScrolled.y)}; own-scroll rail=${ownScroll.railScrollTop}/${scrollMetrics.railScrollHeight} peek=${ownScroll.peekScrollTop}/${scrollMetrics.peekScrollHeight} windowY=${ownScroll.windowScrollY}; main=${await page.getByRole('main').count()} nestedAside=${await page.locator('aside aside').count()}`,
    );
  });

  test('J64: with rail and peek open at 900 px the list column clips and scrolls sideways, page never scrolls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 720 });
    await openStory(page, 'product-appshell--rail-list-peek');
    const rest = {
      rail: await boxOf(page, '[data-app-shell-rail]'),
      peek: await boxOf(page, '[data-app-shell-peek]'),
      content: await boxOf(page, '[data-app-shell-content]'),
      panel: await boxOf(page, '[data-app-shell-panel]'),
      gridColumns: await page
        .locator('[data-app-shell-grid]')
        .evaluate((node) => getComputedStyle(node).gridTemplateColumns),
    };
    expect(Math.round(rest.rail.width)).toBe(264);
    expect(Math.round(rest.peek.width)).toBe(420);
    expect(Math.round(rest.content.width)).toBe(176);
    expect(Math.round(rest.panel.width)).toBe(360);
    expect(rest.content.overflowX).toBe('auto');
    expect(rest.content.overflowY).toBe('clip');
    const scroll = await page.evaluate(() => {
      const content = document.querySelector<HTMLElement>(
        '[data-app-shell-content]',
      )!;
      content.scrollLeft = 80;
      return {
        clientWidth: content.clientWidth,
        scrollWidth: content.scrollWidth,
        scrollLeft: content.scrollLeft,
        pageOverflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
    });
    expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
    expect(scroll.scrollWidth).toBeGreaterThanOrEqual(360);
    expect(scroll.scrollLeft).toBeGreaterThan(0);
    expect(scroll.pageOverflow).toBeLessThanOrEqual(0);

    await openStory(page, 'product-appshell--rail-list');
    const withoutPeek = await boxOf(page, '[data-app-shell-content]');
    expect(withoutPeek.overflowX).toBe('visible');
    const listOnly = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(listOnly).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] AppShell J64 @900: grid="${rest.gridColumns}" rail=${Math.round(rest.rail.width)} list-column=${Math.round(rest.content.width)} panel-min=${Math.round(rest.panel.width)} contentScroll=${scroll.scrollWidth}/${scroll.clientWidth} scrollLeft=${scroll.scrollLeft} overflow=${rest.content.overflowX}/${rest.content.overflowY} pageOverflow=${scroll.pageOverflow}; rail+list-only overflowX=${withoutPeek.overflowX}`,
    );
  });

  test('J64 boundary: clipping stops at 1084 px', async ({ page }) => {
    for (const width of [1083, 1084] as const) {
      await page.setViewportSize({ width, height: 720 });
      await openStory(page, 'product-appshell--rail-list-peek');
      const content = await boxOf(page, '[data-app-shell-content]');
      const panel = await boxOf(page, '[data-app-shell-panel]');
      if (width === 1083) {
        expect(content.overflowX).toBe('auto');
        expect(Math.round(panel.width)).toBe(360);
      } else {
        expect(content.overflowX).toBe('visible');
        expect(Math.round(panel.width)).toBe(360);
      }
      console.log(
        `[geometry] AppShell J64 boundary @${width}: list-column=${Math.round(content.width)} panel=${Math.round(panel.width)} overflowX=${content.overflowX}`,
      );
    }
  });

  test('single column, no padding and hidden rail under 900 px at 390', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStory(page, 'product-appshell--rail-list-peek');
    const metrics = await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>('[data-app-shell-grid]')!;
      const gridStyle = getComputedStyle(grid);
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const content = document.querySelector<HTMLElement>(
        '[data-app-shell-content]',
      )!;
      const peek = document.querySelector<HTMLElement>('[data-app-shell-peek]')!;
      const contentRect = content.getBoundingClientRect();
      const peekRect = peek.getBoundingClientRect();
      const railStyle = getComputedStyle(rail);
      const peekStyle = getComputedStyle(peek);
      return {
        columns: gridStyle.gridTemplateColumns,
        padding: [
          gridStyle.paddingTop,
          gridStyle.paddingRight,
          gridStyle.paddingBottom,
          gridStyle.paddingLeft,
        ],
        railDisplay: railStyle.display,
        contentX: contentRect.x,
        contentWidth: contentRect.width,
        panelWidth:
          document
            .querySelector<HTMLElement>('[data-app-shell-panel]')!
            .getBoundingClientRect().width,
        peekX: peekRect.x,
        peekWidth: peekRect.width,
        peekPosition: peekStyle.position,
        peekMaxHeight: peekStyle.maxHeight,
        peekOverflowY: peekStyle.overflowY,
        overflowX: getComputedStyle(content).overflowX,
        pageOverflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
    });
    expect(metrics.columns.split(' ')).toHaveLength(1);
    expect(Math.round(metrics.contentWidth)).toBe(390);
    expect(Math.round(metrics.contentX)).toBe(0);
    expect(Math.round(metrics.panelWidth)).toBe(390);
    expect(metrics.padding).toEqual(['0px', '0px', '0px', '0px']);
    expect(metrics.railDisplay).toBe('none');
    expect(Math.round(metrics.peekWidth)).toBe(390);
    expect(Math.round(metrics.peekX)).toBe(0);
    expect(metrics.peekPosition).toBe('static');
    expect(metrics.peekMaxHeight).toBe('none');
    expect(metrics.peekOverflowY).toBe('visible');
    expect(metrics.overflowX).toBe('visible');
    expect(metrics.pageOverflow).toBeLessThanOrEqual(0);
    expect(await page.getByRole('main').count()).toBe(1);
    expect(await page.locator('aside aside').count()).toBe(0);
    await expect(
      page.getByRole('button', { name: /filters/i }),
    ).toBeHidden();
    console.log(
      `[geometry] AppShell @390: grid="${metrics.columns}" padding=${metrics.padding.join(' ')} rail=${metrics.railDisplay}; list=${Math.round(metrics.contentWidth)}@x=${Math.round(metrics.contentX)} panel=${Math.round(metrics.panelWidth)}; peek=${Math.round(metrics.peekWidth)}@x=${Math.round(metrics.peekX)} position=${metrics.peekPosition} max-height=${metrics.peekMaxHeight} overflow-y=${metrics.peekOverflowY}; pageOverflow=${metrics.pageOverflow}`,
    );
  });

  test('fixed width shell stories follow the viewport breakpoint at 900 and 390', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-appshell--rail-list-at-900');
    const at900 = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('[data-app-shell]')!;
      const grid = document.querySelector<HTMLElement>('[data-app-shell-grid]')!;
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const content = document.querySelector<HTMLElement>(
        '[data-app-shell-content]',
      )!;
      return {
        shellWidth: shell.getBoundingClientRect().width,
        columns: getComputedStyle(grid).gridTemplateColumns,
        railWidth: rail.getBoundingClientRect().width,
        railDisplay: getComputedStyle(rail).display,
        contentWidth: content.getBoundingClientRect().width,
      };
    });
    expect(Math.round(at900.shellWidth)).toBe(900);
    expect(at900.columns.split(' ')).toHaveLength(2);
    expect(Math.round(at900.railWidth)).toBe(264);
    expect(at900.railDisplay).not.toBe('none');
    expect(Math.round(at900.contentWidth)).toBe(604);

    await page.setViewportSize({ width: 390, height: 720 });
    await openStory(page, 'product-appshell--rail-list-at-390');
    const at390 = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('[data-app-shell]')!;
      const grid = document.querySelector<HTMLElement>('[data-app-shell-grid]')!;
      const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]')!;
      const content = document.querySelector<HTMLElement>(
        '[data-app-shell-content]',
      )!;
      const header = document.querySelector<HTMLElement>('[data-site-header]')!;
      return {
        shellWidth: shell.getBoundingClientRect().width,
        columns: getComputedStyle(grid).gridTemplateColumns,
        railDisplay: getComputedStyle(rail).display,
        contentWidth: content.getBoundingClientRect().width,
        headerWidth: header.getBoundingClientRect().width,
        toggleDisplay: getComputedStyle(
          document.querySelector<HTMLElement>(
            '[data-site-header-rail-toggle]',
          )!,
        ).display,
      };
    });
    expect(Math.round(at390.shellWidth)).toBe(390);
    expect(at390.columns.split(' ')).toHaveLength(1);
    expect(at390.railDisplay).toBe('none');
    expect(Math.round(at390.contentWidth)).toBe(390);
    expect(Math.round(at390.headerWidth)).toBe(390);
    expect(at390.toggleDisplay).toBe('none');
    console.log(
      `[geometry] AppShell fixed width stories: 900@1280 shell=${Math.round(at900.shellWidth)} columns="${at900.columns}" rail=${Math.round(at900.railWidth)} list=${Math.round(at900.contentWidth)}; 390@390 shell=${Math.round(at390.shellWidth)} columns="${at390.columns}" rail=${at390.railDisplay} list=${Math.round(at390.contentWidth)} header=${Math.round(at390.headerWidth)} toggle=${at390.toggleDisplay}`,
    );
  });

  test('no rail, peek only and consumer-rendered peek landmark', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });

    await openStory(page, 'product-appshell--no-rail');
    expect(
      await page.getByRole('complementary', { name: 'Filters' }).count(),
    ).toBe(0);
    expect(
      await page.getByRole('complementary', { name: 'Role details' }).count(),
    ).toBe(0);
    const noRail = await boxOf(page, '[data-app-shell-content]');
    expect(Math.round(noRail.width)).toBe(1248);
    expect(await page.getByRole('main').count()).toBe(1);

    await openStory(page, 'product-appshell--peek-only');
    expect(
      await page.getByRole('complementary', { name: 'Filters' }).count(),
    ).toBe(0);
    const peekOnlyContent = await boxOf(page, '[data-app-shell-content]');
    const peekOnlyPeek = await boxOf(page, '[data-app-shell-peek]');
    expect(Math.round(peekOnlyContent.width)).toBe(820);
    expect(Math.round(peekOnlyPeek.width)).toBe(420);
    expect(Math.round(peekOnlyContent.x)).toBe(16);
    expect(Math.round(peekOnlyContent.x + peekOnlyContent.width + 8)).toBe(
      Math.round(peekOnlyPeek.x),
    );

    await openStory(page, 'product-appshell--own-peek-landmark');
    expect(await page.getByRole('main').count()).toBe(1);
    expect(await page.locator('aside aside').count()).toBe(0);
    expect(
      await page.getByRole('complementary', { name: 'Role details' }).count(),
    ).toBe(1);
    expect(await page.locator('[data-own-peek]').count()).toBe(1);
    await expect(page.locator('[data-app-shell-peek]')).toHaveAttribute(
      'data-peek-sticky',
      'false',
    );
    console.log(
      `[geometry] AppShell variants: no-rail list=${Math.round(noRail.width)}; peek-only list=${Math.round(peekOnlyContent.width)} peek=${Math.round(peekOnlyPeek.width)} x=${Math.round(peekOnlyPeek.x)}; own-peek nestedAside=${await page.locator('aside aside').count()} details=${await page.getByRole('complementary', { name: 'Role details' }).count()}`,
    );
  });

  test('real Peek as its own landmark sticks at 52 under the header and scrolls inside itself', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-appshell--real-peek');
    const header = page.locator('[data-site-header]');
    const peekRoot = page.locator('[data-peek]');
    await expect(peekRoot).toHaveAttribute('data-peek-ready', 'true');
    expect(await page.getByRole('main').count()).toBe(1);
    expect(await page.locator('aside aside').count()).toBe(0);
    expect(
      await page.getByRole('complementary', { name: 'Role details' }).count(),
    ).toBe(1);
    const wrapper = await boxOf(page, '[data-app-shell-peek]');
    expect(wrapper.display).toBe('contents');

    const rest = await boxOf(page, '[data-peek]');
    expect(rest.position).toBe('sticky');
    expect(rest.top).toBe('52px');
    expect(Math.round(rest.y)).toBe(52);
    expect(Math.round(rest.width)).toBe(420);
    expect(rest.overflowY).toBe('auto');
    const scrollable = await peekRoot.evaluate((node) => ({
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
    expect(scrollable.scrollHeight).toBeGreaterThan(scrollable.clientHeight);

    await page.evaluate(() => window.scrollTo(0, 520));
    await expect(header).toHaveAttribute('data-scrolled', 'true');
    const scrolled = await boxOf(page, '[data-peek]');
    const panelScrolled = await boxOf(page, '[data-app-shell-panel]');
    expect(Math.round(scrolled.y)).toBe(52);
    expect(panelScrolled.y).toBeLessThan(0);

    await peekRoot.evaluate((node) => {
      node.scrollTop = 220;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect
      .poll(() =>
        peekRoot.evaluate((node) => Math.round(node.scrollTop)),
      )
      .toBe(220);
    const ownScroll = await peekRoot.evaluate((node) => ({
      scrollTop: node.scrollTop,
      windowScrollY: window.scrollY,
    }));
    expect(ownScroll.scrollTop).toBe(220);
    expect(ownScroll.windowScrollY).toBe(520);
    const afterOwnScroll = await boxOf(page, '[data-peek]');
    expect(Math.round(afterOwnScroll.y)).toBe(52);
    console.log(
      `[geometry] AppShell real Peek @1280: wrapper=${wrapper.display} position=${rest.position}/${rest.top} width=${Math.round(rest.width)} y=${Math.round(rest.y)}→${Math.round(scrolled.y)}→${Math.round(afterOwnScroll.y)} height=${Math.round(rest.height)} scroll=${ownScroll.scrollTop}/${scrollable.scrollHeight} windowY=${ownScroll.windowScrollY}`,
    );
  });

  test('real Peek inside a 390 shell at 390 viewport uses the viewport breakpoint and goes full page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 720 });
    await openStory(page, 'product-appshell--real-peek-at-390');
    const metrics = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>('[data-app-shell]')!;
      const root = document.querySelector<HTMLElement>('[data-peek]')!;
      const style = getComputedStyle(root);
      const rect = root.getBoundingClientRect();
      return {
        shellWidth: shell.getBoundingClientRect().width,
        position: style.position,
        width: rect.width,
        height: rect.height,
        borderRadius: style.borderTopLeftRadius,
        boxShadow: style.boxShadow,
        top: style.top,
      };
    });
    expect(Math.round(metrics.shellWidth)).toBe(390);
    expect(metrics.position).toBe('static');
    expect(Math.round(metrics.width)).toBe(390);
    expect(Math.round(metrics.height)).toBe(720);
    expect(metrics.borderRadius).toBe('0px');
    expect(metrics.boxShadow).toBe('none');
    console.log(
      `[geometry] AppShell real Peek @390 viewport shell=${Math.round(metrics.shellWidth)}: position=${metrics.position} width=${Math.round(metrics.width)} height=${Math.round(metrics.height)} radius=${metrics.borderRadius} shadow=${metrics.boxShadow}`,
    );
  });

  test('closed rail: toggle aria-controls points at the hidden rail element in the DOM', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-appshell--rail-closed');
    const toggle = page.getByRole('button', { name: 'Show filters' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    const controls = await toggle.getAttribute('aria-controls');
    expect(controls).toBe('filters');
    const rail = await page.evaluate((id) => {
      const element = document.getElementById(id);
      if (!element) return null;
      return {
        tag: element.tagName.toLowerCase(),
        hidden: element.hasAttribute('hidden'),
        display: getComputedStyle(element).display,
        label: element.getAttribute('aria-label'),
      };
    }, controls!);
    expect(rail).not.toBeNull();
    expect(rail!.tag).toBe('aside');
    expect(rail!.hidden).toBe(true);
    expect(rail!.display).toBe('none');
    expect(rail!.label).toBe('Filters');
    expect(
      await page.getByRole('complementary', { name: 'Filters' }).count(),
    ).toBe(0);
    console.log(
      `[geometry] AppShell closed rail: aria-controls="${controls}" target=${rail!.tag}#${controls} hidden=${rail!.hidden} display=${rail!.display}`,
    );
  });

  test('dark AppShell uses the dark surface and keeps its geometry', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openStory(page, 'product-appshell--dark');
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.getAttribute('data-theme')),
      )
      .toBe('dark');
    const shell = await page
      .locator('[data-app-shell]')
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    const rail = await boxOf(page, '[data-app-shell-rail]');
    const peek = await boxOf(page, '[data-app-shell-peek]');
    expect(shell).toBe('rgb(17, 18, 20)');
    expect(Math.round(rail.width)).toBe(264);
    expect(Math.round(peek.width)).toBe(420);
    console.log(
      `[geometry] AppShell dark: shell=${shell} rail=${Math.round(rail.width)} peek=${Math.round(peek.width)}`,
    );
  });
});

test('SiteHeader and AppShell have 0 axe serious or critical violations across stories and widths', async ({
  page,
}) => {
  test.setTimeout(240000);
  const headerStories = [
    'product-siteheader--roles-current',
    'product-siteheader--companies-current',
    'product-siteheader--no-rail-toggle',
    'product-siteheader--long-name',
    'product-siteheader--rail-open',
    'product-siteheader--rail-closed',
    'product-siteheader--scrolled-hairline',
    'product-siteheader--narrow-320',
    'product-siteheader--dark',
  ];
  const shellStories = [
    'product-appshell--rail-list-peek',
    'product-appshell--rail-list',
    'product-appshell--rail-list-at-900',
    'product-appshell--rail-list-at-390',
    'product-appshell--rail-closed',
    'product-appshell--no-rail',
    'product-appshell--peek-only',
    'product-appshell--own-peek-landmark',
    'product-appshell--real-peek',
    'product-appshell--real-peek-at-390',
    'product-appshell--dark',
  ];
  const runs: Array<{ id: string; width: number }> = [];
  for (const width of [1280, 390] as const) {
    for (const id of headerStories) runs.push({ id, width });
  }
  for (const width of [1280, 900, 390] as const) {
    for (const id of shellStories) runs.push({ id, width });
  }
  for (const { id, width } of runs) {
    await page.setViewportSize({ width, height: 844 });
    await openStory(page, id);
    await page.waitForTimeout(200);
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
});
