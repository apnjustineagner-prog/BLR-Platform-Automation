// tests/platform/Payment Console/SSS/employer.spec.ts
//
// ==============================================================================
// PAYMENT CONSOLE — SSS (Employer) — HAPPY PATH + NEGATIVE
// ==============================================================================
//
// TESTS:
//   Happy path  Pay Employer PRN e2e
//   Negative    Already paid, Invalid spacing, Invalid characters, Too short,
//               No data found, Non-employer PRN, Malformed email,
//               Blank PRN + Country Code
//
// Same selection flow and payment flow as SSS - Individual (individual.spec.ts),
// but the form has no Generate PRN option: the PRN (14-digit Employer PRN /
// 22-digit BRN) is entered directly and carries its own bill amount.
//
// FLOW:
//   Select biller -> PRN from the pool (first one SSS accepts) -> Country Code
//   (PH) + Email -> Pay Now -> Payment Summary -> Confirm -> Transaction
//   Receipt -> Transaction History + View modal -> Email receipt.
//
// FEES: Add-on Fee and Service Fee are both 0.00 for SSS (expected), so Total
// Amount == Bill Amount. The receipt renders Account Number blank (expected).
//
// PRN POOL: sssEmployerPrnPool in utils/paymentConsoleData.ts. Each paid run
// uses one PRN; already-paid ones are skipped.
//
// Run: npx playwright test "tests/platform/Payment Console/SSS/employer.spec.ts"
//
// ==============================================================================

import { test } from '@playwright/test';
import { sssBillers, sssEmployerPrnPool, sssEmployerNegativePrns as prns } from '../../../../utils/paymentConsoleData';
import {
  registerSssHooks,
  payPrnFromPoolE2e,
  payAndExpectRejection,
  payWithBlankFieldsAndExpectErrors,
} from './sssHelpers';

registerSssHooks();

const biller = sssBillers.employer;

test.describe('Payment Console — SSS — Employer', () => {

  // Paid run — no retries: a retry after Confirm would pay a second PRN.
  test.describe(() => {
    test.describe.configure({ retries: 0 });

    test(
      'Pay Employer PRN e2e',
      { tag: ['@smoke', '@regression'] },
      async ({ page }, testInfo) => {
        // Full flow + possible skips over paid PRNs + up to 2 min IMAP email poll.
        testInfo.setTimeout(480_000);
        await payPrnFromPoolE2e(page, testInfo, biller, sssEmployerPrnPool, 'SSS-Employer-e2e');
      }
    );
  });

  // ----------------------------------------------------------------------------
  // NEGATIVE — submits an invalid payment and asserts SSS rejects it ("Try
  // Again" modal or field errors), never a Payment Summary. Nothing is paid.
  // ----------------------------------------------------------------------------

  test('Already paid PRN is rejected', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(biller, prns.alreadyPaid, 'PRN is already paid.');
  });

  test('PRN with invalid spacing is rejected', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(biller, prns.invalidSpacing, 'Invalid PRN format.');
  });

  test('PRN with invalid characters is rejected', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(biller, prns.invalidFormat, 'Invalid PRN format.');
  });

  test('Too-short PRN is rejected', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(biller, prns.tooShort, 'Unable to validate the PRN. Please try again.');
  });

  test('Unknown PRN is rejected with no data found', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(biller, prns.noData, 'No data found for the provided PRN.');
  });

  test('Non-employer PRN is rejected', { tag: ['@regression'] }, async () => {
    await payAndExpectRejection(
      biller,
      prns.wrongMemberType,
      'Invalid PRN. Use a PRN generated for an SSS employer.',
    );
  });

  test('Malformed email is rejected', { tag: ['@regression'] }, async () => {
    // A valid, unpaid PRN so the email is the only thing wrong. Uses the LAST
    // pool PRN (the e2e pays from the front); rejection means nothing is paid.
    const validPrn = sssEmployerPrnPool[sssEmployerPrnPool.length - 1];
    await payAndExpectRejection(biller, validPrn, 'Invalid email address format.', 'apn.justineagnergmail.com');
  });

  test('Blank PRN and Country Code show required-field errors', { tag: ['@regression'] }, async () => {
    await payWithBlankFieldsAndExpectErrors(biller);
  });
});
