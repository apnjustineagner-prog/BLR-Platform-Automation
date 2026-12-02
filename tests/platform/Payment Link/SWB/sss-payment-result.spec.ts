// tests/platform/Payment Link/SWB/sss-payment-result.spec.ts
//
// ==============================================================================
// PAYMENT LINK — SWB — SSS — PAYMENT RESULT PAGE  (BLR-984)
// ==============================================================================
//
// Story: after a successful SSS payment on the Static Web Biller, the payment
// result page (receipt) shows "SSS Transaction Reference Number" — the value
// issued by SSS (same one shown in the payment posted email) — and it displays
// correctly on desktop and mobile browsers.
//
// TEST CASES COVERED:
//   6117  Result page shows the SSS Transaction Reference Number field when an
//         SSS payment is successful                                    (AC 1)
//   6118  The value matches the reference in the posted email          (AC 2)
//   6119  Label and value display correctly on a desktop browser       (AC 3)
//   6120  Label and value display correctly on a mobile browser        (AC 3)
//
// !! PAYS ONE PRN !!  All four cases verify ONE real payment (PRNs are single
// use). The PRN comes from swbSssPaymentPrnPool (first one not yet logged in
// benchmarks/swb-sss-input-prn/used-prns.json) and is logged there afterwards.
// The group runs serially with retries OFF — a retry would pay another PRN.
// Must run HEADED (TLPE fails before 3DS in headless; the config is headed).
//
// RE-RUN WITHOUT PAYING (receipts are public + reopenable):
//   SWB_RECEIPT_URL=<.../payment/result?transaction_id=...> \
//   SWB_PAID_AT=<ISO time the payment was made>   (only needed for the email case)
//
// Run:
//   npx playwright test "tests/platform/Payment Link/SWB/sss-payment-result.spec.ts" \
//     --project=chromium-admin --no-deps --retries=0 --workers=1
//
// ==============================================================================

import { test, expect, type Browser, type TestInfo } from '@playwright/test';
import { qase } from 'playwright-qase-reporter';
import fs from 'fs';
import path from 'path';
import { SwbSssPage } from '../../../../pages/PLATFORM(SUPERADMIN)/swbSssPage';
import { TlpeCheckoutPage } from '../../../../pages/PLATFORM(SUPERADMIN)/tlpeCheckoutPage';
import {
  swbSssInputPrnUrl,
  swbSssPaymentPrnPool,
  tlpeCustomerDetails,
  tlpeTestVisaCard,
} from '../../../../utils/paymentLinkData';
import { accountForProject } from '../../../../utils/accounts';
import { attachScreenshot, attachEmailScreenshot } from '../../../../utils/attachScreenshot';
import { fetchTransactionReceiptEmail } from '../../../../utils/fetchTransactionReceiptEmail';

const SSS_REF_LABEL = 'SSS Transaction Reference Number';
const POSTED_OK = 'Payment has been posted successfully';
// Same bookkeeping file the benchmark uses, so the two never pay the same PRN.
const USED_PRNS_FILE = path.resolve(process.cwd(), 'benchmarks/swb-sss-input-prn/used-prns.json');
// If a PRN pays but SSS fails to post it, try the next one — but never burn
// more than this many PRNs on a systemic posting outage.
const MAX_PAYMENT_ATTEMPTS = 2;

// Public consumer page — browse as a fresh visitor, not with the admin session.
test.use({ storageState: { cookies: [], origins: [] } });

type UsedPrn = { prn: string; at: string; label: string; result: string };
const readUsedPrns = (): UsedPrn[] => {
  try { return JSON.parse(fs.readFileSync(USED_PRNS_FILE, 'utf8')); } catch { return []; }
};
const markPrnUsed = (entry: UsedPrn) => {
  fs.mkdirSync(path.dirname(USED_PRNS_FILE), { recursive: true });
  fs.writeFileSync(USED_PRNS_FILE, JSON.stringify([...readUsedPrns(), entry], null, 2));
};

// What the one real payment produced; filled in beforeAll, read by every case.
const paid = {
  prn: '',
  receiptUrl: '',
  postingStatus: '',
  merchantReference: '',
  sssReference: '',
  paidAfter: new Date(),
};

