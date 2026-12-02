// tests/platform/Transaction/transaction-list-date-range.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION LIST — DATE RANGE FILTER — CORRECTNESS (BLR-977)
// ==============================================================================
//
// BLR-977 moves the txn_date filter onto the raw column (UTC limits computed
// once from from / to / the user's offset). Its main risk is an off-by-one at
// day boundaries or for non-+08:00 offsets silently dropping or adding rows.
// This spec covers that from the UI, for every account, at +08:00 and +00:00:
//
// Range: January 1, 2020 to December 31 of the current year — every
// transaction the account can see.
//
//   1. Rows in range   every row's Date Created on the first and last table
//                      page is inside the range
//   2. No day lost     count(2020..yesterday) + count(today..Dec 31) =
//                      count(2020..Dec 31), same for the total amount — the
//                      day boundary drops or doubles nothing
//   3. Same as before  (AC: old and new queries return the same rows). Run
//                      once as V1 before the deploy and again as V2 after.
//                      Every V1 transaction id must still be returned, and
//                      V2 count = V1 count + transactions made in between
//                      (the range is open to year end, so new ones appear).
//
// Speed is in transaction-list-date-range.benchmark.spec.ts. EXPLAIN plans
// and APM p95 are checked by dev on the replica / in APM, not here.
//
// Ranges: utils/transactionData.ts.
// Snapshots: benchmarks/transaction-list-date-range/snapshots/<label>-<account>-<tz>.json
//
// Run (checks 1 + 2 always run; 3 needs BLR977_LABEL):
//   One account:
//   BLR977_LABEL=V1 npx playwright test "transaction-list-date-range.spec" --project=chromium-mainMerchant --retries=0
//   All accounts (serialized — concurrent OTP logins race for codes in the inbox):
//   BLR977_LABEL=V1 npx playwright test "transaction-list-date-range.spec" --workers=1 --retries=0
//   After the deploy, the same with BLR977_LABEL=V2.
//
// API shapes confirmed live 2026-11-12: see the top of transactionHelpers.ts.
//
// ==============================================================================

import { test } from '@playwright/test';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { dateRangeCases, filterTimezones } from '../../../utils/transactionData';
import {
  assertMatchesBaseline,
  assertRowsInRange,
  attachTestCaseCard,
  expect,
  previousDay,
  readSnapshot,
  runDateRange,
  writeSnapshot,
  type RangeResult,
} from './transactionHelpers';

const LABEL = process.env.BLR977_LABEL;
const BASELINE_LABEL = process.env.BLR977_BASELINE ?? 'V1';

