const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');

function extractPrices(texts) {
  return texts
    .map((t) => t.replace(/,/g, '').match(/£\s*(\d+(?:\.\d{2})?)/))
    .filter(Boolean)
    .map((m) => Number(m[1]));
}

test('keeps sort order and rendered prices in sync on hot chocolate collection', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto('/collections/hot-chocolate', { waitUntil: 'domcontentloaded' });

  const acceptCookies = page.getByRole('button', { name: /accept all|accept/i }).first();
  if (await acceptCookies.isVisible({ timeout: 4000 }).catch(() => false)) {
    await acceptCookies.click();
  }

  const sortSelect = page.locator('select[name="sort_by"], select[aria-label*="sort" i]').first();
  await expect(sortSelect).toBeVisible({ timeout: 15000 });
  await sortSelect.selectOption('price-ascending');

  await expect(page).toHaveURL(/sort_by=price-ascending/);
  await page.waitForLoadState('networkidle').catch(() => {});

  const priceTexts = await page.locator('main').getByText(/£\d+\.\d{2}/).allInnerTexts();
  const prices = extractPrices(priceTexts).slice(0, 8);

  expect(prices.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < prices.length; i += 1) {
    expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
  }

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-filter-sort.png'),
    fullPage: true,
  });
});