// Pays one PRN through SWB -> TLPE (Visa + 3DS approve) and lands on the receipt.
async function payPrn(browser: Browser, testInfo: TestInfo, prn: string, email: string) {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: testInfo.project.use.viewport ?? undefined,
  });
  const page = await context.newPage();
  const swb = new SwbSssPage(page);
  const tlpe = new TlpeCheckoutPage(page);
  try {
    await swb.openInputPrn(swbSssInputPrnUrl);
    await swb.fillPrn(prn);
    await swb.clickNext();
    await swb.checkoutSummaryHeading.or(swb.prnAlert).first().waitFor({ state: 'visible', timeout: 60_000 });
    if (!(await swb.checkoutSummaryHeading.isVisible())) {
      return { outcome: 'already-paid' as const, detail: (await swb.prnAlert.innerText()).trim() };
    }
    await swb.openConsent();
    await swb.acceptRequiredConsent();
    await swb.clickConsentProceed();

    await tlpe.waitForTransactionInfo();
    await tlpe.fillCustomerDetails({ email, ...tlpeCustomerDetails });
    await tlpe.selectVisa();
    await tlpe.clickTransactionInfoNext();
    await tlpe.waitForConfirmPayment();
    await tlpe.fillCard(tlpeTestVisaCard);
    await tlpe.clickPay();
    await tlpe.waitFor3ds();
    await tlpe.approve3ds();
    await tlpe.waitForPaymentResult();
    const tlpeTxn = await tlpe.getResultTransactionReference();

    await tlpe.clickHereToReturn();
    const postingStatus = await swb.waitForReceipt();
    await swb.dismissStartupModals();
    await attachScreenshot(testInfo, { page, label: 'paid-receipt' });
    return {
      outcome: postingStatus === POSTED_OK ? ('posted' as const) : ('posting-failed' as const),
      postingStatus,
      tlpeTxn,
      receiptUrl: page.url(),
      merchantReference: (await swb.receiptValue('Merchant Reference').innerText()).trim(),
      sssReference: (await swb.receiptValue(SSS_REF_LABEL).innerText().catch(() => '')).trim(),
    };
  } finally {
    await context.close();
  }
}

