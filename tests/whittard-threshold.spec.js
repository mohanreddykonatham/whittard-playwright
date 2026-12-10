const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/collections/all-hot-chocolate`;
const THRESHOLD = 40;

function parseMoney(text) {
  const match = text.replace(/,/g, '').match(/([£$])\s*(\d+(?:\.\d{2})?)/);
  if (!match) throw new Error(`Could not parse price from: "${text}"`);
  return { symbol: match[1], amount: Number(match[2]) };
}

async function waitPastVerification(page) {
  const interstitial = page.getByText(/connection needs to be verified|waiting for .* to respond/i);
  if (await interstitial.isVisible({ timeout: 1500 }).catch(() => false)) {
    await interstitial.waitFor({ state: 'hidden', timeout: 25000 }).catch(() => {});
    await page.waitForLoadState('domcontentloaded').catch(() => {});
  }
}

async function dismissOverlays(page) {
  await waitPastVerification(page);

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

async function setLineQuantity(page, origin, quantity) {
  const res = await page.request.post(`${origin}/cart/change.js`, {
    data: { line: 1, quantity },
  });
  expect(res.ok(), `POST /cart/change.js failed with ${res.status()}`).toBeTruthy();
  const cart = await res.json();
  expect(cart.items.length).toBeGreaterThan(0);
  return cart;
}

test('crosses the 40 free-delivery boundary dynamically', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  const origin = new URL(page.url()).origin;
  await page.request.post(`${origin}/cart/clear.js`).catch(() => {});

  const firstProduct = page.locator('a[href*="/products/"]').first();
  await expect(firstProduct, `No product link on ${page.url()}`).toBeVisible({ timeout: 15000 });
  await firstProduct.click();
  await page.waitForLoadState('domcontentloaded');
  await dismissOverlays(page);

  const oneTimeOption = page.getByText(/one-time|one off/i).first();
  if (await oneTimeOption.isVisible({ timeout: 2000 }).catch(() => false)) {
    await oneTimeOption.click();
  }

  const priceLocator = page.locator(':visible').getByText(/[£$]\s*\d+\.\d{2}/).first();
  await expect(priceLocator, `No price on ${page.url()}`).toBeVisible({ timeout: 15000 });

  const { symbol } = parseMoney(await priceLocator.innerText());

  await page.getByRole('button', { name: /add to bag|add to basket|add to cart/i }).first().click();

  let cart = null;
  await expect
    .poll(
      async () => {
        const r = await page.request.get(`${origin}/cart.js`);
        if (!r.ok()) return 0;
        cart = await r.json();
        return cart.item_count || 0;
      },
      { timeout: 15000 }
    )
    .toBeGreaterThan(0);

  const unitPrice = cart.items[0].final_price / 100;
  const qtyToCross = Math.floor(THRESHOLD / unitPrice) + 1;
  const belowQty = Math.max(1, qtyToCross - 1);

  const belowCart = await setLineQuantity(page, origin, belowQty);
  const belowTotal = belowCart.items[0].final_line_price / 100;
  expect(belowTotal).toBeCloseTo(unitPrice * belowQty, 2);
  if (unitPrice < THRESHOLD) {
    expect(belowTotal).toBeLessThan(THRESHOLD);
  }

  const crossedCart = await setLineQuantity(page, origin, qtyToCross);
  const crossedTotal = crossedCart.items[0].final_line_price / 100;
  expect(crossedTotal).toBeGreaterThanOrEqual(THRESHOLD);

  const localePrefix = page.url().match(/\/(en-[a-z]{2})\//i)?.[1];
  const cartUrl = localePrefix ? `${origin}/${localePrefix}/cart` : `${origin}/cart`;
  await page.goto(cartUrl, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  await expect(page.locator('body')).toContainText(`${symbol}${crossedTotal.toFixed(2)}`, {
    timeout: 15000,
  });

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-threshold-crossed.png'),
    fullPage: true,
  });
});
