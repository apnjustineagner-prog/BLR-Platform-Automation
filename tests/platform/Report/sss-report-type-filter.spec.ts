// tests/platform/Report/sss-report-type-filter.spec.ts
//
// ==============================================================================
// SSS REPORT MODULE — LOCAL / FOREIGN TRANSACTION FILTER (BLR-1045)
// ==============================================================================
//
// BLR-1045 "[Platform] SSS Report Module: Segregation of Foreign and Local
// Transactions (Local / Foreign Transaction Filter)". One test per row of the
// ticket's Test Cases table:
//
//   AC 1  Dropdown beside the date range filter
//   AC 2  Options: All (Combined), Local, Foreign
//   AC 3  All (Combined) by default, both types shown
//   AC 4  Local = Country of Origin Philippines AND Currency PHP
//   AC 5  Foreign = anything else (PH + USD; country other than PH)
//   AC 6  Local shows only Local; Foreign shows only Foreign
//   AC 7  Type and date range work together
//   AC 8  Totals and export reflect the active filter
//
// Prepared 2026-12-11, BEFORE the change was deployed (not on test yet): the
// dropdown and totals locators in pages/PLATFORM(SUPERADMIN)/sssReportPage.ts
// are guesses. Fix them on the first run.
//
// The tagging checks (AC 4, 5) read the Currency and Country of Origin
// columns, so they need BLR-1050 deployed as well.
//
// Every check runs on the rows in the date range SSS_REPORT_FROM/TO (default
// in utils/sssReportData.ts). The report is T+1, so the range must end
// yesterday at the latest, and should hold PHP and USD payments, ideally one
// from the Philippines in USD.
//
// Run:
//   SSS_REPORT_FROM=2026-12-07 SSS_REPORT_TO=2026-12-08 [SSS_REPORT_PATH=/sss-report] \
//   npx playwright test "tests/platform/Report/sss-report-type-filter" --project=chromium-admin
//
// Read-only: nothing is paid or changed.
//
// Open points: where the totals are shown (and which amount: Total Payment
// in mixed currencies?) isn't in the AC; confirm with dev.
//
// ==============================================================================
import fs from 'fs';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import {
  SssReportPage,
  REPORT_TYPES,
  type ReportRow,
  type ReportType,
} from '../../../pages/PLATFORM(SUPERADMIN)/sssReportPage';
import {
  COUNTRY_FORMS,
  FILTER_FROM,
  FILTER_TO,
  isLocalRow,
  nextDay,
} from '../../../utils/sssReportData';
import { accountKeyFromProjectName } from '../../../utils/accounts';
import { potShot } from '../../../utils/potEvidence';
import { readExportFile } from '../../../utils/readExportFile';
import { attachTestCaseCard, toDayKey, type TestCaseCard } from '../Transaction/transactionHelpers';

const TICKET = 'BLR-1045';
const ACCOUNT = 'Super Admin (chromium-admin)';
const RANGE = `${FILTER_FROM} to ${FILTER_TO}`;

const keyOf = (r: ReportRow): string =>
  `${r['Payment Reference Number'] ?? ''}|${r['Transaction Number'] ?? ''}`;
const label = (r: ReportRow): string =>
  `${r['Payment Reference Number'] || r['Transaction Number'] || '?'} (${r['Country of Origin']}, ${r['Currency']})`;
const amountOf = (cell: string): number => Number((cell ?? '').replace(/[^\d.-]/g, ''));
const isPh = (r: ReportRow): boolean => COUNTRY_FORMS.PH.test(r['Country of Origin'] ?? '');

test.describe.configure({ retries: 0 });

test.beforeEach(async ({}, testInfo) => {
  test.skip(accountKeyFromProjectName(testInfo.project.name) !== 'admin', 'admin only');
  testInfo.setTimeout(300_000);
  const today = new Date().toISOString().slice(0, 10);
  expect(FILTER_TO < today, `The report is T+1: end the range before today (${FILTER_TO})`).toBe(
    true
  );
});

