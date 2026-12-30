import { expect, test, type Locator, type Page } from '@playwright/test';
import { focusRingMetrics } from './focus-ring';

const STORYBOOK_URL = `http://localhost:${process.env.STORYBOOK_PORT ?? '6007'}`;

async function openStory(page: Page, id: string) {
  await page.goto(`${STORYBOOK_URL}/iframe.html?id=${id}&viewMode=story`);
  await page.waitForLoadState('networkidle');
}

async function boxAndStyle(element: Locator) {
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
      paddingTop: style.paddingTop,
      paddingRight: style.paddingRight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
      boxShadow: style.boxShadow,
      backgroundColor: style.backgroundColor,
      color: style.color,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      cursor: style.cursor,
      opacity: style.opacity,
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
    };
  });
}

function isRadiusTwentyTwoPercent(radius: string, size: number) {
  if (radius.trim() === '22%') return true;
  const px = parseFloat(radius);
  return Number.isFinite(px) && Math.abs(px - size * 0.22) < 0.6;
}

test('Mark: sizes 16/24/32/44 with 22 % radius, initials per size, broken fallback and status dots', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-mark--source');

  for (const size of [16, 24, 32, 44]) {
    const mark = page
      .locator(`[data-mark-of="source"][data-mark-size="${size}"]`)
      .first();
    await mark.locator('img').waitFor();
    const style = await boxAndStyle(mark);
    expect(Math.round(style.rect.width)).toBe(size);
    expect(Math.round(style.rect.height)).toBe(size);
    expect(
      isRadiusTwentyTwoPercent(style.borderRadius[0], size),
      `source ${size} radius ${style.borderRadius[0]}`,
    ).toBe(true);
    expect(style.boxShadow).toContain('1px');
    expect(style.boxShadow).toContain('rgb(227, 230, 234)');
    expect(await mark.getAttribute('aria-hidden')).toBe('true');
    console.log(
      `[geometry] Mark source size=${size} radius=${style.borderRadius[0]} ring=${style.boxShadow}`,
    );
  }

  await openStory(page, 'primitives-mark--initial');
  for (const size of [16, 24, 32, 44]) {
    const mark = page
      .locator(`[data-mark-of="initial"][data-mark-size="${size}"]`)
      .first();
    const style = await boxAndStyle(mark);
    const text = (await mark.textContent())?.trim() ?? '';
    expect(Math.round(style.rect.width)).toBe(size);
    expect(Math.round(style.rect.height)).toBe(size);
    expect(
      isRadiusTwentyTwoPercent(style.borderRadius[0], size),
      `initial ${size} radius ${style.borderRadius[0]}`,
    ).toBe(true);
    expect(style.backgroundColor).toBe('rgb(241, 242, 244)');
    expect(style.color).toBe('rgb(86, 92, 102)');
    expect(style.fontWeight).toBe('500');
    expect(text).toHaveLength(size >= 32 ? 2 : 1);
    expect(parseFloat(style.fontSize)).toBeGreaterThanOrEqual(12);
    console.log(
      `[geometry] Mark initial size=${size} text="${text}" font=${style.fontSize}/${style.fontWeight} radius=${style.borderRadius[0]}`,
    );
  }

  await openStory(page, 'primitives-mark--broken-image');
  for (const size of [16, 24, 32, 44]) {
    const fallback = page.locator(
      `[data-mark-fallback="true"][data-mark-size="${size}"]`,
    );
    await fallback.waitFor();
    const text = (await fallback.textContent())?.trim() ?? '';
    expect(text).toHaveLength(size >= 32 ? 2 : 1);
    expect(text).toBe(size >= 32 ? 'NS' : 'N');
    await expect(fallback.locator('img')).toHaveCount(0);
  }

  await openStory(page, 'primitives-mark--status');
  const statuses = await page.locator('[data-mark-of="status"]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const dot = node.querySelector('[data-mark-dot]') as HTMLElement;
      const dotStyle = getComputedStyle(dot);
      const rect = dot.getBoundingClientRect();
      return {
        status: node.getAttribute('data-mark-status'),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        background: dotStyle.backgroundColor,
        boxShadow: dotStyle.boxShadow,
        ariaHidden: node.getAttribute('aria-hidden'),
        radius: dotStyle.borderRadius,
      };
    }),
  );
  expect(statuses.map((item) => item.status)).toEqual([
    'fresh',
    'delayed',
    'closed',
    'checking',
  ]);
  for (const item of statuses) {
    expect(item.width).toBe(6);
    expect(item.height).toBe(6);
    expect(item.ariaHidden).toBe('true');
    expect(parseFloat(item.radius)).toBeGreaterThanOrEqual(3);
  }
  expect(statuses[0].background).toBe('rgb(31, 122, 74)');
  expect(statuses[1].background).toBe('rgb(154, 91, 0)');
  expect(statuses[2].background).toBe('rgb(196, 59, 59)');
  expect(statuses[3].background).toBe('rgba(0, 0, 0, 0)');
  expect(statuses[3].boxShadow).toContain('1px');
  expect(statuses[3].boxShadow).toContain('rgb(100, 106, 116)');
  console.log(
    `[geometry] Mark status dots 6x6: ${statuses
      .map((item) => `${item.status}=${item.background}`)
      .join(' ')}; checking ring=${statuses[3].boxShadow}`,
  );

  await openStory(page, 'primitives-mark--dark');
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    .toBe('dark');
  const darkFresh = await page
    .locator('[data-mark-status="fresh"] [data-mark-dot]')
    .first()
    .evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(darkFresh).toBe('rgb(92, 192, 138)');
});

