const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/en-gb/collections/all-hot-chocolate`;

function extractPrices(texts) {
  return texts
    .map((t) => t.replace(/,/g, '').match(/£\s*(\d+(?:\.\d{2})?)/))
    .filter(Boolean)
    .map((m) => Number(m[1]));
}

async function dismissPopups(page) {
  for (const pattern of [/accept all|accept/i, /united kingdom|stay|continue/i, /close/i]) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible({ timeout: 2500 }).catch(() => false)) {
      await btn.click().catch(() => {});
    }
  }
}

test('keeps sort order and rendered prices in sync on hot chocolate collection', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissPopups(page);

  const sortSelect = page.locator('select[name="sort_by"], select[aria-label*="sort" i]').first();
  await expect(sortSelect, `No sort select on ${page.url()}`).toBeVisible({ timeout: 15000 });
  await sortSelect.selectOption('price-ascending');

  await expect(page).toHaveURL(/sort_by=price-ascending/);
  await page.waitForLoadState('networkidle').catch(() => {});

  const priceTexts = await page.locator(':visible').getByText(/£\s*\d+\.\d{2}/).allInnerTexts();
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