async function attachCase(
  page: Page,
  testInfo: TestInfo,
  card: Omit<TestCaseCard, 'ticket' | 'account' | 'preconditions'> & { preconditions?: string[] }
): Promise<string> {
  const base = `${TICKET}-${card.title
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)}`;
  await attachTestCaseCard(
    testInfo,
    page,
    { preconditions: [], ...card, ticket: TICKET, account: ACCOUNT },
    base
  );
  return base;
}

// Opens the report on the range (type left as loaded).
async function openOnRange(page: Page): Promise<SssReportPage> {
  const report = new SssReportPage(page);
  await test.step('Open the SSS Report Module', async () => {
    await report.open();
    await expect(report.typeSelect, 'Local / Foreign dropdown').toBeAttached();
  });
  await test.step(`Apply the date range ${RANGE}`, async () => {
    await report.applyDateRange(FILTER_FROM, FILTER_TO);
  });
  return report;
}

async function rowsFor(report: SssReportPage, type: ReportType): Promise<ReportRow[]> {
  return test.step(`Select ${type} and read every row`, async () => {
    await report.selectType(type);
    expect(await report.getSelectedType(), 'selected type').toBe(type);
    const rows = await report.allRows();
    console.log(`[${TICKET}] ${type}: ${rows.length} rows in ${RANGE}`);
    return rows;
  });
}