test('Chip: filter 28 and tag 24 pills, property/value tones, 4 px pair, remove hit area 44 at 390, wrapped 8 gap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-chip--filter');
  const filter = page.locator('[data-chip="filter"]').first();
  const filterStyle = await boxAndStyle(filter);
  expect(Math.round(filterStyle.rect.height)).toBe(28);
  for (const radius of filterStyle.borderRadius) {
    expect(parseFloat(radius)).toBeGreaterThanOrEqual(14);
  }
  expect(filterStyle.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(filterStyle.boxShadow).toContain('1px');
  expect(filterStyle.boxShadow).toContain('rgb(227, 230, 234)');
  const pair = await filter.evaluate((node) => {
    const style = getComputedStyle(node);
    const property = node.children[0] as HTMLElement;
    const value = node.children[1] as HTMLElement;
    return {
      gap: style.columnGap,
      propertyColor: getComputedStyle(property).color,
      valueColor: getComputedStyle(value).color,
    };
  });
  expect(pair.gap).toBe('4px');
  expect(pair.propertyColor).toBe('rgb(86, 92, 102)');
  expect(pair.valueColor).toBe('rgb(35, 38, 43)');

  const remove = page.getByRole('button', { name: 'Remove Level Senior' });
  await expect(remove).toBeVisible();
  const removeAt1280 = await remove.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const hit = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y);
      return target === node || Boolean(target && node.contains(target));
    };
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      hitLeft: hit(cx - 21, cy),
    };
  });
  expect(removeAt1280.hitLeft).toBe(false);
  console.log(
    `[geometry] Chip filter height=${filterStyle.rect.height}px padding=${filterStyle.paddingLeft}/${filterStyle.paddingRight} gap=${pair.gap} remove=${removeAt1280.width}x${removeAt1280.height} radius=${filterStyle.borderRadius[0]}`,
  );

  await page.setViewportSize({ width: 390, height: 800 });
  await openStory(page, 'primitives-chip--filter');
  const mobileFilter = page.locator('[data-chip="filter"]').first();
  const mobileStyle = await boxAndStyle(mobileFilter);
  expect(Math.round(mobileStyle.rect.height)).toBe(28);

  await openStory(page, 'primitives-chip--filter-long-value');
  const longChip = page.locator('[data-chip="filter"]').first();
  const longStyle = await boxAndStyle(longChip);
  expect(Math.round(longStyle.rect.height)).toBe(28);
  expect(longStyle.rect.x + longStyle.rect.width).toBeLessThanOrEqual(390);
  const mobileRemove = page.getByRole('button', {
    name: /Remove Remote from The United Kingdom/,
  });
  const hitArea = await mobileRemove.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const hit = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y);
      return target === node || Boolean(target && node.contains(target));
    };
    const after = getComputedStyle(node, '::after');
    return {
      visual: { width: Math.round(rect.width), height: Math.round(rect.height) },
      points: [
        hit(cx - 21, cy),
        hit(cx + 21, cy),
        hit(cx, cy - 21),
        hit(cx, cy + 21),
      ],
      after: { top: after.top, right: after.right, bottom: after.bottom, left: after.left },
    };
  });
  expect(hitArea.points).toEqual([true, true, true, true]);
  expect(hitArea.visual.height).toBe(24);
  console.log(
    `[geometry] Chip filter at 390 height=${mobileStyle.rect.height}px remove visual=${hitArea.visual.width}x${hitArea.visual.height} hit=${hitArea.points.join(',')} after=${JSON.stringify(hitArea.after)}`,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-chip--tag');
  const tag = page.locator('[data-chip="tag"]').first();
  const tagStyle = await boxAndStyle(tag);
  expect(Math.round(tagStyle.rect.height)).toBe(24);
  for (const radius of tagStyle.borderRadius) {
    expect(parseFloat(radius)).toBeGreaterThanOrEqual(12);
  }
  expect(tagStyle.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(tagStyle.boxShadow).toContain('rgb(227, 230, 234)');
  expect(tagStyle.fontSize).toBe('12px');
  expect(tagStyle.color).toBe('rgb(86, 92, 102)');
  await expect(page.locator('[data-chip="tag"] button')).toHaveCount(0);
  console.log(
    `[geometry] Chip tag height=${tagStyle.rect.height}px radius=${tagStyle.borderRadius[0]} font=${tagStyle.fontSize}`,
  );

  await openStory(page, 'primitives-chip--wrapped');
  const wrapped = page.locator('[data-chip-row]');
  const gap = await wrapped.evaluate((node) => {
    const style = getComputedStyle(node);
    return { rowGap: style.rowGap, columnGap: style.columnGap };
  });
  expect(gap.rowGap).toBe('8px');
  expect(gap.columnGap).toBe('8px');
  const rows = await wrapped.locator('[data-chip="filter"]').evaluateAll((nodes) =>
    new Set(nodes.map((node) => Math.round(node.getBoundingClientRect().top))).size,
  );
  expect(rows).toBeGreaterThanOrEqual(2);
  console.log(
    `[geometry] Chip wrapped row gap=${gap.rowGap}/${gap.columnGap} rows=${rows}`,
  );
});

