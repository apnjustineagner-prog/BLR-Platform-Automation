// tests/platform/Payment Link/Add Payment Link/addPaymentLinkHelpers.ts
//
// ==============================================================================
// ADD PAYMENT LINK — 4-STEPPER — SHARED HELPERS (BLR-1032)
// ==============================================================================
//
// Shared by the specs in this folder:
//   add-payment-link-navigation.spec.ts   General ACs (steppers, Cancel / X, discard prompt)
//   add-payment-link-selection.spec.ts    Stepper 1–3 (credential, processors, billers)
//   add-payment-link-create.spec.ts       Stepper 4 (EPL Details, Add) — CREATES payment links
//
// Each test attaches its written test case (the BLR-1032 Test Cases row) as
// a card before it starts, then proof-of-test shots of each checkpoint.
//
// ==============================================================================
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { PaymentLinkStepperPage } from '../../../../pages/PLATFORM(SUPERADMIN)/paymentLinkStepperPage';
import { accountKeyFromProjectName } from '../../../../utils/accounts';
import { potShot } from '../../../../utils/potEvidence';
import { attachTestCaseCard, type TestCaseCard } from '../../Transaction/transactionHelpers';
import {
  PROCESSOR_1,
  PROCESSOR_2,
  basicInfo,
  type BasicInfo,
} from '../../../../utils/paymentLinkStepperData';

export const TICKET = 'BLR-1032';
export const ADMIN = 'Super Admin (chromium-admin)';

// The lookups behind the steppers can take minutes on test (2026-12-11), so
// each test gets 5 minutes. No retries: a retry of a slow lookup rarely helps,
// and the create spec must not make duplicate links.
export function registerAddPaymentLinkHooks(): void {
  test.describe.configure({ retries: 0 });
  test.beforeEach(async ({}, testInfo) => {
    test.skip(
      accountKeyFromProjectName(testInfo.project.name) !== 'admin',
      'Admin (Payment Link access) only'
    );
    testInfo.setTimeout(300_000);
  });
}

// "BLR-1032-<slug>" for the screenshot names.
export function baseName(title: string): string {
  return `${TICKET}-${title
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)}`;
}

export async function attachCase(
  page: Page,
  testInfo: TestInfo,
  card: Omit<TestCaseCard, 'ticket' | 'account'>
): Promise<string> {
  const base = baseName(card.title);
  await attachTestCaseCard(testInfo, page, { ...card, ticket: TICKET, account: ADMIN }, base);
  return base;
}

export async function shot(
  page: Page,
  testInfo: TestInfo,
  base: string,
  label: string,
  pl: PaymentLinkStepperPage,
  note: string,
  mark = pl.modal
): Promise<void> {
  await potShot(page, testInfo, base, label, { mark, note });
}

// --- Reaching a stepper -----------------------------------------------------------

export async function openAddPaymentLink(page: Page): Promise<PaymentLinkStepperPage> {
  const pl = new PaymentLinkStepperPage(page);
  await test.step('Open Payment Link > Dynamic Web Biller and click Add Payment Link', async () => {
    await pl.goTo();
    await pl.clickAddPaymentLink();
    await pl.assertOnStep(1);
  });
  return pl;
}

export type StepTwo = { pl: PaymentLinkStepperPage; info: BasicInfo; processors: string[] };

// Fills Stepper 1 and moves to Stepper 2. `processors` is what the
// credential's lookup returned.
export async function reachStepTwo(page: Page, info: BasicInfo = basicInfo()): Promise<StepTwo> {
  const pl = await openAddPaymentLink(page);
  let processors: string[] = [];
  await test.step(`Fill Basic Info (${info.business} / ${info.credential}) and click Next`, async () => {
    processors = await pl.fillBasicInfo(info);
    await expect(pl.nextButton, 'Next enabled once Stepper 1 is valid').toBeEnabled();
    await pl.clickNext();
    await pl.assertOnStep(2);
    await pl.waitForProcessors();
  });
  return { pl, info, processors };
}

export type StepThree = StepTwo & { selectedProcessors: string[]; billers: string[] };

export async function reachStepThree(
  page: Page,
  selectedProcessors: string[] = [PROCESSOR_1, PROCESSOR_2],
  info?: BasicInfo
): Promise<StepThree> {
  const two = await reachStepTwo(page, info);
  let billers: string[] = [];
  await test.step(`Select ${selectedProcessors.join(', ')} and click Next`, async () => {
    for (const p of selectedProcessors) await two.pl.toggleProcessor(p);
    billers = await two.pl.clickNextToBillers();
    await two.pl.assertOnStep(3);
    await two.pl.waitForBillers();
  });
  return { ...two, selectedProcessors, billers };
}

export type StepFour = StepThree & { selectedBillers: string[] };

// Picks the first biller of each selected processor and moves to Stepper 4.
export async function reachStepFour(page: Page, info?: BasicInfo): Promise<StepFour> {
  const three = await reachStepThree(page, undefined, info);
  const selectedBillers: string[] = [];
  await test.step('Select a biller under each processor and click Next', async () => {
    for (const p of three.selectedProcessors) {
      const [first] = await three.pl.getBillerNames(p);
      expect(first, `${p} should list at least one biller`).toBeTruthy();
      await three.pl.toggleBiller(first, p);
      selectedBillers.push(first);
    }
    await three.pl.clickNext();
    await three.pl.assertOnStep(4);
  });
  return { ...three, selectedBillers };
}
