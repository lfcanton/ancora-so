import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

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
        .getByRole('heading', { level: 2, name: 'Thanks' })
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