for (const tz of filterTimezones) {
  test.describe(`Transaction — Transaction List — Date Range Filter at ${tz.offset} (BLR-977)`, () => {
    test.use({ timezoneId: tz.id });

    test(
      `Date Range filter returns the right transactions at ${tz.offset}`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        // Up to 3 searches per range, each can take minutes before the fix.
        testInfo.setTimeout(dateRangeCases.length * 3 * 240_000);
        const account = accountForProject(testInfo.project.name);
        const baseName = `BLR-977-${account.key}-${tz.id.replace(/[^A-Za-z0-9]+/g, '_')}`;
        const transactions = new TransactionPage(page);

        await attachTestCaseCard(
          testInfo,
          page,
          {
            title: `BLR-977 — Transaction List Date Range filter returns the right transactions (${account.label}, ${tz.offset})`,
            preconditions: [
              `Logged in as ${account.label}`,
              `Browser timezone ${tz.id} (${tz.offset})`,
              `Saved ranges: ${dateRangeCases.map((c) => `${c.from} to ${c.to}`).join('; ')}`,
            ],
            steps: [
              'Open Transaction List',
              'For each saved range: set the Date Range and click Apply Filter',
              'Read the row count, the total amount and the transaction ids',
              'Check the Date of every row on the first and last table page',
              'Filter the range up to yesterday, then from today to the end of the range',
              LABEL
                ? `Save the results as ${LABEL}; compare with ${BASELINE_LABEL} when that run exists`
                : 'No BLR977_LABEL set: results are not saved or compared',
            ],
            expected: [
              'Every row shown is dated inside the selected range',
              'Count and total of the full range = (up to yesterday) + (today onward), so no day is dropped or counted twice',
              `Every ${BASELINE_LABEL} transaction is still returned; count = ${BASELINE_LABEL} count + transactions made since`,
            ],
          },
          baseName
        );

        await test.step('Open Transaction List', async () => {
          await transactions.openTransactionList();
        });

        const results: Record<string, RangeResult> = {};

        for (const range of dateRangeCases) {
          let full!: RangeResult;

          await test.step(`${range.label}: filter ${range.from} to ${range.to}`, async () => {
            full = await runDateRange(page, transactions, range.from, range.to, {
              collectIds: Boolean(LABEL),
            });
            results[range.key] = full;
            console.log(
              `[BLR-977 ${account.key} ${tz.offset}] ${range.key}: ${full.entries} entries, total ${full.total ?? 'n/a'}, ` +
                `ids ${full.ids ? full.ids.length : 'n/a'}, offset param ${full.offsetParam ?? 'none'}`
            );
            await attachScreenshot(testInfo, {
              locator: transactions.tableLocator(),
              baseName,
              label: `${range.key}-filtered`,
            });
          });

          await test.step(`${range.label}: every row is dated inside the range`, async () => {
            await assertRowsInRange(transactions, range.from, range.to);
          });

          if (range.splitAt <= range.from) continue;

          const beforeSplit = previousDay(range.splitAt);
          await test.step(`${range.label}: no day dropped or doubled at ${range.splitAt}`, async () => {
            const head = await runDateRange(page, transactions, range.from, beforeSplit);
            const tail = await runDateRange(page, transactions, range.splitAt, range.to);
            console.log(
              `[BLR-977 ${account.key} ${tz.offset}] ${range.from}..${beforeSplit}: ${head.entries}, ` +
                `${range.splitAt}..${range.to}: ${tail.entries}`
            );
            expect(
              head.entries + tail.entries,
              `${range.from}..${beforeSplit} (${head.entries}) + ${range.splitAt}..${range.to} (${tail.entries}) should equal ${range.from}..${range.to} (${full.entries})`
            ).toBe(full.entries);
            if (full.total !== null && head.total !== null && tail.total !== null) {
              expect(
                Math.round((head.total + tail.total) * 100) / 100,
                `Total amount of ${range.from}..${beforeSplit} + ${range.splitAt}..${range.to} should equal ${range.from}..${range.to}`
              ).toBe(full.total);
            } else {
              console.log(
                `[BLR-977] ${range.key}: total amount not read from the totals call — checked row counts only`
              );
            }
          });
        }

        if (!LABEL) return;

        await test.step(`Save results as ${LABEL}`, async () => {
          const file = writeSnapshot({
            label: LABEL,
            account: account.key,
            timezone: tz.id,
            measuredAt: new Date().toISOString(),
            ranges: results,
          });
          console.log(`[BLR-977] saved -> ${file}`);
        });

        if (LABEL === BASELINE_LABEL) return;

        await test.step(`Results match ${BASELINE_LABEL} (row count, total amount, transaction ids)`, async () => {
          const baseline = readSnapshot(BASELINE_LABEL, account.key, tz.id);
          test.skip(
            !baseline,
            `No ${BASELINE_LABEL} snapshot for ${account.key} at ${tz.id} — run with BLR977_LABEL=${BASELINE_LABEL} first`
          );
          assertMatchesBaseline(
            {
              label: LABEL,
              account: account.key,
              timezone: tz.id,
              measuredAt: '',
              ranges: results,
            },
            baseline!
          );
        });
      }
    );
  });
}