test('Row: compact 28 (44 at 390) radius 8 padding 4/8, list padding 12/16, loading matches loaded height, title wraps', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-row--compact');
  const compact = page.locator('[data-row]').first();
  const compactStyle = await boxAndStyle(compact);
  expect(Math.round(compactStyle.rect.height)).toBe(28);
  expect(compactStyle.borderRadius[0]).toBe('8px');
  expect(compactStyle.paddingTop).toBe('4px');
  expect(compactStyle.paddingBottom).toBe('4px');
  expect(compactStyle.paddingLeft).toBe('8px');
  expect(compactStyle.paddingRight).toBe('8px');
  expect(compactStyle.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  console.log(
    `[geometry] Row compact height=${compactStyle.rect.height}px padding=${compactStyle.paddingTop}/${compactStyle.paddingLeft} radius=${compactStyle.borderRadius[0]}`,
  );

  await page.setViewportSize({ width: 390, height: 800 });
  await openStory(page, 'primitives-row--compact');
  const compactMobile = await boxAndStyle(page.locator('[data-row]').first());
  expect(Math.round(compactMobile.rect.height)).toBe(44);
  expect(compactMobile.paddingTop).toBe('4px');
  expect(compactMobile.paddingLeft).toBe('8px');
  console.log(
    `[geometry] Row compact at 390 height=${compactMobile.rect.height}px padding=${compactMobile.paddingTop}/${compactMobile.paddingLeft}`,
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-row--list');
  const list = page.locator('[data-row]').first();
  const listStyle = await boxAndStyle(list);
  expect(listStyle.borderRadius[0]).toBe('8px');
  expect(listStyle.paddingTop).toBe('12px');
  expect(listStyle.paddingBottom).toBe('12px');
  expect(listStyle.paddingLeft).toBe('16px');
  expect(listStyle.paddingRight).toBe('16px');
  expect(Math.round(listStyle.rect.height)).toBe(66);
  console.log(
    `[geometry] Row list height=${listStyle.rect.height}px padding=${listStyle.paddingTop}/${listStyle.paddingLeft} radius=${listStyle.borderRadius[0]}`,
  );

  await openStory(page, 'primitives-row--loading');
  const panelRows = page.locator('[data-row-list][data-in="panel"] [data-row]');
  const loadedPanel = await boxAndStyle(panelRows.nth(0));
  const loadingPanel = await boxAndStyle(panelRows.nth(1));
  expect(Math.round(loadingPanel.rect.height)).toBe(Math.round(loadedPanel.rect.height));
  const pageRows = page.locator('[data-row-list][data-in="page"] [data-row]');
  const loadedCompact = await boxAndStyle(pageRows.nth(0));
  const loadingCompact = await boxAndStyle(pageRows.nth(1));
  expect(Math.round(loadingCompact.rect.height)).toBe(Math.round(loadedCompact.rect.height));
  expect(Math.round(loadingCompact.rect.height)).toBe(28);
  const animated = await page.locator('[data-row-skeleton] *').evaluateAll((nodes) =>
    nodes.filter((node) => getComputedStyle(node).animationName !== 'none').length,
  );
  expect(animated).toBe(0);
  console.log(
    `[geometry] Row loading heights: list loaded=${loadedPanel.rect.height}px loading=${loadingPanel.rect.height}px; compact loaded=${loadedCompact.rect.height}px loading=${loadingCompact.rect.height}px`,
  );

  await page.setViewportSize({ width: 390, height: 800 });
  await openStory(page, 'primitives-row--loading');
  const mobilePanelRows = page.locator('[data-row-list][data-in="panel"] [data-row]');
  const mobileLoadedPanel = await boxAndStyle(mobilePanelRows.nth(0));
  const mobileLoadingPanel = await boxAndStyle(mobilePanelRows.nth(1));
  expect(Math.round(mobileLoadingPanel.rect.height)).toBe(
    Math.round(mobileLoadedPanel.rect.height),
  );
  const mobilePageRows = page.locator('[data-row-list][data-in="page"] [data-row]');
  const mobileLoadedCompact = await boxAndStyle(mobilePageRows.nth(0));
  const mobileLoadingCompact = await boxAndStyle(mobilePageRows.nth(1));
  expect(Math.round(mobileLoadingCompact.rect.height)).toBe(
    Math.round(mobileLoadedCompact.rect.height),
  );
  expect(Math.round(mobileLoadedCompact.rect.height)).toBe(44);

  await openStory(page, 'primitives-row--wrapped-title');
  const link = page.getByRole('link', {
    name: /Senior product designer, growth and monetisation platforms/,
  });
  await expect(link).toBeVisible();
  const titleStyle = await link.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      height: rect.height,
      lineHeight: parseFloat(style.lineHeight),
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      overflow: style.overflow,
      rowWidth: node.closest('[data-row]')!.getBoundingClientRect().width,
    };
  });
  expect(titleStyle.whiteSpace).not.toBe('nowrap');
  expect(titleStyle.textOverflow).not.toBe('ellipsis');
  expect(titleStyle.height).toBeGreaterThan(titleStyle.lineHeight * 1.5);
  expect(titleStyle.rowWidth).toBeLessThanOrEqual(390);
  const wrappedOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wrappedOverflow).toBeLessThanOrEqual(0);
  console.log(
    `[geometry] Row wrapped title at 390 height=${titleStyle.height}px line=${titleStyle.lineHeight}px white-space=${titleStyle.whiteSpace} row-width=${titleStyle.rowWidth}px`,
  );
});

