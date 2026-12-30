import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function displayOf(locator: Locator) {
  return locator.evaluate((node) => getComputedStyle(node).display);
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
      radius: [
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
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      overflow: style.overflow,
      lineHeight: parseFloat(style.lineHeight),
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    };
  });
}

for (const { containerWidth, story, viewport } of [
  { containerWidth: 1280, story: 'product-roleslist--container-1280', viewport: { width: 1280, height: 900 } },
  { containerWidth: 900, story: 'product-roleslist--container-900', viewport: { width: 1280, height: 900 } },
  { containerWidth: 390, story: 'product-roleslist--container-390', viewport: { width: 390, height: 844 } },
]) {
  test(`column drop at container ${containerWidth}: Level, then Salary, then all meta under the title; Location and Checked stay`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openStory(page, story);
    const container = page.locator('[data-roles-list]');
    await expect(container).toBeVisible();
    const containerBox = await container.boundingBox();
    expect(containerBox).not.toBeNull();
    expect(Math.round(containerBox!.width)).toBe(containerWidth);

    const header = page.locator('[data-roles-header]');
    const firstRow = page
      .locator('[data-roles-list] [data-row]:not([data-loading="true"])')
      .first();
    const col = (name: string) =>
      firstRow.locator(`[data-job-col="${name}"]`);
    const inline = (name: string) =>
      firstRow.locator(`[data-job-inline="${name}"]`);

    const headerDisplay = await displayOf(header);
    const state = {
      header: headerDisplay,
      headerLevel: await displayOf(header.locator('[data-header-col="level"]')),
      headerSalary: await displayOf(header.locator('[data-header-col="salary"]')),
      headerPosted: await displayOf(header.locator('[data-header-col="posted"]')),
      level: await displayOf(col('level')),
      salary: await displayOf(col('salary')),
      posted: await displayOf(col('posted')),
      location: await displayOf(col('location')),
      checked: await displayOf(col('checked')),
      inlineLevel: await displayOf(inline('level')),
      inlineSalary: await displayOf(inline('salary')),
      inlinePosted: await displayOf(inline('posted')),
    };

    if (containerWidth === 1280) {
      expect(state.header).not.toBe('none');
      expect(state.headerLevel).not.toBe('none');
      expect(state.headerSalary).not.toBe('none');
      expect(state.headerPosted).not.toBe('none');
      expect(state.level).not.toBe('none');
      expect(state.salary).not.toBe('none');
      expect(state.posted).not.toBe('none');
      expect(state.inlineLevel).toBe('none');
      expect(state.inlineSalary).toBe('none');
      expect(state.inlinePosted).toBe('none');
    } else if (containerWidth === 900) {
      expect(state.header).not.toBe('none');
      expect(state.headerLevel).toBe('none');
      expect(state.level).toBe('none');
      expect(state.inlineLevel).not.toBe('none');
      expect(state.headerSalary).not.toBe('none');
      expect(state.salary).not.toBe('none');
      expect(state.posted).not.toBe('none');
      expect(state.inlineSalary).toBe('none');
      expect(state.inlinePosted).toBe('none');
    } else {
      expect(state.header).toBe('none');
      expect(state.level).toBe('none');
      expect(state.salary).toBe('none');
      expect(state.posted).toBe('none');
      expect(state.inlineLevel).not.toBe('none');
      expect(state.inlineSalary).not.toBe('none');
      expect(state.inlinePosted).not.toBe('none');
    }
    expect(state.headerSalary === 'none' || state.location !== 'none').toBe(true);
    expect(state.location).not.toBe('none');
    expect(state.checked).not.toBe('none');

    // One accessible prefix: JobRow's sr-only "Checked: " cell prefix carries
    // the meaning; Fuse column has no duplicate sr-only "checked" node.
    const checkedCol = firstRow.locator('[data-job-col="checked"]');
    expect(
      await checkedCol.locator('[data-fuse="column"] [data-fuse-prefix]').count(),
    ).toBe(0);
    const checkedText = (await checkedCol.textContent()) ?? '';
    expect(checkedText.match(/checked/gi)).toHaveLength(1);
    expect(checkedText).toContain('Checked:');
    expect(await firstRow.textContent()).toContain('Checked:');
    const fusePrefixDisplay = 'absent';

    // Title never truncated, at any container width.
    const longTitle = page.getByRole('link', {
      name: /Senior Product Designer, growth and monetisation platforms/,
    });
    await expect(longTitle).toBeVisible();
    const titleStyle = await boxAndStyle(longTitle);
    expect(titleStyle.whiteSpace).not.toBe('nowrap');
    expect(titleStyle.textOverflow).not.toBe('ellipsis');
    expect(titleStyle.overflow).not.toBe('hidden');
    expect(titleStyle.scrollWidth).toBeLessThanOrEqual(titleStyle.clientWidth + 1);
    expect(titleStyle.rect.right).toBeLessThanOrEqual(
      containerBox!.x + containerBox!.width + 1,
    );
    expect(titleStyle.rect.height).toBeGreaterThanOrEqual(titleStyle.lineHeight - 0.5);
    if (containerWidth === 390) {
      expect(titleStyle.rect.height).toBeGreaterThan(titleStyle.lineHeight * 1.5);
    }

    // Geometry per §1: list row height (grows with two lines), logo 32, row radius 8, no hairlines.
    const rowStyle = await boxAndStyle(firstRow);
    const logoStyle = await boxAndStyle(firstRow.locator('[data-mark]').first());
    expect(rowStyle.radius[0]).toBe('8px');
    expect(rowStyle.borderWidths).toEqual(['0px', '0px', '0px', '0px']);
    expect(rowStyle.boxShadow).toBe('none');
    expect(Math.round(logoStyle.rect.width)).toBe(32);
    expect(Math.round(logoStyle.rect.height)).toBe(32);
    expect(rowStyle.rect.height).toBeGreaterThanOrEqual(66);
    if (containerWidth < 640) {
      expect(rowStyle.rect.x + rowStyle.rect.width).toBeLessThanOrEqual(
        containerBox!.x + containerBox!.width + 1,
      );
    }

    // Fixed fuse bar width across rows (column layout), measured from the DOM.
    if (containerWidth !== 390) {
      const bars = await page
        .locator('[data-roles-list] [data-fuse="column"] [data-fuse-bar]')
        .evaluateAll((nodes) =>
          nodes.map((node) => ({
            width: node.getBoundingClientRect().width,
            ariaHidden: node.getAttribute('aria-hidden'),
          })),
        );
      expect(bars.length).toBeGreaterThan(2);
      const widths = bars.map((item) => item.width);
      const spread = Math.max(...widths) - Math.min(...widths);
      expect(spread, `bar widths ${widths.join(', ')}`).toBeLessThan(0.5);
      expect(widths[0]).toBeGreaterThan(30);
      for (const item of bars) expect(item.ariaHidden).toBe('true');
      const fuseWidthVar = await container.evaluate((node) =>
        getComputedStyle(node).getPropertyValue('--jb-fuse-width').trim(),
      );
      expect(fuseWidthVar).toMatch(/^[\d.]+px$/);
      const widestAge = await page
        .locator('[data-roles-list] [data-fuse-age]')
        .evaluateAll((nodes) => {
          let max = 0;
          for (const node of nodes) {
            const range = document.createRange();
            range.selectNodeContents(node);
            max = Math.max(max, range.getBoundingClientRect().width);
          }
          return max;
        });
      expect(parseFloat(fuseWidthVar)).toBeCloseTo(widestAge, 0);
      console.log(
        `[geometry] RolesList @${containerWidth}px container: row=${rowStyle.rect.height.toFixed(1)}px radius=${rowStyle.radius[0]} logo=${logoStyle.rect.width}x${logoStyle.rect.height} fuseBars=${widths.map((w) => w.toFixed(2)).join(',')}px spread=${spread.toFixed(3)}--jb-fuse-width=${fuseWidthVar} widestAge=${widestAge.toFixed(2)}px drop=${state.headerLevel === 'none' && state.header !== 'none' ? 'Level' : state.header === 'none' ? 'all meta' : 'none'}`,
      );
    } else {
      console.log(
        `[geometry] RolesList @${containerWidth}px container: grid card row=${rowStyle.rect.height.toFixed(1)}px radius=${rowStyle.radius[0]} logo=${logoStyle.rect.width}x${logoStyle.rect.height} fusePrefix=${fusePrefixDisplay}`,
      );
    }

    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(pageOverflow).toBeLessThanOrEqual(0);
  });
}

