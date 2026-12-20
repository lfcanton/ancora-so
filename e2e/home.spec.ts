import { expect, test } from '@playwright/test';

test('home page renders the roles page heading', async ({ page }) => {
  // `?region=all` is not rewritten by the proxy and renders app/page.tsx.
  await page.goto('/?region=all');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Design roles',
  );
  await expect(page.getByRole('main')).toHaveCount(1);
});
