// tests/platform/Transaction/transaction-list-date-range.benchmark.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION LIST — DATE FILTERS — SPEED BENCHMARK
// (BLR-977 Date Range · BLR-979 Date Posted Range PHT +08:00)
// ==============================================================================
//
// Times filtering the Transaction List, one test per date filter:
//   BLR-977  "Date Range"                     (#daterange, txn_date)
//   BLR-979  "Date Posted Range (PHT +08:00)" (#datepostedrange, posted date)
// Only the one filter is set; the other stays empty. Both use the same dates:
// January 1, 2020 - December 31 of the current year (override with
// BENCH_FROM / BENCH_TO). The browser runs in Asia/Manila (PHT, +08:00).
// Expected after the fix: the filtered result shows (near) instantly.
//
// BLR-977's export timing is in transaction-list-export.spec.ts.
//
// ALL USERS: run it once per account project (chromium-admin, -mainMerchant,
// -subMerchant, -mainAgent, -subAgent). Results are recorded and averaged PER
// ACCOUNT, so roles never mix.
//
// STEPS TIMED (each run uses a fresh page; setting the dates is NOT timed):
//   1. Open Transaction List   goto /transaction          -> filters ready
//   2. Apply the date filter   Apply Filter               -> filtered table rendered
//      Also recorded for step 2: the search API's server time (request ->
//      first byte of GET /transaction/page/search) and response time, and
//      the totals call's (GET /transaction/page/search/totalAmount) response
//      and server time.
//
// Correctness of the Date Range (rows in range, last day included) is in
// transaction-list-date-range.spec.ts.
//
// Read-only — nothing is paid or changed, so runs are cheap.
//
// Output:
//   benchmarks/transaction-list-date-range/   (BLR-977, Date Range)
//   benchmarks/transaction-list-date-posted/  (BLR-979, Date Posted Range)
//     <BENCH_LABEL>-<account>-history.jsonl every run for that label+account (appended)
//     <BENCH_LABEL>-<account>.json          averages over ALL runs in that history
//     videos/<label>-<account>-run<n>.webm
//
// BENCH_HD=1 records the videos at 1920x1080 (default 1280x720).
//
// Run (skipped unless BENCH_LABEL is set):
//   Both filters, admin:
//   BENCH_LABEL=V1 BENCH_RUNS=5 npx playwright test "transaction-list-date-range.benchmark" --project=chromium-admin --retries=0
//   One filter: add --grep "BLR-977" (Date Range) or --grep "BLR-979" (Date Posted Range)
//   All users (serialized — concurrent OTP logins race for codes in the inbox):
//   BENCH_LABEL=V1 BENCH_RUNS=5 npx playwright test "transaction-list-date-range.benchmark" --workers=1 --retries=0
//
// ==============================================================================

import { test } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import {
  TransactionPage,
  isSearchFor,
  isTotalsFor,
  type DateFilterField,
} from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject } from '../../../utils/accounts';
import { ALL_TRANSACTIONS_FROM, ALL_TRANSACTIONS_TO } from '../../../utils/transactionData';
import { attachScreenshot } from '../../../utils/attachScreenshot';

const LABEL = process.env.BENCH_LABEL;
const RUNS = Number(process.env.BENCH_RUNS ?? 5);
// Default: every transaction — January 1, 2020 to December 31 this year.
const FROM = process.env.BENCH_FROM ?? ALL_TRANSACTIONS_FROM;
const TO = process.env.BENCH_TO ?? ALL_TRANSACTIONS_TO;
const HD_VIDEO = process.env.BENCH_HD === '1';
// The Date Posted Range is labelled PHT +08:00; run both filters in PHT.
const TIMEZONE = 'Asia/Manila';

type BenchFilter = {
  ticket: string;
  field: DateFilterField;
  name: string;
  outDir: string;
};

const FILTERS: BenchFilter[] = [
  {
    ticket: 'BLR-977',
    field: 'created',
    name: 'Date Range',
    outDir: path.resolve(process.cwd(), 'benchmarks', 'transaction-list-date-range'),
  },
  {
    ticket: 'BLR-979',
    field: 'posted',
    name: 'Date Posted Range (PHT +08:00)',
    outDir: path.resolve(process.cwd(), 'benchmarks', 'transaction-list-date-posted'),
  },
];

