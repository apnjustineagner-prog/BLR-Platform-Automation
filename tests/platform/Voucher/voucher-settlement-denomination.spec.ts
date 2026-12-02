// tests/platform/Voucher/voucher-settlement-denomination.spec.ts
//
// ==============================================================================
// VOUCHER — VOUCHER SETTLEMENT — ADD VOUCHER DENOMINATION (BLR-1039)
// ==============================================================================
//
// BLR-1039: "[Platform] Voucher Settlement: Add Voucher Denomination and
// Transaction Amount". Two new columns on Voucher > Voucher Settlement
// (ticket as revised 2026-11-27):
//   Voucher Denomination  amount of one voucher (PHP), from the amount saved
//                         on each redeemed voucher, NOT the value currently in
//                         Voucher Maintenance
//   Transaction Amount    Voucher Denomination x Voucher Count x Redeem Count
//                         (PHP)
// Default columns, left to right:
//   Date, Merchant, Voucher Denomination, Voucher Count, Redeem Count,
//   Transaction Amount
// Different amounts for one merchant on one date are separate rows.
//
// Tests (one per AC group):
//   1. Column Display    default columns and order; Columns menu lists them
//   2. Data Accuracy     every row: Transaction Amount = Denomination x
//                        Voucher Count x Redeem Count; Denomination > 0; one
//                        row per Date + Merchant + Voucher Count + Denomination
//   3. Export            CSV and Excel: all six columns, same rows and values
//                        as the table, amounts multiply out
//   4. Filter            per filter case: the filtered rows are exactly the
//                        matching rows of the unfiltered list, and the new
//                        columns are still right
//
// Maintenance: read only, for reference. Since the saved voucher amount wins,
// a row that differs from the current Maintenance value is logged and noted,
// not failed. The strict "denomination = amount of the vouchers just
// redeemed" check is in voucher-settlement-redeem.e2e.spec.ts.
//
// Export note: Export is built in the browser from the rows on the page, so
// the tests set the page length to 1,000 first (110 rows on 2026-11-25).
//
// Status 2026-11-27: feature not deployed on test yet. Until it is, tests 1-4
// fail on the missing columns (the page still shows Date, Merchant, Voucher
// Count, Redeem Count).
//
// Run (admin):
//   npx playwright test tests/platform/Voucher/voucher-settlement-denomination.spec.ts --project=chromium-admin --workers=1 --retries=0
//
// ==============================================================================
import { test, type Page, type TestInfo } from '@playwright/test';
import {
  SETTLEMENT_EXPORT_EXT,
  SETTLEMENT_SEARCH_API,
  VoucherSettlementPage,
  type SettlementExportFormat,
} from '../../../pages/PLATFORM(SUPERADMIN)/voucherSettlementPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { clearHighlights, highlightElements, highlightTableCells, highlightTableColumns } from '../../../utils/highlight';
import {
  SETTLEMENT_PAGE_LENGTH,
  settlementDefaultColumns,
  settlementFilterCases,
  settlementHiddenColumns,
  settlementLegacyColumns,
  type SettlementFilterCase,
} from '../../../utils/voucherSettlementData';
import {
  attachTestCaseCard,
  denominationProblems,
  duplicateGroupProblems,
  expect,
  knownDenominations,
  maintenanceMismatchNotes,
  type KnownDenominations,
  merchantKey,
  missingFrom,
  openEvidencePage,
  readSettlementExport,
  rowSignatures,
  toCentavos,
  type SettlementRow,
} from './voucherSettlementHelpers';

const TICKET = 'BLR-1039';
const FORMATS: SettlementExportFormat[] = ['CSV', 'Excel'];
// Problems listed in a failure message (the full list goes to the log).
const SHOW = 10;
const TABLE = '#voucherSettlementTable';
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#7c3aed'];

