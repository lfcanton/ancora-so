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
      marginTop: style.marginTop,
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      color: style.color,
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      fontWeight: style.fontWeight,
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      overflow: style.overflow,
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

async function pageOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`geometry per §1 at ${viewport.width}: 28/24 controls, radius 12/24, hairline shadows, role gaps`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-factsbody--open-full');
    const body = page.locator('[data-facts-body]');
    await expect(body).toBeVisible();
    const bodyBox = await boxAndStyle(body);

    const title = page.locator('[data-facts-title]');
    const titleStyle = await boxAndStyle(title);
    expect(titleStyle.fontSize).toBe('24px');
    expect(titleStyle.lineHeight).toBe('32px');
    expect(titleStyle.fontWeight).toBe('500');
    expect(titleStyle.color).toBe('rgb(35, 38, 43)');

    const logo = page.locator('[data-fhead] [data-mark-size="44"]');
    const logoStyle = await boxAndStyle(logo);
    expect(Math.round(logoStyle.rect.width)).toBe(44);
    expect(Math.round(logoStyle.rect.height)).toBe(44);

    const fsub = page.locator('[data-fsub]');
    const fsubStyle = await boxAndStyle(fsub);
    expect(fsubStyle.fontSize).toBe('14px');
    expect(fsubStyle.lineHeight).toBe('20px');
    expect(fsubStyle.color).toBe('rgb(86, 92, 102)');
    expect(fsubStyle.marginTop).toBe('8px');

    const receipt = page.locator('[data-receipt="open"]');
    const receiptStyle = await boxAndStyle(receipt);
    expect(receiptStyle.marginTop).toBe('8px');
    const receiptDot = receipt.locator('[data-mark-dot]');
    const dotStyle = await boxAndStyle(receiptDot);
    expect(Math.round(dotStyle.rect.width)).toBe(6);
    expect(Math.round(dotStyle.rect.height)).toBe(6);
    expect(dotStyle.backgroundColor).toBe('rgb(31, 122, 74)');
    await expect(receipt).toContainText('Open ·');
    await expect(receipt).toContainText('checked 2 h ago');
    await expect(receipt).toContainText('at Greenhouse');
    // J205 O2: the freshness bar sits on its own line under the receipt text
    // and starts at the same left edge as that text (after the status dot).
    const receiptText = receipt.getByText('Open ·', { exact: true });
    const receiptTextBox = (await receiptText.boundingBox())!;
    const receiptBar = receipt.locator('[data-fuse-bar]');
    const receiptBarBox = (await receiptBar.boundingBox())!;
    expect(Math.abs(receiptBarBox.x - receiptTextBox.x)).toBeLessThan(1);
    expect(receiptBarBox.y).toBeGreaterThanOrEqual(
      receiptTextBox.y + receiptTextBox.height + 4,
    );
    expect(Math.round(receiptBarBox.height)).toBe(3);
    expect(receiptBarBox.width).toBeGreaterThan(20);

    const primary = page.getByRole('link', { name: 'Open posting' });
    const primaryStyle = await boxAndStyle(primary);
    expect(primaryStyle.rect.height).toBe(28);
    expect(primaryStyle.borderRadius).toEqual([
      '9999px',
      '9999px',
      '9999px',
      '9999px',
    ]);
    expect(primaryStyle.backgroundColor).toBe('rgb(43, 47, 54)');
    expect(primaryStyle.color).toBe('rgb(255, 255, 255)');
    expect(primaryStyle.paddingLeft).toBe('12px');
    expect(primaryStyle.paddingRight).toBe('12px');
    const actsRowStyle = await boxAndStyle(page.locator('[data-acts-row]'));
    expect(actsRowStyle.marginTop).toBe('16px');
    const hitArea = await effectiveHitArea(primary);
    if (viewport.width === 390) {
      expect(hitArea.content).not.toBe('none');
      expect(hitArea.height).toBeGreaterThanOrEqual(44);
      expect(Math.round(primaryStyle.rect.width)).toBe(
        Math.round(bodyBox.rect.width),
      );
    }

    const reportLine = page.locator('[data-report-line]');
    const reportStyle = await boxAndStyle(reportLine);
    expect(reportStyle.marginTop).toBe('8px');
    expect(reportStyle.fontSize).toBe('13px');
    expect(reportStyle.lineHeight).toBe('20px');
    expect(reportStyle.color).toBe('rgb(86, 92, 102)');
    const trigger = page.getByRole('button', { name: 'Report as closed' });
    const triggerStyle = await boxAndStyle(trigger);
    expect(triggerStyle.fontSize).toBe('13px');
    expect(triggerStyle.lineHeight).toBe('20px');
    expect(triggerStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(triggerStyle.backgroundColor).toBe('rgba(0, 0, 0, 0)');

    const factLists = page.locator('[data-fact-list]');
    expect(await factLists.count()).toBeGreaterThanOrEqual(3);
    const firstList = factLists.first();
    const listStyle = await boxAndStyle(firstList);
    expect(listStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
    expect(listStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(listStyle.boxShadow).toContain('1px');
    expect(listStyle.boxShadow).toContain('rgb(227, 230, 234)');
    expect(listStyle.backgroundColor).toBe('rgb(255, 255, 255)');

    const labels = firstList.locator('[data-fact-label]');
    const values = firstList.locator('[data-fact-value]');
    const firstLabel = await boxAndStyle(labels.first());
    expect(firstLabel.paddingTop).toBe('8px');
    expect(firstLabel.paddingBottom).toBe('8px');
    expect(firstLabel.paddingLeft).toBe('16px');
    expect(firstLabel.paddingRight).toBe('16px');
    expect(firstLabel.fontSize).toBe('13px');
    expect(firstLabel.lineHeight).toBe('20px');
    expect(firstLabel.color).toBe('rgb(86, 92, 102)');
    expect(firstLabel.boxShadow).toBe('none');
    expect(firstLabel.rect.height).toBe(36);
    const firstValue = await boxAndStyle(values.first());
    expect(firstValue.color).toBe('rgb(35, 38, 43)');
    expect(firstValue.rect.height).toBe(36);
    const secondLabel = await boxAndStyle(labels.nth(1));
    expect(secondLabel.boxShadow).toContain('rgb(235, 237, 240)');
    expect(secondLabel.boxShadow).toContain('inset');
    expect(secondLabel.rect.height).toBe(36);
    // A hairline drawn as a shadow never adds a pixel to either cell.
    expect(secondLabel.rect.height).toBe(firstLabel.rect.height);
    const listMargin = await boxAndStyle(firstList);
    expect(listMargin.marginTop).toBe('8px');

    const tags = page.locator('[data-focus-tags] [data-chip="tag"]');
    expect(await tags.count()).toBe(3);
    const tagStyle = await boxAndStyle(tags.first());
    expect(tagStyle.rect.height).toBe(24);
    expect(tagStyle.borderRadius[0]).toBe('9999px');
    expect(tagStyle.fontSize).toBe('12px');
    expect(tagStyle.lineHeight).toBe('16px');

    const summary = page.locator('[data-summary]');
    const summaryStyle = await boxAndStyle(summary);
    expect(summaryStyle.fontSize).toBe('15px');
    expect(summaryStyle.lineHeight).toBe('22px');
    expect(summaryStyle.color).toBe('rgb(35, 38, 43)');
    expect(summaryStyle.marginTop).toBe('16px');

    const firstSectionHeading = page.locator('[data-fsec]').first();
    const sectionHeadingStyle = await boxAndStyle(firstSectionHeading);
    expect(sectionHeadingStyle.marginTop).toBe('24px');
    expect(sectionHeadingStyle.fontSize).toBe('13px');
    expect(sectionHeadingStyle.lineHeight).toBe('20px');
    expect(sectionHeadingStyle.fontWeight).toBe('500');
    expect(sectionHeadingStyle.color).toBe('rgb(86, 92, 102)');

    const gapFheadToFsub = Math.round(
      (await fsub.boundingBox())!.y -
        ((await page.locator('[data-fhead]').boundingBox())!.y +
          (await page.locator('[data-fhead]').boundingBox())!.height),
    );
    expect(gapFheadToFsub).toBe(8);

    const overflow = await pageOverflow(page);
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] FactsBody @${viewport.width}: title=${titleStyle.fontSize}/${titleStyle.lineHeight} logo=${logoStyle.rect.width} factList=${listStyle.rect.width.toFixed(1)}x${listStyle.rect.height.toFixed(1)} radius=${listStyle.borderRadius[0]} ring=${listStyle.boxShadow} cell=${firstLabel.rect.height} padding=${firstLabel.paddingTop}/${firstLabel.paddingLeft} tag=${tagStyle.rect.width.toFixed(1)}x${tagStyle.rect.height} primary=${primaryStyle.rect.width.toFixed(1)}x${primaryStyle.rect.height} hit=${hitArea.width.toFixed(1)}x${hitArea.height.toFixed(1)} gapPaths=16/8/24/8 overflow=${overflow}`,
    );
  });
}

test('multi-location: matched location primary first in DOM and visually; outward links rel noopener noreferrer', async ({
  page,
}) => {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ] as const) {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-factsbody--multi-location-matched-first');
    const primary = page.getByRole('link', { name: 'Open posting · Berlin' });
    await expect(primary).toBeVisible();
    await expect(primary).toHaveAttribute('href', '/out/p4?loc=1');

    const order = await page.evaluate(() => {
      const nodes = Array.from(
        document.querySelectorAll(
          '[data-actions-row] a, [data-actions-row] button',
        ),
      );
      return nodes.map((node) => node.textContent?.trim() ?? '');
    });
    expect(order[0]).toBe('Open posting · Berlin');
    expect(order).toContain('Report as closed');

    const also = page.locator('[data-also]');
    await expect(also).toContainText('Also in');
    const alsoLinks = also.locator('a');
    await expect(alsoLinks).toHaveCount(2);
    await expect(alsoLinks.nth(0)).toContainText('London');
    await expect(alsoLinks.nth(0)).toHaveAttribute('href', '/out/p4?loc=0');
    await expect(alsoLinks.nth(1)).toContainText('Amsterdam');
    await expect(alsoLinks.nth(1)).toHaveAttribute('href', '/out/p4?loc=2');
    await expect(primary).toHaveAttribute('rel', 'nofollow noopener');
    await expect(primary).not.toHaveAttribute('target', '_blank');
    for (const link of await alsoLinks.all()) {
      await expect(link).toHaveAttribute('rel', 'nofollow noopener noreferrer');
      await expect(link).toHaveAttribute('target', '_blank');
    }

    const primaryBox = await primary.boundingBox();
    const alsoBox = await also.boundingBox();
    const reportBox = await page.locator('[data-report-line]').boundingBox();
    expect(primaryBox).not.toBeNull();
    expect(alsoBox).not.toBeNull();
    expect(reportBox).not.toBeNull();
    expect(primaryBox!.y).toBeLessThan(alsoBox!.y);
    expect(alsoBox!.y).toBeLessThan(reportBox!.y);

    const links = await page.locator('[data-company-links] a').all();
    expect(links).toHaveLength(2);
    for (const link of links) {
      await expect(link).toHaveAttribute('rel', 'nofollow noopener noreferrer');
      await expect(link).toHaveAttribute('target', '_blank');
    }
    const overflow = await pageOverflow(page);
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] FactsBody multi @${viewport.width}: primary="${order[0]}" href=/out/p4?loc=1 primaryTop=${primaryBox!.y.toFixed(1)} alsoTop=${alsoBox!.y.toFixed(1)} reportTop=${reportBox!.y.toFixed(1)} alsoLinks=2 rel="nofollow noopener noreferrer" overflow=${overflow}`,
    );
  }
});

