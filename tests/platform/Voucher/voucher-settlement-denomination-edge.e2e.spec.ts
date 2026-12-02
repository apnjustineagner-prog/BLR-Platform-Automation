// tests/platform/Voucher/voucher-settlement-denomination-edge.e2e.spec.ts
//
// ==============================================================================
// VOUCHER SETTLEMENT — DENOMINATION EDGE CASES (BLR-1039, AC 3.1 + AC 3.4)
// ==============================================================================
//
// AC 3.1  Voucher Denomination uses the amount saved on the redeemed voucher
//         after the Maintenance amount is changed: note the current
//         denomination, change it in Voucher Maintenance, the settlement row
//         still shows the saved amount. Restore the value afterwards.
// AC 3.4  Vouchers of one merchant redeemed on the same date with different
//         amounts show as separate rows, each with its own Voucher
//         Denomination, Redeem Count and Transaction Amount.
//
// On 2026-12-01 no merchant on test had two amounts on one date (114 rows),
// so the test makes that data itself, on "Internal voucher test" (agent AP2):
//   1. Maintenance: note the denomination A (60.00)
//   2. Redeem 1 voucher            -> today's row: Denomination A
//   3. Maintenance: A -> B (A + 10)
//   4. AC 3.1: Settlement again    -> today's row still A, same Redeem Count;
//                                     no other row changed
//   5. Redeem 1 more voucher       -> AC 3.4: a separate row for today with
//                                     Denomination B; the A row unchanged
//   6. Maintenance: B -> A (always, in finally), checked
//
// Step 5 assumes a voucher redeemed after the change is saved with the new
// amount. If it comes back with A, the redeem took a voucher made before the
// change: AC 3.4 can't be shown this way, and the test says so.
//
// CHANGES SHARED DATA: uses up 2 real vouchers on AP2 and edits Maintenance
// for "Internal voucher test" (restored). Runs only when asked:
//   RUN_VOUCHER_REDEEM=1 npx playwright test tests/platform/Voucher/voucher-settlement-denomination-edge.e2e.spec.ts --project=chromium-admin --workers=1 --retries=0
// Needs VOUCHER_API_AUTH_AP2 in .env (see utils/voucherApi.ts).
//
// If a run dies before the restore, set "Internal voucher test" back to the
// value in the log line "[EDGE] Maintenance before: ..." by hand.
//
// ==============================================================================
import { test, type Page, type TestInfo } from '@playwright/test';
import { VoucherMaintenancePage } from '../../../pages/PLATFORM(SUPERADMIN)/voucherMaintenancePage';
import { VoucherSettlementPage } from '../../../pages/PLATFORM(SUPERADMIN)/voucherSettlementPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { clearHighlights, highlightElements, highlightTableCells } from '../../../utils/highlight';
import { VoucherApi, voucherApiAuth } from '../../../utils/voucherApi';
import { SETTLEMENT_PAGE_LENGTH, settlementDefaultColumns } from '../../../utils/voucherSettlementData';
import {
  attachTestCaseCard,
  centavosText,
  denominationProblems,
  expect,
  merchantKey,
  rowSignatures,
  toCentavos,
  type SettlementRow,
} from './voucherSettlementHelpers';

const COMPANY_CODE = 'AP2';
const MERCHANT = 'Internal voucher test';
const TABLE = '#voucherSettlementTable';
const MAINT_TABLE = '#voucherMaintenanceTable';
const STEP_UP = 1000; // centavos: B = A + 10.00

test.use({
  timezoneId: 'Asia/Manila',
  viewport: { width: 1920, height: 1080 },
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
});

const num = (v: string | undefined): number => Number((v ?? '').replace(/,/g, '').trim());
const isRow = (r: SettlementRow, day: string, denom: number): boolean =>
  r['Date'] === day && merchantKey(r['Merchant']) === MERCHANT && num(r['Voucher Count']) === 1 && toCentavos(r['Voucher Denomination']) === denom;

// Settlement filtered to MERCHANT on `day` (all rows on one page).
async function settlementDay(settlement: VoucherSettlementPage, day: string): Promise<SettlementRow[]> {
  await settlement.goToVoucherSettlement();
  await settlement.setPageLength(SETTLEMENT_PAGE_LENGTH);
  await settlement.selectDateRange(day, day);
  await settlement.selectMerchant(MERCHANT);
  await settlement.clickApplyFilter();
  return settlement.rows();
}

