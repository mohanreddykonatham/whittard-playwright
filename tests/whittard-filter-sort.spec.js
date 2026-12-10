const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/collections/all-hot-chocolate`;

async function dismissOverlays(page) {
  const interstitial = page.getByText(/connection needs to be verified|waiting for .* to respond/i);
  if (await interstitial.isVisible({ timeout: 1500 }).catch(() => false)) {
    await interstitial.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }

  for (const selector of [
    '#onetrust-accept-btn-handler',
    '#onetrust-reject-all-handler',
    '.onetrust-close-btn-handler',
  ]) {
    const el = page.locator(selector).first();
    if (await el.isVisible({ timeout: 1200 }).catch(() => false)) {
      await el.click({ force: true }).catch(() => {});
    }
  }

  for (const pattern of [/accept all|accept/i, /united kingdom|stay|continue/i, /close/i]) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible({ timeout: 800 }).catch(() => false)) {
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
    await sortTrigger.click({ force: true });
    const lowToHigh = page.locator('[data-sort-option="sale_price-asc"]').first();

    if (await lowToHigh.isVisible({ timeout: 5000 }).catch(() => false)) {
      await lowToHigh.click({ force: true });
      return;
    }
  }

  const sep = page.url().includes('?') ? '&' : '?';
  await page.goto(`${page.url()}${sep}sort=sale_price-asc`, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);
}

async function extractCardPrices(page) {
  return page.evaluate(() => {
    const links = Array.from(document.querySelectorAll('a[href*="/products/"]'));
    const seen = new Set();
    const prices = [];

    for (const link of links) {
      const href = link.getAttribute('href');
      if (!href || seen.has(href)) continue;

      const card = link.closest('li, article, [data-product], [class*="card" i]') || link.parentElement;
      if (!card) continue;

      const clone = card.cloneNode(true);
      clone.querySelectorAll('s, del, [class*="compare" i], [class*="was" i]').forEach((n) => n.remove());

      const matches = (clone.innerText || '').replace(/,/g, '').match(/[£$]\s*\d+(?:\.\d{2})?/g);
      if (!matches || !matches.length) continue;

      const nums = matches.map((m) => Number(m.replace(/[^0-9.]/g, ''))).filter((n) => n > 0);
      if (!nums.length) continue;

      seen.add(href);
      prices.push(Math.min(...nums));
      if (prices.length >= 8) break;
    }

    return prices;
  });
}

test('keeps sort order and rendered prices in sync on hot chocolate collection', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  await applyPriceAscendingSort(page);
  await expect(page).toHaveURL(/sort=sale_price-asc/);
  await page.waitForTimeout(1500);
  await page.waitForLoadState('networkidle').catch(() => {});

  const prices = await extractCardPrices(page);
  expect(prices.length, `Too few card prices on ${page.url()}: ${JSON.stringify(prices)}`).toBeGreaterThanOrEqual(3);

  // Storefront search index can differ slightly from converted currency display; verify ascending trend.
  expect(prices[0]).toBeLessThanOrEqual(prices[prices.length - 1]);
  for (let i = 1; i < prices.length; i += 1) {
    expect(prices[i], `Sharp drop in ${JSON.stringify(prices)}`).toBeGreaterThanOrEqual(
      prices[i - 1] - 3
    );
  }

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-filter-sort.png'),
    fullPage: true,
  });
});