type Run = {
  entries: number;
  steps: {
    openTransactionList: { totalMs: number; serverMs: number | null };
    applyDateRangeFilter: { totalMs: number; searchResponseMs: number; searchServerMs: number };
    // Null when the totals call wasn't seen after Apply Filter.
    totals?: { responseMs: number; serverMs: number } | null;
  };
};

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  return {
    avg,
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

for (const filter of FILTERS) {
  test.describe(`Transaction — Transaction List — ${filter.name} — Benchmark (${filter.ticket})`, () => {
    test.skip(!LABEL, 'Set BENCH_LABEL (e.g. V1) to run the benchmark');

    test(
      `Benchmark Transaction List ${filter.name} filtering (${filter.ticket})`,
      { tag: ['@benchmark'] },
      async ({ browser }, testInfo) => {
        test.setTimeout(RUNS * 300_000);
        const OUT_DIR = filter.outDir;
        const videoDir = path.join(OUT_DIR, 'videos');
        const account = accountForProject(testInfo.project.name);
        const storageState = account.storageStateFile;
        const tag = `${LABEL}-${account.key}`;
        const runs: Run[] = [];

        for (let i = 1; i <= RUNS; i++) {
          // BENCH_HD=1 records at 1920x1080 (viewport too). Off by default so
          // BLR-977/979 runs stay comparable with their 1280x720 baselines.
          const hd = { width: 1920, height: 1080 };
          const context = await browser.newContext({
            storageState,
            timezoneId: TIMEZONE,
            viewport: HD_VIDEO ? hd : (testInfo.project.use.viewport ?? undefined),
            recordVideo: {
              dir: videoDir,
              size: HD_VIDEO ? hd : { width: 1280, height: 720 },
            },
          });
          const page = await context.newPage();
          const transactions = new TransactionPage(page);
          const shot = (label: string) =>
            attachScreenshot(testInfo, {
              page,
              baseName: `${filter.ticket}-${account.key}`,
              label: `run${i}-${label}`,
            });
          let run: Run | undefined;

          await test.step(`${account.label} — ${filter.name} — Run ${i}/${RUNS}`, async () => {
            let t = Date.now();
            await transactions.openTransactionList();
            const openMs = Date.now() - t;
            const openServerMs = await page.evaluate(() => {
              const nav = (globalThis as any).performance.getEntriesByType('navigation')[0];
              return nav ? Math.round(nav.responseStart - nav.requestStart) : null;
            });
            await shot('1-transaction-list');

            await transactions.setDateRange(FROM, TO, filter.field);

            // Only the search carrying our range counts.
            const searchResponse = page.waitForResponse(
              (r) => isSearchFor(r.url(), FROM, TO, filter.field),
              { timeout: 180_000 }
            );
            // The totals call fired by the same Apply Filter.
            let totalsDoneAt = 0;
            const totalsResponse = page
              .waitForResponse((r) => isTotalsFor(r.url(), FROM, TO), { timeout: 180_000 })
              .then((r) => {
                totalsDoneAt = Date.now();
                return r;
              })
              .catch((): null => null);
            const infoBefore = (await transactions.tableInfo.textContent()) ?? '';
            t = Date.now();
            await transactions.applyFilterButton.click();
            const response = await searchResponse;
            const searchResponseMs = Date.now() - t;
            const entries = await transactions.waitForTableLoaded(infoBefore);
            const filterMs = Date.now() - t;
            const totals = await totalsResponse;
            const totalsTiming = totals?.request().timing();
            // A multi-year range returning nothing means the filter didn't apply —
            // don't record a fast "empty" result as a filtering time.
            if (entries === 0)
              throw new Error(
                `${filter.name} ${FROM} to ${TO} returned 0 entries — filter not applied?`
              );
            const timing = response.request().timing();
            await shot('2-filtered-list');

            run = {
              entries,
              steps: {
                openTransactionList: { totalMs: openMs, serverMs: openServerMs },
                applyDateRangeFilter: {
                  totalMs: filterMs,
                  searchResponseMs,
                  searchServerMs: Math.round(timing.responseStart - timing.requestStart),
                },
                totals:
                  totals && totalsTiming
                    ? {
                        responseMs: totalsDoneAt - t,
                        serverMs: Math.round(
                          totalsTiming.responseStart - totalsTiming.requestStart
                        ),
                      }
                    : null,
              },
            };
            console.log(
              `[benchmark ${filter.ticket} ${tag}] run ${i}: open=${openMs}ms, filter=${filterMs}ms ` +
                `(search server ${run.steps.applyDateRangeFilter.searchServerMs}ms), ` +
                `totals=${run.steps.totals ? `${run.steps.totals.responseMs}ms (server ${run.steps.totals.serverMs}ms)` : 'not seen'}, ` +
                `${entries} entries`
            );
          });

          const video = page.video();
          await context.close();
          if (video) await video.saveAs(path.join(videoDir, `${tag}-run${i}.webm`)).catch(() => {});
          await video?.delete().catch(() => {});
          runs.push(run!);
        }

        // History (appended) -> averages over every run recorded for this label.
        fs.mkdirSync(OUT_DIR, { recursive: true });
        const historyFile = path.join(OUT_DIR, `${tag}-history.jsonl`);
        const measuredAt = new Date().toISOString();
        for (const r of runs) {
          fs.appendFileSync(
            historyFile,
            JSON.stringify({
              label: LABEL,
              account: account.key,
              filter: filter.field,
              timezone: TIMEZONE,
              from: FROM,
              to: TO,
              measuredAt,
              ...r,
            }) + '\n'
          );
        }
        // Average only runs of the same range and timezone (older lines had no
        // timezone recorded and ran in the machine's own timezone).
        const history: (Run & { from: string; to: string; timezone?: string })[] = fs
          .readFileSync(historyFile, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
          .filter((r) => r.from === FROM && r.to === TO && r.timezone === TIMEZONE);
        const open = history.map((r) => r.steps.openTransactionList);
        const applied = history.map((r) => r.steps.applyDateRangeFilter);
        const openServer = open.map((s) => s.serverMs).filter((v): v is number => v !== null);
        const totalsRuns = history
          .map((r) => r.steps.totals)
          .filter((s): s is { responseMs: number; serverMs: number } => !!s);
        const summary = {
          openTransactionList: {
            total: stats(open.map((s) => s.totalMs)),
            server: openServer.length ? stats(openServer) : null,
          },
          applyDateRangeFilter: {
            total: stats(applied.map((s) => s.totalMs)),
            searchResponse: stats(applied.map((s) => s.searchResponseMs)),
            searchServer: stats(applied.map((s) => s.searchServerMs)),
          },
          totals: totalsRuns.length
            ? {
                response: stats(totalsRuns.map((s) => s.responseMs)),
                server: stats(totalsRuns.map((s) => s.serverMs)),
                runs: totalsRuns.length,
              }
            : null,
        };
        const file = path.join(OUT_DIR, `${tag}.json`);
        fs.writeFileSync(
          file,
          JSON.stringify(
            {
              label: LABEL,
              ticket: filter.ticket,
              filter: filter.name,
              account: account.key,
              timezone: TIMEZONE,
              dateRange: { from: FROM, to: TO },
              updatedAt: measuredAt,
              runsAveraged: history.length,
              summary,
              rawRuns: history,
            },
            null,
            2
          )
        );

        console.log(
          `\n[benchmark ${filter.ticket} ${tag}] ${filter.name}, averages over ${history.length} run(s), ${FROM} to ${TO}:`
        );
        console.log(
          `  openTransactionList    ${String(summary.openTransactionList.total.avg).padStart(6)}ms`
        );
        console.log(
          `  applyFilter            ${String(summary.applyDateRangeFilter.total.avg).padStart(6)}ms` +
            `  (search server ${summary.applyDateRangeFilter.searchServer.avg}ms)`
        );
        console.log(
          summary.totals
            ? `  totalAmount            ${String(summary.totals.response.avg).padStart(6)}ms  (server ${summary.totals.server.avg}ms)`
            : '  totalAmount            not seen after Apply Filter'
        );
        console.log(
          `[benchmark ${filter.ticket} ${tag}] saved -> ${path.relative(process.cwd(), file)}`
        );
      }
    );
  });
}