test('below the 360 px minimum list width the list area scrolls sideways, never the page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openStory(page, 'product-roleslist--container-390');
  const info = await page.locator('[data-roles-list]').evaluate((node) => {
    const scroll = node.querySelector('[data-roles-scroll]') as HTMLElement;
    const inner = node.querySelector('[data-roles-inner]') as HTMLElement;
    const containerRect = node.getBoundingClientRect();
    const innerRect = inner.getBoundingClientRect();
    scroll.scrollLeft = 40;
    return {
      containerWidth: containerRect.width,
      innerWidth: innerRect.width,
      scrollClientWidth: scroll.clientWidth,
      scrollWidth: scroll.scrollWidth,
      overflowX: getComputedStyle(scroll).overflowX,
      scrollLeft: scroll.scrollLeft,
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
  expect(Math.round(info.containerWidth)).toBe(320);
  expect(info.overflowX).toBe('auto');
  expect(info.scrollWidth).toBeGreaterThan(info.scrollClientWidth);
  expect(info.innerWidth).toBeGreaterThanOrEqual(360);
  expect(info.scrollLeft).toBeGreaterThan(0);
  expect(info.pageOverflow).toBeLessThanOrEqual(0);
  console.log(
    `[geometry] RolesList @320 viewport: container=${info.containerWidth.toFixed(1)}px inner=${info.innerWidth.toFixed(1)}px scroll=${info.scrollClientWidth}/${info.scrollWidth} overflow-x=${info.overflowX} scrollLeft=${info.scrollLeft} pageOverflow=${info.pageOverflow}`,
  );
});

test('selected row sets aria-current and fill.selected; the title link is the whole-row hit target', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-roleslist--selected');
  const selectedLink = page.getByRole('link', { name: 'Product Designer, Payments' });
  await expect(selectedLink).toBeVisible();
  const selectedRow = selectedLink.locator('xpath=ancestor::*[@data-row][1]');
  const selectedBox = await boxAndStyle(selectedRow);
  expect(await selectedRow.getAttribute('aria-current')).toBe('true');
  expect(selectedBox.backgroundColor).toBe('rgb(239, 241, 243)');
  expect(selectedBox.boxShadow).toBe('none');
  expect(selectedBox.borderWidths).toEqual(['0px', '0px', '0px', '0px']);

  const otherLink = page.getByRole('link', { name: 'Senior Product Designer' });
  const otherRow = otherLink.locator('xpath=ancestor::*[@data-row][1]');
  expect(await otherRow.getAttribute('aria-current')).toBeNull();
  const otherBox = await boxAndStyle(otherRow);
  expect(otherBox.backgroundColor).not.toBe('rgb(239, 241, 243)');

  // Adjacent rows touch with no hairline between them.
  expect(Math.abs(otherBox.rect.y + otherBox.rect.height - selectedBox.rect.y)).toBeLessThan(1);

  const hits = await selectedLink.evaluate((node) => {
    const row = node.closest('[data-row]') as HTMLElement;
    const rect = row.getBoundingClientRect();
    const points = [
      [rect.right - 8, rect.top + 10],
      [rect.right - 16, rect.top + rect.height / 2],
      [rect.left + rect.width / 2, rect.bottom - 6],
    ];
    return points.map(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return {
        x,
        y,
        ok: hit === node || Boolean(hit && node.contains(hit)),
        hitTag: hit?.tagName ?? null,
      };
    });
  });
  for (const hit of hits) {
    expect(hit.ok, `point ${hit.x.toFixed(1)},${hit.y.toFixed(1)} hit ${hit.hitTag}`).toBe(true);
  }
  console.log(
    `[geometry] RolesList selected row background=${selectedBox.backgroundColor} other=${otherBox.backgroundColor} aria-current=true; row hit target points=${hits.map((hit) => hit.ok).join(',')}`,
  );
});

