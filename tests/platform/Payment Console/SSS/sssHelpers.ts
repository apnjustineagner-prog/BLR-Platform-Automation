// tests/platform/Payment Console/SSS/sssHelpers.ts
//
// Shared setup + selection flow for the SSS Payment Console specs
// (individual.spec.ts, employer.spec.ts, loans.spec.ts). Same shape as
// ../ECPay/ecpayHelpers.ts: call registerSssHooks() once at the top of a spec,
// then use sssState + navigateAndSelectBiller() inside tests.

import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { PaymentConsolePage } from '../../../../pages/PLATFORM(SUPERADMIN)/paymentConsolePage';
import { TransactionPage } from '../../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { BillerConfig, paymentConsoleContext } from '../../../../utils/paymentConsoleData';
import { accountForProject, projectSupports, type PaymentConsoleContext } from '../../../../utils/accounts';
import { attachScreenshot, attachEmailScreenshot } from '../../../../utils/attachScreenshot';
import { fetchTransactionReceiptEmail } from '../../../../utils/fetchTransactionReceiptEmail';
import { applyZoom } from '../../../../utils/applyZoom';

export const sssState: {
  page: Page;
  paymentConsole: PaymentConsolePage;
  transactionPage: TransactionPage;
  context: PaymentConsoleContext;
} = {
  page: undefined as unknown as Page,
  paymentConsole: undefined as unknown as PaymentConsolePage,
  transactionPage: undefined as unknown as TransactionPage,
  context: paymentConsoleContext,
};

export function registerSssHooks() {
  // Backend post-Confirm can be slow to render the receipt — retries give the
  // specs headroom, same as the ECPay suite.
  test.describe.configure({ retries: 2 });

  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      !projectSupports(testInfo.project.name, 'SSS'),
      `${testInfo.project.name} has no SSS credential — skipping SSS suite`,
    );
    sssState.page = page;
    sssState.paymentConsole = new PaymentConsolePage(page);
    sssState.transactionPage = new TransactionPage(page);
    sssState.context = accountForProject(testInfo.project.name).paymentConsoleContext;
    await applyZoom(page, 0.5); // zoom out to 50% so wide tables/modals fit
    // Straight to the console (no dashboard hop); retries network aborts.
    await sssState.paymentConsole.openPaymentConsole();
  });

  test.afterEach(async ({ page }, testInfo) => {
    await attachScreenshot(testInfo, { page, label: 'final-page' });
  });
}

// Payment Console -> business name -> biller account -> service type ->
// search -> select the biller.
export async function navigateAndSelectBiller(biller: BillerConfig) {
  const { paymentConsole, context } = sssState;
  await test.step('Navigate to Payment Console', async () => {
    await paymentConsole.goToPaymentConsole();
    await paymentConsole.assertOnPaymentConsolePage();
  });
  await test.step('Select business name, biller account, and service type', async () => {
    if (context.businessCategoryAccount) {
      await paymentConsole.selectBusinessCategoryAccount(context.businessCategoryAccount);
    }
    await paymentConsole.selectAccountCredential(context.billerAccount);
    await paymentConsole.selectServiceType(context.serviceType);
  });
  await test.step(`Search for biller: ${biller.name}`, async () => {
    await paymentConsole.searchBillerAccount(biller.name);
  });
  await test.step(`Select biller: ${biller.name}`, async () => {
    await paymentConsole.selectBillerAccount(biller.name);
  });
}

