// tests/platform/Payment Link/DWB/pagibig.benchmark.spec.ts
//
// ==============================================================================
// PAYMENT LINK — DWB — PAG-IBIG FUND — E2E SPEED BENCHMARK
// ==============================================================================
//
// Full payment flow timed per step (see dwbBenchmark.ts for the steps, output
// and posting check). Individual payor, 3 - MP2 Savings, current month as the
// payment period, random 15.00–20.00 bill amount per run.
//
// Run (skipped unless BENCH_LABEL is set; makes real test payments):
//   BENCH_LABEL=V1 BENCH_RUNS=4 npx playwright test "pagibig.benchmark" --project=chromium-admin --no-deps --retries=0 --headed
//
// ==============================================================================

import { test } from '@playwright/test';
import { DwbPagibigPage } from '../../../../pages/PLATFORM(SUPERADMIN)/dwbPagibigPage';
import { dwbPagibigUrl, dwbPagibigMember, currentPeriod } from '../../../../utils/paymentLinkData';
import { runDwbBenchmark } from './dwbBenchmark';

const LABEL = process.env.BENCH_LABEL;
const RUNS = Number(process.env.BENCH_RUNS ?? 1);
const MAX_ATTEMPTS = Number(process.env.BENCH_MAX_ATTEMPTS ?? 3);

test.describe('Payment Link — DWB — Pag-IBIG — E2E Benchmark', () => {
  test.skip(!LABEL, 'Set BENCH_LABEL (e.g. V1) to run the benchmark — it makes real test payments');

  test('Benchmark full Pag-IBIG payment flow', { tag: ['@benchmark'] }, async ({ browser }, testInfo) => {
    test.setTimeout(RUNS * MAX_ATTEMPTS * 300_000);
    await runDwbBenchmark(browser, testInfo, {
      label: LABEL!,
      runs: RUNS,
      maxAttempts: MAX_ATTEMPTS,
      url: process.env.DWB_URL ?? dwbPagibigUrl,
      outDirName: 'dwb-pagibig',
      makePage: (page) => new DwbPagibigPage(page),
      fillForm: (dwb, amount, email) => dwb.fillPagibigForm({
        ...dwbPagibigMember, periodFrom: currentPeriod(), periodTo: currentPeriod(), amount, email,
      }),
      randomAmount: () => ((1500 + Math.floor(Math.random() * 501)) / 100).toFixed(2), // 15.00–20.00
    });
  });
});
