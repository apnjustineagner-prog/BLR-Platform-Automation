// tests/platform/Transaction Request/transaction-request-baseline.spec.ts
//
// ==============================================================================
// TRANSACTION REQUEST — ADMIN SEES THE SAME RESULTS AND EXPORT (BLR-1036 Regression 1)
// ==============================================================================
//
// BLR-1036 Regression 1: admin users see the same Transaction Request results
// and export as before; only the Business and Agent filters change to the
// grouped dropdowns (checked in transaction-request-roles.spec.ts, Filters 1/3).
// The page shows no total amount (removed from the ticket 2026-12-04), so it
// isn't compared.
//
// Two runs against the same fixed filters:
//   1. BEFORE the change is deployed — records a snapshot:
//        TR_BASELINE=capture npx playwright test "transaction-request-baseline" --project=chromium-admin
//   2. AFTER the deploy — compares against it (default mode):
//        npx playwright test "transaction-request-baseline" --project=chromium-admin
//
// The range is a closed past month, so no new requests should land in it
// between the two runs and the results must match exactly.
//
// Recorded per run:
//   - entries, and every Transaction Reference (all rows, fetched in one call)
//   - the export: file type, header row and data row count
//
// Old page behaviour (seen 2026-12-02): Export is DataTables' client-side
// Excel, so it holds only the rows loaded in the table (the current page).
// If the new page's export differs in format, the comparison reports it —
// decide with the team whether that's the intended change.
//
// Also seen 2026-12-02: the list search answered HTTP 500 for every range on
// both Transaction pages (environment problem), so the capture couldn't be
// taken that day — rerun capture once the search works, BEFORE the deploy.
//
// Read-only.
//
// ==============================================================================

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { test, expect } from '@playwright/test';
import { TransactionRequestPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionRequestPage';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { potShot } from '../../../utils/potEvidence';
import { ALL_TRANSACTIONS_FROM as ALL_FROM, ALL_TRANSACTIONS_TO as ALL_TO } from '../../../utils/transactionData';
import { accountKeyFromProjectName } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { captureSearch, parseCsv, runSearch } from '../Transaction/transactionHelpers';

const FROM = '2026-10-01';
const TO = '2026-10-31';
const MODE = process.env.TR_BASELINE === 'capture' ? 'capture' : 'compare';
const SNAPSHOT = path.resolve(
  process.cwd(),
  'benchmarks',
  'transaction-request',
  'snapshots',
  `before-admin-${FROM}-${TO}.json`
);

type Snapshot = {
  measuredAt: string;
  from: string;
  to: string;
  entries: number;
  references: string[];
  export: { extension: string; header: string[]; dataRows: number };
};

// Cell texts per row of an .xlsx sheet (inline or shared strings).
function readXlsx(file: string): string[][] {
  const unzip = (entry: string) => {
    try {
      return execFileSync('unzip', ['-p', file, entry], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      });
    } catch {
      return '';
    }
  };
  const decode = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const shared = [...unzip('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''))
  );
  return [...unzip('xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map(
    (row) =>
      [...row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, body]) => {
        const text = body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
        const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
        if (/t="s"/.test(attrs)) return shared[Number(value)] ?? '';
        return decode(text ?? value);
      })
  );
}