// Centavos -> "60,000.00", the way the table shows amounts.
const peso = (c: number): string =>
  (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Excel keeps amounts as numbers (2700) with a #,##0.00 format, so Excel
// shows "2,700.00". Format them that way on evidence pages.
// Number -> "2,700.00"; anything else (e.g. "-") unchanged.
const shownAmount = (v: string | undefined): string => {
  const c = toCentavos(v ?? '');
  return Number.isNaN(c) ? (v ?? '') : peso(c);
};
const asShown = (format: SettlementExportFormat, rows: SettlementRow[]): SettlementRow[] =>
  format !== 'Excel'
    ? rows
    : rows.map((r) => ({
        ...r,
        'Voucher Denomination': shownAmount(r['Voucher Denomination']),
        'Transaction Amount': shownAmount(r['Transaction Amount']),
      }));
const num = (v: string | undefined): number => Number((v ?? '').replace(/,/g, '').trim());
const sameRow = (a: SettlementRow, b: SettlementRow): boolean =>
  rowSignatures([a], settlementDefaultColumns)[0] === rowSignatures([b], settlementDefaultColumns)[0];

test.use({
  timezoneId: 'Asia/Manila',
  acceptDownloads: true,
  viewport: { width: 1920, height: 1080 },
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
});

// Opens Settlement, stops early with a clear message if the new columns are
// not there, and puts every row on one page.
async function openSettlement(settlement: VoucherSettlementPage): Promise<number> {
  await settlement.goToVoucherSettlement();
  const titles = (await settlement.columns()).map((c) => c.title);
  const missing = settlementDefaultColumns.filter((c) => !titles.includes(c));
  expect(
    missing,
    `Voucher Settlement columns are ${JSON.stringify(titles)}; missing ${JSON.stringify(missing)}` +
      (JSON.stringify(titles) === JSON.stringify(settlementLegacyColumns)
        ? ' (still the old columns: feature not deployed?)'
        : '')
  ).toEqual([]);
  await settlement.setPageLength(SETTLEMENT_PAGE_LENGTH);
  return settlement.getEntryCount();
}

function expectNoProblems(problems: string[], what: string): void {
  if (problems.length) console.log(`[${TICKET}] ${what}:\n  ${problems.join('\n  ')}`);
  expect
    .soft(problems.slice(0, SHOW), `${what}: ${problems.length} problem(s)`)
    .toEqual([]);
}

// Checks every rule on the rows; Maintenance mismatches are noted only.
function checkRows(testInfo: TestInfo, rows: SettlementRow[], known: KnownDenominations, where: string): void {
  expectNoProblems(denominationProblems(rows, where), `${where}: amounts`);
  expectNoProblems(duplicateGroupProblems(rows, where), `${where}: one row per amount`);
  const notes = maintenanceMismatchNotes(rows, known, where);
  if (notes.length) {
    console.log(`[${TICKET}] ${where}: ${notes.length} row(s) differ from current Maintenance (allowed, check by hand):\n  ${notes.join('\n  ')}`);
    testInfo.annotations.push({
      type: 'note',
      description: `${where}: ${notes.length} row(s) differ from current Maintenance (allowed: saved voucher amount wins)`,
    });
  }
}

async function card(
  testInfo: TestInfo,
  page: Page,
  baseName: string,
  title: string,
  steps: string[],
  expected: string[]
): Promise<void> {
  const account = accountForProject(testInfo.project.name);
  await attachTestCaseCard(
    testInfo,
    page,
    {
      title: `BLR-1039 — ${title} (${account.label})`,
      preconditions: [
        `Logged in as ${account.label}`,
        'Voucher Settlement has redeemed vouchers to show',
      ],
      steps,
      expected,
    },
    baseName
  );
}

test.describe('Voucher — Voucher Settlement — Add Voucher Denomination (BLR-1039)', () => {
  test(
    'Column Display: default columns and order',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-columns-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement shows Voucher Denomination and Transaction Amount by default',
        [
          'Open Voucher > Voucher Settlement',
          'Read the table columns',
          'Open Columns',
        ],
        [
          `Columns, left to right: ${settlementDefaultColumns.join(', ')}`,
          'Columns lists every column, including Voucher Denomination and Transaction Amount',
        ]
      );

      await test.step('Open Voucher Settlement', async () => {
        await settlement.goToVoucherSettlement();
        await attachScreenshot(testInfo, { page, baseName, label: 'default-columns', fullPage: false });
      });
      await test.step('Default columns, in order', async () => {
        expect(await settlement.visibleColumns()).toEqual(settlementDefaultColumns);
      });
      // One highlighted screenshot per AC, for the test case sheet.
      await test.step('AC 1.1: Voucher Denomination shown by default (highlighted)', async () => {
        await highlightTableColumns(page, TABLE, [
          { column: 'Voucher Denomination', label: 'AC 1.1: Voucher Denomination shown by default' },
        ]);
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-1-1-voucher-denomination', fullPage: false });
        await clearHighlights(page);
      });
      await test.step('AC 1.2: Transaction Amount shown by default (highlighted)', async () => {
        await highlightTableColumns(page, TABLE, [
          { column: 'Transaction Amount', label: 'AC 1.2: Transaction Amount shown by default' },
        ]);
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-1-2-transaction-amount', fullPage: false });
        await clearHighlights(page);
      });
      await test.step('AC 1.3: column order (highlighted)', async () => {
        await highlightTableColumns(
          page,
          TABLE,
          settlementDefaultColumns.map((column, i) => ({ column, label: `${i + 1}. ${column}`, color: '#2563eb' }))
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-1-3-column-order', fullPage: false });
        await clearHighlights(page);
      });
      if (settlementHiddenColumns.length) {
        await test.step('Hidden columns are hidden by default', async () => {
          const columns = await settlement.columns();
          for (const hidden of settlementHiddenColumns) {
            const col = columns.find((c) => c.title === hidden);
            expect.soft(col, `"${hidden}" should still be a column`).toBeDefined();
            expect.soft(col?.visible, `"${hidden}" should be hidden by default`).toBe(false);
          }
        });
      }
      await test.step('Columns menu offers every column', async () => {
        const items = await settlement.columnsMenuItems();
        for (const c of [...settlementDefaultColumns, ...settlementHiddenColumns]) {
          expect.soft(items, `Columns menu should list "${c}"`).toContain(c);
        }
      });
    }
  );

  test(
    'Function: Denomination is one voucher, Transaction Amount is the total, per merchant',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-function-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement: Voucher Denomination and Transaction Amount meaning, per merchant',
        [
          'Open Voucher > Voucher Settlement and read every row',
          'Pick the row with the most vouchers (largest Voucher Count); filter Date Range to its date',
          'Pick a date with redemptions from two or more merchants; filter Date Range to that date',
          'For each merchant on that date, also filter Merchant + Date Range',
        ],
        [
          'AC 2.1: Voucher Denomination is the amount of one voucher (PHP), not the row total',
          'AC 2.2: Transaction Amount = Voucher Denomination x Voucher Count x Redeem Count (PHP)',
          'AC 2.3: each merchant has its own row with its own Voucher Denomination and Transaction Amount, the same as when filtered to that merchant',
        ]
      );

      let all: SettlementRow[] = [];
      await test.step('Read every row', async () => {
        await openSettlement(settlement);
        all = await settlement.rows();
        expect(all.length, 'Settlement should have rows').toBeGreaterThan(0);
      });

      // Example for 2.1 / 2.2: the row with the most vouchers.
      const example = [...all].sort((a, b) => num(b['Voucher Count']) - num(a['Voucher Count']))[0];
      // Example for 2.3: the most recent date with 2+ merchants, preferring
      // one where the merchants' denominations differ.
      const byDate = new Map<string, SettlementRow[]>();
      for (const r of all) byDate.set(r['Date'], [...(byDate.get(r['Date']) ?? []), r]);
      const multi = [...byDate].filter(([, rs]) => new Set(rs.map((r) => merchantKey(r['Merchant']))).size > 1);
      const mixed = multi.filter(([, rs]) => new Set(rs.map((r) => toCentavos(r['Voucher Denomination']))).size > 1);
      const [mDate] = (mixed[0] ?? multi[0]) ?? [];
      console.log(
        `[${TICKET}] examples: 2.1/2.2 = ${example['Date']} | ${example['Merchant']} | VC ${example['Voucher Count']}; 2.3 = ${mDate} (${multi.length} multi-merchant dates, ${mixed.length} with different denominations)`
      );

      await test.step(`AC 2.1 + 2.2: ${example['Date']}, ${merchantKey(example['Merchant'])}, Voucher Count ${example['Voucher Count']}`, async () => {
        await settlement.selectDateRange(example['Date'], example['Date']);
        await settlement.clickApplyFilter();
        const rows = await settlement.rows();
        const i = rows.findIndex((r) => sameRow(r, example));
        expect(i, 'example row is on the filtered page').toBeGreaterThanOrEqual(0);
        const r = rows[i];
        const denom = toCentavos(r['Voucher Denomination']);
        const vc = num(r['Voucher Count']);
        const rc = num(r['Redeem Count']);
        const amount = toCentavos(r['Transaction Amount']);
        console.log(`[${TICKET}] AC 2.1/2.2 row: ${JSON.stringify(r)}`);

        // 2.1: one voucher's amount, in PHP (a plain peso amount with 2 decimals).
        expect.soft(r['Voucher Denomination'], 'Voucher Denomination is a peso amount (e.g. 60.00)').toMatch(/^(PHP\s?|₱)?\d{1,3}(,\d{3})*\.\d{2}$/);
        expect.soft(denom, 'Voucher Denomination > 0').toBeGreaterThan(0);
        expect.soft(denom, 'Voucher Denomination = Transaction Amount / (Voucher Count x Redeem Count): one voucher').toBe(amount / (vc * rc));
        if (vc > 1) expect.soft(denom, 'Voucher Denomination is not the row total').toBeLessThan(amount);
        await highlightTableCells(page, TABLE, [
          {
            row: i,
            columns: ['Voucher Denomination'],
            label: `AC 2.1: Voucher Denomination ${r['Voucher Denomination']} = amount of ONE voucher in PHP (this row has ${vc} vouchers x ${rc} redeem)`,
          },
        ]);
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-2-1-denomination-one-voucher', fullPage: false });
        await clearHighlights(page);

        // 2.2: total value of the redeemed vouchers.
        expect.soft(r['Transaction Amount'], 'Transaction Amount is a peso amount').toMatch(/^(PHP\s?|₱)?\d{1,3}(,\d{3})*\.\d{2}$/);
        expect.soft(amount, 'Transaction Amount = Denomination x Voucher Count x Redeem Count').toBe(denom * vc * rc);
        await highlightTableCells(page, TABLE, [
          {
            row: i,
            columns: ['Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
            label: `AC 2.2: ${r['Voucher Denomination']} x ${vc} vouchers x ${rc} redeem = ${peso(denom * vc * rc)} -> Transaction Amount ${r['Transaction Amount']} (PHP)`,
          },
        ]);
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-2-2-transaction-amount-total', fullPage: false });
        await clearHighlights(page);
      });

      await test.step(`AC 2.3: two or more merchants on ${mDate}`, async () => {
        expect(mDate, 'a date with redemptions from two or more merchants').toBeDefined();
        await settlement.selectDateRange(mDate, mDate);
        await settlement.clickApplyFilter();
        const rows = await settlement.rows();
        const merchants = [...new Set(rows.map((r) => merchantKey(r['Merchant'])))];
        console.log(`[${TICKET}] AC 2.3 ${mDate}: ${rows.length} rows, merchants ${JSON.stringify(merchants)}`);
        expect(merchants.length, `merchants on ${mDate}`).toBeGreaterThan(1);
        expect.soft(rows.length, 'same rows as the unfiltered list for that date').toBe(byDate.get(mDate)!.length);
        expectNoProblems(denominationProblems(rows, `AC 2.3 ${mDate}`), 'AC 2.3 amounts');

        await highlightTableCells(
          page,
          TABLE,
          rows.map((r, i) => {
            const color = COLORS[merchants.indexOf(merchantKey(r['Merchant'])) % COLORS.length];
            return {
              row: i,
              columns: ['Merchant', 'Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
              label: `AC 2.3: ${merchantKey(r['Merchant'])}: Denomination ${r['Voucher Denomination']}, Transaction Amount ${r['Transaction Amount']}`,
              color,
            };
          })
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-2-3-per-merchant', fullPage: false });
        await clearHighlights(page);

        // Each merchant's values are the ones it shows when filtered to it alone.
        for (const m of merchants) {
          await settlement.selectMerchant(m);
          await settlement.clickApplyFilter();
          const own = await settlement.rows();
          const want = rowSignatures(rows.filter((r) => merchantKey(r['Merchant']) === m), settlementDefaultColumns);
          const got = rowSignatures(own, settlementDefaultColumns);
          expect.soft(got.sort(), `${m} on ${mDate}: same rows when filtered to the merchant`).toEqual(want.sort());
        }
      });
    }
  );

  test(
    'Data Accuracy: Transaction Amount = Denomination x Voucher Count x Redeem Count, one row per amount',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-accuracy-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement: Voucher Denomination and Transaction Amount are correct on every row',
        [
          'Open Voucher > Voucher Maintenance and note each merchant\'s current Voucher Denomination (reference only)',
          'Open Voucher > Voucher Settlement',
          `Show ${SETTLEMENT_PAGE_LENGTH} rows`,
          'Read every row',
        ],
        [
          'Voucher Denomination is an amount above 0 (the amount saved on the redeemed vouchers)',
          'Transaction Amount = Voucher Denomination x Voucher Count x Redeem Count',
          'No two rows share Date + Merchant + Voucher Count + Voucher Denomination',
          'Rows that differ from current Maintenance are noted, not failed',
        ]
      );

      const denominations = await test.step('Read Voucher Maintenance', () =>
        knownDenominations(page)
      );
      let rows: SettlementRow[] = [];
      await test.step('Open Voucher Settlement with every row on one page', async () => {
        const entries = await openSettlement(settlement);
        rows = await settlement.rows();
        console.log(`[${TICKET}] Settlement: ${rows.length} rows of ${entries} entries`);
        expect(rows.length, 'every entry should be on the page').toBe(entries);
        expect(rows.length, 'Settlement should have rows to check').toBeGreaterThan(0);
        await attachScreenshot(testInfo, { page, baseName, label: 'settlement-rows', fullPage: false });
      });
      await test.step('Every row multiplies out; one row per amount', async () => {
        checkRows(testInfo, rows, denominations, 'Table');
      });

      // AC 3.2 evidence: rows where both counts are above 1, so the whole
      // formula shows. Use the date with the most such rows.
      const full = (r: SettlementRow) => num(r['Voucher Count']) > 1 && num(r['Redeem Count']) > 1;
      const counts = new Map<string, number>();
      for (const r of rows.filter(full)) counts.set(r['Date'], (counts.get(r['Date']) ?? 0) + 1);
      const [fDate] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
      await test.step(`AC 3.2: formula on ${fDate ?? 'the first page'} (highlighted)`, async () => {
        if (fDate) {
          await settlement.selectDateRange(fDate, fDate);
          await settlement.clickApplyFilter();
        }
        const shown = await settlement.rows();
        const picks = shown
          .map((r, i) => ({ r, i }))
          .filter(({ r }) => !fDate || full(r))
          .slice(0, 4);
        expectNoProblems(denominationProblems(shown, 'AC 3.2'), 'AC 3.2 amounts');
        await highlightTableCells(
          page,
          TABLE,
          picks.map(({ r, i }, k) => {
            const d = toCentavos(r['Voucher Denomination']);
            const vc = num(r['Voucher Count']);
            const rc = num(r['Redeem Count']);
            return {
              row: i,
              columns: ['Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
              label: `AC 3.2: ${r['Voucher Denomination']} x ${vc} x ${rc} = ${peso(d * vc * rc)}  ->  Transaction Amount ${r['Transaction Amount']} ${toCentavos(r['Transaction Amount']) === d * vc * rc ? '✓' : '✗'}`,
              color: COLORS[k % COLORS.length],
            };
          })
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-3-2-formula', fullPage: false });
        await clearHighlights(page);
      });
    }
  );

  test(
    'Data Accuracy: table values match the transaction record for the merchant',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-record-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement: Voucher Denomination and Transaction Amount match the transaction record',
        [
          'Open Voucher > Voucher Settlement and show every row',
          'Capture the settlement records the page loads (voucher/page/settlement)',
          'Compare every table row with its record',
          'Filter to a date with two or more merchants and compare again',
        ],
        [
          'Merchant, Date, Voucher Count, Redeem Count = the record',
          'Voucher Denomination = the record\'s voucherAmount (the amount saved on the vouchers)',
          'Transaction Amount = voucherAmount x voucherCount x redeemCount from the record',
        ]
      );

      type ApiRow = { timestamp: string; accountCredentialName: string; voucherAmount: number | string; voucherCount: string; redeemCount: string };
      // One problem per table row that differs from its record (same order:
      // the table draws the records as the server returns them).
      const compare = (table: SettlementRow[], api: ApiRow[], where: string): string[] => {
        const out: string[] = [];
        if (table.length !== api.length) out.push(`${where}: ${table.length} table rows vs ${api.length} records`);
        table.forEach((r, i) => {
          const a = api[i];
          if (!a) return;
          const amt = Math.round(Number(a.voucherAmount) * 100);
          const want: Record<string, string> = {
            Date: a.timestamp.slice(0, 10),
            Merchant: merchantKey(a.accountCredentialName),
            'Voucher Denomination': String(amt),
            'Voucher Count': String(num(a.voucherCount)),
            'Redeem Count': String(num(a.redeemCount)),
            'Transaction Amount': String(amt * num(a.voucherCount) * num(a.redeemCount)),
          };
          const got: Record<string, string> = {
            Date: r['Date'],
            Merchant: merchantKey(r['Merchant']),
            'Voucher Denomination': String(toCentavos(r['Voucher Denomination'])),
            'Voucher Count': String(num(r['Voucher Count'])),
            'Redeem Count': String(num(r['Redeem Count'])),
            'Transaction Amount': String(toCentavos(r['Transaction Amount'])),
          };
          const diff = Object.keys(want).filter((k) => want[k] !== got[k]);
          if (diff.length) {
            out.push(`${where} row ${i + 1} (${r['Date']} | ${r['Merchant']}): ${diff.map((k) => `${k} table "${r[k]}" vs record ${want[k]}`).join('; ')}`);
          }
        });
        return out;
      };

      let all: SettlementRow[] = [];
      await test.step('Every row vs its record', async () => {
        await settlement.goToVoucherSettlement();
        const resp = page.waitForResponse((r) => r.url().includes(SETTLEMENT_SEARCH_API) && /[?&]length=1000\b/.test(r.url()), { timeout: 180_000 });
        await settlement.setPageLength(SETTLEMENT_PAGE_LENGTH);
        const api = ((await (await resp).json()).content ?? []) as ApiRow[];
        all = await settlement.rows();
        console.log(`[${TICKET}] records: ${api.length}, table rows: ${all.length}`);
        await testInfo.attach('settlement-records-all.json', { body: JSON.stringify(api, null, 2), contentType: 'application/json' });
        expect(all.length, 'Settlement should have rows').toBeGreaterThan(0);
        expectNoProblems(compare(all, api, 'All rows'), 'All rows vs records');
      });

      // Evidence: a date with two or more merchants, preferring different
      // denominations (same choice as the Function test).
      const byDate = new Map<string, SettlementRow[]>();
      for (const r of all) byDate.set(r['Date'], [...(byDate.get(r['Date']) ?? []), r]);
      const multi = [...byDate].filter(([, rs]) => new Set(rs.map((r) => merchantKey(r['Merchant']))).size > 1);
      const mixed = multi.filter(([, rs]) => new Set(rs.map((r) => toCentavos(r['Voucher Denomination']))).size > 1);
      const [mDate] = (mixed[0] ?? multi[0]) ?? [];

      await test.step(`AC 3.3: ${mDate} rows vs records (highlighted)`, async () => {
        expect(mDate, 'a date with redemptions from two or more merchants').toBeDefined();
        await settlement.selectDateRange(mDate, mDate);
        const { searchResponse } = await settlement.clickApplyFilter();
        const api = ((await searchResponse.json()).content ?? []) as ApiRow[];
        const rows = await settlement.rows();
        await testInfo.attach(`settlement-records-${mDate}.json`, { body: JSON.stringify(api, null, 2), contentType: 'application/json' });
        const problems = compare(rows, api, mDate);
        expectNoProblems(problems, `${mDate} vs records`);
        const merchants = [...new Set(rows.map((r) => merchantKey(r['Merchant'])))];
        await highlightTableCells(
          page,
          TABLE,
          rows.map((r, i) => {
            const a = api[i];
            const amt = Number(a.voucherAmount);
            const total = Math.round(amt * 100) * num(a.voucherCount) * num(a.redeemCount);
            const ok = !problems.some((p) => p.startsWith(`${mDate} row ${i + 1} `));
            return {
              row: i,
              columns: ['Merchant', 'Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
              label: `AC 3.3: ${merchantKey(a.accountCredentialName)} record: voucherAmount ${amt}, voucherCount ${a.voucherCount}, redeemCount ${a.redeemCount} (= ${peso(total)})  ->  table ${r['Voucher Denomination']} | ${r['Voucher Count']} | ${r['Redeem Count']} | ${r['Transaction Amount']} ${ok ? '✓' : '✗'}`,
              color: COLORS[merchants.indexOf(merchantKey(r['Merchant'])) % COLORS.length],
            };
          })
        );
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-3-3-matches-record', fullPage: false });
        await clearHighlights(page);
      });
    }
  );

  test(
    'Data Accuracy: denominations other than 60.00 compute correctly',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-non60-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement: rows with a denomination other than 60.00 are accurate',
        [
          'Open Voucher > Voucher Settlement and read every row',
          'Pick every row whose Voucher Denomination is not 60.00',
          'For each, filter Date Range + Merchant to that row and capture its record (voucher/page/settlement)',
        ],
        [
          'There is at least one row with a denomination other than 60.00',
          'Voucher Denomination = the record\'s voucherAmount (not hard-coded 60)',
          'Transaction Amount = Voucher Denomination x Voucher Count x Redeem Count',
        ]
      );

      let all: SettlementRow[] = [];
      await test.step('Read every row', async () => {
        await openSettlement(settlement);
        all = await settlement.rows();
      });
      const other = all.filter((r) => toCentavos(r['Voucher Denomination']) !== 6000);
      console.log(`[${TICKET}] rows not 60.00: ${other.length} -> ${other.map((r) => `${r['Date']} ${merchantKey(r['Merchant'])} ${r['Voucher Denomination']}`).join('; ')}`);
      expect(other.length, 'rows with a denomination other than 60.00').toBeGreaterThan(0);
      expectNoProblems(denominationProblems(other, 'Not 60.00'), 'Not 60.00 amounts');

      // One filtered view per Date + Merchant.
      const groups = [...new Map(other.map((r) => [`${r['Date']}|${merchantKey(r['Merchant'])}`, r])).values()];
      for (const [n, g] of groups.entries()) {
        const date = g['Date'];
        const merchant = merchantKey(g['Merchant']);
        await test.step(`${date} ${merchant}: denomination ${g['Voucher Denomination']}`, async () => {
          await settlement.selectDateRange(date, date);
          await settlement.selectMerchant(merchant);
          const { searchResponse } = await settlement.clickApplyFilter();
          const api = ((await searchResponse.json()).content ?? []) as { voucherAmount: number | string | null; voucherCount: string; redeemCount: string }[];
          const rows = await settlement.rows();
          expect.soft(rows.length, 'rows vs records').toBe(api.length);
          const items = rows.map((r, i) => {
            const d = toCentavos(r['Voucher Denomination']);
            const vc = num(r['Voucher Count']);
            const rc = num(r['Redeem Count']);
            const rec = api[i];
            const recAmt = rec?.voucherAmount == null ? NaN : Math.round(Number(rec.voucherAmount) * 100);
            expect.soft(d, `${date} ${merchant} row ${i + 1}: Denomination = record voucherAmount`).toBe(recAmt);
            expect.soft(toCentavos(r['Transaction Amount']), `${date} ${merchant} row ${i + 1}: Transaction Amount`).toBe(d * vc * rc);
            const ok = d === recAmt && toCentavos(r['Transaction Amount']) === d * vc * rc;
            return {
              row: i,
              columns: ['Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
              label: `${merchant}: record voucherAmount ${rec?.voucherAmount ?? 'null'} -> ${r['Voucher Denomination']} x ${vc} x ${rc} = ${peso(d * vc * rc)}  ->  Transaction Amount ${r['Transaction Amount']} ${ok ? '✓' : '✗'}`,
              color: ok ? '#059669' : '#e11d48',
            };
          });
          await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
          await highlightElements(page, [
            { selector: '#daterange', label: `Date Range ${date}`, color: '#2563eb' },
            { selector: '#select2-accountCredentialName-container', closest: '.select2-selection', label: `Merchant = ${merchant}`, color: '#2563eb' },
          ]);
          await highlightTableCells(page, TABLE, items);
          await attachScreenshot(testInfo, { page, baseName, label: `${n + 1}-${date}-${merchant.replace(/[^A-Za-z0-9]+/g, '-')}`, fullPage: false });
          await clearHighlights(page);
        });
      }
    }
  );

  test(
    'Export: CSV and Excel include both columns with the table values',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-export-${account.key}`;
      const settlement = new VoucherSettlementPage(page);
      await card(
        testInfo,
        page,
        baseName,
        'Voucher Settlement Export (CSV and Excel) includes Voucher Denomination and Transaction Amount',
        [
          'Open Voucher > Voucher Settlement',
          `Show ${SETTLEMENT_PAGE_LENGTH} rows and read every row`,
          'Click Export > CSV and save the file',
          'Click Export > Excel and save the file',
          'Filter Date Range to a date with two or more merchants, export CSV and Excel again',
        ],
        [
          `AC 4.1 / 4.2: both files have the columns ${settlementDefaultColumns.join(', ')}`,
          'AC 4.3: both files hold the same rows and values as the table (unfiltered and filtered)',
          'Transaction Amount = Voucher Denomination x Voucher Count x Redeem Count in both files',
        ]
      );

      const denominations = await test.step('Read Voucher Maintenance', () =>
        knownDenominations(page)
      );
      let tableRows: SettlementRow[] = [];
      await test.step('Open Voucher Settlement with every row on one page', async () => {
        const entries = await openSettlement(settlement);
        tableRows = await settlement.rows();
        expect(tableRows.length, 'every entry should be on the page').toBe(entries);
      });
      const tableSigs = rowSignatures(tableRows, settlementDefaultColumns);
      const exported: { format: SettlementExportFormat; name: string; header: string[]; rows: SettlementRow[] }[] = [];

      for (const format of FORMATS) {
        const filePath = testInfo.outputPath(`${baseName}.${SETTLEMENT_EXPORT_EXT[format]}`);
        let name = '';
        await test.step(`Export ${format}`, async () => {
          name = (await settlement.exportFile(format, filePath)).suggestedFilename;
        });
        const file = readSettlementExport(filePath);
        exported.push({ format, name, ...file });
        console.log(`[${TICKET}] ${format}: columns ${JSON.stringify(file.header)}, ${file.rows.length} rows`);
        await test.step(`${format}: columns`, async () => {
          expect.soft(file.header, `${format} columns`).toEqual(settlementDefaultColumns);
        });
        await test.step(`${format}: same rows and values as the table`, async () => {
          expect.soft(file.rows.length, `${format} rows vs table rows`).toBe(tableRows.length);
          const fileSigs = rowSignatures(file.rows, settlementDefaultColumns);
          const notInFile = missingFrom(tableSigs, fileSigs);
          const notInTable = missingFrom(fileSigs, tableSigs);
          expect.soft(notInFile.slice(0, SHOW), `In the table but not the ${format} (${notInFile.length})`).toEqual([]);
          expect.soft(notInTable.slice(0, SHOW), `In the ${format} but not the table (${notInTable.length})`).toEqual([]);
        });
        await test.step(`${format}: Denomination and Transaction Amount are correct`, async () => {
          checkRows(testInfo, file.rows, denominations, format);
        });
      }

      // AC 4.1 / 4.2 evidence: the exported files shown as tables.
      await test.step('AC 4.1 / 4.2: exported files (highlighted)', async () => {
        const has = (col: string) => exported.every((f) => f.header.includes(col));
        const tab = await openEvidencePage(
          page.context(),
          `Exported files: Voucher Settlement, ${tableRows.length} rows on screen. First 12 rows of each file shown.`,
          exported.map((f) => ({
            title: `Exported ${f.format}: ${f.name}`,
            note: `${f.rows.length} rows. Columns: ${f.header.join(', ')}`,
            header: f.header,
            rows: asShown(f.format, f.rows.slice(0, 12)),
          })),
          'side'
        );
        try {
          for (const [ac, col, label] of [
            ['4-1', 'Voucher Denomination', 'AC 4.1'],
            ['4-2', 'Transaction Amount', 'AC 4.2'],
          ] as const) {
            for (const i of exported.keys()) {
              await highlightTableColumns(tab, `#sec${i}`, [
                { column: col, label: `${label}: ${col} in ${exported[i].format} ${has(col) ? '✓' : '✗'}` },
              ]);
            }
            await attachScreenshot(testInfo, { page: tab, baseName, label: `ac-${ac}-export-${col.toLowerCase().replace(/ /g, '-')}`, fullPage: false });
            await clearHighlights(tab);
          }
        } finally {
          await tab.close();
        }
      });

      // AC 4.3: same filters on the table and the export.
      const byDate = new Map<string, Set<string>>();
      for (const r of tableRows) byDate.set(r['Date'], (byDate.get(r['Date']) ?? new Set()).add(merchantKey(r['Merchant'])));
      const fDate = [...byDate].find(([, m]) => m.size > 1)?.[0];
      await test.step(`AC 4.3: filtered to ${fDate}, export matches the table (highlighted)`, async () => {
        expect(fDate, 'a date with two or more merchants').toBeDefined();
        await settlement.selectDateRange(fDate!, fDate!);
        await settlement.clickApplyFilter();
        const shown = await settlement.rows();
        const shownSigs = rowSignatures(shown, settlementDefaultColumns);
        const files: { format: SettlementExportFormat; name: string; rows: SettlementRow[]; ok: boolean }[] = [];
        for (const format of FORMATS) {
          const filePath = testInfo.outputPath(`${baseName}-filtered.${SETTLEMENT_EXPORT_EXT[format]}`);
          const { suggestedFilename } = await settlement.exportFile(format, filePath);
          const f = readSettlementExport(filePath);
          const sigs = rowSignatures(f.rows, settlementDefaultColumns);
          const hasAmounts = f.rows.every((r) => !Number.isNaN(toCentavos(r['Voucher Denomination'] ?? '')) && !Number.isNaN(toCentavos(r['Transaction Amount'] ?? '')));
          expect.soft(hasAmounts, `filtered ${format}: every row has a Voucher Denomination and Transaction Amount`).toBe(true);
          const ok = hasAmounts && missingFrom(shownSigs, sigs).length === 0 && missingFrom(sigs, shownSigs).length === 0;
          expect.soft(sigs, `filtered ${format} = filtered table`).toEqual(shownSigs);
          files.push({ format, name: suggestedFilename, rows: f.rows, ok });
        }
        const allOk = files.every((f) => f.ok);

        // The app, with the filter and both columns boxed.
        await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
        await highlightElements(page, [{ selector: '#daterange', label: `Filter: Date Range ${fDate}`, color: '#2563eb' }]);
        await highlightTableColumns(page, TABLE, [
          { column: 'Voucher Denomination', label: 'AC 4.3: table Voucher Denomination' },
          { column: 'Transaction Amount', label: 'AC 4.3: table Transaction Amount' },
        ]);
        await attachScreenshot(testInfo, { page, baseName, label: 'ac-4-3-table-filtered', fullPage: false });
        await clearHighlights(page);

        // Table vs the two files.
        const tab = await openEvidencePage(
          page.context(),
          allOk
            ? `AC 4.3: Date Range ${fDate}. Table, CSV and Excel hold the same ${shown.length} rows and values ✓`
            : `AC 4.3: Date Range ${fDate}. ✗ Voucher Denomination / Transaction Amount missing ("-") or different between table and files`,
          [
            { title: `Table on screen (filter: Date Range ${fDate})`, header: settlementDefaultColumns, rows: shown },
            ...files.map((f) => ({
              title: `Exported ${f.format}: ${f.name} ${f.ok ? '✓ same as table' : '✗ amounts missing or differ from table'}`,
              header: settlementDefaultColumns,
              rows: asShown(f.format, f.rows),
            })),
          ]
        );
        try {
          for (const i of [0, 1, 2]) {
            const what = i === 0 ? 'Table' : files[i - 1].format;
            await highlightTableColumns(tab, `#sec${i}`, [
              { column: 'Voucher Denomination', label: `${what}: Voucher Denomination` },
              { column: 'Transaction Amount', label: `${what}: Transaction Amount`, color: '#2563eb' },
            ]);
          }
          await attachScreenshot(testInfo, { page: tab, baseName, label: 'ac-4-3-export-matches-table', fullPage: false });
        } finally {
          await tab.close();
        }
      });
    }
  );

  for (const c of settlementFilterCases) {
    test(
      `Filter: ${c.name} returns the same rows, with correct new columns`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        testInfo.setTimeout(600_000);
        const account = accountForProject(testInfo.project.name);
        const baseName = `BLR-1039-voucher-settlement-denomination-filter-${c.name.replace(/[^A-Za-z0-9]+/g, '-')}-${account.key}`;
        const settlement = new VoucherSettlementPage(page);
        const filters = describeFilters(c);
        await card(
          testInfo,
          page,
          baseName,
          `Voucher Settlement filter still works with the new columns: ${c.name}`,
          [
            'Open Voucher > Voucher Settlement',
            `Show ${SETTLEMENT_PAGE_LENGTH} rows and read every row (unfiltered)`,
            `Set ${filters.join('; ')} and click Apply Filter`,
            'Read every row (filtered)',
          ],
          [
            'Filtered rows = the unfiltered rows that match the filter (same count, same values)',
            'Voucher Denomination and Transaction Amount are correct on every filtered row',
          ]
        );

        const denominations = await test.step('Read Voucher Maintenance', () =>
          knownDenominations(page)
        );
        let all: SettlementRow[] = [];
        await test.step('Unfiltered list', async () => {
          await openSettlement(settlement);
          all = await settlement.rows();
        });
        const expectedRows = all.filter(
          (r) =>
            (!c.merchant || merchantKey(r['Merchant']) === c.merchant) &&
            (!c.dateRange || (r['Date'] >= c.dateRange.from && r['Date'] <= c.dateRange.to))
        );
        let filtered: SettlementRow[] = [];
        await test.step(`Filter: ${filters.join('; ')}`, async () => {
          if (c.dateRange) await settlement.selectDateRange(c.dateRange.from, c.dateRange.to);
          if (c.merchant) await settlement.selectMerchant(c.merchant);
          const { entries } = await settlement.clickApplyFilter();
          filtered = await settlement.rows();
          console.log(`[${TICKET} ${c.name}] ${entries} entries; expected ${expectedRows.length} from the unfiltered list`);
          expect(filtered.length, `${c.name} should return rows`).toBeGreaterThan(0);

          // Evidence: the filter fields and the filtered columns, boxed.
          const same =
            filtered.length === expectedRows.length &&
            missingFrom(rowSignatures(expectedRows, settlementDefaultColumns), rowSignatures(filtered, settlementDefaultColumns)).length === 0;
          const mark = same ? '✓' : '✗';
          const fields = [];
          if (c.dateRange) fields.push({ selector: '#daterange', label: `Date Range ${c.dateRange.from} to ${c.dateRange.to}`, color: '#2563eb' });
          if (c.merchant) fields.push({ selector: '#select2-accountCredentialName-container', closest: '.select2-selection', label: `Merchant = ${c.merchant}`, color: '#2563eb' });
          const cols = [];
          if (c.dateRange) cols.push({ column: 'Date', label: `Every Date in range ${mark}` });
          if (c.merchant) cols.push({ column: 'Merchant', label: `Every Merchant = ${c.merchant} ${mark}` });
          await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
          await highlightElements(page, fields);
          await highlightTableColumns(page, TABLE, cols);
          await highlightElements(page, [
            { selector: '#filterBtn', label: `${filtered.length} rows = ${expectedRows.length} matching rows of the full list ${mark}`, color: same ? '#059669' : '#e11d48' },
          ]);
          await attachScreenshot(testInfo, { page, baseName, label: 'filtered', fullPage: false });
          await clearHighlights(page);
        });
        await test.step('Filtered rows = matching unfiltered rows', async () => {
          expect.soft(filtered.length, 'filtered row count').toBe(expectedRows.length);
          const want = rowSignatures(expectedRows, settlementDefaultColumns);
          const got = rowSignatures(filtered, settlementDefaultColumns);
          const missing = missingFrom(want, got);
          const extra = missingFrom(got, want);
          expect.soft(missing.slice(0, SHOW), `Missing after filtering (${missing.length})`).toEqual([]);
          expect.soft(extra.slice(0, SHOW), `Not expected after filtering (${extra.length})`).toEqual([]);
        });
        await test.step('Denomination and Transaction Amount are correct', async () => {
          checkRows(testInfo, filtered, denominations, c.name);
        });
      }
    );
  }
});

function describeFilters(c: SettlementFilterCase): string[] {
  const out: string[] = [];
  if (c.dateRange) out.push(`Date Range ${c.dateRange.from} to ${c.dateRange.to}`);
  if (c.merchant) out.push(`Merchant = ${c.merchant}`);
  return out;
}