test.describe.serial('Payment Link — SWB — SSS — Payment result page (BLR-984)', () => {
  // A retry would re-run beforeAll and PAY ANOTHER PRN — never retry this group.
  test.describe.configure({ retries: 0 });

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(MAX_PAYMENT_ATTEMPTS * 300_000);

    // Re-run mode: reuse an already-paid receipt, no payment.
    if (process.env.SWB_RECEIPT_URL) {
      paid.receiptUrl = process.env.SWB_RECEIPT_URL;
      paid.paidAfter = process.env.SWB_PAID_AT ? new Date(process.env.SWB_PAID_AT) : new Date(Date.now() - 24 * 3600_000);
      const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
      const page = await context.newPage();
      const swb = new SwbSssPage(page);
      await swb.openReceipt(paid.receiptUrl);
      paid.postingStatus = (await swb.receiptStatusBanner.innerText()).trim();
      paid.prn = (await swb.receiptValue('Payment Reference Number').innerText()).trim();
      paid.merchantReference = (await swb.receiptValue('Merchant Reference').innerText()).trim();
      paid.sssReference = (await swb.receiptValue(SSS_REF_LABEL).innerText().catch(() => '')).trim();
      await context.close();
      console.log(`[BLR-984] Re-using receipt ${paid.receiptUrl} (no payment)`);
      return;
    }

    const email = accountForProject(testInfo.project.name).paymentConsoleContext.email;
    const used = new Set(readUsedPrns().map((u) => u.prn));
    const candidates = swbSssPaymentPrnPool.filter((p) => !used.has(p));
    if (candidates.length === 0) throw new Error('No unpaid PRNs left in swbSssPaymentPrnPool — add fresh ones.');

    let postingFailures = 0;
    for (const prn of candidates) {
      if (postingFailures >= MAX_PAYMENT_ATTEMPTS) break;
      const startedAt = new Date();
      console.log(`[BLR-984] Paying PRN ${prn} ...`);
      const r = await payPrn(browser, testInfo, prn, email);

      if (r.outcome === 'already-paid') {
        markPrnUsed({ prn, at: new Date().toISOString(), label: 'BLR-984', result: `already paid before this run (${r.detail})` });
        continue;
      }
      markPrnUsed({
        prn, at: new Date().toISOString(), label: 'BLR-984',
        result: `paid (txn ${r.tlpeTxn}) — ${r.postingStatus}`,
      });
      if (r.outcome === 'posted') {
        Object.assign(paid, {
          prn, receiptUrl: r.receiptUrl, postingStatus: r.postingStatus,
          merchantReference: r.merchantReference, sssReference: r.sssReference, paidAfter: startedAt,
        });
        console.log(`[BLR-984] Paid ${prn} -> ${r.receiptUrl}`);
        console.log(`[BLR-984] To re-run WITHOUT paying: SWB_RECEIPT_URL='${r.receiptUrl}' SWB_PAID_AT='${startedAt.toISOString()}'`);
        return;
      }
      postingFailures++;
      console.log(`[BLR-984] PRN ${prn} paid but "${r.postingStatus}" — trying the next PRN`);
    }
    throw new Error(`No successful (posted) SSS payment after ${postingFailures} posting failure(s) — check SSS posting before burning more PRNs.`);
  });

  test(
    qase(6117, 'Payment result page shows the SSS Transaction Reference Number field when an SSS payment is successful'),
    { tag: ['@smoke', '@regression'] },
    async ({ page }, testInfo) => {
      const swb = new SwbSssPage(page);
      await swb.openReceipt(paid.receiptUrl);

      await test.step('The payment is successful (posted)', async () => {
        await expect(swb.receiptStatusBanner).toHaveText(POSTED_OK);
      });
      await test.step(`The result page shows a "${SSS_REF_LABEL}:" field with a value`, async () => {
        await expect(swb.receiptLabel(SSS_REF_LABEL), 'label').toHaveText(`${SSS_REF_LABEL}:`);
        await expect(swb.receiptValue(SSS_REF_LABEL), 'value').toHaveText(/\S/);
        console.log(`[BLR-984] ${SSS_REF_LABEL}: ${(await swb.receiptValue(SSS_REF_LABEL).innerText()).trim()}`);
      });
      await attachScreenshot(testInfo, { page, baseName: 'BLR-6117', label: 'result-page' });
    },
  );

  test(
    qase(6118, 'SSS Transaction Reference Number on the payment result page matches the reference in the posted email'),
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      // Up to 2 min of IMAP polling for the email.
      testInfo.setTimeout(240_000);
      const swb = new SwbSssPage(page);
      await swb.openReceipt(paid.receiptUrl);
      const onPage = (await swb.receiptValue(SSS_REF_LABEL).innerText()).trim();

      const email = await test.step('Fetch the posted email for this payment', () =>
        fetchTransactionReceiptEmail(paid.paidAfter, paid.merchantReference));
      await attachEmailScreenshot(testInfo, page, email, { baseName: 'BLR-6118', label: 'posted-email' });

      await test.step('The email shows the same SSS reference as the result page', async () => {
        const m = email.body.match(/SSS\s+Transaction\s+Reference(?:\s+Number)?\s*:?\s*([A-Za-z0-9-]+)/i);
        expect(m, `Email should contain an SSS Transaction Reference. Body: ${email.body.slice(0, 400)}`).not.toBeNull();
        expect(m![1], 'Email SSS reference should equal the result page value').toBe(onPage);
      });
    },
  );

  test(
    qase(6119, 'SSS Transaction Reference Number label and value display correctly on a desktop browser'),
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      const swb = new SwbSssPage(page);
      await swb.openReceipt(paid.receiptUrl);
      await swb.assertReceiptRowDisplaysCorrectly(SSS_REF_LABEL);
      await attachScreenshot(testInfo, { page, baseName: 'BLR-6119', label: 'desktop' });
    },
  );

  test(
    qase(6120, 'SSS Transaction Reference Number label and value display correctly on a mobile browser'),
    { tag: ['@regression'] },
    async ({ browser }, testInfo) => {
      // Real mobile emulation (touch + mobile UA), not just a narrow window.
      const context = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 3,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      });
      try {
        const page = await context.newPage();
        const swb = new SwbSssPage(page);
        await swb.openReceipt(paid.receiptUrl);
        await swb.assertReceiptRowDisplaysCorrectly(SSS_REF_LABEL);
        await attachScreenshot(testInfo, { page, baseName: 'BLR-6120', label: 'mobile' });
      } finally {
        await context.close();
      }
    },
  );
});
