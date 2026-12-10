const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/collections/all-hot-chocolate`;

function parseMoney(text) {
  const match = text.replace(/,/g, '').match(/([£$])\s*(\d+(?:\.\d{2})?)/);
  if (!match) throw new Error(`Could not parse price from: "${text}"`);
  return { symbol: match[1], amount: Number(match[2]) };
}

async function dismissPopups(page) {
  for (const pattern of [/accept all|accept/i, /united kingdom|stay|continue/i, /close/i]) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible({ timeout: 2500 }).catch(() => false)) {
      await btn.click().catch(() => {});
    }
  }
}

test('crosses the 40 free-delivery boundary dynamically', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissPopups(page);

  const firstProduct = page.locator('a[href*="/products/"]').first();
  await expect(firstProduct, `No product link on ${page.url()}`).toBeVisible({ timeout: 15000 });
  await firstProduct.click();
  await page.waitForLoadState('domcontentloaded');
  await dismissPopups(page);

  const oneTimeOption = page.getByText(/one-time|one off/i).first();
  if (await oneTimeOption.isVisible({ timeout: 2000 }).catch(() => false)) {
    await oneTimeOption.click();
  }

  const priceLocator = page.locator(':visible').getByText(/[£$]\s*\d+\.\d{2}/).first();
  const title = await page.title().catch(() => 'unknown');
  await expect(priceLocator, `No price on ${page.url()} (title: "${title}")`).toBeVisible({
    timeout: 15000,
  });

  const { symbol, amount: unitPrice } = parseMoney(await priceLocator.innerText());
  const threshold = 40;
  const qtyToCross = Math.floor(threshold / unitPrice) + 1;

  await page.getByRole('button', { name: /add to bag|add to basket|add to cart/i }).first().click();

  const qtyInput = page
    .locator('input[name="updates[]"], input[name*="quantity" i], input[aria-label*="quantity" i]')
    .first();
  await expect(qtyInput, `No quantity input on ${page.url()}`).toBeVisible({ timeout: 15000 });

  const belowQty = Math.max(1, qtyToCross - 1);
  await qtyInput.fill(String(belowQty));
  await qtyInput.press('Enter');
  await expect(page.locator('body')).toContainText(`${symbol}${(unitPrice * belowQty).toFixed(2)}`);

  await qtyInput.fill(String(qtyToCross));
  await qtyInput.press('Enter');
  const crossedTotal = Number((unitPrice * qtyToCross).toFixed(2));
  expect(crossedTotal).toBeGreaterThanOrEqual(threshold);
  await expect(page.locator('body')).toContainText(`${symbol}${crossedTotal.toFixed(2)}`);

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-threshold-crossed.png'),
    fullPage: true,
  });
});
