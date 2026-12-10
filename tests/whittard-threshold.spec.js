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

async function setCartQuantity(page, targetQty) {
  const qtyInput = page
    .locator(
      'input[name="updates[]"]:visible, input[name*="quantity" i]:visible, input[aria-label*="quantity" i]:visible'
    )
    .first();

  if (await qtyInput.isVisible({ timeout: 5000 }).catch(() => false)) {
    const current = Number(await qtyInput.inputValue().catch(() => '1')) || 1;
    const plusBtn = page
      .locator('button[name="plus"], button[aria-label*="increase" i], button[aria-label*="add" i]')
      .filter({ hasNotText: /add to/i })
      .first();
    const minusBtn = page
      .locator('button[name="minus"], button[aria-label*="decrease" i], button[aria-label*="reduce" i]')
      .first();

    if (targetQty > current && (await plusBtn.isVisible({ timeout: 1500 }).catch(() => false))) {
      for (let i = current; i < targetQty; i += 1) {
        await plusBtn.click();
        await page.waitForTimeout(400);
      }
      return;
    }

    if (targetQty < current && (await minusBtn.isVisible({ timeout: 1500 }).catch(() => false))) {
      for (let i = current; i > targetQty; i -= 1) {
        await minusBtn.click();
        await page.waitForTimeout(400);
      }
      return;
    }

    await qtyInput.fill(String(targetQty));
    await qtyInput.press('Enter');
    return;
  }

  const cartRes = await page.request.get(`${new URL(page.url()).origin}/cart.js`);
  const cart = await cartRes.json();
  if (!cart.items || !cart.items.length) {
    throw new Error(`Cart is empty on ${page.url()}`);
  }

  await page.request.post(`${new URL(page.url()).origin}/cart/change.js`, {
    data: { line: 1, quantity: targetQty },
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);
}

test('crosses the 40 free-delivery boundary dynamically', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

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

  const { symbol, amount: unitPrice } = parseMoney(await priceLocator.innerText());
  const qtyToCross = Math.floor(THRESHOLD / unitPrice) + 1;
  const belowQty = Math.max(1, qtyToCross - 1);

  await page.getByRole('button', { name: /add to bag|add to basket|add to cart/i }).first().click();
  await page.waitForTimeout(1500);

  const origin = new URL(page.url()).origin;
  const localePrefix = page.url().match(/\/(en-[a-z]{2})\//i)?.[1];
  const cartUrl = localePrefix ? `${origin}/${localePrefix}/cart` : `${origin}/cart`;

  await page.goto(cartUrl, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  await setCartQuantity(page, belowQty);
  await expect(page.locator('body')).toContainText(`${symbol}${(unitPrice * belowQty).toFixed(2)}`, {
    timeout: 15000,
  });

  await setCartQuantity(page, qtyToCross);
  const crossedTotal = Number((unitPrice * qtyToCross).toFixed(2));
  expect(crossedTotal).toBeGreaterThanOrEqual(THRESHOLD);
  await expect(page.locator('body')).toContainText(`${symbol}${crossedTotal.toFixed(2)}`, {
    timeout: 15000,
  });

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-threshold-crossed.png'),
    fullPage: true,
  });
});
