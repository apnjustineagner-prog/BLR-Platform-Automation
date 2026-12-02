// tests/platform/Payment Link/DWB/pagibig.spec.ts
//
// ==============================================================================
// PAYMENT LINK — DYNAMIC WEB BILLER (DWB) — PAG-IBIG FUND
// ==============================================================================
//
// "STABLE DWB LINK - ECPAY PAGIBIG" — Individual payor, 3 - MP2 Savings.
//
// TESTS (no payment — free to run any time):
//   Payment page renders the Pag-IBIG form, Add-on Fee and Total
//   Individual reveals the Payment Type options
//   Total Amount updates with the entered amount
//   Valid details show a matching Payment Summary
//   Blank required fields are blocked (stays on /payment)
//   Summary Next opens Consent; Proceed enables only after the 3 required boxes
//
// TEST (PAYS — opt-in only):
//   Full payment e2e: form -> Summary -> Consent -> TLPE (names, Visa) -> card
//   -> PAY -> 3DS Approve -> TRANSACTION SUCCESSFUL -> "here" -> receipt.
//   Skipped unless RUN_PAID_E2E=1. Must run HEADED.
//
// Every run uses the CURRENT month as the payment period and a random
// 15.00–20.00 amount (the biller rejects the same account + amount twice a day).
//
// Run (free tests): npx playwright test "tests/platform/Payment Link/DWB/pagibig.spec.ts" --project=chromium-admin --no-deps
// Run (paid e2e):   RUN_PAID_E2E=1 npx playwright test "tests/platform/Payment Link/DWB/pagibig.spec.ts" --project=chromium-admin --no-deps --headed -g "Full payment"
//
// ==============================================================================

import { test, expect } from '@playwright/test';
import { DwbPagibigPage, DwbPagibigForm, summaryPeriod } from '../../../../pages/PLATFORM(SUPERADMIN)/dwbPagibigPage';
import { TlpeCheckoutPage } from '../../../../pages/PLATFORM(SUPERADMIN)/tlpeCheckoutPage';
import {
  dwbPagibigUrl,
  dwbPagibigAddOnFee,
  dwbPagibigMember,
  currentPeriod,
  tlpeCustomerDetails,
  tlpeTestVisaCard,
} from '../../../../utils/paymentLinkData';
import { accountForProject } from '../../../../utils/accounts';
import { attachScreenshot } from '../../../../utils/attachScreenshot';

const money = (n: number) => n.toFixed(2);
const randomAmount = () => ((1500 + Math.floor(Math.random() * 501)) / 100).toFixed(2); // 15.00–20.00
const PAYER_NAME = { firstName: 'Justine', lastName: 'Agner' };

const form = (amount: string, email?: string): DwbPagibigForm => ({
  ...dwbPagibigMember,
  periodFrom: currentPeriod(),
  periodTo: currentPeriod(),
  amount,
  email,
});

// Public page — browse as a fresh visitor, not with the admin session.
test.use({ storageState: { cookies: [], origins: [] } });

