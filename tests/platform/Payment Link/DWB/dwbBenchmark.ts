// tests/platform/Payment Link/DWB/dwbBenchmark.ts
//
// Shared E2E speed benchmark for every DWB biller spec (*.benchmark.spec.ts).
// The biller-specific part is only how its form is filled; the timed steps,
// output files and posting check are identical, so results compare directly
// (and match the SWB benchmark's step layout).
//
// STEPS TIMED (each = action -> next page ready; typing/filling NOT timed):
//   1. Open payment page        goto /payment            -> form visible
//   2. Form to Payment Summary  Next                     -> Payment Summary
//   3. Open consent             Next                     -> CONSENT modal shown
//   4. Consent -> TLPE          Proceed                  -> TLPE Customer Details
//   5. TLPE -> Confirm Payment  Next (Visa selected)     -> card form
//   6. Pay -> 3DS               PAY <amount>             -> 3DS Simulator          (gateway)
//   7. 3DS -> Payment Result    Approve + Submit         -> TRANSACTION SUCCESSFUL (gateway)
//   8. Result -> Receipt        click "here"             -> receipt status banner
// BLR Platform runtime = steps 1–5 and 8; steps 6–7 are the payment gateway.
//
// Each run uses its own random amount (the biller rejects the same account +
// amount twice in a day). A run whose receipt is not "Payment has been posted
// successfully" is repeated with a new amount, up to BENCH_MAX_ATTEMPTS times.
// Must run HEADED (TLPE fails before 3DS in headless).
//
// Output (benchmarks/<outDirName>/):
//   <BENCH_LABEL>-history.jsonl every run recorded for that label (appended)
//   <BENCH_LABEL>.json          averages over ALL posted runs in that history
//   videos/<label>-run<n>-<amount>.webm

import { test, Page, Browser, TestInfo } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { DwbPaymentPage } from '../../../../pages/PLATFORM(SUPERADMIN)/dwbPaymentPage';
import { TlpeCheckoutPage } from '../../../../pages/PLATFORM(SUPERADMIN)/tlpeCheckoutPage';
import { tlpeCustomerDetails, tlpeTestVisaCard } from '../../../../utils/paymentLinkData';
import { accountForProject } from '../../../../utils/accounts';
import { attachScreenshot } from '../../../../utils/attachScreenshot';

export const STEPS = [
  'openPaymentPage',
  'formToSummary',
  'openConsent',
  'consentToTlpe',
  'tlpeToConfirmPayment',
  'payTo3ds',
  'threeDsToResult',
  'resultToReceipt',
] as const;
type StepName = typeof STEPS[number];
type StepTiming = { totalMs: number; serverMs: number | null };
type Run = {
  amount: string;
  transactionReference: string;
  postingStatus: string;
  steps: Record<StepName, StepTiming>;
  postingFailedAttempts: { amount: string; transactionReference: string; postingStatus: string }[];
};

const POSTED_OK = 'Payment has been posted successfully';
const PAYER = { firstName: 'Justine', lastName: 'Agner' };

export type DwbBenchmarkOptions<P extends DwbPaymentPage> = {
  label: string;
  runs: number;
  maxAttempts: number;
  url: string;
  outDirName: string;                       // benchmarks/<outDirName>
  makePage: (page: Page) => P;
  // Fill the biller form for one attempt (amount already chosen).
  fillForm: (dwb: P, amount: string, email: string) => Promise<void>;
  randomAmount: () => string;
};

async function serverMs(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const nav = (globalThis as any).performance.getEntriesByType('navigation')[0];
    return nav ? Math.round(nav.responseStart - nav.requestStart) : null;
  });
}

async function timed(page: Page, isNavigation: boolean, action: () => Promise<unknown>, ready: () => Promise<unknown>): Promise<StepTiming> {
  const t = Date.now();
  await action();
  await ready();
  return { totalMs: Date.now() - t, serverMs: isNavigation ? await serverMs(page) : null };
}

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  return { avg, median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted[sorted.length - 1] };
}

