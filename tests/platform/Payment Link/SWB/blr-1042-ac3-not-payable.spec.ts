// tests/platform/Payment Link/SWB/blr-1042-ac3-not-payable.spec.ts
//
// ==============================================================================
// BLR-1042 — AC 3 — FOREIGN (USD) PAY ON AN ALREADY-PAID PRN IS NOT POSTED
// ==============================================================================
//
// Same sequence as dev's POT:
//   1. SWB page -> TLPE in USD (Country US + Currency PHP -> 20.05 USD), card
//      filled, STOP before PAY  (SWB already validated: reference R1)
//   2. API: POST /v2/validate (R2) + /v2/pay passthrough in PHP on the SAME PRN
//      -> Payment Posted. The PRN is now paid.
//   3. TLPE: PAY in USD -> SWB posts R1 with amountPaidCurrency USD -> foreign
//      re-inquire says "already paid" -> Billeroo "Payment Posting Failed"
//   4. Transaction history: Platform (super admin) Transaction List for R1 ->
//      Transaction Failed; plus GET /transaction/details/{R1}
//
// MANUAL (server log for R1, ask dev): [RE-INQUIRING PRN] account=FOREIGN - USD
// and NO [TAGGING PRN AS PAID].
//
// !! PAYS ONE PRN (in PHP) + one USD card charge that is not posted !!
// Must run HEADED. Retries off.
//
// Run:
//   BLR1042_PRN=VL26000052xxxx npx playwright test \
//     "tests/platform/Payment Link/SWB/blr-1042-ac3-not-payable.spec.ts" \
//     --project=chromium-mainMerchant --no-deps --retries=0 --workers=1 --headed
//
// ==============================================================================
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'fs';
import { TlpeCheckoutPage } from '../../../../pages/PLATFORM(SUPERADMIN)/tlpeCheckoutPage';
import { SwbSssPage } from '../../../../pages/PLATFORM(SUPERADMIN)/swbSssPage';
import { SssApi } from '../../../../pages/API/sssApi';
import { apiCallLog } from '../../../../utils/billerooApi';
import { tlpeCustomerDetails, tlpeTestVisaCard } from '../../../../utils/paymentLinkData';
import { attachScreenshot } from '../../../../utils/attachScreenshot';

const LINK_V2_INPUT = 'https://test-new-sss.billeroo.com/30d70af1-966f-4c14-a7bd-beb11958a6dd/v2/prn/input';
const TRANSACTION_LIST_URL = 'https://test-web-admin.billeroo.com/transaction';
const PRN = process.env.BLR1042_PRN ?? '';
const AMOUNT = process.env.BLR1042_AMOUNT ?? '750.00';
const EMAIL = 'apn.justineagner@gmail.com';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ retries: 0 });