// PRN-pool billers (SSS - Employer, SSS - Loans): no Generate PRN — the PRN is
// typed in and carries its own bill amount. Pays the first pool PRN SSS
// accepts, then checks Payment Summary -> Receipt -> Transaction History ->
// View modal -> Email receipt (same checks as ECPay/Bayad/SSS Individual).
export async function payPrnFromPoolE2e(
  page: Page,
  testInfo: TestInfo,
  biller: BillerConfig,
  prnPool: string[],
  baseName: string,
) {
    const { paymentConsole, transactionPage, context } = sssState;
    // Full flow + possible skips over paid PRNs + up to 2 min IMAP email poll.
    testInfo.setTimeout(480_000);
    const addOnFee = '0.00';          // expected 0.00 for SSS
    const serviceFee = '0.00';        // expected 0.00 for SSS
    const email = context.email;

    // Cutoff BEFORE paying so we only accept a receipt email that arrives after.
    const beforePayment = new Date();

    const prn = await test.step('Enter an unpaid PRN, Country Code and Email, then Pay Now', async () => {
      return payNowWithFirstAcceptedPrn(biller, prnPool, email);
    });

    const amount = await paymentConsole.getSummaryBillAmount();
    const totalAmount = amount;       // Total == Bill (both fees 0.00)
    console.log(`[${biller.name}] paying PRN ${prn}, bill amount ${amount}`);

    await test.step('Verify Payment Summary matches input', async () => {
      await paymentConsole.assertPaymentSummaryDetails({
        billerName: biller.name,
        accountNumber: prn,       // the PRN is echoed in the summary
        amount,
        email,
        addOnFee,
        serviceFee,
        totalAmount,
      });
      await paymentConsole.waitForModalSettled();
      await attachScreenshot(testInfo, { page, fullPage: true, baseName, label: 'payment-summary' });
    });

    await test.step('Confirm the payment', async () => {
      await paymentConsole.clickConfirm();
    });

    await test.step('Verify the Transaction Receipt', async () => {
      await paymentConsole.assertPaymentReceipt({
        billerName: biller.name,
        // SSS renders Account Number blank on the receipt (expected behavior).
        accountNumber: '',
        amount,
        addOnFee,
        serviceFee,
        totalAmount,
      });
      await attachScreenshot(testInfo, { page, fullPage: true, baseName, label: 'transaction-receipt' });
    });

    const merchantReference = await paymentConsole.getMerchantReferenceNumber();

    await test.step('Verify transaction reflects in Transaction History', async () => {
      await transactionPage.goToTransactionList();
      await transactionPage.searchByReference(merchantReference);
      await transactionPage.assertTransactionRow({
        billerName: biller.name,
        merchantReference,
      });
      await attachScreenshot(testInfo, { page, fullPage: true, baseName, label: 'transaction-history' });
    });

    await test.step('Verify fee breakdown in the View Transaction modal', async () => {
      await transactionPage.viewTransaction(merchantReference);
      await transactionPage.assertTransactionDetails({
        billerName: biller.name,
        processor: 'SSS',
        merchantReference,
        billAmount: amount,
        addOnFee,
        serviceFee,
        totalAmount,
        statusDescription: 'Payment Posted',
      });
      await attachScreenshot(testInfo, {
        locator: transactionPage.viewModalLocator(),
        baseName,
        label: 'transaction-view-modal',
      });
      await transactionPage.closeViewTransaction();
    });

    const receiptEmail = await test.step('Fetch the receipt email', async () => {
      return fetchTransactionReceiptEmail(beforePayment, merchantReference);
    });
    await attachEmailScreenshot(testInfo, page, receiptEmail, { baseName, label: 'email-receipt' });
    await test.step('Verify the receipt email details', async () => {
      expect(receiptEmail.toAddress, 'Receipt should be sent to the payer email').toContain(email);
      expect(receiptEmail.body, 'Email should confirm a successful transaction').toContain('Transaction Successful');
      expect(receiptEmail.body, 'Email should show the merchant reference').toContain(merchantReference);
    });
}

// SSS intermittently answers a valid PRN with this (seen 2026-10-19, passes
// on resubmit). It's also SSS's real answer for a malformed PRN (too short),
// so it's only resubmitted when it isn't the message under test.
const SSS_TRANSIENT_ERROR = 'Unable to validate the PRN. Please try again.';
const SSS_TRANSIENT_RESUBMITS = 2;
const SSS_ALREADY_PAID = 'PRN is already paid.';

type SssAnswer = { summary: true } | { summary: false; message: string };