test('First seen tooltip is width-capped and stays inside the viewport at 1280 and 390', async ({
  page,
}) => {
  for (const { story, viewport } of [
    { story: 'product-roleslist--container-1280', viewport: { width: 1280, height: 900 } },
    { story: 'product-roleslist--container-390', viewport: { width: 390, height: 844 } },
  ]) {
    await page.setViewportSize(viewport);
    await openStory(page, story);
    const trigger = page.getByRole('button', { name: /First seen/ }).first();
    await expect(trigger).toBeVisible();
    await trigger.focus();
    const tooltip = page.getByRole('tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("didn't give a date");
    const box = await tooltip.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(120);
    expect(box!.width).toBeLessThanOrEqual(240.5);
    expect(box!.x).toBeGreaterThanOrEqual(-0.5);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box!.y).toBeGreaterThanOrEqual(-0.5);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5);
    console.log(
      `[geometry] First seen tooltip @${viewport.width}: box=(${box!.x.toFixed(1)},${box!.y.toFixed(1)}) ${box!.width.toFixed(1)}x${box!.height.toFixed(1)} viewport=${viewport.width}x${viewport.height}`,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
});

test('Fuse colours, 3 px aria-hidden bar and SSR fallback', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-fuse--column-and-receipt');
  const columns = page.locator('[data-fuse="column"]');
  await expect(columns).toHaveCount(3);
  const measured = await columns.evaluateAll((nodes) =>
    nodes.map((node) => {
      const text = node.querySelector('[data-fuse-text]') as HTMLElement;
      const bar = node.querySelector('[data-fuse-bar]') as HTMLElement;
      const fill = node.querySelector('[data-fuse-fill]') as HTMLElement;
      return {
        tone: node.getAttribute('data-fuse-tone'),
        text: node.querySelector('[data-fuse-age]')?.textContent?.trim(),
        color: getComputedStyle(text).color,
        barHeight: bar.getBoundingClientRect().height,
        fillColor: getComputedStyle(fill).backgroundColor,
        ariaHidden: bar.getAttribute('aria-hidden'),
      };
    }),
  );
  expect(measured.map((item) => item.tone)).toEqual(['best', 'default', 'late']);
  expect(measured.map((item) => item.text)).toEqual(['10 min ago', '3 h ago', '7 h ago']);
  expect(measured[0].color).toBe('rgb(98, 70, 214)');
  expect(measured[0].fillColor).toBe('rgb(98, 70, 214)');
  expect(measured[1].color).toBe('rgb(86, 92, 102)');
  expect(measured[1].fillColor).toBe('rgb(154, 160, 168)');
  expect(measured[2].color).toBe('rgb(154, 91, 0)');
  expect(measured[2].fillColor).toBe('rgb(154, 91, 0)');
  for (const item of measured) {
    expect(item.barHeight).toBe(3);
    expect(item.ariaHidden).toBe('true');
  }

  const receipts = await page
    .locator('[data-fuse="receipt"]')
    .evaluateAll((nodes) => nodes.map((node) => node.textContent?.trim()));
  expect(receipts).toEqual([
    'checked 10 min ago',
    'checked 3 h ago',
    'checked 7 h ago',
  ]);

  // J205 O2: each receipt bar is on its own line below its text, starts at
  // the text's left edge and stays 3 px tall without a list width variable.
  const receiptBars = await page
    .locator('[data-fuse="receipt"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const text = node.querySelector('[data-fuse-text]') as HTMLElement;
        const bar = node.querySelector('[data-fuse-bar]') as HTMLElement;
        const textRect = text.getBoundingClientRect();
        const barRect = bar.getBoundingClientRect();
        return {
          x: barRect.x,
          textX: textRect.x,
          top: barRect.top,
          textBottom: textRect.bottom,
          width: barRect.width,
          height: barRect.height,
          ariaHidden: bar.getAttribute('aria-hidden'),
        };
      }),
    );
  for (const item of receiptBars) {
    expect(Math.abs(item.x - item.textX)).toBeLessThan(1);
    expect(item.top).toBeGreaterThanOrEqual(item.textBottom + 4);
    expect(item.width).toBeGreaterThan(20);
    expect(item.height).toBe(3);
    expect(item.ariaHidden).toBe('true');
  }

  await openStory(page, 'product-fuse--ssr-fallback');
  const fallback = page.locator('[data-fuse]');
  await expect(fallback).toHaveCount(2);
  const fallbackText = await fallback.allTextContents();
  for (const text of fallbackText) {
    expect(text).toContain('Dec 20, 10:42');
    expect(text).not.toContain('ago');
  }
  console.log(
    `[geometry] Fuse column: ${measured.map((item) => `${item.tone}(${item.text})=${item.color}/fill=${item.fillColor}/bar=${item.barHeight}px`).join('; ')}; receipt=${receipts.join(', ')}; fallback=${fallbackText.join(' | ')}`,
  );
});

const AXE_STORIES = [
  'product-roleslist--ready',
  'product-roleslist--every-kind-of-unknown',
  'product-roleslist--overdue',
  'product-roleslist--no-posted-date',
  'product-roleslist--merged-locations',
  'product-roleslist--remote-eligibility',
  'product-roleslist--selected',
  'product-roleslist--loading',
  'product-roleslist--empty',
  'product-roleslist--error',
  'product-roleslist--data-delayed',
  'product-roleslist--delayed-unavailable-no-list',
  'product-roleslist--dark',
  'product-jobrow--default',
  'product-jobrow--unknowns',
  'product-jobrow--dark',
  'product-fuse--ten-minutes',
  'product-fuse--ssr-fallback',
  'product-fuse--dark',
];

test('RolesList, JobRow and Fuse have 0 axe serious or critical violations at 1280 and 390', async ({
  page,
}) => {
  // W10a-3: 19 stories x 2 widths alone takes about 29 s; under shared load
  // the default 30 s timeout tripped, so give it a 3x margin.
  test.setTimeout(90_000);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const id of AXE_STORIES) {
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
