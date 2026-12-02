// tests/platform/Payment Link/DWB/manila-water.benchmark.spec.ts
//
// ==============================================================================
// PAYMENT LINK — DWB — MANILA WATER COMPANY — E2E SPEED BENCHMARK
// ==============================================================================
//
// Full payment flow timed per step (see dwbBenchmark.ts for the steps, output
// and posting check). Reusable contract account, random 10.01–99.99 bill
// amount per run.
//
// Run (skipped unless BENCH_LABEL is set; makes real test payments):
//   BENCH_LABEL=V1 BENCH_RUNS=4 npx playwright test "manila-water.benchmark" --project=chromium-admin --no-deps --retries=0 --headed
//
// ==============================================================================

import { test } from '@playwright/test';
import { DwbPaymentPage } from '../../../../pages/PLATFORM(SUPERADMIN)/dwbPaymentPage';
import { dwbManilaWaterUrl, dwbManilaWaterAccount } from '../../../../utils/paymentLinkData';
import { runDwbBenchmark } from './dwbBenchmark';

const LABEL = process.env.BENCH_LABEL;
const RUNS = Number(process.env.BENCH_RUNS ?? 1);
const MAX_ATTEMPTS = Number(process.env.BENCH_MAX_ATTEMPTS ?? 3);

test.describe('Payment Link — DWB — Manila Water — E2E Benchmark', () => {
  test.skip(!LABEL, 'Set BENCH_LABEL (e.g. V1) to run the benchmark — it makes real test payments');

  test('Benchmark full DWB payment flow', { tag: ['@benchmark'] }, async ({ browser }, testInfo) => {
    test.setTimeout(RUNS * MAX_ATTEMPTS * 300_000);
    await runDwbBenchmark(browser, testInfo, {
      label: LABEL!,
      runs: RUNS,
      maxAttempts: MAX_ATTEMPTS,
      url: process.env.DWB_URL ?? dwbManilaWaterUrl,
      outDirName: 'dwb-manila-water',
      makePage: (page) => new DwbPaymentPage(page),
      fillForm: (dwb, amount, email) => dwb.fillManilaWaterForm({
        accountNumber: dwbManilaWaterAccount, accountName: 'Justine Agner', amount, email,
      }),
      randomAmount: () => ((1001 + Math.floor(Math.random() * 8999)) / 100).toFixed(2), // 10.01–99.99
    });
  });
});