export async function runDwbBenchmark<P extends DwbPaymentPage>(browser: Browser, testInfo: TestInfo, o: DwbBenchmarkOptions<P>) {
  const outDir = path.resolve(process.cwd(), 'benchmarks', o.outDirName);
  const videoDir = path.join(outDir, 'videos');
  const email = accountForProject(testInfo.project.name).paymentConsoleContext.email;
  const runs: Run[] = [];

  for (let i = 1; i <= o.runs; i++) {
    let run: Run | undefined;
    const postingFailedAttempts: Run['postingFailedAttempts'] = [];

    for (let attempt = 1; attempt <= o.maxAttempts && !run; attempt++) {
      const context = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        viewport: testInfo.project.use.viewport ?? undefined,
        recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
      });
      const page = await context.newPage();
      const dwb = o.makePage(page);
      const tlpe = new TlpeCheckoutPage(page);
      const steps = {} as Record<StepName, StepTiming>;
      const shot = (label: string) => attachScreenshot(testInfo, { page, label: `run${i}-${label}` });
      let amount = '';
      let transactionReference = '';
      let postingStatus = '';

      await test.step(`Run ${i}/${o.runs}, attempt ${attempt}`, async () => {
        steps.openPaymentPage = await timed(page, true,
          () => page.goto(o.url, { waitUntil: 'domcontentloaded' }),
          () => dwb.nextButton.waitFor({ state: 'visible', timeout: 60_000 }));
        await shot('1-payment-page');

        // A random amount can (rarely) repeat one already paid today — then
        // the biller rejects it on Next; re-time with a fresh amount.
        for (let tries = 1; ; tries++) {
          amount = o.randomAmount();
          await o.fillForm(dwb, amount, email);
          steps.formToSummary = await timed(page, true,
            () => dwb.clickNext(),
            () => dwb.summaryHeading.or(dwb.duplicateTransactionMessage).first().waitFor({ state: 'visible', timeout: 60_000 }));
          if (await dwb.summaryHeading.isVisible()) break;
          if (tries >= 3) throw new Error('Double-transaction rejection on 3 different amounts');
          console.log(`[benchmark ${o.label}] amount ${amount} already paid today — retrying`);
          await page.goto(o.url, { waitUntil: 'domcontentloaded' });
          await dwb.nextButton.waitFor({ state: 'visible', timeout: 60_000 });
        }
        await shot('2-payment-summary');

        await dwb.waitForSummaryReady();
        steps.openConsent = await timed(page, false,
          () => dwb.goToPaymentButton.click(),
          () => dwb.consentModal.and(page.locator('.show')).waitFor({ state: 'visible', timeout: 30_000 }));
        await dwb.acceptRequiredConsent();
        await shot('3-consent');

        steps.consentToTlpe = await timed(page, true,
          () => dwb.clickConsentProceed(),
          () => tlpe.waitForTransactionInfo());
        await tlpe.fillCustomerDetails({ ...PAYER, email, ...tlpeCustomerDetails });
        await tlpe.selectVisa();
        await shot('4-tlpe-transaction-info');

        steps.tlpeToConfirmPayment = await timed(page, true,
          () => tlpe.clickTransactionInfoNext(),
          () => tlpe.waitForConfirmPayment());
        await tlpe.fillCard(tlpeTestVisaCard);
        await shot('5-tlpe-confirm-payment');

        steps.payTo3ds = await timed(page, true,
          () => tlpe.clickPay(),
          () => tlpe.waitFor3ds());
        await shot('6-3ds-simulator');

        steps.threeDsToResult = await timed(page, true,
          () => tlpe.approve3ds(),
          () => tlpe.waitForPaymentResult());
        await shot('7-payment-result');
        transactionReference = await tlpe.getResultTransactionReference();

        const t = Date.now();
        await tlpe.clickHereToReturn();
        postingStatus = await dwb.waitForReceipt();
        steps.resultToReceipt = { totalMs: Date.now() - t, serverMs: await serverMs(page) };
        await shot('8-receipt');
        console.log(`[benchmark ${o.label}] run ${i} amount ${amount} txn ${transactionReference}: "${postingStatus}"`);
      });

      const posted = postingStatus === POSTED_OK;
      const video = page.video();
      await context.close();
      if (video) await video.saveAs(path.join(videoDir, `${o.label}-run${i}-${amount}${posted ? '' : '-posting-failed'}.webm`)).catch(() => {});
      await video?.delete().catch(() => {});

      if (posted) run = { amount, transactionReference, postingStatus, steps, postingFailedAttempts };
      else postingFailedAttempts.push({ amount, transactionReference, postingStatus });
    }
    if (!run) {
      throw new Error(`Posting failed on ${o.maxAttempts} attempts: ` +
        postingFailedAttempts.map((a) => `${a.amount} PHP (txn ${a.transactionReference})`).join(', ') + ' — check posting.');
    }
    console.log(`[benchmark ${o.label}] run ${i}: ` + STEPS.map((s) => `${s}=${run!.steps[s].totalMs}ms`).join(', '));
    runs.push(run);
  }

  // History (appended) -> averages over every posted, complete run.
  fs.mkdirSync(outDir, { recursive: true });
  const historyFile = path.join(outDir, `${o.label}-history.jsonl`);
  const measuredAt = new Date().toISOString();
  for (const r of runs) fs.appendFileSync(historyFile, JSON.stringify({ label: o.label, url: o.url, measuredAt, ...r }) + '\n');

  type HistoryRun = Run & { measuredAt: string; url: string };
  const history: HistoryRun[] = fs.readFileSync(historyFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const valid = history.filter((r) => r.postingStatus === POSTED_OK && STEPS.every((s) => r.steps?.[s]));
  const summary = Object.fromEntries(STEPS.map((s) => {
    const server = valid.map((r) => r.steps[s].serverMs).filter((v): v is number => v !== null);
    return [s, { total: stats(valid.map((r) => r.steps[s].totalMs)), server: server.length ? stats(server) : null }];
  }));
  const totals = valid.map((r) => STEPS.reduce((sum, s) => sum + r.steps[s].totalMs, 0));
  const file = path.join(outDir, `${o.label}.json`);
  fs.writeFileSync(file, JSON.stringify({
    label: o.label, url: o.url, updatedAt: measuredAt,
    runsAveraged: valid.length, runsExcluded: history.length - valid.length,
    summary, totalFlow: stats(totals), rawRuns: valid,
  }, null, 2));

  console.log(`\n[benchmark ${o.label}] averages over ${valid.length} posted run(s):`);
  for (const s of STEPS) {
    const { total, server } = summary[s] as { total: ReturnType<typeof stats>; server: ReturnType<typeof stats> | null };
    console.log(`  ${s.padEnd(22)} ${String(total.avg).padStart(6)}ms${server ? `  (server ${server.avg}ms)` : ''}`);
  }
  console.log(`[benchmark ${o.label}] saved -> ${path.relative(process.cwd(), file)}`);
}
