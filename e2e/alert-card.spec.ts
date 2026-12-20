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
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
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
    };
  });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`geometry per §1 at ${viewport.width}: radius 12, hairline adds no pixel, inset-card 16, SM 28 button`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-alertcard--fresh');
    const card = page.locator('[data-alert-card="roles"]');
    await expect(card).toBeVisible();
    const cardStyle = await boxAndStyle(card);
    expect(cardStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(cardStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(cardStyle.boxShadow).not.toBe('none');
    expect(cardStyle.boxShadow).toContain('1px');
    expect(cardStyle.boxShadow).toContain('rgb(227, 230, 234)');
    expect(cardStyle.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(cardStyle.paddingTop).toBe('16px');
    expect(cardStyle.paddingRight).toBe('16px');
    expect(cardStyle.paddingBottom).toBe('16px');
    expect(cardStyle.paddingLeft).toBe('16px');

    const title = card.locator('[data-alert-title]');
    const titleStyle = await boxAndStyle(title);
    expect(titleStyle.fontSize).toBe('14px');
    expect(titleStyle.lineHeight).toBe('20px');
    expect(titleStyle.fontWeight).toBe('500');
    expect(titleStyle.color).toBe('rgb(35, 38, 43)');
    await expect(title).toHaveText('Get new roles like these by email');

    const sentence = card.locator('[data-alert-sentence]');
    const sentenceStyle = await boxAndStyle(sentence);
    expect(sentenceStyle.fontSize).toBe('13px');
    expect(sentenceStyle.lineHeight).toBe('20px');
    expect(sentenceStyle.color).toBe('rgb(86, 92, 102)');

    const icon = card.locator('[data-alert-icon]').first();
    expect(await icon.getAttribute('aria-hidden')).toBe('true');
    const iconBox = await icon.locator('svg').boundingBox();
    expect(iconBox).not.toBeNull();
    expect(Math.round(iconBox!.width)).toBe(16);
    expect(Math.round(iconBox!.height)).toBe(16);
    expect(
      await icon.locator('svg').evaluate((node) => getComputedStyle(node).color),
    ).toBe('rgb(35, 38, 43)');

    const button = page.getByRole('button', { name: 'Email me these roles' });
    const buttonStyle = await boxAndStyle(button);
    expect(buttonStyle.rect.height).toBe(28);
    expect(buttonStyle.borderRadius[0]).toBe('9999px');
    expect(buttonStyle.backgroundColor).toBe('rgb(43, 47, 54)');
    expect(buttonStyle.color).toBe('rgb(255, 255, 255)');
    expect(Math.round(buttonStyle.rect.width)).toBeLessThanOrEqual(
      Math.round(cardStyle.rect.width - 32),
    );
    expect(cardStyle.rect.x + cardStyle.rect.width).toBeLessThanOrEqual(
      viewport.width + 1,
    );

    const hitArea = await effectiveHitArea(button);
    if (viewport.width === 390) {
      expect(Math.round(buttonStyle.rect.width)).toBe(
        Math.round(cardStyle.rect.width - 32),
      );
      expect(hitArea.content).not.toBe('none');
      expect(hitArea.height).toBeGreaterThanOrEqual(44);
      expect(hitArea.width).toBeGreaterThanOrEqual(44);
    }

    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageOverflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] AlertCard @${viewport.width}: card=${cardStyle.rect.width.toFixed(1)}x${cardStyle.rect.height.toFixed(1)} radius=${cardStyle.borderRadius[0]} border=${cardStyle.borderWidths[0]} shadow=${cardStyle.boxShadow} padding=${cardStyle.paddingTop} title=${titleStyle.fontSize}/${titleStyle.lineHeight} sentence=${sentenceStyle.fontSize}/${sentenceStyle.lineHeight} icon=${iconBox!.width}x${iconBox!.height} button=${buttonStyle.rect.width.toFixed(1)}x${buttonStyle.rect.height} hit=${hitArea.width.toFixed(1)}x${hitArea.height.toFixed(1)} bg=${buttonStyle.backgroundColor}`,
    );
  });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`long search phrase wraps with no horizontal overflow at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-alertcard--long-phrase');
    const card = page.locator('[data-alert-card="roles"]');
    await expect(card).toBeVisible();
    const sentence = card.locator('[data-alert-sentence]');
    await expect(sentence).toContainText('matching “design systems and accessibility');
    const cardStyle = await boxAndStyle(card);
    const sentenceStyle = await boxAndStyle(sentence);
    const lineHeight = parseFloat(sentenceStyle.lineHeight);
    expect(sentenceStyle.scrollWidth).toBeLessThanOrEqual(
      sentenceStyle.clientWidth + 1,
    );
    expect(sentenceStyle.rect.height).toBeGreaterThan(lineHeight * 2);
    expect(cardStyle.scrollWidth).toBeLessThanOrEqual(cardStyle.clientWidth + 1);
    expect(cardStyle.rect.x).toBeGreaterThanOrEqual(-1);
    expect(cardStyle.rect.right).toBeLessThanOrEqual(viewport.width + 1);
    const button = page.getByRole('button', { name: 'Email me these roles' });
    const buttonBox = await button.boundingBox();
    const sentenceBox = await sentence.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(sentenceBox).not.toBeNull();
    expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(
      cardStyle.rect.right - 15,
    );
    expect(cardStyle.rect.right - (sentenceBox!.x + sentenceBox!.width)).toBeGreaterThanOrEqual(15);
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageOverflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] AlertCard long phrase @${viewport.width}: card=${cardStyle.rect.width.toFixed(1)}x${cardStyle.rect.height.toFixed(1)} sentence=${sentenceStyle.rect.width.toFixed(1)}x${sentenceStyle.rect.height.toFixed(1)} lines=${Math.round(sentenceStyle.rect.height / lineHeight)} overflow=${pageOverflow}`,
    );
  });
}

test('thanks state takes focus and is keyed to that exact search', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-alertcard--fresh');
  const button = page.getByRole('button', { name: 'Email me these roles' });
  await button.click();
  const status = page.locator('[data-alert-thanks]');
  await expect(status).toHaveText(
    'Alerts are coming soon. We haven\'t saved anything.',
  );
  await expect(status).not.toContainText('counted your interest');
  await expect(page.getByRole('button', { name: 'Email me these roles' })).toHaveCount(0);
  const focused = await status.evaluate((node) => document.activeElement === node);
  expect(focused).toBe(true);

  await openStory(page, 'product-alertcard--done');
  const doneStatus = page.locator('[data-alert-thanks]');
  await expect(doneStatus).toContainText('Alerts are coming soon. We haven\'t saved anything.');
  expect(
    await doneStatus.evaluate((node) => document.activeElement === node),
  ).toBe(false);

  await openStory(page, 'product-alertcard--done-then-search-changed');
  const card = page.locator('[data-alert-card="roles"]');
  await expect(card).toHaveAttribute('data-alert-state', 'fresh');
  await expect(page.getByRole('button', { name: 'Email me these roles' })).toBeVisible();
  await expect(page.getByText('Alerts are coming soon. We haven\'t saved anything.')).toHaveCount(0);

  const backButton = page.getByRole('button', { name: 'Back to noted search' });
  await backButton.click();
  await expect(card).toHaveAttribute('data-alert-state', 'done');
  await expect(page.getByText('Alerts are coming soon. We haven\'t saved anything.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email me these roles' })).toHaveCount(0);
  const changeButton = page.getByRole('button', { name: 'Change search' });
  expect(
    await changeButton.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  expect(
    await page.evaluate(() => {
      const node = document.querySelector('[data-alert-thanks]');
      return Boolean(node && document.activeElement === node);
    }),
  ).toBe(false);

  await changeButton.click();
  await expect(card).toHaveAttribute('data-alert-state', 'fresh');
  await expect(page.getByRole('button', { name: 'Email me these roles' })).toBeVisible();
  await expect(page.getByText('Alerts are coming soon. We haven\'t saved anything.')).toHaveCount(0);

  await page.getByRole('button', { name: 'Email me these roles' }).click();
  const thanks = page.locator('[data-alert-thanks]');
  await expect(thanks).toHaveText(
    'Alerts are coming soon. We haven\'t saved anything.',
  );
  expect(
    await thanks.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(page.locator('[data-alert-calls]')).toHaveText('1');
  console.log(
    '[geometry] AlertCard thanks: pressed focus=true; external return focus stays on toggle; mount done focus=false; new search noted=thanks',
  );
});

test('error says nothing new and keeps the retry available; sending ignores presses', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-alertcard--error');
  const errorCard = page.locator('[data-alert-card="roles"]');
  await expect(errorCard).toHaveAttribute('data-alert-status', 'error');
  await expect(errorCard).not.toContainText(/error|failed|try again/i);
  const retry = page.getByRole('button', { name: 'Email me these roles' });
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.locator('[data-alert-calls]')).toHaveText('1');
  await expect(errorCard).toHaveAttribute('data-alert-state', 'fresh');
  await expect(page.getByText('Alerts are coming soon. We haven\'t saved anything.')).toHaveCount(0);

  await openStory(page, 'product-alertcard--sending');
  const sending = page.getByRole('button', { name: 'Email me these roles' });
  await expect(sending).toHaveAttribute('aria-busy', 'true');
  await expect(sending).toHaveAttribute('aria-disabled', 'true');
  await sending.dispatchEvent('click');
  await expect(page.locator('[data-alert-calls]')).toHaveText('0');
  console.log(
    '[geometry] AlertCard states: error retry calls=1 and stays fresh; sending aria-busy=true calls=0',
  );
});

test('primary step-down and cta variant use the same hairline card', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-alertcard--fresh');
  const primary = await boxAndStyle(
    page.getByRole('button', { name: 'Email me these roles' }),
  );
  expect(primary.backgroundColor).toBe('rgb(43, 47, 54)');

  await openStory(page, 'product-alertcard--secondary');
  const secondaryButton = page.getByRole('button', {
    name: 'Email me these roles',
  });
  const secondary = await boxAndStyle(secondaryButton);
  expect(await secondaryButton.getAttribute('data-alert-action')).toBe('secondary');
  expect(secondary.backgroundColor).not.toBe(primary.backgroundColor);
  expect(secondary.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(secondary.rect.height).toBe(28);
  console.log(
    `[geometry] AlertCard primary=${primary.backgroundColor} secondary=${secondary.backgroundColor} both height=${secondary.rect.height}`,
  );

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-alertcard--cta');
    const card = page.locator('[data-alert-card="cta"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Missing a company?');
    await expect(card).toContainText(
      'Tell us where it posts its jobs. We check it, and if it hires designers, its roles appear here.',
    );
    const cardStyle = await boxAndStyle(card);
    expect(cardStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(cardStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(cardStyle.boxShadow).toContain('1px');
    expect(cardStyle.paddingTop).toBe('16px');
    expect(cardStyle.paddingLeft).toBe('16px');
    const action = page.getByRole('button', { name: 'Suggest a company' });
    const actionStyle = await boxAndStyle(action);
    expect(actionStyle.rect.height).toBe(28);
    expect(actionStyle.backgroundColor).toBe('rgb(43, 47, 54)');
    expect(await card.locator('svg').count()).toBe(2);
    await action.click();
    await expect(page.locator('[data-alert-calls]')).toHaveText('1');
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageOverflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] AlertCard cta @${viewport.width}: card=${cardStyle.rect.width.toFixed(1)}x${cardStyle.rect.height.toFixed(1)} action=${actionStyle.rect.width.toFixed(1)}x${actionStyle.rect.height} bg=${actionStyle.backgroundColor}`,
    );
  }
});

