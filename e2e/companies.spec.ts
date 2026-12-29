import AxeBuilder from '@axe-core/playwright';
import { randomBytes } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

function randomIp(): string {
  return `2001:db8:${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}::1`;
}

function randomToken(): string {
  return randomBytes(6).toString('hex');
}

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function boxAndStyle(locator: Locator) {
  return locator.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      },
      borderRadius: [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ],
      borderWidths: [
        style.borderTopWidth,
        style.borderRightWidth,
        style.borderBottomWidth,
        style.borderLeftWidth,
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
      fontWeight: style.fontWeight,
      opacity: style.opacity,
      display: style.display,
      position: style.position,
      outlineStyle: style.outlineStyle,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    };
  });
}

async function effectiveHitArea(element: Locator) {
  return element.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const after = getComputedStyle(node, '::after');
    const px = (value: string) =>
      value === 'auto' || value === '' ? 0 : parseFloat(value) || 0;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const borderTop = parseFloat(style.borderTopWidth) || 0;
    const borderBottom = parseFloat(style.borderBottomWidth) || 0;
    const left = rect.left + borderLeft + px(after.left);
    const right = rect.right - borderRight - px(after.right);
    const top = rect.top + borderTop + px(after.top);
    const bottom = rect.bottom - borderBottom - px(after.bottom);
    return {
      content: after.content,
      width: right - left,
      height: bottom - top,
    };
  });
}

async function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