test('open posting first, report line focus after the press, and static reported states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-factsbody--report-flow');
  const trigger = page.getByRole('button', { name: 'Report as closed' });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const status = page.locator('[data-report-status="sent"]');
  await expect(status).toBeVisible();
  await expect(status).toHaveText("Thanks. We'll recheck this role.");
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('tabindex', '-1');
  expect(
    await status.evaluate((node) => document.activeElement === node),
  ).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Report as closed' }),
  ).toHaveCount(0);

  await openStory(page, 'product-factsbody--report-sent');
  const sent = page.locator('[data-report-status="sent"]');
  await expect(sent).toHaveText("Thanks. We'll recheck this role.");
  expect(
    await sent.evaluate((node) => document.activeElement === node),
  ).toBe(false);

  await openStory(page, 'product-factsbody--report-limited');
  const limited = page.locator('[data-report-status="limited"]');
  await expect(limited).toHaveText(
    "You've reported a lot today. Try again tomorrow.",
  );

  await openStory(page, 'product-factsbody--report-error');
  const error = page.locator('[data-report-status="error"]');
  await expect(error).toHaveText(
    "That didn't go through. We haven't saved anything. Try again.",
  );
  console.log(
    '[geometry] FactsBody report: press focuses status=true; sent static focus=false; limited and error copy present',
  );
});

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`"Not stated" never blank, muted and every fact has a value @${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-factsbody--every-kind-of-not-stated');
    const body = page.locator('[data-facts-body]');
    await expect(body).toBeVisible();

    const values = page.locator('[data-fact-value]');
    expect(await values.count()).toBeGreaterThan(12);
    for (const value of await values.all()) {
      const text = ((await value.textContent()) ?? '').trim();
      expect(text.length).toBeGreaterThan(0);
    }
    const notStated = page.locator('[data-not-stated]');
    expect(await notStated.count()).toBeGreaterThan(12);
    for (const node of await notStated.all()) {
      await expect(node).toHaveText('Not stated');
    }
    const firstMissing = values.filter({ has: page.locator('[data-not-stated]') }).first();
    const missingStyle = await boxAndStyle(firstMissing);
    expect(missingStyle.color).toBe('rgb(100, 106, 116)');
    await expect(page.locator('[data-key-skills]')).toContainText('Key skills');
    await expect(page.locator('[data-key-skills]')).toContainText('Not stated');
    await expect(page.locator('[data-basics]')).toContainText('Remote from');
    await expect(page.locator('[data-basics]')).toContainText('First seen');
    const labels = await page.locator('dt').allTextContents();
    expect(labels).not.toContain('Apply by');
    expect(labels).toContain('Working hours');
    await expect(page.locator('[data-about-company]')).toContainText(
      'No other open design roles here right now.',
    );
    const overflow = await pageOverflow(page);
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] FactsBody not-stated @${viewport.width}: values=${await values.count()} notStated=${await notStated.count()} muted=${missingStyle.color} overflow=${overflow}`,
    );
  });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`closed state: receipt, reason, one way back on page only, similar rows, no Apply @${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-factsbody--closed-page');
    const receipt = page.locator('[data-receipt="closed"]');
    await expect(receipt).toHaveText(
      'Closed on Dec 17 · no longer at Pantry & Co',
    );
    const dot = receipt.locator('[data-mark-dot]');
    const dotStyle = await boxAndStyle(dot);
    expect(dotStyle.backgroundColor).toBe('rgb(196, 59, 59)');
    expect(Math.round(dotStyle.rect.width)).toBe(6);
    expect(
      await page.getByRole('link', { name: /Open posting/ }).count(),
    ).toBe(0);
    await expect(
      page.getByRole('button', { name: 'Report as closed' }),
    ).toHaveCount(0);

    const reason = page.locator('[data-closed-reason]');
    await expect(reason).toContainText(
      "It's no longer on Pantry & Co's hiring page, so there is nothing to apply to.",
    );
    await expect(reason).toContainText(
      'Similar open roles are on this page, or see all roles.',
    );
    const allRoles = page.getByRole('link', { name: 'see all roles' });
    await expect(allRoles).toHaveAttribute('href', '#results');

    const similar = page.locator('[data-closed-similar]');
    await expect(similar.locator('[data-row]')).toHaveCount(3);
    const firstRow = similar.locator('[data-row]').first();
    const rowStyle = await boxAndStyle(firstRow);
    expect(rowStyle.borderRadius).toEqual(['8px', '8px', '8px', '8px']);
    expect(rowStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    await expect(
      similar.getByRole('link', { name: 'Senior Product Designer' }),
    ).toHaveAttribute('href', '#job-p1');
    await expect(
      similar.getByRole('link', { name: 'Product Designer, Payments' }),
    ).toHaveAttribute('href', '#job-p2');
    await expect(
      similar.getByRole('link', { name: 'Senior UX Researcher' }),
    ).toHaveAttribute('href', '#job-p5');

    // Shared facts still read normally for a closed role.
    await expect(page.getByRole('heading', { name: 'The basics' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'From the posting' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'About Pantry & Co' }),
    ).toBeVisible();

    await openStory(page, 'product-factsbody--closed-peek');
    await expect(
      page.getByRole('heading', { level: 2, name: /Senior Product Designer, Checkout/ }),
    ).toBeVisible();
    const peekReason = page.locator('[data-closed-reason]');
    await expect(peekReason).not.toContainText('see all roles');
    await expect(peekReason).not.toContainText('on this page');
    await expect(peekReason).toContainText('Similar open roles are below.');
    await expect(
      page.getByRole('link', { name: 'see all roles' }),
    ).toHaveCount(0);
    await expect(page.locator('[data-peek-head]')).toHaveCount(1);
    await expect(
      page.getByRole('link', { name: /Open posting/ }),
    ).toHaveCount(0);
    await expect(page.locator('[data-closed-similar] [data-row]')).toHaveCount(3);

    const overflow = await pageOverflow(page);
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] FactsBody closed @${viewport.width}: receiptDot=${dotStyle.backgroundColor} row=${rowStyle.rect.width.toFixed(1)}x${rowStyle.rect.height.toFixed(1)} radius=${rowStyle.borderRadius[0]} similar=3 pageLink=1 peekLink=0 overflow=${overflow}`,
    );
  });
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
] as const) {
  test(`long title wraps, never truncates, no overflow @${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, 'product-factsbody--long-title');
    const heading = page.locator('[data-facts-title]');
    await expect(heading).toBeVisible();
    await expect(heading).toHaveText(
      'Senior Product Designer, growth and monetisation platforms, remote across Europe and North America',
    );
    const style = await boxAndStyle(heading);
    expect(style.whiteSpace).not.toBe('nowrap');
    expect(style.textOverflow).not.toBe('ellipsis');
    expect(style.overflow).not.toBe('hidden');
    expect(style.scrollWidth).toBeLessThanOrEqual(style.clientWidth + 1);
    expect(style.rect.height).toBeGreaterThan(parseFloat(style.lineHeight));
    const overflow = await pageOverflow(page);
    expect(overflow).toBeLessThanOrEqual(0);
    console.log(
      `[geometry] FactsBody long title @${viewport.width}: heading=${style.rect.width.toFixed(1)}x${style.rect.height.toFixed(1)} line=${style.lineHeight} lines=${Math.round(style.rect.height / parseFloat(style.lineHeight))} overflow=${overflow}`,
    );
  });
}

test('headings are in order on page, peek and closed states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const { id, firstLevel } of [
    { id: 'product-factsbody--open-full', firstLevel: 1 },
    { id: 'product-factsbody--multi-location-matched-first', firstLevel: 1 },
    { id: 'product-factsbody--closed-page', firstLevel: 1 },
    { id: 'product-factsbody--closed-peek', firstLevel: 2 },
    { id: 'product-factsbody--report-flow', firstLevel: 1 },
  ]) {
    await openStory(page, id);
    const levels = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          '[data-facts-body] h1, [data-facts-body] h2, [data-facts-body] h3, [data-facts-body] h4, [data-facts-body] h5, [data-facts-body] h6',
        ),
      ).map((node) => ({
        level: Number(node.tagName.slice(1)),
        text: node.textContent?.trim() ?? '',
      })),
    );
    expect(levels.length).toBeGreaterThan(0);
    expect(levels[0].level).toBe(firstLevel);
    for (let index = 1; index < levels.length; index += 1) {
      expect(
        levels[index].level,
        `${id}: ${levels[index].text} after ${levels[index - 1].text}`,
      ).toBeLessThanOrEqual(levels[index - 1].level + 1);
    }
    console.log(
      `[headings] ${id}: ${levels.map((item) => `h${item.level}`).join(' > ')}`,
    );
  }
});

test('dark uses the dark surface, hairline and text roles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-factsbody--dark');
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.getAttribute('data-theme')),
    )
    .toBe('dark');
  const listStyle = await boxAndStyle(page.locator('[data-fact-list]').first());
  expect(listStyle.backgroundColor).toBe('rgb(29, 31, 35)');
  expect(listStyle.boxShadow).toContain('rgb(44, 46, 52)');
  const label = await boxAndStyle(page.locator('[data-fact-label]').first());
  expect(label.color).toBe('rgb(168, 173, 181)');
  const value = await boxAndStyle(page.locator('[data-fact-value]').first());
  expect(value.color).toBe('rgb(230, 231, 233)');
  const title = await boxAndStyle(page.locator('[data-facts-title]'));
  expect(title.color).toBe('rgb(230, 231, 233)');
  console.log(
    `[geometry] FactsBody dark: list=${listStyle.backgroundColor} ring=${listStyle.boxShadow} label=${label.color} value=${value.color}`,
  );
});

test('390 width story has no horizontal overflow and wraps the title', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, 'product-factsbody--width-390');
  const body = page.locator('[data-facts-body]');
  const box = await boxAndStyle(body);
  expect(box.rect.right).toBeLessThanOrEqual(390 + 1);
  expect(box.rect.x).toBeGreaterThanOrEqual(-1);
  const overflow = await pageOverflow(page);
  expect(overflow).toBeLessThanOrEqual(0);
  const primary = page.getByRole('link', { name: 'Open posting' });
  const primaryStyle = await boxAndStyle(primary);
  expect(primaryStyle.rect.height).toBe(28);
  const hit = await effectiveHitArea(primary);
  expect(hit.height).toBeGreaterThanOrEqual(44);
  console.log(
    `[geometry] FactsBody width-390 story: body=${box.rect.width.toFixed(1)} primary=${primaryStyle.rect.width.toFixed(1)}x${primaryStyle.rect.height} hit=${hit.width.toFixed(1)}x${hit.height.toFixed(1)} overflow=${overflow}`,
  );
});

test('axe reports 0 serious/critical across FactsBody and part stories at 1280 and 390', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const stories = [
    'product-factsbody--open-full',
    'product-factsbody--every-kind-of-not-stated',
    'product-factsbody--no-summary',
    'product-factsbody--with-summary',
    'product-factsbody--summary-not-confident',
    'product-factsbody--multi-location-matched-first',
    'product-factsbody--closed-page',
    'product-factsbody--closed-peek',
    'product-factsbody--report-sending',
    'product-factsbody--report-sent',
    'product-factsbody--report-limited',
    'product-factsbody--report-error',
    'product-factsbody--report-unavailable-state',
    'product-factsbody--report-flow',
    'product-factsbody--long-title',
    'product-factsbody--dark',
    'product-factsbody--width-390',
    'product-factsbody-factlist--basics',
    'product-factsbody-factlist--with-not-stated',
    'product-factsbody-actionsrow--multi-location-matched-first',
    'product-factsbody-reportclosed--idle',
    'product-factsbody-reportclosed--sending',
    'product-factsbody-reportclosed--sent',
    'product-factsbody-reportclosed--unavailable-status',
    'product-factsbody-closed--page',
    'product-factsbody-closed--peek',
    'product-factsbody-fromposting--full',
    'product-factsbody-fromposting--every-kind-missing',
    'product-factsbody-aboutcompany--full',
    'product-factsbody-aboutcompany--missing-wikidata-and-other-roles',
  ];
  for (const width of [1280, 390] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of stories) {
      await openStory(page, id);
      if (id === 'product-factsbody--dark') {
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
  console.log(
    `[axe] FactsBody stories @1280 and @390: 0 serious/critical`,
  );
});
