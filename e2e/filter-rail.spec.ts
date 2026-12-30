import AxeBuilder from '@axe-core/playwright';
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
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      },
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
      lineHeight: style.lineHeight,
      fontWeight: style.fontWeight,
      overflowY: style.overflowY,
    };
  });
}

async function railState(page: Page) {
  return page.locator('[data-filter-state]').textContent();
}

test('FilterRail geometry: rail padding, 28 px rows and triggers, 44 px touch rows, radius 8/12 and selected looks fit §1', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-filterrail--ready');

  const rail = page.locator('[data-filter-rail]');
  await expect(rail).toBeVisible();
  const railBox = await boxAndStyle(rail);
  expect(railBox.rect.width).toBe(264);
  expect(railBox.paddingTop).toBe('12px');
  expect(railBox.paddingRight).toBe('12px');
  expect(railBox.paddingBottom).toBe('48px');
  expect(railBox.paddingLeft).toBe('8px');
  console.log(
    `[geometry] rail 1280: width=${railBox.rect.width} padding=${railBox.paddingTop}/${railBox.paddingRight}/${railBox.paddingBottom}/${railBox.paddingLeft}`,
  );

  const salaryRow = page
    .locator('[data-row]')
    .filter({ hasText: 'Salary published' })
    .first();
  const salaryStyle = await boxAndStyle(salaryRow);
  expect(Math.round(salaryStyle.rect.height)).toBe(28);
  expect(salaryStyle.borderRadius).toEqual(['8px', '8px', '8px', '8px']);
  expect(salaryStyle.fontSize).toBe('13px');
  expect(salaryStyle.lineHeight).toBe('20px');

  const checkbox = page.getByRole('checkbox', { name: /Salary published/ });
  const checkboxBox = await boxAndStyle(checkbox);
  expect(Math.round(checkboxBox.rect.width)).toBe(14);
  expect(Math.round(checkboxBox.rect.height)).toBe(14);

  const allRolesRow = page
    .locator('[data-row]')
    .filter({ hasText: 'All roles' })
    .first();
  const allRolesDefault = await boxAndStyle(allRolesRow);
  expect(Math.round(allRolesDefault.rect.height)).toBe(28);
  expect(allRolesDefault.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(allRolesDefault.boxShadow).toBe('none');

  const countryTrigger = page.locator(
    '[data-filter-menu="country"] [data-field-control]',
  );
  const triggerDefault = await boxAndStyle(countryTrigger);
  expect(Math.round(triggerDefault.rect.height)).toBe(28);
  expect(triggerDefault.borderRadius).toEqual(['8px', '8px', '8px', '8px']);
  expect(triggerDefault.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(triggerDefault.boxShadow).toBe('none');
  const countryValue = countryTrigger.locator('[id$="-value"]');
  expect(await countryValue.textContent()).toBe('All of Europe');
  const countryValueStyle = await boxAndStyle(countryValue);
  expect(countryValueStyle.color).toBe('rgb(100, 106, 116)');

  await countryTrigger.click();
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();
  await expect(countryTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(countryTrigger).toHaveAttribute('aria-controls', /.+/);
  expect(await page.getByRole('dialog').count()).toBe(0);

  const panelStyle = await boxAndStyle(panel);
  expect(panelStyle.borderRadius).toEqual(['12px', '12px', '12px', '12px']);
  expect(panelStyle.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(panelStyle.borderWidth).toEqual(['1px', '1px', '1px', '1px']);
  // The panel is exactly as wide as its trigger (244: rail 264 less 12 + 8
  // padding) unless its widest label needs more, up to the 272 cap. The label
  // font is the platform UI font by design (--font-sans starts with -apple-system
  // and SF Pro Text, Inter is the fallback), so "Middle East & Africa" measures
  // 208.8 px on macOS (content 234.8 wide, floored to 244) and wider on a Linux
  // runner (panel 250 on the first CI run). The content width is measured with
  // `width: max-content` and the floor and cap lifted, so a fixed `width` on the
  // panel can never pass as "natural". Then assert the rule on the same engine.
  const panelWidths = await panel.evaluate((node) => {
    const element = node as HTMLElement;
    const previous = {
      width: element.style.width,
      minWidth: element.style.minWidth,
      maxWidth: element.style.maxWidth,
    };
    const cap = parseFloat(getComputedStyle(element).maxWidth);
    const width = element.getBoundingClientRect().width;
    element.style.width = 'max-content';
    element.style.minWidth = '0px';
    element.style.maxWidth = 'none';
    const natural = element.getBoundingClientRect().width;
    element.style.width = previous.width;
    element.style.minWidth = previous.minWidth;
    element.style.maxWidth = previous.maxWidth;
    return { width, natural, cap, restored: element.getBoundingClientRect().width };
  });
  expect(panelWidths.cap).toBe(272);
  expect(panelWidths.restored).toBe(panelWidths.width);
  const panelWidth = Math.round(panelStyle.rect.width);
  expect(panelWidth).toBeGreaterThanOrEqual(244);
  expect(panelWidth).toBeLessThanOrEqual(272);
  expect(panelWidth).toBe(
    Math.round(Math.min(Math.max(244, panelWidths.natural), panelWidths.cap)),
  );
  if (panelWidths.natural <= 244) {
    expect(panelWidth).toBe(244);
  }
  // The design was measured on macOS: there the fixture's panel is exactly 244,
  // whatever the measured content width says. A font regression that grows the
  // content past the trigger width (a 250 px panel) must fail here, not pass
  // through the clamp rule above.
  if (process.platform === 'darwin') {
    expect(panelWidth, 'macOS Country panel is exactly 244').toBe(244);
  }
  console.log(
    `[geometry] Country panel width=${panelWidths.width} natural=${panelWidths.natural.toFixed(1)} cap=${panelWidths.cap}`,
  );
  const openTriggerStyle = await boxAndStyle(countryTrigger);
  expect(openTriggerStyle.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(openTriggerStyle.boxShadow).toContain('rgb(227, 230, 234)');
  console.log(
    `[geometry] Country menu: trigger=${triggerDefault.rect.width}x${triggerDefault.rect.height} radius=${triggerDefault.borderRadius[0]} default-bg=${triggerDefault.backgroundColor}; open-bg=${openTriggerStyle.backgroundColor} ring=${openTriggerStyle.boxShadow}; panel=${panelStyle.rect.width}x${Math.round(panelStyle.rect.height)} radius=${panelStyle.borderRadius[0]} border=${panelStyle.borderWidth[0]}`,
  );

  const menuSearch = panel.locator('[data-menu-search] [data-field-control]');
  const searchStyle = await boxAndStyle(menuSearch);
  expect(Math.round(searchStyle.rect.height)).toBe(28);
  expect(searchStyle.borderRadius).toEqual(['9999px', '9999px', '9999px', '9999px']);
  const regionRadio = panel.getByRole('radio', { name: /All of Europe/ });
  const radioStyle = await boxAndStyle(regionRadio);
  expect(Math.round(radioStyle.rect.height)).toBe(28);
  expect(radioStyle.borderRadius).toEqual(['8px', '8px', '8px', '8px']);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /All roles/ }).click();
  const allRolesSelected = await boxAndStyle(allRolesRow);
  expect(allRolesSelected.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(allRolesSelected.boxShadow).toContain('1px');
  expect(allRolesSelected.boxShadow).toContain('rgb(227, 230, 234)');
  console.log(
    `[geometry] All roles selected on ground: bg=${allRolesSelected.backgroundColor} ring=${allRolesSelected.boxShadow}`,
  );

  await page.setViewportSize({ width: 900, height: 800 });
  await openStory(page, 'product-filterrail--ready');
  const rail900 = await boxAndStyle(page.locator('[data-filter-rail]'));
  const row900 = await boxAndStyle(
    page.locator('[data-row]').filter({ hasText: 'Salary published' }).first(),
  );
  expect(rail900.rect.width).toBe(264);
  expect(Math.round(row900.rect.height)).toBe(28);
  console.log(
    `[geometry] 900: railWidth=${rail900.rect.width} rowHeight=${row900.rect.height} triggerHeight=${(await boxAndStyle(page.locator('[data-filter-menu="country"] [data-field-control]'))).rect.height}`,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, 'product-filterrail--narrow-390');
  const rail390 = await boxAndStyle(page.locator('[data-filter-rail]'));
  const row390 = await boxAndStyle(
    page.locator('[data-row]').filter({ hasText: 'Salary published' }).first(),
  );
  const trigger390 = await boxAndStyle(
    page.locator('[data-filter-menu="country"] [data-field-control]'),
  );
  const menu390 = await boxAndStyle(
    page.locator('[data-filter-menu="country"] [data-menu-trigger]'),
  );
  expect(Math.round(rail390.rect.width)).toBe(390);
  expect(Math.round(row390.rect.height)).toBe(44);
  expect(Math.round(trigger390.rect.height)).toBe(44);
  expect(await menu390.rect.height).toBeGreaterThanOrEqual(44);
  console.log(
    `[geometry] 390: railWidth=${rail390.rect.width} rowHeight=${row390.rect.height} triggerHeight=${trigger390.rect.height}`,
  );
});

test('Menu interactive targets are 44 px at 390 and 28 px at 1280 in the open InlineMenus story and Date posted menu', async ({
  page,
}) => {
  const measureTargets = (targets: Locator) =>
    targets.evaluateAll((nodes) =>
      nodes.map((node) => {
        const element = node as HTMLElement;
        const rect = element.getBoundingClientRect();
        const kind = element.hasAttribute('data-menu-item')
          ? element.getAttribute('role') ?? 'checkbox-row'
          : element.hasAttribute('data-field-control')
            ? element.tagName.toLowerCase() === 'button' || element.getAttribute('data-field-as') === 'select'
              ? 'trigger'
              : 'field-control'
            : element.hasAttribute('data-row-label')
              ? 'row-label'
              : element.hasAttribute('data-row-button')
                ? 'row-button'
                : element.tagName.toLowerCase();
        return {
          kind,
          label:
            element.getAttribute('aria-label') ??
            element.getAttribute('data-value') ??
            element.textContent?.trim().slice(0, 24) ??
            '',
          height: rect.height,
        };
      }),
    );

  for (const { width, height, expected } of [
    { width: 390, height: 844, expected: 44 },
    { width: 1280, height: 900, expected: 28 },
  ] as const) {
    await page.setViewportSize({ width, height });
    await openStory(page, 'product-filterrail--inline-menus');
    const countryPanel = page.locator(
      '[data-filter-rail] [data-menu-panel]:not([hidden])',
    );
    await expect(countryPanel).toBeVisible();
    await expect(
      countryPanel.locator('[data-menu-search] input'),
    ).toBeFocused();

    const inlineTargets = page.locator(
      [
        '#storybook-root [data-menu-panel]:not([hidden]) [data-menu-search] [data-field-control]',
        '#storybook-root [data-menu-panel]:not([hidden]) [data-menu-search] input',
        '#storybook-root [data-menu-item]',
        '#storybook-root [data-field-control]',
        '#storybook-root [data-row-label]',
        '#storybook-root [data-row-button]',
      ].join(', '),
    );
    const inlineMeasured = await measureTargets(inlineTargets);
    expect(inlineMeasured.length).toBeGreaterThan(10);
    const summary = (items: typeof inlineMeasured) => {
      const counts = items.reduce<Record<string, number>>((acc, item) => {
        acc[item.kind] = (acc[item.kind] ?? 0) + 1;
        return acc;
      }, {});
      const heights = items.map((item) => Math.round(item.height));
      return {
        counts: Object.entries(counts)
          .map(([kind, count]) => `${kind}=${count}`)
          .join(','),
        min: Math.min(...heights),
        max: Math.max(...heights),
      };
    };
    for (const item of inlineMeasured) {
      if (expected === 28) {
        expect(
          Math.round(item.height),
          `InlineMenus 1280 ${item.kind} "${item.label}"`,
        ).toBe(28);
      } else {
        expect(
          item.height,
          `InlineMenus 390 ${item.kind} "${item.label}"`,
        ).toBeGreaterThanOrEqual(44);
      }
    }
    const inlineSummary = summary(inlineMeasured);
    console.log(
      `[geometry] InlineMenus open at ${width}: ${inlineMeasured.length} targets (${inlineSummary.counts}) min=${inlineSummary.min} max=${inlineSummary.max}`,
    );

    await page.keyboard.press('Escape');
    const postedTrigger = page
      .locator('[data-filter-menu="posted"] [data-menu-trigger]');
    await postedTrigger.click();
    const postedPanel = page.locator(
      '[data-filter-menu="posted"] [data-menu-panel]:not([hidden])',
    );
    await expect(postedPanel).toBeVisible();
    const postedTargets = page.locator(
      [
        '[data-filter-menu="posted"] [data-menu-panel]:not([hidden]) [data-menu-item]',
        '[data-filter-menu="posted"] [data-field-control]',
      ].join(', '),
    );
    await expect(postedTargets).toHaveCount(6);
    const postedMeasured = await measureTargets(postedTargets);
    for (const item of postedMeasured) {
      if (expected === 28) {
        expect(
          Math.round(item.height),
          `Date posted 1280 ${item.kind} "${item.label}"`,
        ).toBe(28);
      } else {
        expect(
          item.height,
          `Date posted 390 ${item.kind} "${item.label}"`,
        ).toBeGreaterThanOrEqual(44);
      }
    }
    const postedSummary = summary(postedMeasured);
    console.log(
      `[geometry] Date posted open at ${width}: ${postedMeasured.length} targets (${postedSummary.counts}) min=${postedSummary.min} max=${postedSummary.max}`,
    );
  }
});

test('FilterRail behaviour: Reset, All roles, Level mixed state, focus after toggles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-filterrail--default');
  await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);

  await openStory(page, 'product-filterrail--changed');
  await expect(page.getByRole('button', { name: 'Reset' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0);
  const resetState = JSON.parse((await railState(page)) ?? '{}');
  expect(resetState.region).toBe('Europe');
  expect(resetState.roles).toEqual([]);
  expect(resetState.countries).toEqual([]);

  await openStory(page, 'product-filterrail--level-mixed');
  const section = page.getByRole('checkbox', { name: /Individual contributor/ });
  expect(
    await section.evaluate((input) => (input as HTMLInputElement).indeterminate),
  ).toBe(true);
  await expect(section).toHaveAttribute('aria-checked', 'mixed');
  await section.focus();
  await page.keyboard.press('Space');
  expect(
    await section.evaluate((input) => (input as HTMLInputElement).indeterminate),
  ).toBe(false);
  await expect(section).toBeChecked();
  expect(await section.getAttribute('aria-checked')).toBeNull();
  const allSectionState = JSON.parse((await railState(page)) ?? '{}');
  expect(allSectionState.levels).toEqual(
    expect.arrayContaining(['Junior', 'Mid', 'Senior', 'Staff', 'Principal']),
  );
  await page.keyboard.press('Space');
  await expect(section).not.toBeChecked();
  expect(
    await section.evaluate((input) => (input as HTMLInputElement).indeterminate),
  ).toBe(false);

  await openStory(page, 'product-filterrail--ready');
  const senior = page.getByRole('checkbox', { name: /Senior\s*17/ });
  await senior.focus();
  await page.keyboard.press('Space');
  await expect(senior).toBeChecked();
  await expect(senior).toBeFocused();
  const seniorRing = await focusRingMetrics(senior.locator('xpath=..'));
  expect(seniorRing.ring).toContain('1.5px');
  expect(seniorRing.ring).toContain('rgb(133, 139, 148)');
  console.log(
    `[geometry] checkbox focus ring: ring=${seniorRing.ring} inset=${seniorRing.inset} gap=${seniorRing.gaps.join(',')}`,
  );
  await page.keyboard.press('Tab');
  await expect(senior).not.toBeFocused();

  const remoteTrigger = page.locator(
    '[data-filter-menu="remoteFrom"] [data-menu-trigger]',
  );
  await remoteTrigger.click();
  await expect(remoteTrigger).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-filter-rail] h2').click();
  await expect(remoteTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(remoteTrigger).toBeFocused();
});

test('FilterRail Country menu: region radios, search over all countries, region drops countries, focus and Esc', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-filterrail--country-menu-open');
  const panel = page.locator('[data-menu-panel]:not([hidden])');
  await expect(panel).toBeVisible();
  const trigger = page.locator('[data-filter-menu="country"] [data-menu-trigger]');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(await page.getByRole('dialog').count()).toBe(0);

  const regionGroup = panel.getByRole('radiogroup', { name: 'Region' });
  await expect(regionGroup.getByRole('radio')).toHaveCount(6);
  const europeCountries = panel.getByRole('group', { name: 'Countries in Europe' });
  await expect(europeCountries.getByRole('checkbox', { name: /Germany/ })).toBeVisible();
  await expect(
    europeCountries.getByRole('checkbox', { name: /United States/ }),
  ).toHaveCount(0);

  const search = panel.getByRole('searchbox', { name: 'Search country' });
  await expect(search).toBeFocused();
  await search.fill('united');
  await expect(panel.getByRole('checkbox', { name: /United Kingdom/ })).toBeVisible();
  const us = panel.getByRole('checkbox', { name: /United States/ });
  await expect(us).toBeVisible();
  await us.click();
  await expect(us).toBeChecked();
  await expect(us).toBeFocused();
  const stateAfterCountry = JSON.parse((await railState(page)) ?? '{}');
  expect(stateAfterCountry.countries).toEqual(['US']);
  expect(stateAfterCountry.region).toBe('North America');
  await expect(trigger).toContainText('United States');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const filledTrigger = await boxAndStyle(
    page.locator('[data-filter-menu="country"] [data-field-control]'),
  );
  expect(filledTrigger.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(filledTrigger.boxShadow).toContain('rgb(227, 230, 234)');

  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();

  await openStory(page, 'product-filterrail--changed');
  await page.locator('[data-filter-menu="country"] [data-menu-trigger]').click();
  const changedPanel = page.locator('[data-menu-panel]:not([hidden])');
  const northAmerica = changedPanel.getByRole('radio', {
    name: /All of North America/,
  });
  await northAmerica.click();
  await page.waitForTimeout(50);
  const stateAfterRegion = JSON.parse((await railState(page)) ?? '{}');
  expect(stateAfterRegion.region).toBe('North America');
  expect(stateAfterRegion.countries).toEqual([]);
  await expect(northAmerica).toBeFocused();
  await expect(northAmerica).toHaveAttribute('aria-checked', 'true');
  await expect(
    page.locator('[data-filter-menu="country"] [data-menu-trigger]'),
  ).toHaveAttribute('aria-expanded', 'true');
});

test('FilterRail long labels wrap in the flow and a click on a lower line toggles only that row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStory(page, 'product-filterrail--long-labels');
  const longTitle =
    'UX/UI and interaction design for regulated financial services';
  const row = page.locator('[data-row]').filter({ hasText: longTitle });
  const label = row.locator('[data-row-label]');
  const rowBox = await boxAndStyle(row);
  const labelBox = await boxAndStyle(label);
  expect(rowBox.rect.height).toBeGreaterThan(44);
  expect(labelBox.rect.height).toBeCloseTo(rowBox.rect.height, 0);
  await page.mouse.click(
    rowBox.rect.x + 24,
    rowBox.rect.y + rowBox.rect.height - 8,
  );
  await expect(
    page.getByRole('checkbox', { name: /UX\/UI and interaction design/ }),
  ).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^UX research/ })).not.toBeChecked();
  console.log(
    `[geometry] long label 1280: row=${Math.round(rowBox.rect.height)} label=${Math.round(labelBox.rect.height)} width=${Math.round(rowBox.rect.width)}`,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await openStory(page, 'product-filterrail--long-labels');
  const narrowRow = page.locator('[data-row]').filter({ hasText: longTitle });
  const narrowLabel = narrowRow.locator('[data-row-label]');
  const narrowBox = await boxAndStyle(narrowRow);
  const narrowLabelBox = await boxAndStyle(narrowLabel);
  expect(narrowBox.rect.height).toBeGreaterThan(44);
  expect(narrowLabelBox.rect.height).toBeCloseTo(narrowBox.rect.height, 0);
  await page.mouse.click(
    narrowBox.rect.x + 24,
    narrowBox.rect.y + narrowBox.rect.height - 10,
  );
  await expect(
    page.getByRole('checkbox', { name: /UX\/UI and interaction design/ }),
  ).toBeChecked();
  console.log(
    `[geometry] long label 390: row=${Math.round(narrowBox.rect.height)} label=${Math.round(narrowLabelBox.rect.height)} width=${Math.round(narrowBox.rect.width)}`,
  );
});