// Re-reads Settlement until `ready(rows)` holds (Settlement can lag a redeem).
async function settlementDayUntil(
  page: Page,
  settlement: VoucherSettlementPage,
  day: string,
  ready: (rows: SettlementRow[]) => boolean
): Promise<SettlementRow[]> {
  let rows = await settlementDay(settlement, day);
  for (let i = 0; i < 5 && !ready(rows); i++) {
    await page.waitForTimeout(10_000);
    rows = await settlementDay(settlement, day);
  }
  return rows;
}

// Every Settlement row of MERCHANT (all dates), as comparable signatures.
async function merchantSignatures(settlement: VoucherSettlementPage): Promise<string[]> {
  await settlement.goToVoucherSettlement();
  await settlement.setPageLength(SETTLEMENT_PAGE_LENGTH);
  await settlement.selectMerchant(MERCHANT);
  await settlement.clickApplyFilter();
  return rowSignatures(await settlement.rows(), settlementDefaultColumns).sort();
}

async function shotMaintenance(page: Page, testInfo: TestInfo, baseName: string, label: string, text: string, color: string) {
  const row = page
    .locator(`${MAINT_TABLE} tbody tr`)
    .filter({ has: page.locator('td', { hasText: new RegExp(`^\\s*${MERCHANT}\\s*$`) }) });
  await row.scrollIntoViewIfNeeded();
  const index = await page.locator(`${MAINT_TABLE} tbody tr`).evaluateAll(
    (trs, m) => trs.findIndex((tr) => [...tr.querySelectorAll('td')].some((td) => (td.textContent ?? '').trim() === m)),
    MERCHANT
  );
  await highlightTableCells(page, MAINT_TABLE, [{ row: index, columns: ['Merchant', 'Voucher Denomination'], label: text, color }]);
  await attachScreenshot(testInfo, { page, baseName, label, fullPage: false });
  await clearHighlights(page);
}

