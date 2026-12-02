// tests/platform/Voucher/voucher-payment-export.spec.ts
//
// ==============================================================================
// VOUCHER — VOUCHER PAYMENT — EXPORT ALL FILTERED ROWS (BLR-1031)
// ==============================================================================
//
// BLR-1031: the Voucher Payment table capped view/download/export at 10,000
// rows. After the fix, Export must return every row the filter matches, in
// both formats the Export menu offers (CSV and Excel). One test per filter in
// the dev's proof of testing (utils/voucherPaymentData.ts): all data,
// Merchant, Status PROCESSING, Date Range, Agent. Each test:
//
//   1. Filters the list and notes "of N entries"
//   2. Export -> CSV, then Export -> Excel; each file saved and
//      "File has been downloaded." shown
//   Per file:
//   3. Columns unchanged
//   4. Rows = N (no row dropped, no cap)
//   5. No voucher payment exported twice (Date Created + Payment Order
//      Reference + Reference Number; the references alone repeat in old data)
//   6. Every row matches the filter (Merchant / Status / Code / Date Created)
//   Across files:
//   7. CSV and Excel hold the same voucher payments
//
// Results on test, admin, 2026-11-24 after the dev's fix: the list has 10,130
// voucher payments and both exports hold all 10,130 (over the old 10,000 cap).
// Before the fix both exports dropped the 376 payments with an empty Merchant.
//
// Known defect (seen live 2026-11-24): APPROVED rows show Status
// "FOR GENERATION" in the CSV.
//
// Run (admin):
//   npx playwright test tests/platform/Voucher/voucher-payment-export.spec.ts --project=chromium-admin --workers=1 --retries=0
//
// ==============================================================================
import fs from 'fs';
import { test } from '@playwright/test';
import {
  VOUCHER_EXPORT_FORMATS,
  VoucherPaymentPage,
  type VoucherExportFormat,
} from '../../../pages/PLATFORM(SUPERADMIN)/voucherPaymentPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import {
  voucherFilterCases,
  voucherPaymentCsvColumns,
  type VoucherFilterCase,
} from '../../../utils/voucherPaymentData';
import {
  applyFilterCase,
  attachTestCaseCard,
  describeFilters,
  duplicates,
  expect,
  readVoucherExport,
  toDayKey,
  voucherRowKeys,
  type VoucherExport,
} from './voucherPaymentHelpers';

const EXPORT_TIMEOUT_MS = Number(process.env.EXPORT_TIMEOUT_MS ?? 600_000);
const FORMATS: VoucherExportFormat[] = ['CSV', 'Excel'];

// Recorded at 1080p for proof of testing.
test.use({
  timezoneId: 'Asia/Manila',
  acceptDownloads: true,
  viewport: { width: 1920, height: 1080 },
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
});

// Checks 3-6 on one exported file. Soft, so every gap is reported.
async function checkExport(
  format: VoucherExportFormat,
  file: VoucherExport,
  entries: number,
  c: VoucherFilterCase
): Promise<void> {
  await test.step(`${format}: columns are unchanged`, async () => {
    expect.soft(file.header, `${format} columns`).toEqual(voucherPaymentCsvColumns);
  });
  await test.step(`${format}: one row per list entry`, async () => {
    expect
      .soft(file.rows.length, `${format} rows should equal the list's ${entries} entries`)
      .toBe(entries);
  });
  await test.step(`${format}: no voucher payment exported twice`, async () => {
    const repeated = duplicates(voucherRowKeys(file));
    expect
      .soft(repeated, `${format}: exported more than once (${Object.keys(repeated).length})`)
      .toEqual({});
  });
  await test.step(`${format}: every row matches the filter`, async () => {
    for (const [column, value] of Object.entries(c.expectColumn ?? {})) {
      const others = file.column(column).filter((v) => v !== value);
      expect
        .soft(
          others.length,
          `${format}: rows whose ${column} is not "${value}" (e.g. ${others.slice(0, 3).join(', ')})`
        )
        .toBe(0);
    }
    if (c.dateRange) {
      const { from, to } = c.dateRange;
      const outside = file
        .column('Date Created')
        .map((v) => toDayKey(v))
        .filter((d) => d < from || d > to);
      expect.soft(outside, `${format}: rows dated outside ${from} to ${to}`).toEqual([]);
    }
  });
}

