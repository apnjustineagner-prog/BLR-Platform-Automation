// tests/platform/Transaction/transaction-list-export.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION LIST — EXPORT CSV (BLR-977)
// ==============================================================================
//
// BLR-977 covers filtering AND exporting the Transaction List by Date Range:
// the export's txn_date filter moves onto the raw column, and the export
// itself must stay complete. The risk: an export that silently drops or
// repeats rows (at a day boundary, or between chunks for rows sharing a
// txn_date). This spec filters
// January 1, 2020 to December 31 this year (every transaction), exports it,
// and checks the CSV against the list for the same filter:
//
//   1. Columns         header is unchanged (CSV format unchanged)
//   2. Row count       CSV rows = the list's "of N entries"
//   3. No repeats      every transaction appears once, keyed by Transaction
//                      Reference (or Business Reference for the 27 old rows
//                      with an empty Transaction Reference)
//   4. Rows in range   every row's Date Created is inside the range
//   5. Amounts         sum(Total Amount) = list totalAmount, and
//                      sum(Bill Amount) = list billAmount
//   6. Same as before  with EXPORT_LABEL: saved as V1 before the deploy;
//                      V2 after must still contain every V1 transaction,
//                      rows = V1 rows + transactions made in between.
//                      Export time is recorded in both for comparison.
//
// Runs at +08:00 and +00:00 (the offsets BLR-977's AC names). A large range
// exercises several export chunks; 2020 to year end on admin is ~19k rows.
//
// Snapshots: benchmarks/transaction-export/snapshots/<label>-<account>-<tz>.json
// The CSV itself is kept in this test's test-results/ folder.
//
// Run (checks 1-5 always run; 6 needs EXPORT_LABEL):
//   Admin:
//   EXPORT_LABEL=V1 npx playwright test "transaction-list-export" --project=chromium-admin --retries=0
//   All accounts (serialized — concurrent OTP logins race for codes in the inbox):
//   EXPORT_LABEL=V1 npx playwright test "transaction-list-export" --workers=1 --retries=0
//   After the deploy, the same with EXPORT_LABEL=V2.
//   EXPORT_TIMEOUT_MS (default 900000) caps how long one export may take.
//   EXPORT_RUNS (default 1) repeats the export for an averaged export time,
//   e.g. EXPORT_LABEL=V1 EXPORT_RUNS=5 ...
//
// ==============================================================================

import fs from 'fs';
import { test } from '@playwright/test';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import {
  ALL_TRANSACTIONS_FROM,
  ALL_TRANSACTIONS_TO,
  exportCsvColumns,
  filterTimezones,
} from '../../../utils/transactionData';
import {
  assertExportMatchesBaseline,
  attachTestCaseCard,
  duplicates,
  expect,
  exportRowKeys,
  readExportCsv,
  readExportSnapshot,
  readTotals,
  sumAmounts,
  summarizeTimings,
  toDayKey,
  writeExportSnapshot,
  type ExportSnapshot,
  type ExportTiming,
} from './transactionHelpers';

const LABEL = process.env.EXPORT_LABEL;
const BASELINE_LABEL = process.env.EXPORT_BASELINE ?? 'V1';
const EXPORT_TIMEOUT_MS = Number(process.env.EXPORT_TIMEOUT_MS ?? 900_000);
// How many times to export for the timing average (checks run on the first).
const EXPORT_RUNS = Math.max(1, Number(process.env.EXPORT_RUNS ?? 1));
const FROM = ALL_TRANSACTIONS_FROM;
const TO = ALL_TRANSACTIONS_TO;