test.describe('Voucher Settlement — denomination edge cases (E2E, changes data) (BLR-1039)', () => {
  test.skip(process.env.RUN_VOUCHER_REDEEM !== '1', 'Uses up vouchers and edits Maintenance: set RUN_VOUCHER_REDEEM=1 to run');
  test.skip(!voucherApiAuth(COMPANY_CODE), `Set VOUCHER_API_AUTH_${COMPANY_CODE} in .env`);

  test(
    'AC 3.1 saved amount survives a Maintenance change; AC 3.4 two amounts on one date are separate rows',
    { tag: ['@e2e', '@creates-data'] },
    async ({ page, request }, testInfo) => {
      testInfo.setTimeout(900_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-denomination-edge-${account.key}`;
      const api = new VoucherApi(request, COMPANY_CODE);
      const settlement = new VoucherSettlementPage(page);
      const maintTab = await page.context().newPage();
      const maintenance = new VoucherMaintenancePage(maintTab);
      const stamp = Date.now();

      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: `BLR-1039 — Edge cases: Maintenance change (AC 3.1) and two amounts on one date (AC 3.4) (${account.label})`,
          preconditions: [
            `Agent ${COMPANY_CODE} (merchant ${MERCHANT}) has at least 2 available vouchers`,
            `Logged in to the admin as ${account.label}, with access to edit Voucher Maintenance`,
          ],
          steps: [
            `Voucher Maintenance: note ${MERCHANT}'s Voucher Denomination (A)`,
            'Redeem 1 voucher; Voucher Settlement: note today\'s row',
            'Voucher Maintenance: change the denomination to B = A + 10.00',
            'Voucher Settlement again',
            'Redeem 1 more voucher; Voucher Settlement again',
            'Voucher Maintenance: restore A',
          ],
          expected: [
            'AC 3.1: after the change, today\'s row still shows A, with the same Redeem Count and Transaction Amount',
            'AC 3.4: today has two rows for the merchant, one with A and one with B, each with its own Redeem Count and Transaction Amount = Denomination x Voucher Count x Redeem Count',
            'Maintenance is back to A at the end',
          ],
        },
        baseName
      );

      const original = await test.step('Maintenance: note the current denomination', async () => {
        await maintenance.goToVoucherMaintenance();
        const value = await maintenance.denominationOf(MERCHANT);
        console.log(`[EDGE] Maintenance before: ${MERCHANT} = ${value}`);
        expect(Number.isFinite(toCentavos(value)), `${MERCHANT} denomination "${value}"`).toBe(true);
        await shotMaintenance(maintTab, testInfo, baseName, '1-maintenance-before', `Maintenance before: ${MERCHANT} = ${value} (A)`, '#2563eb');
        return value;
      });
      const A = toCentavos(original);
      const B = A + STEP_UP;
      let changed = false;

      try {
        const count = await api.count();
        console.log(`[EDGE] ${COMPANY_CODE} vouchers: ${JSON.stringify(count)}`);
        expect(count.available, `${COMPANY_CODE} needs 2 available vouchers`).toBeGreaterThanOrEqual(2);

        // --- 2. Redeem at A --------------------------------------------------
        const first = await test.step(`Redeem 1 voucher at ${centavosText(A)}`, async () => {
          const r = await api.redeem(`BLR1039EDGEA${stamp}`, 1);
          console.log(`[EDGE] redeem A: HTTP ${r.httpStatus} ${r.statusCode} "${r.statusDescription}" at ${r.timestamp}, ${r.voucherReferences.join(', ')}`);
          await testInfo.attach('redeem-a.json', { body: JSON.stringify(r.raw, null, 2), contentType: 'application/json' });
          expect(r.statusCode, 'redeem statusCode').toBe('OK.00.00');
          return r;
        });
        // Settlement groups by the redemption's UTC day.
        const day = first.timestamp.slice(0, 10);

        const rowA = await test.step(`Settlement: ${day} row at ${centavosText(A)}`, async () => {
          const rows = await settlementDayUntil(page, settlement, day, (rs) => rs.some((r) => isRow(r, day, A)));
          console.log(`[EDGE] ${day} before change:\n  ${rows.map((r) => JSON.stringify(r)).join('\n  ')}`);
          const r = rows.find((x) => isRow(x, day, A));
          expect(r, `a ${day} row for ${MERCHANT}, Voucher Count 1, Denomination ${centavosText(A)}`).toBeDefined();
          await attachScreenshot(testInfo, { page, baseName, label: '2-settlement-before-change', fullPage: false });
          return r!;
        });
        const signaturesBefore = await test.step('Settlement: every row of the merchant before the change', () =>
          merchantSignatures(settlement)
        );

        // --- 3. Maintenance A -> B ------------------------------------------
        await test.step(`Maintenance: ${centavosText(A)} -> ${centavosText(B)}`, async () => {
          changed = true; // from here on, always restore
          await maintenance.editDenomination(MERCHANT, centavosText(B));
          expect(toCentavos(await maintenance.denominationOf(MERCHANT)), 'Maintenance shows the new value').toBe(B);
          await shotMaintenance(maintTab, testInfo, baseName, '3-maintenance-changed', `Maintenance changed: ${MERCHANT} = ${centavosText(B)} (B, was ${centavosText(A)})`, '#d97706');
        });

        // --- 4. AC 3.1 -------------------------------------------------------
        await test.step(`AC 3.1: ${day} row still shows ${centavosText(A)} after the change (highlighted)`, async () => {
          const signaturesAfter = await merchantSignatures(settlement);
          expect.soft(signaturesAfter, 'no Settlement row of the merchant changed with Maintenance').toEqual(signaturesBefore);
          const rows = await settlementDay(settlement, day);
          const i = rows.findIndex((r) => isRow(r, day, A));
          const r = rows[i];
          expect(r, `the ${day} row still has Denomination ${centavosText(A)} (Maintenance is now ${centavosText(B)})`).toBeDefined();
          expect.soft(r['Redeem Count'], 'Redeem Count unchanged').toBe(rowA['Redeem Count']);
          expect.soft(r['Transaction Amount'], 'Transaction Amount unchanged').toBe(rowA['Transaction Amount']);
          expect.soft(rows.some((x) => isRow(x, day, B)), `no ${centavosText(B)} row before a voucher is redeemed at ${centavosText(B)}`).toBe(false);
          await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
          await highlightElements(page, [
            { selector: '#daterange', label: `Date Range ${day}`, color: '#2563eb' },
            { selector: '#select2-accountCredentialName-container', closest: '.select2-selection', label: `Merchant = ${MERCHANT}`, color: '#2563eb' },
          ]);
          await highlightTableCells(page, TABLE, [
            {
              row: i,
              columns: ['Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
              label: `AC 3.1: Maintenance is now ${centavosText(B)}, row still shows the saved ${r['Voucher Denomination']} (Redeem Count ${r['Redeem Count']}, Transaction Amount ${r['Transaction Amount']}) ✓`,
              color: '#059669',
            },
          ]);
          await attachScreenshot(testInfo, { page, baseName, label: 'ac-3-1-saved-amount-after-maintenance-change', fullPage: false });
          await clearHighlights(page);
        });

        // --- 5. AC 3.4 -------------------------------------------------------
        const second = await test.step(`Redeem 1 voucher at ${centavosText(B)}`, async () => {
          const r = await api.redeem(`BLR1039EDGEB${stamp}`, 1);
          console.log(`[EDGE] redeem B: HTTP ${r.httpStatus} ${r.statusCode} "${r.statusDescription}" at ${r.timestamp}, ${r.voucherReferences.join(', ')}`);
          await testInfo.attach('redeem-b.json', { body: JSON.stringify(r.raw, null, 2), contentType: 'application/json' });
          expect(r.statusCode, 'redeem statusCode').toBe('OK.00.00');
          return r;
        });
        const day2 = second.timestamp.slice(0, 10);
        expect(day2, 'both redeems on the same (UTC) day: re-run if this crossed midnight UTC').toBe(day);

        await test.step(`AC 3.4: ${day} has separate ${centavosText(A)} and ${centavosText(B)} rows (highlighted)`, async () => {
          const rows = await settlementDayUntil(page, settlement, day, (rs) => rs.some((r) => isRow(r, day, B)));
          console.log(`[EDGE] ${day} after second redeem:\n  ${rows.map((r) => JSON.stringify(r)).join('\n  ')}`);
          const iA = rows.findIndex((r) => isRow(r, day, A));
          const iB = rows.findIndex((r) => isRow(r, day, B));
          if (iB < 0) {
            const aNow = rows[iA];
            const tookOld = aNow && num(aNow['Redeem Count']) === num(rowA['Redeem Count']) + 1;
            testInfo.annotations.push({
              type: 'note',
              description: tookOld
                ? `The voucher redeemed after the change was counted at ${centavosText(A)}: it was made before the change, so it keeps the old amount. AC 3.4 can't be shown this way.`
                : `No ${centavosText(B)} row appeared for ${day}.`,
            });
          }
          expect(iB, `a separate ${day} row with Denomination ${centavosText(B)}`).toBeGreaterThanOrEqual(0);
          expect(iA, `the ${centavosText(A)} row is still there`).toBeGreaterThanOrEqual(0);
          const a = rows[iA];
          const b = rows[iB];
          expect.soft(a['Redeem Count'], `${centavosText(A)} row Redeem Count unchanged`).toBe(rowA['Redeem Count']);
          expect.soft(a['Transaction Amount'], `${centavosText(A)} row Transaction Amount unchanged`).toBe(rowA['Transaction Amount']);
          expect.soft(num(b['Redeem Count']), `${centavosText(B)} row Redeem Count`).toBe(1);
          expect.soft(denominationProblems([a, b], 'AC 3.4'), 'each row multiplies out').toEqual([]);
          await page.evaluate(() => (globalThis as any).scrollTo(0, 0));
          await highlightElements(page, [
            { selector: '#daterange', label: `Date Range ${day}`, color: '#2563eb' },
            { selector: '#select2-accountCredentialName-container', closest: '.select2-selection', label: `Merchant = ${MERCHANT}`, color: '#2563eb' },
          ]);
          await highlightTableCells(
            page,
            TABLE,
            [
              { i: iA, r: a, color: '#2563eb' },
              { i: iB, r: b, color: '#d97706' },
            ].map(({ i, r, color }) => {
              const d = toCentavos(r['Voucher Denomination']);
              const total = d * num(r['Voucher Count']) * num(r['Redeem Count']);
              return {
                row: i,
                columns: ['Date', 'Merchant', 'Voucher Denomination', 'Voucher Count', 'Redeem Count', 'Transaction Amount'],
                label: `AC 3.4: ${r['Date']} ${MERCHANT}: Denomination ${r['Voucher Denomination']}, Redeem Count ${r['Redeem Count']}, Transaction Amount ${r['Transaction Amount']} (= ${centavosText(d)} x ${r['Voucher Count']} x ${r['Redeem Count']}) ${toCentavos(r['Transaction Amount']) === total ? '✓' : '✗'}`,
                color,
              };
            })
          );
          await attachScreenshot(testInfo, { page, baseName, label: 'ac-3-4-separate-rows-per-amount', fullPage: false });
          await clearHighlights(page);
        });
      } finally {
        // --- 6. Restore ------------------------------------------------------
        if (changed) {
          await test.step(`Maintenance: restore ${original}`, async () => {
            await maintenance.goToVoucherMaintenance();
            const now = toCentavos(await maintenance.denominationOf(MERCHANT));
            if (now !== A) await maintenance.editDenomination(MERCHANT, centavosText(A));
            const restored = await maintenance.denominationOf(MERCHANT);
            console.log(`[EDGE] Maintenance restored: ${MERCHANT} = ${restored}`);
            expect(toCentavos(restored), `${MERCHANT} restored to ${original}`).toBe(A);
            await shotMaintenance(maintTab, testInfo, baseName, '6-maintenance-restored', `Maintenance restored: ${MERCHANT} = ${restored} (A)`, '#059669');
          });
        }
        await maintTab.close();
      }
    }
  );
});