function companyRow(page: Page, name: string): Locator {
  return page.locator('[data-coverage-list] [data-row]').filter({ hasText: name });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`CoverageList groups, counts, inactive "–" and geometry per §1 at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-coveragelist--all-groups');

    const groupOrder = await page
      .locator('[data-row-group]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-row-group')));
    expect(groupOrder).toEqual(['unreachable', 'checking', 'active']);

    await expect(
      page.getByRole('heading', { name: /Unreachable\s*1/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Checking\s*1/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Checked in the last 8 hours\s*4/ }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Companies\s*6/ }),
    ).toBeVisible();

    const parcelo = companyRow(page, 'Parcelo');
    await expect(parcelo.locator('[data-coverage-col="open"]')).toHaveText('–');
    await expect(
      parcelo.locator('[data-coverage-col="open"] span'),
    ).toHaveAttribute('title', 'Hidden until we can check');
    const meridian = companyRow(page, 'Meridian Games');
    await expect(meridian.locator('[data-coverage-col="open"]')).toHaveText('–');
    await expect(
      companyRow(page, 'Lumen Health').locator('[data-coverage-col="open"]'),
    ).toHaveText('2');
    await expect(
      companyRow(page, 'Lumen Health').locator('[data-coverage-col="status"]'),
    ).toHaveText('Active');

    const surface = page.locator('[data-coverage-list] [data-surface]');
    const surfaceStyle = await boxAndStyle(surface);
    expect(surfaceStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(surfaceStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(surfaceStyle.boxShadow).toContain('1px');
    expect(surfaceStyle.boxShadow).toContain('rgb(227, 230, 234)');
    expect(surfaceStyle.backgroundColor).toBe('rgb(255, 255, 255)');

    const groupHeader = page.locator(
      '[data-row-group="unreachable"] [data-section-header]',
    );
    const headerStyle = await boxAndStyle(groupHeader);
    expect(headerStyle.paddingTop).toBe('12px');
    expect(headerStyle.paddingBottom).toBe('12px');
    expect(headerStyle.paddingLeft).toBe('16px');
    expect(headerStyle.paddingRight).toBe('16px');
    expect(headerStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(headerStyle.boxShadow).toContain('rgb(235, 237, 240)');
    expect(headerStyle.boxShadow).toContain('inset');

    const activeRow = companyRow(page, 'Lumen Health');
    const rowStyle = await boxAndStyle(activeRow);
    expect(rowStyle.rect.height).toBeGreaterThanOrEqual(44);
    expect(rowStyle.borderRadius).toEqual(['8px', '8px', '8px', '8px']);
    const logo = activeRow.locator('[data-mark]').first();
    const logoStyle = await boxAndStyle(logo);
    expect(Math.round(logoStyle.rect.width)).toBe(24);
    expect(Math.round(logoStyle.rect.height)).toBe(24);
    const dot = activeRow.locator('[data-mark-dot]');
    const dotStyle = await boxAndStyle(dot);
    expect(Math.round(dotStyle.rect.width)).toBe(6);
    expect(Math.round(dotStyle.rect.height)).toBe(6);
    const companyButton = activeRow.getByRole('button', {
      name: 'Lumen Health',
      exact: true,
    });
    const buttonStyle = await boxAndStyle(companyButton);
    expect(buttonStyle.position).toBe('absolute');
    expect(buttonStyle.rect.width).toBeGreaterThan(rowStyle.rect.width - 4);

    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] CoverageList @${viewport.width}: surface=${surfaceStyle.rect.width.toFixed(1)}x${surfaceStyle.rect.height.toFixed(1)} radius=${surfaceStyle.borderRadius[0]} border=${surfaceStyle.borderWidths[0]} shadow=${surfaceStyle.boxShadow} groupHeader=${headerStyle.paddingTop}/${headerStyle.paddingLeft} row=${rowStyle.rect.width.toFixed(1)}x${rowStyle.rect.height.toFixed(1)} radius=${rowStyle.borderRadius[0]} logo=${logoStyle.rect.width}x${logoStyle.rect.height} dot=${dotStyle.rect.width}x${dotStyle.rect.height}`,
    );
  });

  test(`accent- and case-insensitive search, no match copy and selected look at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-coveragelist--search-match');
    await expect(
      page.getByRole('button', { name: 'Diseño Norte', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Lumen Health', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: /Companies\s*1/ }),
    ).toBeVisible();

    await openStory(page, 'product-coveragelist--search-no-match');
    await expect(
      page.getByText(/No company called “Acme Robotics” yet\./),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Suggest it' }),
    ).toBeVisible();

    await openStory(page, 'product-coveragelist--selected');
    const selectedRow = companyRow(page, 'Lumen Health');
    expect(await selectedRow.getAttribute('aria-current')).toBe('true');
    const selectedStyle = await boxAndStyle(selectedRow);
    expect(selectedStyle.backgroundColor).toBe('rgb(239, 241, 243)');
    const selectedButton = selectedRow.getByRole('button', {
      name: 'Lumen Health',
      exact: true,
    });
    expect(await selectedButton.getAttribute('aria-expanded')).toBe('true');
    expect(await selectedButton.getAttribute('aria-controls')).toBe(
      'company-panel',
    );
    expect(
      await companyRow(page, 'Fjordpay')
        .getByRole('button', { name: 'Fjordpay', exact: true })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    console.log(
      `[geometry] CoverageList selected @${viewport.width}: bg=${selectedStyle.backgroundColor} aria-current=${await selectedRow.getAttribute('aria-current')}`,
    );
  });

  test(`page pattern at ${viewport.width}: search, sticky bar, CTA compression, compact button and panel focus`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-coveragelist--page-pattern');

    const search = page.getByRole('searchbox', { name: 'Search companies' });
    await expect(search).toBeVisible();
    await search.fill('diseno');
    await expect(
      page.getByRole('button', { name: 'Diseño Norte', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Lumen Health', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: /Companies\s*1/ }),
    ).toBeVisible();
    await search.fill('no-such-company');
    await expect(
      page.getByText(/No company called “no-such-company” yet\./),
    ).toBeVisible();
    await search.fill('');
    await expect(
      page.getByRole('heading', { name: /Companies\s*6/ }),
    ).toBeVisible();

    const ctaCard = page.locator('[data-alert-card="cta"]');
    const ctaInitial = await boxAndStyle(ctaCard);
    expect(ctaInitial.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(ctaInitial.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(ctaInitial.boxShadow).toContain('1px');
    expect(ctaInitial.paddingTop).toBe('16px');
    const ctaTitle = await boxAndStyle(ctaCard.locator('[data-alert-title]'));
    expect(ctaTitle.fontSize).toBe('14px');
    expect(ctaTitle.lineHeight).toBe('20px');
    const ctaButton = page
      .locator('[data-alert-card="cta"] [data-alert-action]')
      .first();
    const ctaButtonStyle = await boxAndStyle(ctaButton);
    expect(ctaButtonStyle.rect.height).toBe(28);
    expect(ctaButtonStyle.borderRadius[0]).toBe('9999px');
    expect(ctaButtonStyle.backgroundColor).toBe('rgb(43, 47, 54)');

    await page.evaluate(() => window.scrollTo(0, 96));
    await expect
      .poll(async () => (await boxAndStyle(ctaCard)).paddingTop)
      .toBe('12px');
    const sentenceHeight = await ctaCard
      .locator('[data-alert-sentence]')
      .evaluate((node) => node.getBoundingClientRect().height);
    expect(sentenceHeight).toBeLessThan(1);
    await expect
      .poll(async () => (await boxAndStyle(ctaCard)).paddingBottom)
      .toBe('12px');

    await page.evaluate(() => window.scrollTo(0, 400));
    await expect
      .poll(async () => page.locator('[data-companies-bar]').getAttribute('data-stuck'))
      .toBe('true');
    await expect(search).toBeVisible();

    const compact = page.locator('[data-companies-compact]');
    if (viewport.width === 1280) {
      await expect(compact).toBeVisible();
      await expect(
        compact.getByRole('button', { name: 'Suggest a company' }),
      ).toBeVisible();
    } else {
      await expect(compact).toBeHidden();
    }

    await page.evaluate(() => window.scrollTo(0, 0));
    await expect
      .poll(async () => page.locator('[data-companies-bar]').getAttribute('data-stuck'))
      .toBe('false');

    const lumenButton = companyRow(page, 'Lumen Health').locator(
      'button[data-row-button]',
    );
    await lumenButton.click();
    const panel = page.locator('[data-company-panel]');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
    await expect(lumenButton).toHaveAttribute('aria-expanded', 'true');
    expect(await companyRow(page, 'Lumen Health').getAttribute('aria-current')).toBe(
      'true',
    );
    const focusedHeading = await panel
      .getByRole('heading', { level: 2, name: 'Lumen Health' })
      .evaluate((node) => document.activeElement === node);
    expect(focusedHeading).toBe(true);
    const panelStyle = await boxAndStyle(panel);
    if (viewport.width === 1280) {
      expect(panelStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
      expect(panelStyle.position).toBe('sticky');
    } else {
      expect(panelStyle.borderRadius).toEqual(['0px', '0px', '0px', '0px']);
      expect(panelStyle.position).toBe('static');
    }
    const panelButton = panel.getByRole('button', { name: 'Close' });
    const panelButtonStyle = await boxAndStyle(panelButton);
    expect(panelButtonStyle.rect.height).toBe(28);
    if (viewport.width === 390) {
      const hit = await effectiveHitArea(panelButton);
      expect(hit.height).toBeGreaterThanOrEqual(40);
    }

    await panelButton.click();
    await expect(panel).toHaveCount(0);
    await expect(lumenButton).toHaveAttribute('aria-expanded', 'false');
    await expect
      .poll(() =>
        lumenButton.evaluate((node) => document.activeElement === node),
      )
      .toBe(true);

    await lumenButton.click();
    await expect(page.locator('[data-company-panel]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-company-panel]')).toHaveCount(0);
    await expect
      .poll(() =>
        lumenButton.evaluate((node) => document.activeElement === node),
      )
      .toBe(true);

    const suggestButton = page
      .locator('[data-alert-card="cta"] [data-alert-action]')
      .first();
    await suggestButton.click();
    await expect(page.locator('[data-suggest-form]')).toBeVisible();
    expect(
      await page
        .locator('[data-alert-card="cta"] [data-alert-action]')
        .first()
        .getAttribute('data-alert-action'),
    ).toBe('secondary');
    if (viewport.width === 1280) {
      await expect(
        page.locator('[data-companies-compact] button'),
      ).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 400));
      await expect(
        page.locator('[data-companies-compact] [data-alert-action], [data-companies-compact] button'),
      ).not.toHaveCount(0);
      expect(
        await page
          .locator('[data-companies-compact] button')
          .first()
          .getAttribute('aria-disabled'),
      ).toBeNull();
      const compactStyle = await boxAndStyle(
        page.locator('[data-companies-compact] button').first(),
      );
      expect(compactStyle.backgroundColor).toBe('rgb(255, 255, 255)');
    }
    await page.evaluate(() => window.scrollTo(0, 0));

    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] Companies page @${viewport.width}: cta=${ctaInitial.rect.width.toFixed(1)}x${ctaInitial.rect.height.toFixed(1)} radius=${ctaInitial.borderRadius[0]} pad=${ctaInitial.paddingTop}->12 at 96 CTA button=${ctaButtonStyle.rect.width.toFixed(1)}x${ctaButtonStyle.rect.height} panel radius=${panelStyle.borderRadius[0]} position=${panelStyle.position} compact=${viewport.width === 1280 ? 'shown when card under bar' : 'hidden on phone (backlog 38)'} overflow=0`,
    );
  });

  test(`CompanyPanel geometry and content at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-companypanel--full-facts');
    const panel = page.locator('[data-company-panel]');
    await expect(panel).toBeVisible();
    const panelStyle = await boxAndStyle(panel);
    expect(panelStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    if (viewport.width === 1280) {
      expect(panelStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
      expect(panelStyle.boxShadow).toContain('1px');
      expect(panelStyle.position).toBe('sticky');
    } else {
      expect(panelStyle.borderRadius).toEqual(['0px', '0px', '0px', '0px']);
      expect(panelStyle.boxShadow).toBe('none');
      expect(panelStyle.position).toBe('static');
    }
    const logo = await boxAndStyle(panel.locator('[data-fhead] [data-mark]'));
    expect(Math.round(logo.rect.width)).toBe(44);
    expect(Math.round(logo.rect.height)).toBe(44);
    const titleStyle = await boxAndStyle(
      panel.getByRole('heading', { level: 2, name: 'Lumen Health' }),
    );
    expect(titleStyle.fontSize).toBe('24px');
    expect(titleStyle.lineHeight).toBe('32px');
    expect(titleStyle.fontWeight).toBe('500');
    const links = panel.locator('[data-company-links] a');
    expect(await links.count()).toBe(2);
    for (const link of await links.all()) {
      expect(await link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(await link.getAttribute('target')).toBe('_blank');
    }
    const factList = await boxAndStyle(panel.locator('[data-fact-list]'));
    expect(factList.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(factList.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(factList.boxShadow).toContain('1px');
    const label = await boxAndStyle(panel.locator('[data-fact-label]').first());
    expect(label.paddingTop).toBe('8px');
    expect(label.paddingLeft).toBe('16px');
    expect(label.fontSize).toBe('13px');
    expect(label.lineHeight).toBe('20px');
    expect(label.color).toBe('rgb(86, 92, 102)');
    await expect(panel.locator('[data-wikidata-credit]')).toHaveText(
      'Founded, headquarters and size from Wikidata (CC0), size as of 2025.',
    );
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] CompanyPanel @${viewport.width}: panel=${panelStyle.rect.width.toFixed(1)}x${panelStyle.rect.height.toFixed(1)} radius=${panelStyle.borderRadius[0]} shadow=${panelStyle.boxShadow} logo=${logo.rect.width}x${logo.rect.height} title=${titleStyle.fontSize}/${titleStyle.lineHeight} factList radius=${factList.borderRadius[0]} cell=${label.paddingTop}/${label.paddingLeft} ${label.fontSize}/${label.lineHeight}`,
    );
  });

  test(`SuggestForm validation, reset, Tab order and honeypot at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-suggestform--idle');
    const form = page.locator('[data-suggest-form]');
    await expect(form).toBeVisible();
    const heading = form.getByRole('heading', {
      level: 2,
      name: 'Which company is missing?',
    });
    expect(
      await heading.evaluate((node) => document.activeElement === node),
    ).toBe(true);

    const url = page.getByLabel('Careers page');
    const note = page.getByLabel('Note (optional)');
    await url.fill('http://jobs.example.com');
    await url.press('Tab');
    await expect(
      form.getByText(
        "That doesn't look like a web address. Check it starts with https:// and try again.",
      ),
    ).toBeVisible();
    await expect(url).toHaveAttribute('aria-invalid', 'true');

    await url.fill('https://jobs.example.com/careers');
    await url.press('Tab');
    await expect(url).not.toHaveAttribute('aria-invalid', 'true');
    await expect(
      form.getByText(
        "That doesn't look like a web address. Check it starts with https:// and try again.",
      ),
    ).toHaveCount(0);
    await note.fill('They hire product designers in Lisbon.');
    await expect(note).toHaveAttribute('maxlength', '500');
    await expect(form.locator('[data-suggest-note]')).toHaveText(
      "We keep the address and your note until we've handled it, and a salted hash of your IP for 7 days to limit abuse. No email, no account.",
    );

    const honeypot = form.locator('[data-suggest-honeypot]');
    expect(await honeypot.getAttribute('tabindex')).toBe('-1');
    expect(await honeypot.getAttribute('autocomplete')).toBe('off');
    expect(await honeypot.getAttribute('aria-hidden')).toBe('true');

    await url.focus();
    let visitedHoneypot = false;
    for (let index = 0; index < 8; index += 1) {
      await page.keyboard.press('Tab');
      const onHoneypot = await honeypot.evaluate(
        (node) => document.activeElement === node,
      );
      if (onHoneypot) visitedHoneypot = true;
    }
    expect(visitedHoneypot).toBe(false);

    const submit = form.getByRole('button', { name: 'Suggest company' });
    await submit.click();
    await expect(
      form.getByRole('heading', { level: 2, name: 'Thanks' }),
    ).toBeVisible();
    await expect(
      form.getByText(
        "Thanks. We keep a salted hash of your IP for 7 days to limit abuse, and your note until we've handled it.",
      ),
    ).toBeVisible();
    expect(
      await form
        .locator('[data-suggest-thanks]')
        .evaluate((node) => document.activeElement === node),
    ).toBe(true);
    await expect(page.locator('[data-suggest-submissions]')).toHaveText('1');

    await form.getByRole('button', { name: 'Suggest another' }).click();
    const resetUrl = page.getByLabel('Careers page');
    const resetNote = page.getByLabel('Note (optional)');
    await expect(resetUrl).toHaveValue('');
    await expect(resetNote).toHaveValue('');
    expect(
      await resetUrl.evaluate((node) => document.activeElement === node),
    ).toBe(true);

    const formStyle = await boxAndStyle(form);
    expect(formStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    if (viewport.width === 1280) {
      expect(formStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
      expect(formStyle.boxShadow).toContain('1px');
      expect(formStyle.position).toBe('sticky');
    } else {
      expect(formStyle.borderRadius).toEqual(['0px', '0px', '0px', '0px']);
      expect(formStyle.boxShadow).toBe('none');
      expect(formStyle.position).toBe('static');
    }

    const field = await boxAndStyle(
      resetUrl.locator('xpath=ancestor::*[@data-field][1]'),
    );
    expect(field.rect.height).toBeGreaterThanOrEqual(36);
    const control = await boxAndStyle(
      resetUrl.locator('xpath=ancestor::*[@data-field-control][1]'),
    );
    expect(control.rect.height).toBe(36);
    expect(control.borderRadius[0]).toBe('9999px');
    expect(control.borderWidths[0]).toBe('1px');
    expect(control.backgroundColor).toBe('rgb(255, 255, 255)');
    const cancel = await boxAndStyle(
      form.getByRole('button', { name: 'Cancel' }),
    );
    const submitStyle = await boxAndStyle(
      form.getByRole('button', { name: 'Suggest company' }),
    );
    expect(cancel.rect.height).toBe(28);
    expect(submitStyle.rect.height).toBe(28);
    expect(cancel.borderRadius[0]).toBe('9999px');
    expect(submitStyle.borderRadius[0]).toBe('9999px');
    expect(submitStyle.backgroundColor).toBe('rgb(43, 47, 54)');
    expect(await pageOverflow(page)).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] SuggestForm @${viewport.width}: panel=${formStyle.rect.width.toFixed(1)}x${formStyle.rect.height.toFixed(1)} radius=${formStyle.borderRadius[0]} shadow=${formStyle.boxShadow} field=${field.rect.width.toFixed(1)}x${control.rect.height} radius=${control.borderRadius[0]} border=${control.borderWidths[0]} buttons=${cancel.rect.width.toFixed(1)}x${cancel.rect.height}/${submitStyle.rect.width.toFixed(1)}x${submitStyle.rect.height} submitBg=${submitStyle.backgroundColor}`,
    );
  });

  test(`honeypot filled is blocked silently at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-suggestform--honeypot-filled');
    const form = page.locator('[data-suggest-form]');
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Suggest company' }).click();
    await expect(
      form.getByRole('heading', { level: 2, name: 'Thanks' }),
    ).toBeVisible();
    await expect(page.locator('[data-suggest-counts]')).toHaveText(
      JSON.stringify({ submitted: 0, blocked: 1 }),
    );
    console.log(
      `[behaviour] SuggestForm honeypot-filled @${viewport.width}: visible=Thanks counts={"submitted":0,"blocked":1}`,
    );
  });

  test(`axe reports 0 serious/critical on Companies stories at ${viewport.width}`, async ({
    page,
  }) => {
    // 36 stories in one test, about 1 s each on the CI runner (the networkidle
    // quiet window alone is 500 ms; the first CI run got through 29 stories in
    // the default 30 s, then timed out inside waitForLoadState). 90 s is 2.5x
    // the measured need. Per-story axe checks are unchanged.
    test.setTimeout(90_000);
    const stories = [
      'product-coveragelist--all-groups',
      'product-coveragelist--search-match',
      'product-coveragelist--search-no-match',
      'product-coveragelist--selected',
      'product-coveragelist--loading',
      'product-coveragelist--empty',
      'product-coveragelist--error',
      'product-coveragelist--dark',
      'product-coveragelist--width-390',
      'product-coveragelist--page-pattern',
      'product-companiescta--primary',
      'product-companiescta--form-open-secondary',
      'product-companiescta--dark',
      'product-companiescta--width-390',
      'product-companiesbar--default',
      'product-companiesbar--with-query',
      'product-companiesbar--with-compact-button',
      'product-companiesbar--compact-form-open',
      'product-companiesbar--dark',
      'product-companiesbar--width-390',
      'product-companypanel--full-facts',
      'product-companypanel--no-wikidata-facts',
      'product-companypanel--subset-credit',
      'product-companypanel--checking',
      'product-companypanel--unreachable',
      'product-companypanel--dark',
      'product-companypanel--width-390',
      'product-suggestform--idle',
      'product-suggestform--invalid',
      'product-suggestform--honeypot-filled',
      'product-suggestform--sending',
      'product-suggestform--success',
      'product-suggestform--rate-limited',
      'product-suggestform--error',
      'product-suggestform--dark',
      'product-suggestform--width-390',
    ];
    await page.setViewportSize(viewport);
    for (const id of stories) {
      await openStory(page, id);
      if (id.endsWith('--dark')) {
        await expect
          .poll(() =>
            page.evaluate(() =>
              document.documentElement.getAttribute('data-theme'),
            ),
          )
          .toBe('dark');
      }
      const results = await new AxeBuilder({ page }).analyze();
      const serious = results.violations.filter(
        (violation) =>
          violation.impact === 'serious' || violation.impact === 'critical',
      );
      expect(
        serious.map((violation) => `${violation.id}: ${violation.help}`),
        `${id} @${viewport.width} axe serious/critical`,
      ).toEqual([]);
      if (results.violations.length > 0) {
        console.log(
          `[axe] ${id} @${viewport.width}: ${results.violations
            .map((violation) => `${violation.id}(${violation.impact})`)
            .join(', ')}`,
        );
      }
    }
    console.log(
      `[axe] Companies stories @${viewport.width}: 0 serious/critical`,
    );
  });
}

// ---------------------------------------------------------------------------
// Row W8: the /companies page (server route + client island)
// ---------------------------------------------------------------------------

function pageOverflowOf(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

function pageCompanyRow(page: Page, name: string): Locator {
  return page
    .locator('[data-coverage-list] [data-row]')
    .filter({ hasText: name });
}

function pageCompanyButton(page: Page, name: string): Locator {
  return pageCompanyRow(page, name).locator('button[data-row-button]');
}

async function nextFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function expectListUrl(page: Page) {
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return `${url.pathname}${url.search}`;
    })
    .toBe('/companies');
}

async function waitCompaniesPage(page: Page) {
  await expect(page.locator('[data-coverage-list] [data-row]').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole('heading', { name: /Companies\s*20/ })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const node = document.querySelector(
            '[data-coverage-list] [data-row] button[data-row-button]',
          );
          if (!node) return false;
          return Object.keys(node).some(
            (key) =>
              key.startsWith('__reactProps$') || key.startsWith('__reactFiber$'),
          );
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

test.describe('companies page (W8)', () => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1000, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    test(`list groups, counts, search, live region, metadata and no storage at ${viewport.width}`, async ({
      page,
      context,
    }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
      const response = await page.goto('/companies');
      expect(response?.status()).toBe(200);
      expect(response?.headers()['set-cookie']).toBeUndefined();
      await waitCompaniesPage(page);

      expect(await page.title()).toBe('Companies we check · ancora');
      expect(
        await page.locator('meta[name="description"]').getAttribute('content'),
      ).toBe(
        'Every company we follow, where its roles come from and when we last read them.',
      );
      expect(
        await page.locator('link[rel="canonical"]').getAttribute('href'),
      ).toBe('https://ancora.so/companies');
      const robots = await page
        .locator('meta[name="robots"]')
        .getAttribute('content');
      expect(robots).toContain('index');
      expect(robots).toContain('follow');
      expect(robots).not.toContain('noindex');

      expect(await page.locator('main').count()).toBe(1);
      expect(await page.locator('h1').count()).toBe(1);
      const nav = page.getByRole('navigation', { name: 'Main' });
      await expect(
        nav.getByRole('link', { name: 'Companies' }),
      ).toHaveAttribute('aria-current', 'page');

      await expect(
        page.getByRole('heading', { name: /Unreachable\s*2/ }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: /Checking\s*1/ }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: /Checked in the last 8 hours\s*17/ }),
      ).toBeVisible();
      await expect(pageCompanyRow(page, 'Parcelo')).toBeVisible();
      await expect(
        pageCompanyRow(page, 'Parcelo').locator('[data-coverage-col="open"]'),
      ).toHaveText('–');
      await expect(
        pageCompanyRow(page, 'Lumen Health').locator('[data-coverage-col="open"]'),
      ).toHaveText('3');

      const search = page.getByRole('searchbox', { name: 'Search companies' });
      const live = page.locator('[data-companies-live]');
      await expect(live).toHaveAttribute('role', 'status');
      await expect(live).toHaveAttribute('aria-live', 'polite');
      await search.fill('LUMEN');
      await expect(
        pageCompanyRow(page, 'Lumen Health').locator('button[data-row-button]'),
      ).toBeVisible();
      await expect(pageCompanyButton(page, 'Fjordpay')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: /Companies\s*1/ })).toBeVisible();
      await expect(live).toHaveText('1 company', { timeout: 3_000 });
      await search.fill('no-such-company');
      await expect(live).toHaveText('No company matches “no-such-company”', {
        timeout: 3_000,
      });
      await expect(
        page.getByText(/No company called “no-such-company” yet\./),
      ).toBeVisible();
      await expect(page.getByRole('button', { name: 'Suggest it' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'No companies yet' })).toHaveCount(0);
      await search.fill('');
      await expect(page.getByRole('heading', { name: /Companies\s*20/ })).toBeVisible();
      await expect(live).toHaveText('20 companies', { timeout: 3_000 });

      const storage = await page.evaluate(() => ({
        local: window.localStorage.length,
        session: window.sessionStorage.length,
        cookie: document.cookie,
      }));
      expect(storage).toEqual({ local: 0, session: 0, cookie: '' });
      expect((await context.cookies()).length).toBe(0);
      expect(await pageOverflowOf(page)).toBeLessThanOrEqual(0);
      console.log(
        `[companies] page @${viewport.width}: groups=Unreachable 2/Checking 1/Checked 17 companies=20 search live="1 company" no-match live="No company matches “no-such-company”" canonical=https://ancora.so/companies robots="${robots}" storage=${JSON.stringify(storage)} overflow=0`,
      );
    });
  }

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1000, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    test(`panel via click, keyboard and ?company= deep link, Back closes and focus returns at ${viewport.width}`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      await page.goto('/companies');
      await waitCompaniesPage(page);
      const lumenButton = pageCompanyButton(page, 'Lumen Health');
      const panel = page.locator('[data-company-panel]');

      await lumenButton.click();
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
      expect(new URL(page.url()).searchParams.get('company')).toBe('c1');
      const title = panel.getByRole('heading', { level: 2, name: 'Lumen Health' });
      expect(
        await title.evaluate((node) => document.activeElement === node),
      ).toBe(true);
      const roleLinks = panel.locator('[data-company-roles] a');
      const roleCount = await roleLinks.count();
      expect(roleCount).toBeGreaterThan(0);
      expect(roleCount).toBeLessThanOrEqual(5);
      for (const link of await roleLinks.all()) {
        await expect(link).toHaveAttribute('href', /^\/jobs\//);
      }
      const externalLinks = panel.locator('[data-company-links] a');
      expect(await externalLinks.count()).toBe(2);
      for (const link of await externalLinks.all()) {
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(link).toHaveAttribute('target', '_blank');
      }
      await expect(panel.locator('[data-wikidata-credit]')).toContainText(
        'from Wikidata (CC0)',
      );

      await panel.getByRole('button', { name: 'Close' }).click();
      await expect(panel).toHaveCount(0);
      await expect
        .poll(() => new URL(page.url()).searchParams.has('company'))
        .toBe(false);
      await expect
        .poll(() => lumenButton.evaluate((node) => document.activeElement === node))
        .toBe(true);

      await lumenButton.focus();
      await page.keyboard.press('Enter');
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect
        .poll(() => new URL(page.url()).searchParams.has('company'))
        .toBe(false);
      await expect
        .poll(() => lumenButton.evaluate((node) => document.activeElement === node))
        .toBe(true);

      // Back closes the pushed ?company= history entry and returns focus.
      await lumenButton.click();
      await expect(panel).toBeVisible();
      await page.goBack();
      await expect(panel).toHaveCount(0);
      await expect
        .poll(() => new URL(page.url()).searchParams.has('company'))
        .toBe(false);
      await expect
        .poll(() => lumenButton.evaluate((node) => document.activeElement === node))
        .toBe(true);

      // Shareable deep link opens the panel directly.
      await page.goto('/companies?company=c1');
      await expect(panel).toBeVisible();
      await expect(
        panel.getByRole('heading', { level: 2, name: 'Lumen Health' }),
      ).toBeVisible();
      expect(new URL(page.url()).searchParams.get('company')).toBe('c1');

      // Unknown ?company= is ignored: the list is shown, no error.
      await page.goto('/companies?company=not-a-company');
      await waitCompaniesPage(page);
      await expect(panel).toHaveCount(0);
      await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
      await expect(page.getByRole('searchbox', { name: 'Search companies' })).toBeVisible();
      console.log(
        `[companies] panel @${viewport.width}: click/keyboard/deep-link/open, Back+Close+Esc focus back on row, roleLinks=${roleCount}, externalLinks=2 rel="noopener noreferrer", unknown ?company ignored`,
      );
    });
  }

  test('CTA compress without cut text after rotate/resize while compressed', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    const ctaCard = page.locator('[data-companies-cta] [data-alert-card="cta"]');
    const sentence = page.locator('[data-companies-cta] [data-alert-sentence]');
    const sentenceHeight = () =>
      sentence.evaluate((node) => node.getBoundingClientRect().height);
    const sentenceClipped = () =>
      sentence.evaluate((node) => node.scrollHeight - node.clientHeight);
    await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('16px');
    await page.evaluate(() => window.scrollTo(0, 96));
    await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('12px');
    await expect.poll(sentenceHeight).toBeLessThan(1);

    // Rotate/resize while compressed: the sentence must remeasure and show
    // its full wrapped height back at rest, never a clipped slice.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 96));
    await nextFrames(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('16px');
    const restored390 = await sentenceHeight();
    const clipped390 = await sentenceClipped();
    expect(restored390).toBeGreaterThan(30);
    expect(clipped390).toBeLessThanOrEqual(1);
    await expect(sentence).toContainText(
      'Tell us where it posts its jobs. We check it, and if it hires designers, its roles appear here.',
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 96));
    await nextFrames(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('16px');
    const restored1280 = await sentenceHeight();
    const clipped1280 = await sentenceClipped();
    expect(restored1280).toBeGreaterThan(15);
    expect(clipped1280).toBeLessThanOrEqual(1);
    console.log(
      `[companies] CTA rotate: 1280 compressed -> resize 390 while compressed -> rest sentence=${restored390.toFixed(1)}px clipped=${clipped390}px -> back 1280 sentence=${restored1280.toFixed(1)}px clipped=${clipped1280}px`,
    );
  });

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1000, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    test(`sticky bar footprint jump and CTA compression at ${viewport.width}`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await page.setViewportSize(viewport);
      await page.goto('/companies');
      await waitCompaniesPage(page);
      const docTop = (selector: string) =>
        page
          .locator(selector)
          .evaluate(
            (node) => node.getBoundingClientRect().top + window.scrollY,
          );
      const samples: Array<{
        y: number;
        stuck: string | null;
        barHeight: number;
        ctaTop: number;
        listTop: number;
      }> = [];
      for (const y of [0, 15, 21, 25, 40, 96, 200]) {
        await page.evaluate((value) => window.scrollTo(0, value), y);
        await nextFrames(page);
        samples.push({
          y,
          stuck: await page
            .locator('[data-companies-bar]')
            .getAttribute('data-stuck'),
          barHeight: await page
            .locator('[data-companies-bar]')
            .evaluate((node) => node.getBoundingClientRect().height),
          ctaTop: await docTop('[data-companies-cta]'),
          listTop: await docTop('[data-coverage-list]'),
        });
      }
      const ctaTops = samples.map((sample) => sample.ctaTop);
      const listTops = samples.map((sample) => sample.listTop);
      const barHeights = samples.map((sample) => sample.barHeight);
      const ctaJump = Math.max(...ctaTops) - Math.min(...ctaTops);
      const barJump = Math.max(...barHeights) - Math.min(...barHeights);
      const listJump = Math.max(...listTops) - Math.min(...listTops);
      // The bar's footprint (root height, so the CTA top) changes 0 px when it
      // sticks; the list moves up only as the CTA itself compresses (J58).
      expect(ctaJump).toBeLessThanOrEqual(0.5);
      expect(barJump).toBeLessThanOrEqual(0.5);
      const restStuck = samples.find((sample) => sample.y === 0)?.stuck;
      const stuckSample = samples.find((sample) => sample.y === 200);
      expect(restStuck).toBe('false');
      expect(stuckSample?.stuck).toBe('true');

      await page.evaluate(() => window.scrollTo(0, 96));
      await nextFrames(page);
      const ctaCard = page.locator('[data-companies-cta] [data-alert-card="cta"]');
      await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('12px');
      const compactSentenceHeight = await page
        .locator('[data-companies-cta] [data-alert-sentence]')
        .evaluate((node) => node.getBoundingClientRect().height);
      expect(compactSentenceHeight).toBeLessThan(1);
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(async () => (await boxAndStyle(ctaCard)).paddingTop).toBe('16px');
      const restSentenceHeight = await page
        .locator('[data-companies-cta] [data-alert-sentence]')
        .evaluate((node) => node.getBoundingClientRect().height);
      expect(restSentenceHeight).toBeGreaterThan(15);
      console.log(
        `[companies] sticky bar @${viewport.width}: barJump=${barJump.toFixed(2)}px ctaJump=${ctaJump.toFixed(2)}px (listTop moved ${listJump.toFixed(2)}px with the scroll-linked CTA compress) samples=${JSON.stringify(samples)} CTA sentence rest=${restSentenceHeight.toFixed(1)}px compact=${compactSentenceHeight.toFixed(2)}px`,
      );
    });
  }

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1000, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    test(`suggest happy path against the dev sink at ${viewport.width}: done copy, focus, reset and close`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const runId = randomToken();
      await page.setViewportSize(viewport);
      await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
      await page.goto('/companies');
      await waitCompaniesPage(page);
      const ctaAction = page.locator('[data-alert-card="cta"] [data-alert-action]').first();
      await ctaAction.click();
      const form = page.locator('[data-suggest-form]');
      await expect(form).toBeVisible();
      await expect(
        form.getByRole('heading', { level: 2, name: 'Which company is missing?' }),
      ).toBeVisible();
      const disclosure = await form.locator('[data-suggest-note]').innerText();
      expect(disclosure).toBe(
        "We keep the address and your note until we've handled it, and a salted hash of your IP for 7 days to limit abuse. No email, no account.",
      );
      const urlInput = page.getByLabel('Careers page');
      const noteInput = page.getByLabel('Note (optional)');
      await urlInput.fill(`https://company-${runId}.example.com/careers`);
      await noteInput.fill('They hire product designers.');
      const responsePromise = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/suggest-company' &&
          response.request().method() === 'POST',
      );
      const submit = form.getByRole('button', { name: 'Suggest company' });
      await submit.click();
      const response = await responsePromise;
      expect(response.status()).toBe(200);
      expect(await response.json()).toEqual({ status: 'sent' });
      expect(response.headers()['set-cookie']).toBeUndefined();
      await expect(
        form.getByRole('heading', { level: 2, name: 'Thanks' }),
      ).toBeVisible();
      const thanksCopy =
        "Thanks. We keep a salted hash of your IP for 7 days to limit abuse, and your note until we've handled it.";
      await expect(form.locator('[data-suggest-thanks]')).toHaveText(thanksCopy);
      await expect(form.getByText(thanksCopy)).toHaveCount(1);
      expect(
        await form
          .locator('[data-suggest-thanks]')
          .evaluate((node) => document.activeElement === node),
      ).toBe(true);
      expect(await page.locator('body').innerText()).not.toContain(
        'Nothing else about you is stored',
      );

      await form.getByRole('button', { name: 'Suggest another' }).click();
      await expect(page.getByLabel('Careers page')).toHaveValue('');
      expect(
        await page
          .getByLabel('Careers page')
          .evaluate((node) => document.activeElement === node),
      ).toBe(true);
      await page.getByLabel('Careers page').fill(`https://company2-${runId}.example.com/jobs`);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            new URL(res.url()).pathname === '/api/suggest-company' &&
            res.request().method() === 'POST',
        ),
        page.getByRole('button', { name: 'Suggest company' }).click(),
      ]);
      await expect(
        form.getByRole('heading', { level: 2, name: 'Thanks' }),
      ).toBeVisible();
      await form.getByRole('button', { name: 'Done' }).click();
      await expect(form).toHaveCount(0);
      await expect
        .poll(() => ctaAction.evaluate((node) => document.activeElement === node))
        .toBe(true);

      const storage = await page.evaluate(() => ({
        local: window.localStorage.length,
        session: window.sessionStorage.length,
        cookie: document.cookie,
      }));
      expect(storage).toEqual({ local: 0, session: 0, cookie: '' });
      console.log(
        `[companies] suggest happy path @${viewport.width}: POST 200 {"status":"sent"} done copy shown once focused=true reset=empty Done closed and focus returned to CTA storage=${JSON.stringify(storage)}`,
      );
    });
  }

  test('limited after the 6th suggestion (distinct names) shows the limit copy and never Thanks', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const runId = randomToken();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': randomIp() });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    await page.locator('[data-alert-card="cta"] [data-alert-action]').first().click();
    const form = page.locator('[data-suggest-form]');
    await expect(form).toBeVisible();
    for (let index = 0; index < 6; index += 1) {
      if (index > 0) {
        await form.getByRole('button', { name: 'Suggest another' }).click();
      }
      const url = `https://company-${index}-${runId}.example.com/careers`;
      await page.getByLabel('Careers page').fill(url);
      await page.getByLabel('Note (optional)').fill(`Suggestion ${index}`);
      const responsePromise = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/suggest-company' &&
          response.request().method() === 'POST',
      );
      await form.getByRole('button', { name: 'Suggest company' }).click();
      const response = await responsePromise;
      if (index < 5) {
        expect(response.status(), `suggestion ${index}`).toBe(200);
        expect(await response.json()).toEqual({ status: 'sent' });
        await expect(
          form.getByRole('heading', { level: 2, name: 'Thanks' }),
        ).toBeVisible();
      } else {
        expect(response.status()).toBe(429);
        expect(await response.json()).toEqual({ status: 'limited' });
        const limited = form.locator('[data-suggest-rate-limited]');
        await expect(limited).toHaveText(
          "You've reached today's limit of 5 suggestions. Try again tomorrow.",
        );
        expect(
          await limited.evaluate((node) => document.activeElement === node),
        ).toBe(true);
        await expect(form.getByRole('heading', { name: 'Thanks' })).toHaveCount(0);
        expect(await page.locator('body').innerText()).not.toContain('Thanks');
      }
    }
    console.log(
      `[companies] suggest limit: 5 distinct suggestions sent, 6th answered 429 limited; UI copy "You've reached today's limit of 5 suggestions. Try again tomorrow." focused=true thanks=false`,
    );
  });

  test('honeypot answers sent neutrally and stores nothing, consuming no limit slot', async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    const runId = randomToken();
    const ip = randomIp();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': ip });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    await page.locator('[data-alert-card="cta"] [data-alert-action]').first().click();
    const form = page.locator('[data-suggest-form]');
    await expect(form).toBeVisible();
    await page.getByLabel('Careers page').fill(
      `https://honeypot-${runId}.example.com/careers`,
    );
    const honeypot = form.locator('[data-suggest-honeypot]');
    await honeypot.fill('https://spam.example', { force: true });
    let postedBody: unknown = null;
    const responsePromise = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/suggest-company' &&
        response.request().method() === 'POST',
    );
    const requestPromise = page.waitForRequest(
      (req) =>
        new URL(req.url()).pathname === '/api/suggest-company' &&
        req.method() === 'POST',
    );
    await form.getByRole('button', { name: 'Suggest company' }).click();
    const req = await requestPromise;
    postedBody = JSON.parse(req.postData() ?? '{}');
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ status: 'sent' });
    expect((postedBody as { website?: string }).website).toBe('https://spam.example');
    await expect(
      form.getByRole('heading', { level: 2, name: 'Thanks' }),
    ).toBeVisible();

    // If the honeypot had stored anything or consumed a limit slot, the 5
    // distinct real suggestions for this IP would not all be accepted.
    const headers = {
      'content-type': 'application/json',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'x-forwarded-for': ip,
    };
    for (let index = 0; index < 5; index += 1) {
      const res = await request.post('/api/suggest-company', {
        headers,
        data: JSON.stringify({
          name: `Real ${index}`,
          careersUrl: `https://real-${index}-${runId}.example.com/careers`,
        }),
      });
      expect(res.status(), `real suggestion ${index}`).toBe(200);
      expect(await res.json()).toEqual({ status: 'sent' });
    }
    const sixth = await request.post('/api/suggest-company', {
      headers,
      data: JSON.stringify({
        name: 'Sixth real',
        careersUrl: `https://sixth-${runId}.example.com/careers`,
      }),
    });
    expect(sixth.status()).toBe(429);
    expect(await sixth.json()).toEqual({ status: 'limited' });
    console.log(
      `[companies] suggest honeypot: POST body website="https://spam.example" -> 200 {"status":"sent"} UI Thanks neutral; then 5 real suggestions accepted and 6th 429 (honeypot consumed no slot)`,
    );
  });

  test('failed network (route abort) shows the error copy and never Thanks', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    await page.locator('[data-alert-card="cta"] [data-alert-action]').first().click();
    const form = page.locator('[data-suggest-form]');
    await expect(form).toBeVisible();
    await page.getByLabel('Careers page').fill('https://jobs.example.com/careers');
    await page.route('**/api/suggest-company', (route) => route.abort());
    await form.getByRole('button', { name: 'Suggest company' }).click();
    const errorCopy = "We couldn't send that just now. Please try again in a moment.";
    const status = form.locator('[data-suggest-error]');
    await expect(status).toHaveText(errorCopy);
    await expect(status).toHaveAttribute('role', 'alert');
    expect(await status.evaluate((node) => document.activeElement === node)).toBe(
      true,
    );
    await expect(form.getByRole('heading', { name: 'Thanks' })).toHaveCount(0);
    expect(await page.locator('body').innerText()).not.toContain('Thanks');
    expect(await page.locator('body').innerText()).not.toContain(
      'Suggestions are coming soon',
    );
    console.log(
      `[companies] suggest failed network: aborted POST -> "${errorCopy}" role=alert focused=true thanks=false`,
    );
  });

  test('320 px has no horizontal scroll; measures list-card internal overflow', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    const pageOverflow = await pageOverflowOf(page);
    expect(pageOverflow).toBeLessThanOrEqual(0);
    const measured = await page.evaluate(() => {
      const surface = document.querySelector(
        '[data-coverage-list] [data-surface]',
      ) as HTMLElement | null;
      const list = document.querySelector('[data-coverage-list]') as HTMLElement | null;
      const row = document.querySelector(
        '[data-coverage-list] [data-row]',
      ) as HTMLElement | null;
      const rect = (node: HTMLElement | null) =>
        node ? node.getBoundingClientRect().width : 0;
      return {
        cardClientWidth: surface?.clientWidth ?? null,
        cardScrollWidth: surface?.scrollWidth ?? null,
        listClientWidth: list?.clientWidth ?? null,
        listScrollWidth: list?.scrollWidth ?? null,
        rowWidth: rect(row),
        browserScrollWidth: document.documentElement.scrollWidth,
        browserClientWidth: document.documentElement.clientWidth,
      };
    });
    // AC-K5: below 360 the list area may scroll inside its card; the page itself
    // must never scroll sideways. The card widths are asserted, not just logged.
    expect(measured.listClientWidth).toBe(288);
    expect(measured.cardClientWidth).toBe(288);
    expect(measured.rowWidth).toBe(288);
    expect(measured.cardScrollWidth).toBeGreaterThanOrEqual(
      measured.cardClientWidth as number,
    );
    console.log(
      `[companies] 320 px: pageOverflow=${pageOverflow} measured=${JSON.stringify(measured)} listWidth/cardWidth/rowWidth=288 asserted`,
    );
  });

  test('list hides below the shared 900 px breakpoint while a panel is open: 899 hidden, 900 and 901 visible', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const width of [899, 900, 901] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/companies?company=c1');
      await expect(page.locator('[data-company-panel]')).toBeVisible();
      const main = page.locator('[data-page]');
      if (width < 900) {
        await expect(main).toBeHidden();
      } else {
        await expect(main).toBeVisible();
      }
    }
    console.log(
      '[companies] breakpoint: 899 panel=list hidden; 900 panel=list visible; 901 panel=list visible',
    );
  });

  test('Close after an open pushed the entry returns to the list entry, so the first Back leaves for the previous page', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/about');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Companies' })
      .click();
    await waitCompaniesPage(page);
    await pageCompanyButton(page, 'Lumen Health').click();
    const panel = page.locator('[data-company-panel]');
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expect
      .poll(() => new URL(page.url()).searchParams.has('company'))
      .toBe(false);
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/about');
    console.log(
      '[companies] back after Close: /about -> /companies -> panel -> Close -> Back lands on /about',
    );
  });

  test('W11-1 two-panel Close and Esc: open A, open B, Close -> list no panel; open A, open B, Esc -> list', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/companies');
    await waitCompaniesPage(page);
    const panel = page.locator('[data-company-panel]');
    const lumen = pageCompanyButton(page, 'Lumen Health');
    const fjordpay = pageCompanyButton(page, 'Fjordpay');

    await lumen.click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
    expect(new URL(page.url()).searchParams.get('company')).toBe('c1');
    await fjordpay.click();
    await expect(panel).toHaveAttribute('aria-label', 'Fjordpay');
    expect(new URL(page.url()).searchParams.get('company')).toBe('c2');
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expectListUrl(page);
    await expect(page.getByRole('searchbox', { name: 'Search companies' })).toBeVisible();

    await lumen.click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
    await fjordpay.click();
    await expect(panel).toHaveAttribute('aria-label', 'Fjordpay');
    expect(new URL(page.url()).searchParams.get('company')).toBe('c2');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expectListUrl(page);
    await expect(page.getByRole('searchbox', { name: 'Search companies' })).toBeVisible();
    console.log(
      '[companies] W11-1 two-panel: open c1 -> open c2 -> Close => /companies list no panel; open c1 -> open c2 -> Esc => /companies list no panel',
    );
  });

  test('W11-1 deep link ?company=c1 then Close stays on the site and shows the list (never leaves the origin)', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/companies?company=c1');
    const panel = page.locator('[data-company-panel]');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
    const origin = await page.evaluate(() => window.location.origin);
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expect
      .poll(() => {
        const url = new URL(page.url());
        return `${url.origin}${url.pathname}${url.search}`;
      })
      .toBe(`${origin}/companies`);
    expect(await page.evaluate(() => window.location.origin)).toBe(origin);
    await waitCompaniesPage(page);
    await expect(pageCompanyButton(page, 'Lumen Health')).toBeVisible();
    console.log(
      `[companies] W11-1 deep link: /companies?company=c1 -> Close => ${origin}/companies list visible, panel=0, same origin`,
    );
  });

  test('W11-1 open/Back/Forward/Close: one history entry per panel session and Back after Close reaches the previous page', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/about');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Companies' })
      .click();
    await waitCompaniesPage(page);
    expect(new URL(page.url()).pathname).toBe('/companies');
    const panel = page.locator('[data-company-panel]');
    const lumen = pageCompanyButton(page, 'Lumen Health');

    await lumen.click();
    await expect(panel).toBeVisible();
    expect(new URL(page.url()).searchParams.get('company')).toBe('c1');

    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expectListUrl(page);

    await page.goForward();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-label', 'Lumen Health');
    expect(new URL(page.url()).searchParams.get('company')).toBe('c1');

    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
    await expectListUrl(page);

    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/about');
    console.log(
      '[companies] W11-1 open/Back/Forward/Close: /about -> /companies -> open c1 -> Back list -> Forward c1 -> Close list -> Back /about',
    );
  });

  test('W11-1 open A, Suggest, Back: Suggest closes the panel through Close so Back lands on the previous page', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/about');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Companies' })
      .click();
    await waitCompaniesPage(page);
    const panel = page.locator('[data-company-panel]');
    const form = page.locator('[data-suggest-form]');
    await pageCompanyButton(page, 'Lumen Health').click();
    await expect(panel).toBeVisible();
    expect(new URL(page.url()).searchParams.get('company')).toBe('c1');
    await page
      .locator('[data-alert-card="cta"] [data-alert-action]')
      .first()
      .click();
    await expect(form).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expectListUrl(page);
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/about');
    console.log(
      '[companies] W11-1 open A, Suggest, Back: /about -> /companies -> open c1 -> Suggest (panel closed, URL /companies) -> Back /about',
    );
  });

  test('axe: 0 serious/critical on the Companies page at 1280, 1000 and 390, light and dark', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const states = ['list', 'panel', 'suggest'] as const;
    for (const width of [1280, 1000, 390] as const) {
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 900,
        });
        await page.emulateMedia({ colorScheme });
        for (const state of states) {
          await page.goto('/companies');
          await waitCompaniesPage(page);
          if (state === 'panel') {
            await pageCompanyButton(page, 'Lumen Health').click();
            await expect(page.locator('[data-company-panel]')).toBeVisible();
          } else if (state === 'suggest') {
            await page
              .locator('[data-alert-card="cta"] [data-alert-action]')
              .first()
              .click();
            await expect(page.locator('[data-suggest-form]')).toBeVisible();
          }
          const results = await new AxeBuilder({ page }).analyze();
          const serious = results.violations.filter(
            (violation) =>
              violation.impact === 'serious' || violation.impact === 'critical',
          );
          expect(
            serious.map((violation) => `${violation.id}: ${violation.help}`),
            `companies ${state} @${width} ${colorScheme} axe serious/critical`,
          ).toEqual([]);
          if (results.violations.length > 0) {
            console.log(
              `[axe] companies ${state} @${width} ${colorScheme}: ${results.violations
                .map((violation) => `${violation.id}(${violation.impact})`)
                .join(', ')}`,
            );
          }
        }
      }
    }
    console.log(
      '[axe] companies page list/panel/suggest @1280/@1000/@390 light/dark: 0 serious/critical',
    );
  });
});
