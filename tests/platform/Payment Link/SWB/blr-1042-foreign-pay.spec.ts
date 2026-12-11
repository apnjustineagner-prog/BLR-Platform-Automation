// tests/platform/Payment Link/SWB/blr-1042-foreign-pay.spec.ts
//
// ==============================================================================
// BLR-1042 — AC 1 FOREIGN (USD) / AC 2 PESO (PHP) SSS PAY THROUGH THE SWB PAGE
//   BLR1042_MODE=foreign (default)  Country US + Currency PHP -> converted USD charge
//   BLR1042_MODE=peso               Country PH + Currency PHP -> PHP charge
//   (AC 2 "amountPaidCurrency absent" can't be done through the page — API only.)
// ==============================================================================
//
// Same flow dev used for the POT: SWB v2 page (/<linkId>/v2/prn/input) ->
// Checkout Summary -> Consent -> TLPE with Country = US (USD conversion) ->
// Visa + 3DS -> SWB receipt "Payment has been posted successfully".
// Behind the page SWB sends a passthrough /v2/pay with amountPaidCurrency USD.
//
// MANUAL (server logs): [RE-INQUIRING PRN] then [TAGGING PRN AS PAID], both
// account=FOREIGN - USD, for the Transaction Reference on the receipt.
//
// !! PAYS ONE PRN !!  Safety: PAY is clicked only if the TLPE button reads USD.
// Must run HEADED. Retries off.
//
// Run:
//   BLR1042_PRN=VL260000525608 npx playwright test \
//     "tests/platform/Payment Link/SWB/blr-1042-foreign-pay.spec.ts" \
//     --project=chromium-mainMerchant --no-deps --retries=0 --workers=1 --headed
//
// ==============================================================================
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'fs';
import { TlpeCheckoutPage } from '../../../../pages/PLATFORM(SUPERADMIN)/tlpeCheckoutPage';
import { SwbSssPage } from '../../../../pages/PLATFORM(SUPERADMIN)/swbSssPage';
import { tlpeCustomerDetails, tlpeTestVisaCard } from '../../../../utils/paymentLinkData';
import { attachScreenshot } from '../../../../utils/attachScreenshot';

const LINK_V2_INPUT = 'https://test-new-sss.billeroo.com/30d70af1-966f-4c14-a7bd-beb11958a6dd/v2/prn/input';
const PRN = process.env.BLR1042_PRN ?? '';
const EMAIL = 'apn.justineagner@gmail.com';
const MODE = (process.env.BLR1042_MODE ?? 'foreign') as 'foreign' | 'peso';
const AC = process.env.BLR1042_AC ?? (MODE === 'foreign' ? 'AC1' : 'AC2');

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ retries: 0 });

async function shot(page: Page, testInfo: TestInfo, n: number, label: string) {
  await attachScreenshot(testInfo, { page, baseName: `BLR-1042-${AC}-${n}`, label });
}