test.describe('BLR-1036 Transaction Request — admin results and export unchanged', () => {

  test(
    `Regression 1: admin results and export for ${FROM} to ${TO} (${MODE})`,
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(accountKeyFromProjectName(testInfo.project.name) !== 'admin', 'admin only');
      testInfo.setTimeout(600_000);
      const base = 'BLR-1036-regression-1-admin';
      const tr = new TransactionRequestPage(page);
      await tr.open();
      // Let the page's own first (unfiltered) load finish, so it can't redraw
      // the table over our filtered search.
      const initial = await tr.waitForTableLoaded();
      console.log(`[Regression 1] initial load: ${initial} entries`);
      await tr.showAllFilters();
      // Grouped Business dropdown (the one change the AC allows).
      const businessId = await tr.filterId('business');
      if (businessId) {
        await page.locator(`#select2-${businessId}-container`).click();
        await page.locator(`#select2-${businessId}-results`).waitFor({ state: 'visible' });
        await potShot(page, testInfo, base, '1-business-grouped', {
          mark: page.locator('.select2-container--open .select2-dropdown').last(),
          note: 'Business is now the grouped dropdown (MAIN MERCHANTS / SUB MERCHANTS)',
        });
        await page.keyboard.press('Escape');
      }
      const result = await tr.applyDateRange(FROM, TO);
      // The table must still show the filtered count a moment later.
      await page.waitForTimeout(3_000);
      const stillShown = await tr.waitForTableLoaded();
      expect.soft(stillShown, 'table still shows the filtered count 3s after Apply Filter').toBe(result.entries);
      await potShot(page, testInfo, base, '2-results', {
        mark: tr.tableInfo,
        note: `Date Range ${FROM} to ${TO}: ${result.entries} entries`,
        fullPage: true,
      });

      const search = await captureSearch(result.searchResponse);
      const { rows } = await runSearch(page.request, search, { size: Math.max(result.entries, 1) });
      expect(rows.length, 'all rows should come back in one call').toBe(result.entries);
      const references = rows.map((r) => String(r.transactionReference ?? '')).sort();

      const downloadWait = page.waitForEvent('download', { timeout: 300_000 });
      await tr.exportButton.click();
      const download = await downloadWait;
      const file = testInfo.outputPath(download.suggestedFilename());
      await download.saveAs(file);
      const extension = path.extname(file).toLowerCase();
      const table = extension === '.csv' ? parseCsv(fs.readFileSync(file, 'utf8')) : readXlsx(file);
      // DataTables' Excel puts the page title on row 1 when the header is row 2;
      // take the first row that has a "Transaction Reference" cell as the header.
      const headerIndex = Math.max(
        0,
        table.findIndex((r) => r.includes('Transaction Reference'))
      );
      const exported = {
        extension,
        header: table[headerIndex] ?? [],
        dataRows: table.length - headerIndex - 1,
      };
      await potShot(page, testInfo, base, '3-export', {
        mark: tr.exportButton,
        note: `Exported ${path.basename(file)}: ${exported.dataRows} rows, ${exported.header.length} columns`,
      });

      const now: Snapshot = {
        measuredAt: new Date().toISOString(),
        from: FROM,
        to: TO,
        entries: result.entries,
        references,
        export: exported,
      };
      console.log(
        `[Regression 1] ${MODE}: ${now.entries} entries, export ${extension} ${exported.dataRows} rows`
      );

      if (MODE === 'capture') {
        fs.mkdirSync(path.dirname(SNAPSHOT), { recursive: true });
        fs.writeFileSync(SNAPSHOT, JSON.stringify(now, null, 2));
        console.log(`[Regression 1] Saved ${SNAPSHOT}`);
        return;
      }

      if (!fs.existsSync(SNAPSHOT)) {
        // Nothing was captured before the deploy, so there is nothing to compare
        // against. Recorded on the test, not failed: the screenshots show the
        // current results and export only.
        testInfo.annotations.push({
          type: 'not compared',
          description: `No before-deploy snapshot (${SNAPSHOT}); current results and export shown only`,
        });
        console.log('[Regression 1] NOT COMPARED: no before-deploy snapshot');
        return;
      }
      const before = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')) as Snapshot;
      const nowRefs = new Set(now.references);
      const beforeRefs = new Set(before.references);
      expect.soft(now.entries, 'entries').toBe(before.entries);
      expect
        .soft(
          before.references.filter((r) => !nowRefs.has(r)),
          'requests no longer listed'
        )
        .toEqual([]);
      expect
        .soft(
          now.references.filter((r) => !beforeRefs.has(r)),
          'requests newly listed'
        )
        .toEqual([]);
      expect.soft(now.export.extension, 'export file type').toBe(before.export.extension);
      expect.soft(now.export.header, 'export columns').toEqual(before.export.header);
      expect.soft(now.export.dataRows, 'export rows').toBe(before.export.dataRows);
    }
  );

  test(
    `Regression 2: Transaction page filters and results for ${ALL_FROM} to ${ALL_TO}`,
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const account = accountKeyFromProjectName(testInfo.project.name);
      test.skip(!['admin', 'mainMerchant'].includes(account), 'admin and merchant only');
      testInfo.setTimeout(300_000);
      const base = `BLR-1036-regression-2-${account}`;
      const txn = new TransactionPage(page);
      await txn.openTransactionList();
      await txn.showAllFilters();
      const result = await txn.applyDateRangeFilter(ALL_FROM, ALL_TO);
      await potShot(page, testInfo, base, '1-filters', {
        mark: txn.applyFilterButton.locator('xpath=ancestor::form[1] | ancestor::div[contains(@class,"card")][1]').first(),
        note: 'Transaction page: all filters shown as before',
      });
      await potShot(page, testInfo, base, '2-results', {
        mark: txn.tableInfo,
        note: `Date Range ${ALL_FROM} to ${ALL_TO}: ${result.entries} entries`,
        fullPage: true,
      });
      expect(result.entries, 'the Transaction page should list transactions').toBeGreaterThan(0);
    }
  );
});