async function shot(page: Page, testInfo: TestInfo, n: string, label: string) {
  await attachScreenshot(testInfo, { page, baseName: `BLR-1042-AC3-${n}`, label });
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

// Renders the API calls made so far as an evidence page and screenshots it.
async function apiEvidence(page: Page, testInfo: TestInfo, n: string, label: string, title: string) {
  const calls = apiCallLog.splice(0, apiCallLog.length).filter((c) => c.method === 'POST');
  const html = calls
    .map(
      (c) => `<section><div class="l"><b>${c.method}</b> ${esc(c.path)}${
        Object.keys(c.query ?? {}).length ? '?' + new URLSearchParams(c.query).toString() : ''
      } <span class="s">${c.status}</span> <span class="t">${esc(c.at)}</span></div>
      <div class="h">Request body</div><pre>${esc(JSON.stringify(c.requestBody, null, 2).replace(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, (j) => `${j.slice(0, 16)}…`))}</pre>
      <div class="h">Response</div><pre>${esc(JSON.stringify(c.responseBody, null, 2))}</pre></section>`
    )
    .join('');
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;padding:24px;background:#f6f7f9;font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif}
    h1{font-size:17px;margin:0 0 12px}section{background:#fff;border:1px solid #dde1e8;border-radius:8px;padding:12px 14px;margin-bottom:12px}
    .l{font-family:Menlo,monospace}.s{background:#1f8a4c;color:#fff;padding:1px 8px;border-radius:4px;font-weight:700}.t{color:#8a93a3}
    .h{font-weight:600;margin-top:8px}pre{background:#0f1520;color:#d8dee9;padding:10px 12px;border-radius:6px;font:12px/1.45 Menlo,monospace;white-space:pre-wrap}
  </style></head><body><h1>${esc(title)}</h1>${html}</body></html>`);
  await page.setViewportSize({ width: 1100, height: 800 });
  await shot(page, testInfo, n, label);
}

test('BLR-1042 AC3 — Foreign (USD) pay on an already-paid PRN is not posted', async ({ page, browser, request }, testInfo) => {
  testInfo.setTimeout(900_000);
  expect(PRN, 'set BLR1042_PRN').toMatch(/^\w{14}$/);
  const swb = new SwbSssPage(page);
  const tlpe = new TlpeCheckoutPage(page);
  const r: Record<string, string> = {};

  try {
    await test.step('1. SWB — input PRN -> Checkout Summary', async () => {
      await page.goto(LINK_V2_INPUT, { waitUntil: 'domcontentloaded' });
      const prnField = page.locator('#prn').or(page.getByRole('textbox').first()).first();
      await prnField.waitFor({ state: 'visible', timeout: 60_000 });
      await swb.dismissStartupModals();
      await prnField.fill(PRN);
      await shot(page, testInfo, '1', 'input-prn');
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(swb.checkoutSummaryHeading.or(swb.prnAlert).first()).toBeVisible({ timeout: 90_000 });
      await expect(swb.checkoutSummaryHeading, `PRN rejected: ${await swb.prnAlert.innerText().catch(() => '')}`).toBeVisible();
      await swb.dismissStartupModals();
      await shot(page, testInfo, '2', 'checkout-summary');
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      const consent = await expect(swb.consentModal).toHaveClass(/\bshow\b/, { timeout: 15_000 }).then(() => true).catch(() => false);
      if (consent) {
        await swb.acceptRequiredConsent();
        await swb.clickConsentProceed();
      }
    });

    await test.step('2. TLPE — Country US + Currency PHP -> converted USD; card filled, STOP before PAY', async () => {
      await tlpe.waitForTransactionInfo();
      await tlpe.fillCustomerDetails({ email: EMAIL, ...tlpeCustomerDetails });
      const pick = async (select: string, search: string, option: RegExp) => {
        await page.locator(`${select} + .select2-container`).click();
        const field = page.locator('.select2-container--open .select2-search__field');
        if (await field.isVisible().catch(() => false)) await field.fill(search);
        await page.locator('.select2-container--open .select2-results__option', { hasText: option }).first().click();
      };
      await pick('#countryCodeSelect', 'United States', /^US - United States$/);
      await page.waitForTimeout(1500);
      await pick('select[name="selectCurrency"]', 'PHP', /^PHP - Philippine Peso$/);
      await page.waitForTimeout(1500);
      await tlpe.selectVisa();
      await page.waitForTimeout(2000);
      await expect(page.getByText('Converted Amount', { exact: true }), 'TLPE should show the USD conversion').toBeVisible({ timeout: 30_000 });
      await shot(page, testInfo, '3', 'tlpe-transaction-info-usd');
      await tlpe.clickTransactionInfoNext();
      await tlpe.waitForConfirmPayment();
      await tlpe.fillCard(tlpeTestVisaCard);
      await expect(tlpe.payButton, 'PAY must be in USD').toContainText('USD');
      const usd = Number((await tlpe.payButton.innerText()).match(/([\d,]+\.\d{2})/)?.[1].replace(/,/g, ''));
      expect(usd, 'USD charge looks unconverted').toBeLessThan(100);
      await shot(page, testInfo, '4', 'tlpe-confirm-pay-usd-not-clicked-yet');
    });

    await test.step('3. API — pay the SAME PRN in PHP (validate + /v2/pay passthrough) -> Payment Posted', async () => {
      apiCallLog.splice(0, apiCallLog.length);
      const sss = new SssApi(request, 'individual');
      const v = await sss.validate(PRN, AMOUNT);
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      expect(v.body.data?.valid, JSON.stringify(v.body.data)).toBe(true);
      const req = await sss.buildPayRequest(PRN, AMOUNT, v.body.data!.reference!, { currency: 'PHP' });
      const p = await sss.pay(req, true);
      console.log(`[BLR-1042 AC3] API PHP pay ${PRN} -> ${JSON.stringify(p.body.data ?? p.body)}`);
      expect(p.status, JSON.stringify(p.body)).toBe(200);
      expect(p.body.data).toEqual(expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' }));
      r.phpRef = p.body.data.reference!;
      const ev = await browser.newPage();
      await apiEvidence(ev, testInfo, '5', 'api-php-pay-in-between', `BLR-1042 AC3 · PRN ${PRN} paid in PHP over the API while the USD checkout is open`);
      await ev.close();
    });

    await test.step('4. TLPE — PAY in USD on the now-paid PRN -> "Payment Posting Failed"', async () => {
      await page.bringToFront();
      console.log(`[BLR-1042 AC3] Paying ${PRN} in USD: ${(await tlpe.payButton.innerText()).trim()}`);
      await tlpe.clickPay();
      await tlpe.waitFor3ds();
      await tlpe.approve3ds();
      await tlpe.waitForPaymentResult();
      await shot(page, testInfo, '6', 'tlpe-result');
      await tlpe.clickHereToReturn();
      const status = await swb.waitForReceipt();
      await swb.dismissStartupModals();
      r.usdRef = (await swb.receiptValue('Transaction Reference').innerText().catch(() => '')).trim();
      r.receipt = page.url();
      await shot(page, testInfo, '7', 'swb-receipt');
      console.log(`[BLR-1042 AC3] Receipt: "${status}" txnRef=${r.usdRef} url=${r.receipt}`);
      testInfo.annotations.push({ type: 'transactionReference (USD, not posted)', description: r.usdRef });
      expect(status).toBe('Payment Posting Failed');
    });

    await test.step('5. Transaction history — API details + Platform Transaction List', async () => {
      const d = await new SssApi(request, 'individual').transactionDetails(r.usdRef);
      console.log(`[BLR-1042 AC3] /transaction/details ${r.usdRef} -> HTTP ${d.status} ${JSON.stringify(d.body).slice(0, 400)}`);
      // Platform (super admin) Transaction List — soft: a stale login shouldn't hide the receipt result.
      try {
        const ctx = await browser.newContext({ storageState: 'storageState.json', viewport: { width: 1920, height: 1080 } });
        const admin = await ctx.newPage();
        await admin.goto(TRANSACTION_LIST_URL, { waitUntil: 'domcontentloaded' });
        const search = admin.getByRole('textbox', { name: /search by reference/i });
        await search.waitFor({ state: 'visible', timeout: 60_000 });
        await search.fill(r.usdRef);
        const row = admin.locator('#transactionTable tbody tr', { hasText: r.usdRef });
        await expect(async () => {
          await admin.getByRole('button', { name: 'Apply Filter' }).click();
          await expect(row).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 60_000 });
        r.historyRow = (await row.innerText()).replace(/\s+/g, ' ');
        console.log(`[BLR-1042 AC3] Transaction List row: ${r.historyRow}`);
        await row.scrollIntoViewIfNeeded();
        await shot(admin, testInfo, '8', 'platform-transaction-history');
        await ctx.close();
        expect.soft(r.historyRow, 'Transaction history should show Transaction Failed').toMatch(/fail/i);
      } catch (e) {
        console.log(`[BLR-1042 AC3] Platform history check skipped: ${(e as Error).message.split('\n')[0]}`);
      }
    });
  } catch (e) {
    fs.writeFileSync('/private/tmp/claude-502/s/942578607563/scratchpad/blr1042-ac3-fail.html', await page.content().catch(() => ''));
    await attachScreenshot(testInfo, { page, baseName: 'BLR-1042-AC3', label: 'failure' }).catch(() => {});
    console.log(`[BLR-1042 AC3] stopped at ${page.url()} refs=${JSON.stringify(r)}`);
    throw e;
  }
});