test(`BLR-1042 ${AC} — ${MODE === 'foreign' ? 'Foreign (USD)' : 'Peso (PHP)'} SSS pay through SWB is posted`, async ({ page }, testInfo) => {
  testInfo.setTimeout(600_000);
  expect(PRN, 'set BLR1042_PRN').toMatch(/^\w{14}$/);
  const swb = new SwbSssPage(page);
  const tlpe = new TlpeCheckoutPage(page);

  try {
    await test.step('1. SWB v2 — input PRN', async () => {
      await page.goto(LINK_V2_INPUT, { waitUntil: 'domcontentloaded' });
      const prnField = page.locator('#prn').or(page.getByRole('textbox').first()).first();
      await prnField.waitFor({ state: 'visible', timeout: 60_000 });
      await swb.dismissStartupModals();
      await prnField.fill(PRN);
      await shot(page, testInfo, 1, 'input-prn');
      await page.getByRole('button', { name: 'Next', exact: true }).click();
    });

    await test.step('2. Checkout Summary', async () => {
      await expect(swb.checkoutSummaryHeading.or(swb.prnAlert).first()).toBeVisible({ timeout: 90_000 });
      await expect(swb.checkoutSummaryHeading, `PRN rejected: ${await swb.prnAlert.innerText().catch(() => '')}`).toBeVisible();
      await swb.dismissStartupModals();
      await shot(page, testInfo, 2, 'checkout-summary');
      await page.getByRole('button', { name: 'Next', exact: true }).click();
    });

    await test.step('3. Consent (if shown)', async () => {
      const consentShown = await expect(swb.consentModal).toHaveClass(/\bshow\b/, { timeout: 15_000 })
        .then(() => true).catch(() => false);
      if (consentShown) {
        await swb.acceptRequiredConsent();
        await swb.clickConsentProceed();
      }
    });

    await test.step(`4. TLPE — customer details, Country = ${MODE === 'foreign' ? 'US' : 'PH'}, Currency PHP, Visa`, async () => {
      await tlpe.waitForTransactionInfo();
      await tlpe.fillCustomerDetails({ email: EMAIL, ...tlpeCustomerDetails });
      // Country = US switches TLPE's Currency to USD and treats the PHP bill as
      // dollars (750.00 -> 757.00 USD, no conversion — seen 2026-12-07). Dev's
      // POT: Country US + Currency PHP -> "Converted Amount 13.05 USD,
      // 1.00 PHP = 0.0174 USD". So set Country, then put Currency back to PHP.
      // Use the visible select2 widgets (setting the hidden <select> skips the
      // page's fee/conversion handlers).
      const pick = async (select: string, search: string, option: RegExp) => {
        await page.locator(`${select} + .select2-container`).click();
        const field = page.locator('.select2-container--open .select2-search__field');
        if (await field.isVisible().catch(() => false)) await field.fill(search);
        await page.locator('.select2-container--open .select2-results__option', { hasText: option }).first().click();
      };
      if (MODE === 'foreign') await pick('#countryCodeSelect', 'United States', /^US - United States$/);
      else await pick('#countryCodeSelect', 'Philippines', /^PH - Philippines$/);
      await page.waitForTimeout(1500);
      await pick('select[name="selectCurrency"]', 'PHP', /^PHP - Philippine Peso$/);
      await page.waitForTimeout(1500);
      await tlpe.selectVisa();
      await page.waitForTimeout(2000);
      const fees = (await page.getByText('Additional Fees').locator('xpath=ancestor::div[2]').innerText().catch(() => '')).replace(/\s+/g, ' ');
      console.log(`[BLR-1042] TLPE fees: ${fees}`);
      if (MODE === 'foreign') {
        // The PHP -> USD conversion must show before Next.
        await expect(page.getByText('Converted Amount', { exact: true }), 'TLPE should show the USD conversion').toBeVisible({ timeout: 30_000 });
        // The rate is split across elements, so check the fees section's text.
        expect(fees, 'PHP->USD rate row').toMatch(/1\.00\s*PHP\s*=\s*[\d.]+\s*USD/);
        expect(fees, 'Total in USD').toMatch(/Total Amount\s*[\d,.]+\s*USD/);
      }
      await shot(page, testInfo, 4, `tlpe-transaction-info-${MODE === 'foreign' ? 'usd' : 'php'}`);
      await tlpe.clickTransactionInfoNext();
    });

    await test.step(`5. TLPE — card, PAY in ${MODE === 'foreign' ? 'USD' : 'PHP'}`, async () => {
      await tlpe.waitForConfirmPayment();
      await tlpe.fillCard(tlpeTestVisaCard);
      const amt = Number((await tlpe.payButton.innerText()).match(/([\d,]+\.\d{2})/)?.[1].replace(/,/g, ''));
      if (MODE === 'foreign') {
        // SAFETY: never pay unless it's a converted USD charge (e.g. 20.05 USD for 750 PHP).
        await expect(tlpe.payButton, 'PAY must be in USD — stopping before paying').toContainText('USD');
        expect(amt, `USD charge ${amt} looks unconverted — stopping before paying`).toBeLessThan(100);
      } else {
        // SAFETY: peso run pays in PHP only.
        await expect(tlpe.payButton, 'PAY must be in PHP — stopping before paying').toContainText('PHP');
      }
      await shot(page, testInfo, 5, `tlpe-confirm-pay-${MODE === 'foreign' ? 'usd' : 'php'}`);
      console.log(`[BLR-1042] Paying ${PRN}: ${(await tlpe.payButton.innerText()).trim()}`);
      await tlpe.clickPay();
    });

    await test.step('6. 3DS approve -> TLPE Transaction Successful', async () => {
      await tlpe.waitFor3ds();
      await tlpe.approve3ds();
      await tlpe.waitForPaymentResult();
      await shot(page, testInfo, 6, 'tlpe-transaction-successful');
    });

    await test.step('7. SWB receipt — Payment has been posted successfully', async () => {
      await tlpe.clickHereToReturn();
      const status = await swb.waitForReceipt();
      await swb.dismissStartupModals();
      await shot(page, testInfo, 7, 'swb-receipt');
      const txnRef = (await swb.receiptValue('Transaction Reference').innerText().catch(() => '')).trim();
      console.log(`[BLR-1042] Receipt: "${status}" txnRef=${txnRef} url=${page.url()}`);
      testInfo.annotations.push({ type: 'transactionReference', description: txnRef });
      expect(status).toBe('Payment has been posted successfully');
    });
  } catch (e) {
    fs.writeFileSync('/private/tmp/claude-502/s/942578607563/scratchpad/blr1042-fail.html', await page.content().catch(() => ''));
    await attachScreenshot(testInfo, { page, baseName: `BLR-1042-${AC}`, label: 'failure' }).catch(() => {});
    console.log(`[BLR-1042] stopped at ${page.url()}`);
    throw e;
  }
});