test('hidden renders no card; dark uses the dark surface and hairline', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-alertcard--hidden');
  await expect(page.locator('[data-alert-card]')).toHaveCount(0);
  await expect(page.locator('[data-alert-thanks]')).toHaveCount(0);

  await openStory(page, 'product-alertcard--default-region-only');
  await expect(page.locator('[data-alert-card]')).toHaveCount(0);
  await expect(page.locator('[data-alert-thanks]')).toHaveCount(0);

  await openStory(page, 'product-alertcard--dark');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('dark');
  const card = page.locator('[data-alert-card="roles"]');
  const darkCard = await boxAndStyle(card);
  expect(darkCard.backgroundColor).toBe('rgb(29, 31, 35)');
  expect(darkCard.boxShadow).toContain('rgb(44, 46, 52)');
  const title = await boxAndStyle(card.locator('[data-alert-title]'));
  expect(title.color).toBe('rgb(230, 231, 233)');
  const sentence = await boxAndStyle(card.locator('[data-alert-sentence]'));
  expect(sentence.color).toBe('rgb(168, 173, 181)');
  const button = await boxAndStyle(
    page.getByRole('button', { name: 'Email me these roles' }),
  );
  expect(button.backgroundColor).toBe('rgb(230, 231, 233)');
  expect(button.color).toBe('rgb(23, 24, 27)');
  console.log(
    `[geometry] AlertCard hidden=0 cards; dark card bg=${darkCard.backgroundColor} ring=${darkCard.boxShadow} title=${title.color} button=${button.backgroundColor}/${button.color}`,
  );
});

test('axe reports 0 serious/critical across AlertCard stories at 1280 and 390', async ({
  page,
}) => {
  const stories = [
    'product-alertcard--fresh',
    'product-alertcard--long-phrase',
    'product-alertcard--done',
    'product-alertcard--done-then-search-changed',
    'product-alertcard--error',
    'product-alertcard--sending',
    'product-alertcard--secondary',
    'product-alertcard--cta',
    'product-alertcard--hidden',
    'product-alertcard--default-region-only',
    'product-alertcard--dark',
    'product-alertcard--width-390',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of stories) {
      await openStory(page, id);
      if (id === 'product-alertcard--dark') {
        await expect
          .poll(() =>
            page.evaluate(() => document.documentElement.getAttribute('data-theme')),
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
  console.log(`[axe] AlertCard stories @1280 and @390: 0 serious/critical`);
});
