const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ATTACHMENTS_DIR = path.join(process.cwd(), 'confluence-attachments');
const ORIGIN = 'https://whittard.com';
const COLLECTION_URL = `${ORIGIN}/collections/all-hot-chocolate`;
const THRESHOLD = 40;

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

function moneyRegex(amount) {
  const formatted = amount.toFixed(2).replace('.', '\\.');
  return new RegExp(`[£$]\\s*${formatted}`);
}

test('crosses the 40 free-delivery boundary dynamically', async ({ page }) => {
  fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

  await page.goto(COLLECTION_URL, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  const firstProduct = page.locator('a[href*="/products/"]').first();
  await expect(firstProduct, `No product link on ${page.url()}`).toBeVisible({ timeout: 15000 });

  const href = await firstProduct.getAttribute('href');
  const productUrl = new URL(href, page.url());
  const origin = productUrl.origin;
  const localePrefix = productUrl.pathname.match(/^\/(en-[a-z]{2})\//i)?.[1];
  const basePath = localePrefix ? `${origin}/${localePrefix}` : origin;

  await firstProduct.click();
  await page.waitForLoadState('domcontentloaded');
  await dismissOverlays(page);

  const productJsonRes = await page.request.get(`${origin}${productUrl.pathname}.json`);
  expect(productJsonRes.ok(), `GET ${productUrl.pathname}.json failed`).toBeTruthy();
  const { product } = await productJsonRes.json();

  const variant =
    product.variants.find((v) => v.available !== false && Number(v.price) > 0) ||
    product.variants[0];
  const variantId = variant.id;
  const unitPrice = Number(variant.price);
  expect(unitPrice).toBeGreaterThan(0);

  const qtyToCross = Math.floor(THRESHOLD / unitPrice) + 1;
  const belowQty = Math.max(1, qtyToCross - 1);

  await page.goto(`${basePath}/cart/clear`, { waitUntil: 'domcontentloaded' });
  await dismissOverlays(page);

  await page.goto(`${basePath}/cart/add?id=${variantId}&quantity=${belowQty}`, {
    waitUntil: 'domcontentloaded',
  });
  await dismissOverlays(page);

  const belowTotal = Number((unitPrice * belowQty).toFixed(2));
  if (unitPrice < THRESHOLD) {
    expect(belowTotal).toBeLessThan(THRESHOLD);
  }
  await expect(page.locator('body')).toContainText(moneyRegex(belowTotal), { timeout: 15000 });

  await page.goto(`${basePath}/cart/change?line=1&quantity=${qtyToCross}`, {
    waitUntil: 'domcontentloaded',
  });
  await dismissOverlays(page);

  const crossedTotal = Number((unitPrice * qtyToCross).toFixed(2));
  expect(crossedTotal).toBeGreaterThanOrEqual(THRESHOLD);
  await expect(page.locator('body')).toContainText(moneyRegex(crossedTotal), { timeout: 15000 });

  await page.screenshot({
    path: path.join(ATTACHMENTS_DIR, 'whittard-threshold-crossed.png'),
    fullPage: true,
  });
});