test('Row link with trailing Checkbox: clicking the box toggles it without following the link, Tab reaches link then box, Enter navigates', async ({
  page,
}) => {
  await openStory(page, 'primitives-row--link-with-checkbox');
  const link = page.getByRole('link', { name: 'Senior product designer' });
  const checkbox = page.getByRole('checkbox', {
    name: 'Select Senior product designer',
  });
  await expect(link).toBeVisible();
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(checkbox).toBeFocused();

  await checkbox.click();
  await expect(checkbox).toBeChecked();
  expect(new URL(page.url()).hash).toBe('');
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
  expect(new URL(page.url()).hash).toBe('');

  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#link-row-target$/);
  console.log(
    `[geometry] Row link with checkbox: checkbox toggles without following link; tab order link, checkbox; Enter hash=${new URL(page.url()).hash}`,
  );
});

test('RowList: selected look per placement, no hairlines between rows, hover and still, muted, focus ring, grouped headers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-rowlist--job-rows');
  const firstLink = page.getByRole('link', { name: 'Senior product designer' });
  await expect(firstLink).toBeVisible();
  const stretched = await firstLink.evaluate((node) => {
    const after = getComputedStyle(node, '::after');
    const row = node.closest('[data-row]') as HTMLElement;
    const rect = row.getBoundingClientRect();
    const target = document.elementFromPoint(rect.right - 8, rect.top + 8);
    return {
      position: after.position,
      top: after.top,
      left: after.left,
      right: after.right,
      bottom: after.bottom,
      coversRow: target === node || node.contains(target),
    };
  });
  expect(stretched.position).toBe('absolute');
  expect(stretched.top).toBe('0px');
  expect(stretched.left).toBe('0px');
  expect(stretched.right).toBe('0px');
  expect(stretched.bottom).toBe('0px');
  expect(stretched.coversRow).toBe(true);

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  const linkTag = await page.evaluate(() =>
    document.activeElement?.tagName.toLowerCase(),
  );
  expect(linkTag).toBe('a');
  const linkFocus = await focusRingMetrics(
    page.locator('[data-row]').first(),
  );
  expect(linkFocus.ring).toContain('1.5px');
  expect(linkFocus.ring).toContain('inset');
  expect(linkFocus.ring).toContain('rgb(133, 139, 148)');
  expect(linkFocus.borderWidths).toEqual([0, 0, 0, 0]);
  for (const gap of linkFocus.gaps) expect(gap).toBeCloseTo(1, 2);

  const panelRows = page.locator('[data-row-list][data-in="panel"] [data-row]');
  await expect(panelRows).toHaveCount(3);
  const normal = await boxAndStyle(panelRows.nth(0));
  const selected = await boxAndStyle(panelRows.nth(1));
  const loading = await boxAndStyle(panelRows.nth(2));
  expect(panelRows.nth(1)).toHaveAttribute('aria-current', 'true');
  expect(selected.backgroundColor).toBe('rgb(239, 241, 243)');
  expect(selected.boxShadow).toBe('none');
  expect(Math.round(loading.rect.height)).toBe(Math.round(normal.rect.height));
  expect(Math.round(normal.rect.height)).toBe(66);
  expect(normal.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(selected.borderWidth).toEqual(['0px', '0px', '0px', '0px']);
  expect(normal.boxShadow).toBe('none');
  expect(selected.boxShadow).toBe('none');
  expect(Math.abs(normal.rect.y + normal.rect.height - selected.rect.y)).toBeLessThan(1);
  expect(Math.abs(selected.rect.y + selected.rect.height - loading.rect.y)).toBeLessThan(1);
  const listBorder = await page
    .locator('[data-row-list]')
    .evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.borderTopWidth, style.borderBottomWidth, style.boxShadow];
    });
  expect(listBorder[0]).toBe('0px');
  expect(listBorder[1]).toBe('0px');
  expect(listBorder[2]).toBe('none');
  console.log(
    `[geometry] RowList panel selected=${selected.backgroundColor} shadow=${selected.boxShadow} heights=${normal.rect.height}/${selected.rect.height}/${loading.rect.height}px border=0 gap=0 link-stretched=${stretched.coversRow} link-focus-ring=${linkFocus.ring} border=${linkFocus.borderWidths[0]} inset=${linkFocus.inset} gap=${linkFocus.gaps[0]}`,
  );

  await openStory(page, 'primitives-rowlist--rail-options');
  const railRows = page.locator('[data-row-list][data-in="page"] [data-row]');
  const selectedPage = await boxAndStyle(railRows.nth(0));
  const muted = await boxAndStyle(railRows.nth(3));
  expect(railRows.nth(0)).toHaveAttribute('aria-current', 'true');
  expect(selectedPage.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(selectedPage.boxShadow).toContain('1px');
  expect(selectedPage.boxShadow).toContain('rgb(227, 230, 234)');
  expect(muted.color).toBe('rgb(100, 106, 116)');
  expect(muted.cursor).toBe('default');
  const mutedAction = await boxAndStyle(
    railRows.nth(3).locator('[data-row-checkbox-control]'),
  );
  expect(mutedAction.opacity).toBe('0.56');
  await expect(page.getByRole('button', { name: 'All roles' })).toBeVisible();
  console.log(
    `[geometry] RowList page selected=${selectedPage.backgroundColor} shadow=${selectedPage.boxShadow} muted-color=${muted.color} muted-action-opacity=${mutedAction.opacity}`,
  );

  await openStory(page, 'primitives-rowlist--grouped-companies');
  await expect(
    page.getByRole('heading', { level: 2, name: /Unreachable.*2/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: /Checking.*1/ }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: /Checked.*12/ }),
  ).toBeVisible();
  await expect(page.locator('[data-row-list] [data-row]')).toHaveCount(15);
  await expect(page.locator('[data-row-group-list]')).toHaveCount(3);
  const groupBorders = await page
    .locator('[data-row]')
    .evaluateAll((nodes) =>
      nodes.filter((node) => {
        const style = getComputedStyle(node);
        return style.borderBottomWidth !== '0px' || style.borderTopWidth !== '0px';
      }).length,
    );
  expect(groupBorders).toBe(0);

  await openStory(page, 'primitives-row--hover');
  const hoverRow = page.locator('[data-row]').first();
  const hoverBefore = await hoverRow.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  await hoverRow.hover();
  await expect
    .poll(() => hoverRow.evaluate((node) => getComputedStyle(node).backgroundColor))
    .toBe('rgb(247, 248, 249)');
  expect(hoverBefore).not.toBe('rgb(247, 248, 249)');

  await openStory(page, 'primitives-row--still');
  const stillRow = page.locator('[data-row]').first();
  const stillBefore = await stillRow.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  await stillRow.hover();
  const stillAfter = await stillRow.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  expect(stillAfter).toBe(stillBefore);

  await openStory(page, 'primitives-row--muted');
  const mutedRow = page.locator('[data-row]').first();
  const mutedBefore = await mutedRow.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  await mutedRow.hover();
  const mutedAfter = await mutedRow.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  expect(mutedAfter).toBe(mutedBefore);
  expect(
    await mutedRow.evaluate((node) => getComputedStyle(node).cursor),
  ).toBe('default');

  await openStory(page, 'primitives-row--button-row');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  const focusedTag = await page.evaluate(() =>
    document.activeElement?.tagName.toLowerCase(),
  );
  expect(focusedTag).toBe('button');
  const focused = await focusRingMetrics(page.locator(':focus'));
  expect(focused.ring).toContain('1.5px');
  expect(focused.ring).toContain('inset');
  expect(focused.ring).toContain('rgb(133, 139, 148)');
  expect(focused.borderWidths).toEqual([0, 0, 0, 0]);
  for (const gap of focused.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Row focus ring button ${focused.ring} border=${focused.borderWidths[0]} inset=${focused.inset} gap=${focused.gaps[0]}`,
  );
});

test('Row link with href and onClick: unmodified click and Enter call the handler without navigating, modified and middle clicks are left alone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.on('popup', (popup) => {
    popup.close().catch(() => {});
  });
  await openStory(page, 'primitives-row--link-action');
  const link = page.getByRole('link', { name: 'Senior product designer' });
  await expect(link).toHaveAttribute('href', '#link-action-target');
  const opened = page.locator('[data-link-action-opened]');
  await expect(opened).toHaveAttribute('data-link-action-opened', '0');

  await page.evaluate(() => {
    const clicks: Array<Record<string, unknown>> = [];
    (window as unknown as { __rowClicks: typeof clicks }).__rowClicks = clicks;
    for (const type of ['click', 'auxclick']) {
      document.addEventListener(
        type,
        (event) => {
          const target = event.target as Element | null;
          if (target?.closest?.('[data-row-link]')) {
            clicks.push({
              type,
              ctrl: (event as MouseEvent).ctrlKey,
              meta: (event as MouseEvent).metaKey,
              button: (event as MouseEvent).button,
              prevented: event.defaultPrevented,
            });
          }
        },
        false,
      );
    }
  });

  await link.click();
  await expect(opened).toHaveAttribute('data-link-action-opened', '1');
  expect(new URL(page.url()).hash).toBe('');

  await link.focus();
  await page.keyboard.press('Enter');
  await expect(opened).toHaveAttribute('data-link-action-opened', '2');
  expect(new URL(page.url()).hash).toBe('');

  // Control and middle clicks open a new tab on every platform; the popup is
  // closed by the listener above and this page must stay where it is.
  await link.click({ modifiers: ['Control'] });
  await link.click({ button: 'middle' });
  await expect(opened).toHaveAttribute('data-link-action-opened', '2');
  expect(new URL(page.url()).hash).toBe('');

  // Meta (Command) opens a new tab only on macOS. Chromium on Linux and Windows
  // gives Meta+click no meaning, so the browser follows the href in this tab.
  // Either way the click must reach the browser untouched (asserted below from
  // the click log: not default-prevented) and must not call the handler.
  const metaOpensNewTab = await page.evaluate(() =>
    /^Mac/i.test(navigator.platform),
  );
  await link.click({ modifiers: ['Meta'] });
  await expect(opened).toHaveAttribute('data-link-action-opened', '2');
  expect(new URL(page.url()).hash).toBe(
    metaOpensNewTab ? '' : '#link-action-target',
  );

  const clicks = await page.evaluate(
    () =>
      (window as unknown as { __rowClicks: Array<Record<string, unknown>> }).__rowClicks,
  );
  const modified = clicks.filter(
    (event) => event.ctrl || event.meta || event.button === 1 || event.type === 'auxclick',
  );
  expect(modified.length, 'modified/middle clicks were delivered').toBeGreaterThan(0);
  for (const event of modified) {
    expect(event.prevented, `modified click not intercepted: ${JSON.stringify(event)}`).toBe(
      false,
    );
  }
  console.log(
    `[geometry] Row link+onClick: opend=${await opened.getAttribute('data-link-action-opened')}; unmodified prevented; modified/middle=${JSON.stringify(modified)}`,
  );
});

test('Row meta trigger is raised above the stretched link: hover opens its Tooltip and plain row space still activates the link', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-row--meta-trigger');
  const trigger = page.getByRole('button', { name: 'First seen' });
  await expect(trigger).toBeVisible();
  const hitsTrigger = await trigger.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit === node || Boolean(hit && node.contains(hit));
  });
  expect(hitsTrigger).toBe(true);
  await trigger.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible({ timeout: 2000 });
  await expect(tooltip).toContainText("didn't give a date");

  const plainBox = await page
    .getByText('Northstar Studio · Remote from Spain')
    .boundingBox();
  expect(plainBox).not.toBeNull();
  await page.mouse.click(
    plainBox!.x + plainBox!.width / 2,
    plainBox!.y + plainBox!.height / 2,
  );
  await expect(page).toHaveURL(/#meta-trigger-target$/);
  console.log(
    `[geometry] Row meta trigger raised: pointer hits trigger; tooltip opened on hover; plain row click hash=${new URL(page.url()).hash}`,
  );
});

test('Row focus ring is scoped to the title link, not other inner links; selected page rows keep a 1 px gap outside their shadow edge', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-row--inner-link');
  const inner = page.getByRole('link', { name: 'Inner link' });
  await inner.focus();
  const rowRing = await page
    .locator('[data-row]')
    .first()
    .evaluate((node) => getComputedStyle(node, '::before').boxShadow);
  expect(rowRing === 'none' || !rowRing.includes('1.5px'), `inner link lit the row ring: ${rowRing}`).toBe(
    true,
  );

  const titleLink = page.getByRole('link', { name: 'Senior product designer' });
  await titleLink.focus();
  const titleRowRing = await page
    .locator('[data-row]')
    .first()
    .evaluate((node) => getComputedStyle(node, '::before').boxShadow);
  expect(titleRowRing).toContain('1.5px');
  expect(titleRowRing).toContain('rgb(133, 139, 148)');

  await openStory(page, 'primitives-row--selected-page-link');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  const selectedLink = page.getByRole('link', { name: 'Selected on page' });
  await expect(selectedLink).toBeFocused();
  const selectedRow = page.locator('[data-row]').first();
  const linkRing = await focusRingMetrics(selectedRow);
  expect(linkRing.ring).toContain('1.5px');
  expect(linkRing.borderWidths).toEqual([0, 0, 0, 0]);
  expect(linkRing.shadowWidths).toEqual([1, 1, 1, 1]);
  for (const gap of linkRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Row scoped ring: inner=${rowRing}; title=${titleRowRing}; selected link ring=${linkRing.ring} shadow=${linkRing.shadowWidths[0]} inset=${linkRing.inset} gap=${linkRing.gaps[0]}`,
  );

  await openStory(page, 'primitives-rowlist--rail-options');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'All roles' })).toBeFocused();
  const selectedButtonRow = page.locator('[data-row-list][data-in="page"] [data-row]').first();
  const buttonRing = await focusRingMetrics(selectedButtonRow);
  expect(buttonRing.ring).toContain('1.5px');
  expect(buttonRing.borderWidths).toEqual([0, 0, 0, 0]);
  expect(buttonRing.shadowWidths).toEqual([1, 1, 1, 1]);
  for (const gap of buttonRing.gaps) expect(gap).toBeCloseTo(1, 2);
  console.log(
    `[geometry] Row selected button ring=${buttonRing.ring} shadow=${buttonRing.shadowWidths[0]} inset=${buttonRing.inset} gap=${buttonRing.gaps[0]}`,
  );
});