for (const tz of filterTimezones) {
  test.describe(`Transaction — Transaction List — Export CSV at ${tz.offset} (BLR-977)`, () => {
    test.use({ timezoneId: tz.id, acceptDownloads: true });

    test(
      `Export CSV matches the filtered list at ${tz.offset}`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        // One filter (up to 3 min) + EXPORT_RUNS exports of every transaction.
        testInfo.setTimeout(EXPORT_TIMEOUT_MS * EXPORT_RUNS + 300_000);
        const account = accountForProject(testInfo.project.name);
        const baseName = `BLR-977-export-${account.key}-${tz.id.replace(/[^A-Za-z0-9]+/g, '_')}`;
        const transactions = new TransactionPage(page);

        await attachTestCaseCard(
          testInfo,
          page,
          {
            title: `BLR-977 — Export CSV matches the filtered Transaction List (${account.label}, ${tz.offset})`,
            preconditions: [
              `Logged in as ${account.label}`,
              `Browser timezone ${tz.id} (${tz.offset})`,
              `Date Range ${FROM} to ${TO} (every transaction)`,
            ],
            steps: [
              'Open Transaction List',
              `Set the Date Range to ${FROM} - ${TO} and click Apply Filter`,
              'Note the entry count and the Total Amount / Bill Amount totals',
              'Click Export CSV and save the file',
              'Read the CSV',
              LABEL
                ? `Save the export as ${LABEL}; compare with ${BASELINE_LABEL} when that run exists`
                : 'No EXPORT_LABEL set: export is not saved or compared',
            ],
            expected: [
              '"File has been downloaded." is shown',
              'CSV columns are unchanged',
              'CSV row count = list entry count',
              'Every transaction appears exactly once (by Transaction Reference, or Business Reference when that is empty)',
              "Every row's Date Created is inside the range",
              'Sum of Total Amount and of Bill Amount = the list totals',
              `Every ${BASELINE_LABEL} transaction is still exported; rows = ${BASELINE_LABEL} rows + transactions made since`,
            ],
          },
          baseName
        );

        await test.step('Open Transaction List', async () => {
          await transactions.openTransactionList();
        });

        let entries = 0;
        let totals: { totalAmount: number | null; billAmount: number | null } = {
          totalAmount: null,
          billAmount: null,
        };
        await test.step(`Filter ${FROM} to ${TO}`, async () => {
          const result = await transactions.applyDateRangeFilter(FROM, TO);
          entries = result.entries;
          totals = await readTotals(result.totalsResponse);
          console.log(
            `[BLR-977 export ${account.key} ${tz.offset}] list: ${entries} entries, ` +
              `totalAmount ${totals.totalAmount ?? 'n/a'}, billAmount ${totals.billAmount ?? 'n/a'}`
          );
          expect(entries, `${FROM} to ${TO} should return transactions to export`).toBeGreaterThan(
            0
          );
        });

        const csvPath = testInfo.outputPath(`${baseName}.csv`);
        let responseMs = 0;
        let downloadMs = 0;
        await test.step('Export CSV', async () => {
          const result = await transactions.exportCsv(FROM, TO, csvPath, EXPORT_TIMEOUT_MS);
          responseMs = result.responseMs;
          downloadMs = result.downloadMs;
          await attachScreenshot(testInfo, {
            page,
            baseName,
            label: 'export-done',
            fullPage: false,
          });
        });

        const csv = readExportCsv(csvPath);
        const references = exportRowKeys(csv);
        console.log(
          `[BLR-977 export ${account.key} ${tz.offset}] export: ${csv.rows.length} rows, ` +
            `${fs.statSync(csvPath).size} bytes, response ${responseMs}ms, saved ${downloadMs}ms`
        );

        await test.step('CSV columns are unchanged', async () => {
          expect(csv.header, 'Export CSV columns').toEqual(exportCsvColumns);
        });

        await test.step('CSV has one row per list entry', async () => {
          expect(csv.rows.length, `Export rows should equal the list's ${entries} entries`).toBe(
            entries
          );
        });

        await test.step('No transaction is exported twice', async () => {
          const repeated = duplicates(references);
          expect(
            repeated,
            `Transactions exported more than once (${Object.keys(repeated).length})`
          ).toEqual({});
        });

        await test.step('Every row is dated inside the range', async () => {
          const outside = csv
            .column('Date Created')
            .map((value, i) => ({ value, ref: references[i], day: toDayKey(value) }))
            .filter((r) => r.day < FROM || r.day > TO);
          expect(outside, `Rows dated outside ${FROM} to ${TO}`).toEqual([]);
        });

        await test.step('Amounts add up to the list totals', async () => {
          const totalAmount = sumAmounts(csv.column('Total Amount'));
          const billAmount = sumAmounts(csv.column('Bill Amount'));
          console.log(
            `[BLR-977 export ${account.key} ${tz.offset}] CSV sums: Total Amount ${totalAmount}, Bill Amount ${billAmount}`
          );
          if (totals.totalAmount === null || totals.billAmount === null) {
            console.log('[BLR-977 export] list totals not read — amount check skipped');
            return;
          }
          expect
            .soft(totalAmount, 'Sum of exported Total Amount = list Total Amount')
            .toBe(totals.totalAmount);
          expect
            .soft(billAmount, 'Sum of exported Bill Amount = list Bill Amount')
            .toBe(totals.billAmount);
        });

        // Export timing varies a lot run to run (14-40s for the same export,
        // seen 2026-11-13), so repeat it EXPORT_RUNS times for an average.
        // Each extra run is checked for the row count only.
        const timings: ExportTiming[] = [{ responseMs, downloadMs }];
        for (let run = 2; run <= EXPORT_RUNS; run++) {
          await test.step(`Export CSV again (timing run ${run}/${EXPORT_RUNS})`, async () => {
            const extraPath = testInfo.outputPath(`${baseName}-run${run}.csv`);
            const result = await transactions.exportCsv(FROM, TO, extraPath, EXPORT_TIMEOUT_MS);
            const rows = readExportCsv(extraPath).rows.length;
            fs.rmSync(extraPath, { force: true });
            expect.soft(rows, `Timing run ${run}: export rows = list entries`).toBe(entries);
            timings.push({ responseMs: result.responseMs, downloadMs: result.downloadMs });
          });
        }
        const timing = summarizeTimings(timings);
        console.log(
          `[BLR-977 export ${account.key} ${tz.offset}] export time over ${timings.length} run(s): ` +
            `response avg ${timing.response.avg}ms (median ${timing.response.median}, ${timing.response.min}-${timing.response.max}), ` +
            `saved avg ${timing.download.avg}ms (median ${timing.download.median}, ${timing.download.min}-${timing.download.max})`
        );

        if (!LABEL) return;

        const snapshot: ExportSnapshot = {
          label: LABEL,
          account: account.key,
          timezone: tz.id,
          measuredAt: new Date().toISOString(),
          from: FROM,
          to: TO,
          rows: csv.rows.length,
          totalAmount: sumAmounts(csv.column('Total Amount')),
          billAmount: sumAmounts(csv.column('Bill Amount')),
          responseMs: timing.response.avg,
          downloadMs: timing.download.avg,
          timing,
          runs: timings,
          bytes: fs.statSync(csvPath).size,
          references: [...references].sort(),
        };

        await test.step(`Save export as ${LABEL}`, async () => {
          console.log(`[BLR-977 export] saved -> ${writeExportSnapshot(snapshot)}`);
        });

        if (LABEL === BASELINE_LABEL) return;

        await test.step(`Export matches ${BASELINE_LABEL}`, async () => {
          const baseline = readExportSnapshot(BASELINE_LABEL, account.key, tz.id);
          test.skip(
            !baseline,
            `No ${BASELINE_LABEL} export snapshot for ${account.key} at ${tz.id} — run with EXPORT_LABEL=${BASELINE_LABEL} first`
          );
          assertExportMatchesBaseline(snapshot, baseline!);
        });
      }
    );
  });
}