test.describe('Voucher — Voucher Payment — Export all filtered rows (BLR-1031)', () => {
  for (const c of voucherFilterCases) {
    test(
      `Export CSV and Excel have every row for: ${c.name}`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        testInfo.setTimeout(EXPORT_TIMEOUT_MS * FORMATS.length + 300_000);
        const account = accountForProject(testInfo.project.name);
        const baseName = `BLR-1031-voucher-export-${c.name.replace(/[^A-Za-z0-9]+/g, '-')}-${account.key}`;
        const voucher = new VoucherPaymentPage(page);
        const filters = describeFilters(c);
        await attachTestCaseCard(
          testInfo,
          page,
          {
            title: `BLR-1031 — Voucher Payment Export (CSV and Excel) has every filtered row: ${c.name} (${account.label})`,
            preconditions: [`Logged in as ${account.label}`, ...filters.map((f) => `Filter: ${f}`)],
            steps: [
              'Open Voucher > Voucher Payment',
              `Set the filter (${filters.join('; ')}) and click Apply Filter`,
              'Note the entry count',
              'Click Export > CSV and save the file',
              'Click Export > Excel and save the file',
              'Read both files',
            ],
            expected: [
              '"File has been downloaded." is shown for each export',
              'Columns are unchanged in both files',
              'Row count = list entry count in both files (no row dropped, no 10,000 cap)',
              'No voucher payment appears twice',
              'Every row matches the filter',
              'CSV and Excel hold the same voucher payments',
            ],
          },
          baseName
        );

        await test.step('Open Voucher Payment', async () => {
          await voucher.goToVoucherPayment();
        });
        let entries = 0;
        await test.step(`Filter: ${filters.join('; ')}`, async () => {
          entries = await applyFilterCase(voucher, c);
          console.log(`[BLR-1031 ${c.name}] list: ${entries} entries`);
          expect(entries, `${c.name} should return voucher payments to export`).toBeGreaterThan(0);
          // Entry count on screen for the recording, then a pause to read it.
          await voucher.scrollEntryCountIntoView();
          await page.waitForTimeout(2_000);
          await attachScreenshot(testInfo, {
            page,
            baseName,
            label: 'filtered-list',
            fullPage: false,
          });
        });

        const files: Partial<Record<VoucherExportFormat, VoucherExport>> = {};
        for (const format of FORMATS) {
          const filePath = testInfo.outputPath(`${baseName}.${VOUCHER_EXPORT_FORMATS[format].ext}`);
          await test.step(`Export ${format}`, async () => {
            const result = await voucher.exportFile(format, filePath, EXPORT_TIMEOUT_MS);
            console.log(
              `[BLR-1031 ${c.name}] ${format}: response ${result.responseMs}ms, saved ${result.downloadMs}ms, ${fs.statSync(filePath).size} bytes`
            );
            await attachScreenshot(testInfo, {
              page,
              baseName,
              label: `export-${format.toLowerCase()}-done`,
              fullPage: false,
            });
          });
          const file = readVoucherExport(filePath);
          files[format] = file;
          console.log(`[BLR-1031 ${c.name}] ${format} rows ${file.rows.length} vs list ${entries}`);
          await checkExport(format, file, entries, c);
        }

        await test.step('CSV and Excel hold the same voucher payments', async () => {
          const csvKeys = new Set(voucherRowKeys(files.CSV!));
          const xlsxKeys = new Set(voucherRowKeys(files.Excel!));
          const onlyCsv = [...csvKeys].filter((k) => !xlsxKeys.has(k));
          const onlyXlsx = [...xlsxKeys].filter((k) => !csvKeys.has(k));
          expect.soft(onlyCsv, 'In the CSV but not the Excel file').toEqual([]);
          expect.soft(onlyXlsx, 'In the Excel file but not the CSV').toEqual([]);
        });
      }
    );
  }
});