test('filter rows have one checkbox, whole-row hit area, trailing rail and leading menu placement, compact geometry, click and Space toggles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-rowlist--rail-options');
  const rows = page.locator('[data-row-list][data-in="page"] [data-row]');
  await expect(rows).toHaveCount(4);
  const checkboxCounts = await rows.evaluateAll((nodes) =>
    nodes.map((node) => node.querySelectorAll('input[type="checkbox"]').length),
  );
  expect(checkboxCounts).toEqual([0, 1, 1, 1]);
  await expect(page.getByRole('checkbox')).toHaveCount(3);

  const seniorRow = rows.nth(1);
  const seniorStyle = await boxAndStyle(seniorRow);
  expect(Math.round(seniorStyle.rect.height)).toBe(28);
  expect(seniorStyle.borderRadius[0]).toBe('8px');
  expect(seniorStyle.paddingTop).toBe('4px');
  expect(seniorStyle.paddingBottom).toBe('4px');
  expect(seniorStyle.paddingLeft).toBe('8px');
  expect(seniorStyle.paddingRight).toBe('8px');
  const labelBox = await seniorRow.locator('label').boundingBox();
  expect(labelBox).not.toBeNull();
  expect(Math.abs(labelBox!.x - seniorStyle.rect.x)).toBeLessThan(1);
  expect(Math.abs(labelBox!.y - seniorStyle.rect.y)).toBeLessThan(1);
  expect(Math.abs(labelBox!.width - seniorStyle.rect.width)).toBeLessThan(1);
  expect(Math.abs(labelBox!.height - seniorStyle.rect.height)).toBeLessThan(1);

  const seniorCheckbox = page.getByRole('checkbox', { name: /Senior/ });
  const checkboxBox = await seniorCheckbox.boundingBox();
  const titleBox = await seniorRow.getByText('Senior').boundingBox();
  expect(checkboxBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(checkboxBox!.x, 'rail checkbox is trailing').toBeGreaterThan(
    titleBox!.x + titleBox!.width,
  );
  await expect(seniorCheckbox).toBeChecked();
  const checkedInk = await seniorRow.evaluate((node) => getComputedStyle(node).color);
  const uncheckedInk = await rows.nth(2).evaluate((node) => getComputedStyle(node).color);
  expect(checkedInk).toBe('rgb(35, 38, 43)');
  expect(uncheckedInk).toBe('rgb(86, 92, 102)');

  await page.mouse.click(seniorStyle.rect.x + 4, seniorStyle.rect.y + seniorStyle.rect.height / 2);
  await expect(seniorCheckbox).not.toBeChecked();
  await seniorRow.getByText('Senior').click();
  await expect(seniorCheckbox).toBeChecked();
  await page.mouse.click(
    seniorStyle.rect.x + seniorStyle.rect.width - 4,
    seniorStyle.rect.y + seniorStyle.rect.height / 2,
  );
  await expect(seniorCheckbox).not.toBeChecked();

  await seniorCheckbox.focus();
  await page.keyboard.press('Space');
  await expect(seniorCheckbox).toBeChecked();
  await expect(seniorCheckbox).toBeFocused();

  await page.setViewportSize({ width: 390, height: 800 });
  await openStory(page, 'primitives-rowlist--rail-options');
  const mobileRow = page.locator('[data-row-list][data-in="page"] [data-row]').nth(1);
  const mobileStyle = await boxAndStyle(mobileRow);
  expect(Math.round(mobileStyle.rect.height)).toBe(44);
  expect(mobileStyle.borderRadius[0]).toBe('8px');
  expect(mobileStyle.paddingTop).toBe('4px');
  expect(mobileStyle.paddingLeft).toBe('8px');
  console.log(
    `[geometry] Filter row rail: desktop h=${seniorStyle.rect.height}px pad=${seniorStyle.paddingTop}/${seniorStyle.paddingLeft} radius=${seniorStyle.borderRadius[0]} checkboxes=${JSON.stringify(checkboxCounts)} checkbox x=${checkboxBox!.x.toFixed(1)} title x=${titleBox!.x.toFixed(1)} ink checked=${checkedInk} unchecked=${uncheckedInk}; mobile h=${mobileStyle.rect.height}px`,
  );

  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, 'primitives-menu--multi-select');
  await page.locator('[data-menu-trigger]').click();
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  const menuRows = panel.locator('[data-menu-item]');
  await expect(menuRows).toHaveCount(3);
  const menuCheckboxCounts = await menuRows.evaluateAll((nodes) =>
    nodes.map((node) => node.querySelectorAll('input[type="checkbox"]').length),
  );
  expect(menuCheckboxCounts).toEqual([1, 1, 1]);
  const menuRow = menuRows.first();
  const menuRowStyle = await boxAndStyle(menuRow.locator('[data-row]'));
  expect(Math.round(menuRowStyle.rect.height)).toBe(28);
  expect(menuRowStyle.borderRadius[0]).toBe('8px');
  expect(menuRowStyle.paddingTop).toBe('4px');
  expect(menuRowStyle.paddingLeft).toBe('8px');
  const menuCheckbox = page.getByRole('checkbox', { name: 'Remote, 12' });
  const menuCheckboxBox = await menuCheckbox.boundingBox();
  const remoteTextBox = await panel.getByText('Remote', { exact: true }).boundingBox();
  expect(menuCheckboxBox).not.toBeNull();
  expect(remoteTextBox).not.toBeNull();
  expect(menuCheckboxBox!.x + menuCheckboxBox!.width, 'menu checkbox is leading').toBeLessThanOrEqual(
    remoteTextBox!.x,
  );
  const menuRowBox = await menuRows.first().boundingBox();
  expect(menuRowBox).not.toBeNull();
  await page.mouse.click(menuRowBox!.x + 4, menuRowBox!.y + menuRowBox!.height / 2);
  await expect(menuCheckbox).toBeChecked();
  await menuCheckbox.focus();
  await page.keyboard.press('Space');
  await expect(menuCheckbox).not.toBeChecked();
  await expect(menuCheckbox).toBeFocused();
  console.log(
    `[geometry] Filter row menu: h=${menuRowStyle.rect.height}px pad=${menuRowStyle.paddingTop}/${menuRowStyle.paddingLeft} radius=${menuRowStyle.borderRadius[0]} checkboxes=${JSON.stringify(menuCheckboxCounts)} checkbox right=${(menuCheckboxBox!.x + menuCheckboxBox!.width).toFixed(1)} text x=${remoteTextBox!.x.toFixed(1)}`,
  );
});

