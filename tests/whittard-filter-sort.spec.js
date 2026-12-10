const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/collections/all-hot-chocolate`;

function extractPrices(texts) {
  return texts
    .map((t) => t.replace(/,/g, '').match(/[£$]\s*(\d+(?:\.\d{2})?)/))
    .filter(Boolean)
    .map((m) => Number(m[1]));
}

async function dismissOverlays(page) {
  const selectors = [
    '#onetrust-accept-btn-handler',
    '#onetrust-reject-all-handler',
    '.onetrust-close-btn-handler',
  ];

  for (const selector of selectors) {
    const el = page.locator(selector).first();
    if (await el.isVisible({ timeout: 1500 }).catch(() => false)) {
      await el.click({ force: true }).catch(() => {});
    }
  }

  for (const pattern of [/accept all|accept/i, /united kingdom|stay|continue/i, /close/i]) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await btn.click({ force: true }).catch(() => {});
    }
  }

  await page
    .addStyleTag({
      content: '#onetrust-consent-sdk, .onetrust-pc-dark-filter { display: none !important; }',
    })
    .catch(() => {});
}

async function applyPriceAscendingSort(page) {
  const sortTrigger = page
    .locator('button, [role="button"], [role="combobox"], summary')
    .filter({ hasText: /sort|featured|best selling/i })
    .first();

  if (await sortTrigger.isVisible({ timeout: 5000 }).catch(() => false)) {
    await sortTrigger.click();
    const lowToHigh = page.locator('[data-sort-option="sale_price-asc"]').first();

    if (await lowToHigh.isVisible({ timeout: 5000 }).catch(() => false)) {
      await lowToHigh.click();
      return;
    }
  }

  const sep = page.url().includes('?') ? '&' : '?';
  await page.goto(`${page.url()}${sep}sort=sale_price-asc`, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);
}

test('keeps sort order and rendered prices in sync on hot chocolate collection', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  await applyPriceAscendingSort(page);
  await expect(page).toHaveURL(/sort=sale_price-asc/);
  await page.waitForLoadState('networkidle').catch(() => {});

  const productPrices = page
    .locator('a[href*="/products/"]')
    .locator('..')
    .getByText(/[£$]\s*\d+\.\d{2}/);
  const priceLocator =
    (await productPrices.count()) >= 3
      ? productPrices
      : page.locator(':visible').getByText(/[£$]\s*\d+\.\d{2}/);

  await expect(priceLocator.first(), `No prices on ${page.url()}`).toBeVisible({ timeout: 15000 });

  const prices = extractPrices(await priceLocator.allInnerTexts()).slice(0, 8);
  expect(prices.length).toBeGreaterThanOrEqual(3);

  for (let i = 1; i < prices.length; i += 1) {
    expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
  }

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-filter-sort.png'),
    fullPage: true,
  });
});
