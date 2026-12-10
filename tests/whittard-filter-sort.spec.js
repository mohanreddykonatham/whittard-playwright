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

async function forceUkContext(context) {
  await context.addCookies([
    { name: 'localization', value: 'GB', domain: '.whittard.com', path: '/' },
    { name: 'cart_currency', value: 'GBP', domain: '.whittard.com', path: '/' },
  ]);
}

async function dismissPopups(page) {
  for (const pattern of [/accept all|accept/i, /united kingdom|stay|continue/i, /close/i]) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible({ timeout: 2500 }).catch(() => false)) {
      await btn.click().catch(() => {});
    }
  }
}

async function applyPriceAscendingSort(page) {
  const nativeSelect = page.locator('select[name="sort_by"], select[aria-label*="sort" i]').first();
  if (await nativeSelect.isVisible({ timeout: 3000 }).catch(() => false)) {
    await nativeSelect.selectOption('price-ascending');
    return;
  }

  const sortTrigger = page
    .locator('button, [role="button"], [role="combobox"], summary')
    .filter({ hasText: /sort|featured|best selling/i })
    .first();

  if (await sortTrigger.isVisible({ timeout: 4000 }).catch(() => false)) {
    await sortTrigger.click();
    const lowToHigh = page
      .locator('a, button, [role="option"], li')
      .filter({ hasText: /low to high|price.*asc/i })
      .first();

    if (await lowToHigh.isVisible({ timeout: 4000 }).catch(() => false)) {
      await lowToHigh.click();
      return;
    }
  }

  await page.goto(`${COLLECTION_URL}?sort_by=price-ascending`, { waitUntil: 'domcontentloaded' });
  await dismissPopups(page);
}

test('keeps sort order and rendered prices in sync on hot chocolate collection', async ({
  page,
  context,
}) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  await forceUkContext(context);

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissPopups(page);

  await applyPriceAscendingSort(page);
  await page.waitForLoadState('networkidle').catch(() => {});

  const productPrices = page.locator('a[href*="/products/"]').locator('..').getByText(/£\s*\d+\.\d{2}/);
  const priceLocator =
    (await productPrices.count()) >= 3
      ? productPrices
      : page.locator(':visible').getByText(/£\s*\d+\.\d{2}/);

  await expect(priceLocator.first(), `No GBP prices on ${page.url()}`).toBeVisible({
    timeout: 15000,
  });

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
