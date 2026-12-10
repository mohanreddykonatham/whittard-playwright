const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const PRODUCT_URL = `${ORIGIN}/en-gb/products/luxury-hot-chocolate`;
const COLLECTION_URL = `${ORIGIN}/en-gb/collections/all-hot-chocolate`;

function parseGbp(text) {
  const match = text.replace(/,/g, '').match(/£\s*(\d+(?:\.\d{2})?)/);
  if (!match) throw new Error(`Could not parse GBP amount from: "${text}"`);
  return Number(match[1]);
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

async function gotoUk(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await dismissPopups(page);

  if (!page.url().includes('/en-gb/')) {
    const ukUrl = page.url().replace(/\/en-[a-z]{2}\//i, '/en-gb/');
    await page.goto(ukUrl.includes('/en-gb/') ? ukUrl : url, { waitUntil: 'domcontentloaded' });
    await dismissPopups(page);
  }
}

test('crosses the £40 UK free-delivery boundary dynamically', async ({ page, context }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });
  await forceUkContext(context);

  await gotoUk(page, PRODUCT_URL);

  if (!page.url().includes('/products/')) {
    await gotoUk(page, COLLECTION_URL);

    const firstProduct = page.locator('a[href*="/products/"]').first();
    await expect(firstProduct, `No product link on ${page.url()}`).toBeVisible({ timeout: 15000 });
    await firstProduct.click();
    await page.waitForLoadState('domcontentloaded');
    await dismissPopups(page);
  }

  const oneTimeOption = page.getByText(/one-time|one off/i).first();
  if (await oneTimeOption.isVisible({ timeout: 2000 }).catch(() => false)) {
    await oneTimeOption.click();
  }

  const priceLocator = page.locator(':visible').getByText(/£\s*\d+\.\d{2}/).first();
  const title = await page.title().catch(() => 'unknown');
  await expect(priceLocator, `No GBP price on ${page.url()} (title: "${title}")`).toBeVisible({
    timeout: 15000,
  });

  const unitPrice = parseGbp(await priceLocator.innerText());
  const qtyToCross40 = Math.floor(40 / unitPrice) + 1;

  await page.getByRole('button', { name: /add to bag|add to basket|add to cart/i }).first().click();

  const qtyInput = page
    .locator('input[name="updates[]"], input[name*="quantity" i], input[aria-label*="quantity" i]')
    .first();
  await expect(qtyInput, `No quantity input on ${page.url()}`).toBeVisible({ timeout: 15000 });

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
