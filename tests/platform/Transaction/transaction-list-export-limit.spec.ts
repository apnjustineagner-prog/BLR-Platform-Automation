// tests/platform/Transaction/transaction-list-export-limit.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION LIST — EXPORT CSV ROW LIMIT (BLR-978)
// ==============================================================================
//
// After the BLR-977/978 deploy the export refuses selections above 75,000
// transactions: HTTP 422, "The number of selected transactions exceeds the
// maximum allowed for a single export. Please refine your search criteria and
// try again." (seen 2026-11-24). This spec checks both sides of the limit:
//
//   1. Over the limit   a range with more than 75,000 entries is rejected:
//                       HTTP 422, the message is shown, no file is downloaded
//   2. At or under      a range with 75,000 entries or fewer exports: a CSV
//                       downloads and its rows = the list's entries
//
// Ranges are live data, so each test first checks the list's entry count is on
// the expected side of the limit and fails with that count if the data moved.
// Defaults: OVER = Nov 9-12 2026 (75,005 entries on 2026-11-24 test),
// UNDER = Nov 10-12 2026. Override with EXPORT_OVER_FROM/TO and
// EXPORT_UNDER_FROM/TO (YYYY-MM-DD) when the data changes.
//
// Run (admin only, it holds the data):
//   npx playwright test "transaction-list-export-limit" --project=chromium-admin --workers=1 --retries=0
//
// ==============================================================================
import fs from 'fs';
import { test } from '@playwright/test';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { exportCsvColumns } from '../../../utils/transactionData';
import {
  attachTestCaseCard,
  expect,
  readExportCsv,
  summarizeTimings,
  type ExportTiming,
} from './transactionHelpers';

const EXPORT_LIMIT = 75_000;
const LIMIT_MESSAGE = /exceeds the maximum allowed for a single export/i;
const EXPORT_TIMEOUT_MS = Number(process.env.EXPORT_TIMEOUT_MS ?? 900_000);
// Exports of the UNDER range to time (median reported). Default 1.
const EXPORT_RUNS = Math.max(1, Number(process.env.EXPORT_RUNS ?? 1));
const OVER = {
  from: process.env.EXPORT_OVER_FROM ?? '2026-11-09',
  to: process.env.EXPORT_OVER_TO ?? '2026-11-12',
};
const UNDER = {
  from: process.env.EXPORT_UNDER_FROM ?? '2026-11-10',
  to: process.env.EXPORT_UNDER_TO ?? '2026-11-12',
};

// Recorded at 1080p: the default video size is 800x450, too soft for proof of testing.
test.use({
  timezoneId: 'Asia/Manila',
  acceptDownloads: true,
  viewport: { width: 1920, height: 1080 },
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
});