// Clicks Pay Now and waits for SSS's answer: the Payment Summary, or the
// rejection modal's message. On the transient error it clicks Try Again and
// resubmits (the form keeps its values; nothing is paid before Confirm).
// Every resubmit is recorded as a test annotation so it shows in the report;
// if the error persists past the limit, the test fails saying so.
async function submitAndReadSssAnswer(prn: string, opts: { resubmitOnTransient: boolean }): Promise<SssAnswer> {
  const { page, paymentConsole } = sssState;
  // #myModal is always in the DOM (hidden) — only match it once visible.
  const summary = page.locator('#myModal').filter({ visible: true });
  const tryAgain = page.getByRole('button', { name: /try again/i }).filter({ visible: true }).first();

  for (let resubmits = 0; ; resubmits++) {
    await paymentConsole.submitSssPayNow();
    await expect(summary.or(tryAgain).first(), `SSS should answer Pay Now for PRN ${prn}`).toBeVisible({ timeout: 45_000 });
    if (await summary.isVisible()) return { summary: true };
    const message = (await tryAgain.locator('xpath=../..').innerText().catch(() => ''))
      .replace(/Try Again/g, '').replace(/[×\s]+/g, ' ').trim();
    if (!opts.resubmitOnTransient || !message.includes(SSS_TRANSIENT_ERROR)) {
      return { summary: false, message };
    }
    if (resubmits >= SSS_TRANSIENT_RESUBMITS) {
      throw new Error(
        `SSS kept returning "${SSS_TRANSIENT_ERROR}" for PRN ${prn} ` +
        `(${SSS_TRANSIENT_RESUBMITS + 1} submits) — SSS-side issue, not the PRN's verdict`,
      );
    }
    test.info().annotations.push({
      type: 'SSS transient error',
      description: `"${SSS_TRANSIENT_ERROR}" for PRN ${prn} — resubmitted (${resubmits + 1}/${SSS_TRANSIENT_RESUBMITS})`,
    });
    console.log(`[SSS] transient error for PRN ${prn} — resubmitting (${resubmits + 1}/${SSS_TRANSIENT_RESUBMITS})`);
    await tryAgain.click();
    await tryAgain.waitFor({ state: 'hidden' });
  }
}

// Walks the PRN pool: fill PRN + Country Code + Email and Pay Now. Skips a PRN
// ONLY when SSS says it's already paid; any other rejection of a pool PRN is
// unexpected and fails the test rather than silently burning through the pool.
// Returns the PRN whose Payment Summary is open. Nothing is paid here.
async function payNowWithFirstAcceptedPrn(biller: BillerConfig, prnPool: string[], email: string): Promise<string> {
  const { page, paymentConsole } = sssState;
  const tryAgain = page.getByRole('button', { name: /try again/i }).filter({ visible: true }).first();

  for (const prn of prnPool) {
    await navigateAndSelectBiller(biller);
    await paymentConsole.fillSssPrn(prn);
    await paymentConsole.selectCountryCode('PH');
    await paymentConsole.fillBillerEmail(email);
    const answer = await submitAndReadSssAnswer(prn, { resubmitOnTransient: true });
    if (answer.summary) return prn;
    if (!answer.message.includes(SSS_ALREADY_PAID)) {
      throw new Error(`[${biller.name}] pool PRN ${prn} unexpectedly rejected: "${answer.message}"`);
    }
    test.info().annotations.push({ type: 'Skipped paid PRN', description: `${prn} — remove it from the pool` });
    console.log(`[${biller.name}] PRN ${prn} already paid — trying next (remove it from the pool)`);
    // The rejection modal blocks the sidebar — close it before reopening the form.
    await tryAgain.click();
    await tryAgain.waitFor({ state: 'hidden' });
  }
  throw new Error(`No payable PRN left in the ${biller.name} pool — add fresh PRNs`);
}

// Fill PRN + Country Code + Email, Pay Now, expect the rejection. Email is
// always filled so the PRN stays the only thing under test (same as individual.spec.ts).
export async function payAndExpectRejection(biller: BillerConfig, prn: string, expected: string | RegExp, email?: string) {
  const { paymentConsole, context } = sssState;
  await navigateAndSelectBiller(biller);
  await test.step(`Enter PRN "${prn}" and Pay Now`, async () => {
    await paymentConsole.fillSssPrn(prn);
    await paymentConsole.selectCountryCode('PH');
    await paymentConsole.fillBillerEmail(email ?? context.email);
    // Resubmit on the transient error — unless it IS the expected message.
    await submitAndReadSssAnswer(prn, { resubmitOnTransient: expected !== SSS_TRANSIENT_ERROR });
  });
  await test.step(`Verify rejection: ${expected}`, async () => {
    await paymentConsole.assertSssRejection(expected);
  });
}

// Pay Now with PRN + Country Code blank -> "This field is required." on both.
export async function payWithBlankFieldsAndExpectErrors(biller: BillerConfig) {
  const { paymentConsole, context } = sssState;
  await navigateAndSelectBiller(biller);
  await test.step('Pay Now with PRN and Country Code blank', async () => {
    // Fill the email so only PRN + Country Code error.
    await paymentConsole.fillBillerEmail(context.email);
    await paymentConsole.submitSssPayNow();
  });
  await test.step('Verify "This field is required." on both fields', async () => {
    await paymentConsole.assertSssRequiredFieldErrors();
  });
}