test('filter rows with long labels grow with their content, never overlap, and toggle only their own checkbox on the second line (rail and multi-select Menu)', async ({
  page,
}) => {
  const LONG_TITLE =
    'Senior product designer, growth and monetisation platforms, remote across Europe';

  const lineRects = async (locator: Locator) =>
    locator.evaluate((node) => {
      const range = document.createRange();
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const rects: Array<{ x: number; y: number; width: number; height: number }> = [];
      for (let current = walker.nextNode(); current; current = walker.nextNode()) {
        if (!current.textContent || current.textContent.trim().length === 0) continue;
        range.selectNodeContents(current);
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width > 1 && rect.height > 1) {
            rects.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
          }
        }
      }
      return rects;
    });

  const assertLongRow = async (
    row: Locator,
    nextRow: Locator,
    viewportWidth: number,
    context: string,
  ) => {
    const rowStyle = await boxAndStyle(row);
    const labelLocator = row.locator('[data-row-label]');
    const labelBox = await labelLocator.boundingBox();
    expect(labelBox, `${context} label box`).not.toBeNull();
    const labelPosition = await labelLocator.evaluate(
      (node) => getComputedStyle(node).position,
    );
    expect(labelPosition, `${context} label is in the flow`).not.toBe('absolute');

    expect(
      rowStyle.rect.height,
      `${context} row height >= label height`,
    ).toBeGreaterThanOrEqual(labelBox!.height - 0.5);
    expect(labelBox!.y, `${context} label starts in the row`).toBeGreaterThanOrEqual(
      rowStyle.rect.y - 0.5,
    );
    expect(
      labelBox!.y + labelBox!.height,
      `${context} label ends in the row`,
    ).toBeLessThanOrEqual(rowStyle.rect.y + rowStyle.rect.height + 0.5);
    // The whole row remains the single label hit area.
    expect(Math.abs(labelBox!.x - rowStyle.rect.x), `${context} label x`).toBeLessThan(1);
    expect(Math.abs(labelBox!.width - rowStyle.rect.width), `${context} label width`).toBeLessThan(
      1,
    );
    expect(Math.abs(labelBox!.y - rowStyle.rect.y), `${context} label y`).toBeLessThan(1);
    expect(
      Math.abs(labelBox!.height - rowStyle.rect.height),
      `${context} label height`,
    ).toBeLessThan(1);

    const titleLocator = row.getByText(LONG_TITLE, { exact: true });
    const rects = await lineRects(titleLocator);
    expect(
      rects.length,
      `${context} long title wraps over at least two lines`,
    ).toBeGreaterThanOrEqual(2);

    const nextRowStyle = await boxAndStyle(nextRow);
    expect(
      rowStyle.rect.y + rowStyle.rect.height,
      `${context} rows never overlap`,
    ).toBeLessThanOrEqual(nextRowStyle.rect.y + 0.5);

    const checkboxes = row.locator('input[type="checkbox"]');
    const nextCheckbox = nextRow.locator('input[type="checkbox"]');
    await expect(checkboxes).toHaveCount(1);
    await expect(checkboxes).not.toBeChecked();
    await expect(nextCheckbox).not.toBeChecked();

    const secondLine = rects[1];
    await page.mouse.click(
      secondLine.x + secondLine.width / 2,
      secondLine.y + secondLine.height / 2,
    );
    await expect(
      checkboxes,
      `${context} click on the second line toggles this row`,
    ).toBeChecked();
    await expect(
      nextCheckbox,
      `${context} click on the second line leaves the neighbour alone`,
    ).not.toBeChecked();

    console.log(
      `[geometry] Long filter row ${context} viewport=${viewportWidth}px row=${rowStyle.rect.height}px label=${labelBox!.height}px lines=${rects.length} nextY=${nextRowStyle.rect.y.toFixed(1)} rowBottom=${(rowStyle.rect.y + rowStyle.rect.height).toFixed(1)}`,
    );
  };

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await openStory(page, 'primitives-rowlist--long-labels');
    const rows = page.locator('[data-row-list][data-in="page"] [data-row]');
    await expect(rows).toHaveCount(3);
    await assertLongRow(rows.nth(1), rows.nth(2), viewport.width, 'rail');
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await openStory(page, 'primitives-menu--long-labels');
    await page.locator('[data-menu-trigger]').click();
    const panel = page.locator('[data-menu-panel]:not([hidden])');
    const menuRows = panel.locator('[data-menu-item]');
    await expect(menuRows).toHaveCount(3);
    await assertLongRow(
      menuRows.nth(0).locator('[data-row]'),
      menuRows.nth(1).locator('[data-row]'),
      viewport.width,
      'menu',
    );
  }
});