test.describe('Transaction — Transaction List — Export CSV row limit (BLR-978)', () => {
  test(
    `Export is rejected above ${EXPORT_LIMIT.toLocaleString()} transactions`,
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(EXPORT_TIMEOUT_MS + 300_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-978-export-limit-over-${account.key}`;
      const transactions = new TransactionPage(page);
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: `BLR-978 — Export CSV is rejected above ${EXPORT_LIMIT.toLocaleString()} transactions (${account.label})`,
          preconditions: [
            `Logged in as ${account.label}`,
            'Browser timezone Asia/Manila (+08:00)',
            `Date Range ${OVER.from} to ${OVER.to} has more than ${EXPORT_LIMIT.toLocaleString()} entries`,
          ],
          steps: [
            'Open Transaction List',
            `Set the Date Range to ${OVER.from} - ${OVER.to} and click Apply Filter`,
            'Note the entry count',
            'Click Export CSV',
          ],
          expected: [
            `The list shows more than ${EXPORT_LIMIT.toLocaleString()} entries`,
            'The export call returns HTTP 422',
            '"The number of selected transactions exceeds the maximum allowed for a single export." is shown',
            'No file is downloaded',
          ],
        },
        baseName
      );
      await test.step('Open Transaction List', async () => {
        await transactions.openTransactionList();
      });
      let entries = 0;
      await test.step(`Filter ${OVER.from} to ${OVER.to}`, async () => {
        entries = (await transactions.applyDateRangeFilter(OVER.from, OVER.to)).entries;
        console.log(`[BLR-978 limit over] list: ${entries} entries`);
        expect(
          entries,
          `${OVER.from} to ${OVER.to} must be over ${EXPORT_LIMIT} entries for this check (data moved?)`
        ).toBeGreaterThan(EXPORT_LIMIT);
      });
      await test.step('Export CSV is rejected', async () => {
        // Entry count on screen for the recording, then a pause so it can be read.
        await transactions.scrollEntryCountIntoView();
        await page.waitForTimeout(3_000);
        const result = await transactions.clickExportCsvExpectingRejection(
          OVER.from,
          OVER.to,
          'created',
          EXPORT_TIMEOUT_MS
        );
        console.log(
          `[BLR-978 limit over] ${entries} entries -> HTTP ${result.status} in ${result.responseMs}ms, downloaded: ${result.downloaded}`
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'rejected', fullPage: false });
        expect(result.status, 'Export call status').toBe(422);
        expect(result.downloaded, 'No file should be downloaded').toBe(false);
        await expect(
          page.getByText(LIMIT_MESSAGE).first(),
          'The export limit message should be shown'
        ).toBeVisible();
      });
    }
  );

  test(
    `Export works at or under ${EXPORT_LIMIT.toLocaleString()} transactions`,
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(EXPORT_TIMEOUT_MS * EXPORT_RUNS + 300_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-978-export-limit-under-${account.key}`;
      const transactions = new TransactionPage(page);
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: `BLR-978 — Export CSV works at or under ${EXPORT_LIMIT.toLocaleString()} transactions (${account.label})`,
          preconditions: [
            `Logged in as ${account.label}`,
            'Browser timezone Asia/Manila (+08:00)',
            `Date Range ${UNDER.from} to ${UNDER.to} has ${EXPORT_LIMIT.toLocaleString()} entries or fewer`,
          ],
          steps: [
            'Open Transaction List',
            `Set the Date Range to ${UNDER.from} - ${UNDER.to} and click Apply Filter`,
            'Note the entry count',
            'Click Export CSV and save the file',
            'Read the CSV',
          ],
          expected: [
            `The list shows ${EXPORT_LIMIT.toLocaleString()} entries or fewer`,
            '"File has been downloaded." is shown',
            'CSV columns are unchanged',
            'CSV row count = list entry count',
          ],
        },
        baseName
      );
      await test.step('Open Transaction List', async () => {
        await transactions.openTransactionList();
      });
      let entries = 0;
      await test.step(`Filter ${UNDER.from} to ${UNDER.to}`, async () => {
        entries = (await transactions.applyDateRangeFilter(UNDER.from, UNDER.to)).entries;
        console.log(`[BLR-978 limit under] list: ${entries} entries`);
        expect(entries, `${UNDER.from} to ${UNDER.to} should have entries`).toBeGreaterThan(0);
        expect(
          entries,
          `${UNDER.from} to ${UNDER.to} must be ${EXPORT_LIMIT} or fewer entries for this check (data moved?)`
        ).toBeLessThanOrEqual(EXPORT_LIMIT);
      });
      const csvPath = testInfo.outputPath(`${baseName}.csv`);
      let firstResponseMs = 0;
      let firstDownloadMs = 0;
      await test.step('Export CSV', async () => {
        await transactions.scrollEntryCountIntoView();
        await page.waitForTimeout(3_000);
        const result = await transactions.exportCsv(
          UNDER.from,
          UNDER.to,
          csvPath,
          EXPORT_TIMEOUT_MS
        );
        firstResponseMs = result.responseMs;
        firstDownloadMs = result.downloadMs;
        console.log(
          `[BLR-978 limit under] ${entries} entries exported: response ${result.responseMs}ms, saved ${result.downloadMs}ms, ${fs.statSync(csvPath).size} bytes`
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'export-done', fullPage: false });
      });
      const csv = readExportCsv(csvPath);
      await test.step('CSV columns are unchanged', async () => {
        expect(csv.header, 'Export CSV columns').toEqual(exportCsvColumns);
      });
      await test.step('CSV has one row per list entry', async () => {
        expect(csv.rows.length, `Export rows should equal the list's ${entries} entries`).toBe(
          entries
        );
      });
      const timings: ExportTiming[] = [
        { responseMs: firstResponseMs, downloadMs: firstDownloadMs },
      ];
      for (let run = 2; run <= EXPORT_RUNS; run++) {
        await test.step(`Export CSV again (run ${run}/${EXPORT_RUNS})`, async () => {
          const extraPath = testInfo.outputPath(`${baseName}-run${run}.csv`);
          const result = await transactions.exportCsv(
            UNDER.from,
            UNDER.to,
            extraPath,
            EXPORT_TIMEOUT_MS
          );
          const rows = readExportCsv(extraPath).rows.length;
          fs.rmSync(extraPath, { force: true });
          expect.soft(rows, `Run ${run}: export rows = list entries`).toBe(entries);
          timings.push({ responseMs: result.responseMs, downloadMs: result.downloadMs });
        });
      }
      const timing = summarizeTimings(timings);
      console.log(
        `[BLR-978 limit under] ${entries} entries, ${timings.length} export(s): ` +
          `response median ${timing.response.median}ms (${timings.map((t) => t.responseMs).join(', ')}), ` +
          `saved median ${timing.download.median}ms (${timings.map((t) => t.downloadMs).join(', ')})`
      );
    }
  );
});