test.describe('BLR-1045 SSS Report — Local / Foreign filter', () => {
  // --- Dropdown ----------------------------------------------------------------

  test(
    'AC1: Dropdown is displayed beside the date range filter when the Report Module is opened',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Dropdown is displayed beside the date range filter when the Report Module is opened',
        ac: '1',
        testData: 'SSS Report Module',
        steps: ['Open the SSS Report Module'],
        expected: [
          'A dropdown is shown on the same row as the date range filter, right next to it',
        ],
      });
      const report = new SssReportPage(page);
      await report.open();
      const control = await report.typeControl();
      await expect(control, 'dropdown visible').toBeVisible();
      const box = await control.boundingBox();
      const range = await report.dateRangeInput.boundingBox();
      expect(box && range, 'both filters have a position').toBeTruthy();
      const sameRow = Math.abs(box!.y + box!.height / 2 - (range!.y + range!.height / 2)) < 40;
      const gap = Math.min(
        Math.abs(box!.x - (range!.x + range!.width)),
        Math.abs(range!.x - (box!.x + box!.width))
      );
      console.log(
        `[AC1] dropdown ${JSON.stringify(box)} date range ${JSON.stringify(range)} gap ${gap}`
      );
      await potShot(page, testInfo, base, 'beside', {
        mark: control,
        note: 'Local / Foreign dropdown',
      });
      expect(sameRow, 'dropdown on the same row as the date range').toBe(true);
      expect(gap, 'dropdown right next to the date range (px between them)').toBeLessThan(200);
    }
  );

  test(
    'AC2: Dropdown lists All (Combined), Local and Foreign when it is opened',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Dropdown lists All (Combined), Local and Foreign when it is opened',
        ac: '2',
        testData: 'Options: All (Combined), Local, Foreign',
        steps: ['Open the SSS Report Module', 'Open the dropdown'],
        expected: [
          'The options are All (Combined), Local and Foreign, in that order, and nothing else',
        ],
      });
      const report = new SssReportPage(page);
      await report.open();
      const control = await report.typeControl();
      await control.click();
      await potShot(page, testInfo, base, 'options', { note: 'Dropdown options' });
      await page.keyboard.press('Escape');
      expect(await report.getTypeOptions(), 'options').toEqual([...REPORT_TYPES]);
    }
  );

  test(
    'AC3: All (Combined) is selected and both local and foreign transactions are shown when the Report Module is first loaded',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'All (Combined) is selected and both local and foreign transactions are shown when the Report Module is first loaded',
        ac: '3',
        testData: `Report Module opened with no filter changed; ${RANGE} holds local and foreign transactions`,
        steps: ['Open the SSS Report Module', `Apply the date range ${RANGE} only`],
        expected: [
          'All (Combined) is selected',
          'The table lists both local and foreign transactions',
        ],
      });
      const report = new SssReportPage(page);
      await report.open();
      expect(await report.getSelectedType(), 'default type').toBe('All (Combined)');
      await report.applyDateRange(FILTER_FROM, FILTER_TO);
      expect(await report.getSelectedType(), 'type after the date range').toBe('All (Combined)');
      const rows = await report.allRows();
      const local = rows.filter(isLocalRow).length;
      console.log(`[AC3] ${rows.length} rows: ${local} local, ${rows.length - local} foreign`);
      await potShot(page, testInfo, base, 'default', {
        mark: report.table,
        note: `All (Combined): ${local} local, ${rows.length - local} foreign`,
      });
      expect(local, `local rows in ${RANGE}`).toBeGreaterThan(0);
      expect(rows.length - local, `foreign rows in ${RANGE}`).toBeGreaterThan(0);
    }
  );

  // --- Tagging -----------------------------------------------------------------

  test(
    'AC4: Transaction is tagged Local when its Country of Origin is the Philippines and its Currency is PHP',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Transaction is tagged Local when its Country of Origin is the Philippines and its Currency is PHP',
        ac: '4',
        testData: `Transactions in ${RANGE} with Country of Origin = Philippines and Currency = PHP`,
        steps: [`Apply ${RANGE} with All (Combined)`, 'Select Local'],
        expected: [
          'Every Philippines + PHP transaction is listed under Local',
          'Every row under Local is Philippines + PHP',
        ],
      });
      const report = await openOnRange(page);
      const all = await rowsFor(report, 'All (Combined)');
      const local = await rowsFor(report, 'Local');
      await potShot(page, testInfo, base, 'local', {
        mark: report.table,
        note: `Local: ${local.length} rows`,
      });
      const expected = all.filter(isLocalRow);
      expect(expected.length, `Philippines + PHP transactions in ${RANGE}`).toBeGreaterThan(0);
      expect(
        local.filter((r) => !isLocalRow(r)).map(label),
        'rows under Local that are not Philippines + PHP'
      ).toEqual([]);
      const shown = new Set(local.map(keyOf));
      expect(
        expected.filter((r) => !shown.has(keyOf(r))).map(label),
        'Philippines + PHP rows missing from Local'
      ).toEqual([]);
    }
  );

  test(
    'AC5: Transaction is tagged Foreign when its Country of Origin is the Philippines and its Currency is USD',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Transaction is tagged Foreign when its Country of Origin is the Philippines and its Currency is USD',
        ac: '5',
        testData: `A transaction in ${RANGE} with Country of Origin = Philippines and Currency = USD`,
        steps: [`Apply ${RANGE}`, 'Select Foreign', 'Select Local'],
        expected: [
          'The Philippines + USD transaction is listed under Foreign',
          'It is not listed under Local',
        ],
      });
      const report = await openOnRange(page);
      const all = await rowsFor(report, 'All (Combined)');
      const phUsd = all.filter((r) => isPh(r) && r['Currency'] === 'USD');
      test.skip(
        !phUsd.length,
        `No Philippines + USD transaction in ${RANGE}: pick a range that has one`
      );
      const foreign = new Set((await rowsFor(report, 'Foreign')).map(keyOf));
      await potShot(page, testInfo, base, 'foreign', { mark: report.table, note: 'Foreign' });
      const local = new Set((await rowsFor(report, 'Local')).map(keyOf));
      expect(
        phUsd.filter((r) => !foreign.has(keyOf(r))).map(label),
        'PH + USD rows missing from Foreign'
      ).toEqual([]);
      expect(
        phUsd.filter((r) => local.has(keyOf(r))).map(label),
        'PH + USD rows listed under Local'
      ).toEqual([]);
    }
  );

  test(
    'AC5: Transaction is tagged Foreign when its Country of Origin is not the Philippines',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Transaction is tagged Foreign when its Country of Origin is not the Philippines',
        ac: '5',
        testData: `Transactions in ${RANGE} with a Country of Origin other than the Philippines`,
        steps: [`Apply ${RANGE}`, 'Select Foreign', 'Select Local'],
        expected: [
          'Every non-Philippines transaction is listed under Foreign',
          'None is listed under Local',
        ],
      });
      const report = await openOnRange(page);
      const all = await rowsFor(report, 'All (Combined)');
      const abroad = all.filter((r) => !isPh(r));
      expect(
        abroad.length,
        `transactions from outside the Philippines in ${RANGE}`
      ).toBeGreaterThan(0);
      const foreign = new Set((await rowsFor(report, 'Foreign')).map(keyOf));
      await potShot(page, testInfo, base, 'foreign', { mark: report.table, note: 'Foreign' });
      const local = new Set((await rowsFor(report, 'Local')).map(keyOf));
      expect(
        abroad.filter((r) => !foreign.has(keyOf(r))).map(label),
        'non-PH rows missing from Foreign'
      ).toEqual([]);
      expect(
        abroad.filter((r) => local.has(keyOf(r))).map(label),
        'non-PH rows listed under Local'
      ).toEqual([]);
    }
  );

  // --- Filtering ---------------------------------------------------------------

  for (const type of ['Local', 'Foreign'] as const) {
    test(
      `AC6: Only ${type} transactions are shown when ${type} is selected`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        const base = await attachCase(page, testInfo, {
          title: `Only ${type} transactions are shown when ${type} is selected`,
          ac: '6',
          testData: `${RANGE} holds local and foreign transactions; ${type} selected`,
          steps: [`Apply ${RANGE} with All (Combined)`, `Select ${type}`],
          expected: [
            `Only ${type} transactions are listed`,
            `Every ${type} transaction of All (Combined) is listed`,
          ],
        });
        const report = await openOnRange(page);
        const all = await rowsFor(report, 'All (Combined)');
        const rows = await rowsFor(report, type);
        await potShot(page, testInfo, base, 'filtered', {
          mark: report.table,
          note: `${type}: ${rows.length} rows`,
        });
        const wanted = (r: ReportRow): boolean =>
          type === 'Local' ? isLocalRow(r) : !isLocalRow(r);
        expect(rows.filter((r) => !wanted(r)).map(label), `rows that are not ${type}`).toEqual([]);
        expect(rows.map(keyOf).sort(), `${type} rows = the ${type} rows of All (Combined)`).toEqual(
          all.filter(wanted).map(keyOf).sort()
        );
      }
    );
  }

  test(
    'AC7: Results match both the selected date range and the selected type when a type and a date range are applied together',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Results match both the selected date range and the selected type when a type and a date range are applied together',
        ac: '7',
        testData: `Each single day of ${RANGE}, with Local and with Foreign; transactions inside and outside each day`,
        steps: [
          'For each day of the range: apply that day as the date range',
          'Select Local, then Foreign',
        ],
        expected: [
          'Every row is collected on that day and is of the selected type',
          'The one-day results add up to the full range for that type',
        ],
      });
      const report = await openOnRange(page);
      const full: Record<string, Set<string>> = {};
      for (const type of ['Local', 'Foreign'] as const)
        full[type] = new Set((await rowsFor(report, type)).map(keyOf));
      const seen: Record<string, number> = { Local: 0, Foreign: 0 };
      for (let day = FILTER_FROM; day <= FILTER_TO; day = nextDay(day)) {
        await report.applyDateRange(day, day);
        for (const type of ['Local', 'Foreign'] as const) {
          await test.step(`${day}, ${type}`, async () => {
            const rows = await rowsFor(report, type);
            seen[type] += rows.length;
            const wanted = (r: ReportRow): boolean =>
              type === 'Local' ? isLocalRow(r) : !isLocalRow(r);
            expect(rows.filter((r) => !wanted(r)).map(label), `${day}: rows not ${type}`).toEqual(
              []
            );
            expect(
              rows.filter((r) => toDayKey(r['Date Collected']) !== day).map(label),
              `${day}: rows collected on another day`
            ).toEqual([]);
            expect(
              rows.filter((r) => !full[type].has(keyOf(r))).map(label),
              `${day}: rows not in the full range`
            ).toEqual([]);
          });
        }
      }
      await potShot(page, testInfo, base, 'last-day', {
        mark: report.table,
        note: `${FILTER_TO}, Foreign`,
      });
      for (const type of ['Local', 'Foreign'] as const)
        expect(seen[type], `one-day ${type} results add up to the full range`).toBe(
          full[type].size
        );
    }
  );

  // --- Totals and export -------------------------------------------------------

  test(
    'AC8: Totals reflect the active filter when Local or Foreign is selected',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Totals reflect the active filter when Local or Foreign is selected',
        ac: '8',
        testData: `${RANGE}; Local selected, then Foreign; totals compared with the listed transactions`,
        steps: [
          `Apply ${RANGE}`,
          'Select Local and read the totals',
          'Select Foreign and read the totals',
        ],
        expected: ['Each time, the total equals the sum of Total Payment of the listed rows'],
      });
      const report = await openOnRange(page);
      for (const type of ['Local', 'Foreign'] as const) {
        await test.step(`${type}: total matches the listed rows`, async () => {
          const rows = await rowsFor(report, type);
          const shown = await report.getTotal();
          expect(shown, 'the report shows a total (locator in sssReportPage.ts)').not.toBeNull();
          const sum = rows.reduce((t, r) => t + amountOf(r['Total Payment']), 0);
          console.log(`[AC8] ${type}: total shown ${shown}, sum of rows ${sum.toFixed(2)}`);
          await potShot(page, testInfo, base, `total-${type}`, {
            mark: report.totals,
            note: `${type}: total ${shown}`,
          });
          expect(shown!, `${type} total`).toBeCloseTo(sum, 2);
        });
      }
    }
  );

  test(
    'AC8: Export reflects the active filter when Local or Foreign is selected',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Export reflects the active filter when Local or Foreign is selected',
        ac: '8',
        testData: `${RANGE}; Local selected, then Foreign; exported file compared with the listed transactions`,
        steps: [`Apply ${RANGE}`, 'Select Local and export', 'Select Foreign and export'],
        expected: ['Each export holds exactly the rows listed for that type'],
      });
      const report = await openOnRange(page);
      test.skip(!(await report.hasExport()), 'The Report Module has no export');
      for (const type of ['Local', 'Foreign'] as const) {
        await test.step(`${type}: export matches the table`, async () => {
          const rows = await rowsFor(report, type);
          const dir = testInfo.outputPath(`export-${type}`);
          fs.mkdirSync(dir, { recursive: true });
          const file = await report.export(dir);
          await testInfo.attach(`export-${type}`, { path: file });
          const sheet = readExportFile(file);
          const headerAt = sheet.findIndex((r) => r.includes('Date Collected'));
          expect(headerAt, 'export has a header row').toBeGreaterThanOrEqual(0);
          const header = sheet[headerAt];
          const exported: ReportRow[] = sheet
            .slice(headerAt + 1)
            .filter((r) => r.some((c) => c.trim() !== ''))
            .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
          console.log(`[AC8] ${type}: export ${exported.length} rows, table ${rows.length}`);
          await potShot(page, testInfo, base, `export-${type}`, {
            mark: report.table,
            note: `${type}: exported ${exported.length} rows`,
          });
          expect(exported.map(keyOf).sort(), `${type} export rows = table rows`).toEqual(
            rows.map(keyOf).sort()
          );
        });
      }
    }
  );
});