test.describe('Payment Link — DWB — Pag-IBIG Fund', () => {
  let dwb: DwbPagibigPage;

  test.beforeEach(async ({ page }) => {
    dwb = new DwbPagibigPage(page);
    await dwb.open(dwbPagibigUrl);
  });

  test.afterEach(async ({ page }, testInfo) => {
    await attachScreenshot(testInfo, { page, label: 'final-page' });
  });

  test('Payment page shows the Pag-IBIG form, Add-on Fee and Total', { tag: ['@smoke', '@regression'] }, async ({ page }, testInfo) => {
    await expect(page).toHaveTitle(/Pag-IBIG Fund Payment Page/);
    for (const field of [dwb.payorTypeSelect, dwb.pagibigAccountInput, dwb.areaCodeInput, dwb.contactNumberInput,
      dwb.periodFromInput, dwb.periodToInput, dwb.billAmountInput]) {
      await expect(field).toBeVisible();
      await expect(field).toHaveAttribute('required', '');
    }
    await expect(dwb.pagibigEmailInput).toBeVisible();
    await expect(dwb.pagibigEmailInput).not.toHaveAttribute('required', '');
    await expect(dwb.paymentTypeSelect, 'Payment Type stays hidden until a Payor Type is chosen').toBeHidden();
    await expect(dwb.detailValue('Add-on Fee')).toHaveText(money(dwbPagibigAddOnFee));
    await expect(dwb.totalAmount).toHaveText(`${money(dwbPagibigAddOnFee)} PHP`);
    await attachScreenshot(testInfo, { page, label: 'payment-page' });
  });

  test('Individual reveals the Payment Type options', { tag: ['@regression'] }, async () => {
    await dwb.payorTypeSelect.selectOption({ label: 'Individual' });
    await expect(dwb.paymentTypeSelect).toBeVisible();
    await expect(dwb.paymentTypeSelect).toBeEnabled();
    const options = (await dwb.paymentTypeSelect.locator('option').allTextContents()).map((o) => o.trim());
    expect(options).toEqual(expect.arrayContaining(['1 - Pagibig Contribution', '2 - Housing Loan', '3 - MP2 Savings', '4 - Short Term Loan']));
  });

  test('Total Amount updates with the entered amount', { tag: ['@regression'] }, async () => {
    await dwb.billAmountInput.fill('18');
    await expect(dwb.totalAmount).toHaveText(`${money(18 + dwbPagibigAddOnFee)} PHP`);
  });

  test('Valid details show a matching Payment Summary', { tag: ['@smoke', '@regression'] }, async ({ page }, testInfo) => {
    const email = accountForProject(testInfo.project.name).paymentConsoleContext.email;
    const amount = await dwb.submitWithUniqueAmount((a) => dwb.fillPagibigForm(form(a, email)), randomAmount);
    await dwb.assertPagibigSummary(form(amount, email), money(dwbPagibigAddOnFee), money(Number(amount) + dwbPagibigAddOnFee));
    await attachScreenshot(testInfo, { page, label: 'payment-summary' });
  });

  test('Blank required fields are blocked', { tag: ['@regression'] }, async ({ page }) => {
    await dwb.clickNext();
    await expect(page, 'Should stay on the payment form').toHaveURL(dwbPagibigUrl);
    await expect(page.getByText('This field is required.').first()).toBeVisible();
  });

  test('Summary Next opens Consent and Proceed needs the 3 required boxes', { tag: ['@regression'] }, async ({ page }, testInfo) => {
    await dwb.submitWithUniqueAmount((a) => dwb.fillPagibigForm(form(a)), randomAmount);
    await dwb.openConsent();
    await expect(dwb.consentRequiredCheckboxes).toHaveCount(3);
    await expect(dwb.consentProceedButton, 'Proceed starts disabled').toBeDisabled();
    await dwb.acceptRequiredConsent();
    await attachScreenshot(testInfo, { page, label: 'consent' });
  });

  test('Full payment e2e via TLPE + Visa 3DS', { tag: ['@e2e', '@paid'] }, async ({ page }, testInfo) => {
    test.skip(process.env.RUN_PAID_E2E !== '1', 'Makes a real test payment — set RUN_PAID_E2E=1 to run');
    test.setTimeout(300_000);
    const email = accountForProject(testInfo.project.name).paymentConsoleContext.email;
    const tlpe = new TlpeCheckoutPage(page);
    const shot = (label: string) => attachScreenshot(testInfo, { page, label });
    let amount = '';

    await test.step('Fill the form (current period, unique amount) and check the Payment Summary', async () => {
      amount = await dwb.submitWithUniqueAmount((a) => dwb.fillPagibigForm(form(a, email)), randomAmount);
      console.log(`[Pag-IBIG e2e] amount ${amount} PHP, period ${currentPeriod()}`);
      await dwb.assertPagibigSummary(form(amount, email), money(dwbPagibigAddOnFee), money(Number(amount) + dwbPagibigAddOnFee));
      await shot('1-payment-summary');
    });

    await test.step('Accept consent and go to TLPE', async () => {
      await dwb.openConsent();
      await dwb.acceptRequiredConsent();
      await shot('2-consent');
      await dwb.clickConsentProceed();
      await tlpe.waitForTransactionInfo();
    });

    await test.step('Fill TLPE customer details and choose Visa', async () => {
      await tlpe.fillCustomerDetails({ ...PAYER_NAME, email, ...tlpeCustomerDetails });
      await tlpe.selectVisa();
      await shot('3-tlpe-transaction-info');
      await tlpe.clickTransactionInfoNext();
      await tlpe.waitForConfirmPayment();
    });

    let transactionReference = '';
    await test.step('Pay with the Visa test card and approve 3DS', async () => {
      await tlpe.fillCard(tlpeTestVisaCard);
      await shot('4-tlpe-confirm-payment');
      await tlpe.clickPay();
      await tlpe.waitFor3ds();
      await shot('5-3ds-simulator');
      await tlpe.approve3ds();
      await tlpe.waitForPaymentResult();
      transactionReference = await tlpe.getResultTransactionReference();
      await shot('6-payment-result');
    });
    console.log(`[Pag-IBIG e2e] paid, txn ${transactionReference}`);

    await test.step('Return to the biller receipt via "here"', async () => {
      await tlpe.clickHereToReturn();
      const status = await dwb.waitForReceipt();
      await shot('7-receipt');
      console.log(`[Pag-IBIG e2e] receipt: "${status}"`);
      await dwb.assertReceipt({
        transactionReference,
        rows: {
          'Account Number': dwbPagibigMember.accountNumber,
          Name: `${PAYER_NAME.firstName} ${PAYER_NAME.lastName}`,
          'Payment Period (Start)': summaryPeriod(currentPeriod()),
          'Payment Period (End)': summaryPeriod(currentPeriod()),
        },
        paymentMethod: 'Visa',
        billAmount: money(Number(amount)), addOnFee: money(dwbPagibigAddOnFee),
      });
    });
  });
});
