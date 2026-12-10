const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');

function parseGbp(text) {
  const match = text.replace(/,/g, '').match(/£\s*(\d+(?:\.\d{2})?)/);
  if (!match) throw new Error(`Could not parse GBP amount from: "${text}"`);
  return Number(match[1]);
}

test('crosses the £40 UK free-delivery boundary dynamically', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto('/products/luxury-hot-chocolate', { waitUntil: 'domcontentloaded' });

  const acceptCookies = page.getByRole('button', { name: /accept all|accept/i }).first();
  if (await acceptCookies.isVisible({ timeout: 4000 }).catch(() => false)) {
    await acceptCookies.click();
  }

  const oneTimeOption = page.getByText(/one-time|one off/i).first();
  if (await oneTimeOption.isVisible({ timeout: 2000 }).catch(() => false)) {
    await oneTimeOption.click();
  }

  const priceText = await page.locator('main').getByText(/£\d+\.\d{2}/).first().innerText();
  const unitPrice = parseGbp(priceText);
  const qtyToCross40 = Math.floor(40 / unitPrice) + 1;

  await page.getByRole('button', { name: /add to bag/i }).first().click();

  const qtyInput = page.locator('input[name="updates[]"], input[aria-label*="quantity" i]').first();
  await expect(qtyInput).toBeVisible({ timeout: 15000 });

  const belowQty = Math.max(1, qtyToCross40 - 1);
  await qtyInput.fill(String(belowQty));
  await qtyInput.press('Enter');
  await expect(page.locator('body')).toContainText(`£${(unitPrice * belowQty).toFixed(2)}`);

  await qtyInput.fill(String(qtyToCross40));
  await qtyInput.press('Enter');
  const crossedTotal = Number((unitPrice * qtyToCross40).toFixed(2));
  expect(crossedTotal).toBeGreaterThanOrEqual(40);
  await expect(page.locator('body')).toContainText(`£${crossedTotal.toFixed(2)}`);

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-threshold-crossed.png'),
    fullPage: true,
  });
});