test('FilterRail loading and failed show no counts; ready disables zero-count unchecked options', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const id of ['loading', 'failed'] as const) {
    await openStory(page, `product-filterrail--${id}`);
    await expect(page.getByRole('button', { name: 'All roles' })).toBeVisible();
    const salary = page.getByRole('checkbox', { name: 'Salary published' });
    await expect(salary).toBeEnabled();
    for (const name of ['Design ops', 'Director+', 'Government & public sector']) {
      const option = page
        .getByRole('checkbox', { name: new RegExp(`^${name}`) })
        .first();
      if ((await option.count()) > 0) {
        await expect(option).toBeEnabled();
      }
    }
    const remoteRowText = (await page
      .locator('[data-row]')
      .filter({ hasText: 'Remote' })
      .first()
      .textContent()) as string;
    expect(remoteRowText).not.toMatch(/\d/);
    console.log(`[geometry] status=${id}: counts hidden, triggers enabled`);
  }

  await openStory(page, 'product-filterrail--ready');
  const designOps = page.getByRole('checkbox', { name: /^Design ops/ });
  await expect(designOps).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /^Senior\s*17$/ })).toBeEnabled();
  await expect(
    page.getByRole('button', { name: /All roles\s*42/ }),
  ).toBeVisible();
});

test('FilterRail has no axe serious or critical violations across states and themes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const stories = [
    'product-filterrail--ready',
    'product-filterrail--loading',
    'product-filterrail--failed',
    'product-filterrail--default',
    'product-filterrail--changed',
    'product-filterrail--level-mixed',
    'product-filterrail--country-menu-open',
    'product-filterrail--long-labels',
    'product-filterrail--dark',
    'product-filterrail--narrow-390',
    'product-filterrail--inline-menus',
  ];

  for (const id of stories) {
    await openStory(page, id);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(
      serious.map((violation) => `${violation.id}: ${violation.help}`),
      `${id} axe serious/critical`,
    ).toEqual([]);
    if (results.violations.length > 0) {
      console.log(
        `[axe] ${id}: ${results.violations.map((v) => `${v.id}(${v.impact})`).join(', ')}`,
      );
    }
  }
});
