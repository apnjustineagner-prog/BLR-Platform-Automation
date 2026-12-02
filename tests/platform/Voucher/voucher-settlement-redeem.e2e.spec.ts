// tests/platform/Voucher/voucher-settlement-redeem.e2e.spec.ts
//
// ==============================================================================
// VOUCHER — REDEEM -> VOUCHER SETTLEMENT — END TO END (BLR-1039)
// ==============================================================================
//
// Redeems vouchers through the voucher API and checks Voucher Settlement
// picks the redemption up. Settlement rows are one per Date + Merchant +
// Voucher Count; Redeem Count is the number of redeem calls in that group
// (one call can redeem many vouchers).
//
//   1. GET /voucher/count (AP2): note available / redeemed
//   2. Voucher Settlement, Merchant = Internal voucher test: note the rows
//   3. PATCH /voucher/redeem: N vouchers, unique transactionReference
//      -> "Redeemed Successfully", N voucher codes
//   4. GET /voucher/count: redeemed +N, available -N
//   5. Voucher Settlement again: the row for (today, merchant, Voucher Count
//      N) has Redeem Count +1 (or is new with 1); other rows unchanged
//   6. Once the denomination feature is on test (ticket revised 2026-11-27):
//      Voucher Denomination = the amount saved on the vouchers just redeemed;
//                             expected to be the merchant's current
//                             Maintenance denomination (soft check: vouchers
//                             made before a Maintenance change keep the old
//                             amount)
//      Transaction Amount   = Denomination x Voucher Count x Redeem Count
//
// USES UP REAL VOUCHERS ON TEST (N per run). Runs only when asked:
//   RUN_VOUCHER_REDEEM=1 npx playwright test tests/platform/Voucher/voucher-settlement-redeem.e2e.spec.ts --project=chromium-admin --workers=1 --retries=0
// Optional: REDEEM_VOUCHER_COUNT (default 2).
// Needs VOUCHER_API_AUTH_AP2 in .env (see utils/voucherApi.ts).
//
// Counts are checked exactly, so a redeem by someone else on AP2 during the
// run shows up as a failure: re-run if the numbers are off by others' calls.
//
// ==============================================================================
import { test, type Response } from '@playwright/test';
import { VoucherSettlementPage } from '../../../pages/PLATFORM(SUPERADMIN)/voucherSettlementPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import { VoucherApi, voucherApiAuth } from '../../../utils/voucherApi';
import { SETTLEMENT_PAGE_LENGTH } from '../../../utils/voucherSettlementData';
import { attachTestCaseCard, expect, knownDenominations, merchantKey, toCentavos } from './voucherSettlementHelpers';

const COMPANY_CODE = 'AP2';
const MERCHANT = 'Internal voucher test';
const N = Number(process.env.REDEEM_VOUCHER_COUNT ?? 2);

type ApiRow = Record<string, unknown> & {
  timestamp: string;
  accountCredentialName: string;
  voucherCount: string;
  redeemCount: string;
};

test.use({
  timezoneId: 'Asia/Manila',
  viewport: { width: 1920, height: 1080 },
  video: { mode: 'on', size: { width: 1920, height: 1080 } },
});

// Settlement rows for MERCHANT, from the search the page sends (all rows on
// one page). The API rows keep Voucher Count even when its column is hidden.
async function settlementRows(settlement: VoucherSettlementPage): Promise<{ api: ApiRow[]; ui: Record<string, string>[] }> {
  await settlement.goToVoucherSettlement();
  await settlement.setPageLength(SETTLEMENT_PAGE_LENGTH);
  await settlement.selectMerchant(MERCHANT);
  const { searchResponse } = await settlement.clickApplyFilter();
  const api = ((await (searchResponse as Response).json()).content ?? []) as ApiRow[];
  // Voucher Count is visible by default; turn it on if it ever isn't, so UI
  // rows can be matched to their group.
  if (!(await settlement.visibleColumns()).includes('Voucher Count')) {
    await settlement.toggleColumn('Voucher Count');
  }
  return { api, ui: await settlement.rows() };
}

const groupKey = (date: string, voucherCount: string | number): string => `${date} | ${voucherCount}`;

function byGroup(rows: ApiRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (merchantKey(r.accountCredentialName) !== MERCHANT) continue;
    const k = groupKey(r.timestamp, r.voucherCount);
    m.set(k, (m.get(k) ?? 0) + Number(r.redeemCount));
  }
  return m;
}

test.describe('Voucher — Redeem -> Voucher Settlement (E2E, uses up vouchers) (BLR-1039)', () => {
  test.skip(process.env.RUN_VOUCHER_REDEEM !== '1', 'Uses up real vouchers: set RUN_VOUCHER_REDEEM=1 to run');
  test.skip(!voucherApiAuth(COMPANY_CODE), `Set VOUCHER_API_AUTH_${COMPANY_CODE} in .env`);

  test(
    `Redeem ${N} voucher(s) on ${COMPANY_CODE} -> Settlement Redeem Count +1 for Voucher Count ${N}`,
    { tag: ['@e2e', '@creates-data'] },
    async ({ page, request }, testInfo) => {
      testInfo.setTimeout(600_000);
      const account = accountForProject(testInfo.project.name);
      const baseName = `BLR-1039-voucher-settlement-redeem-e2e-${account.key}`;
      const api = new VoucherApi(request, COMPANY_CODE);
      const settlement = new VoucherSettlementPage(page);
      const reference = `BLR1039VS${Date.now()}`;

      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: `BLR-1039 — Redeem ${N} voucher(s) via API shows on Voucher Settlement (${account.label})`,
          preconditions: [
            `Agent ${COMPANY_CODE} (merchant ${MERCHANT}) has at least ${N} available vouchers`,
            `Logged in to the admin as ${account.label}`,
          ],
          steps: [
            `GET /voucher/count?companyCode=${COMPANY_CODE}`,
            `Voucher Settlement, Merchant = ${MERCHANT}: note the rows`,
            `PATCH /voucher/redeem (voucherCount ${N}, reference ${reference})`,
            'GET /voucher/count again',
            'Voucher Settlement again',
          ],
          expected: [
            `"Redeemed Successfully" with ${N} voucher codes`,
            `Redeemed +${N}, available -${N}`,
            `Today's row for Voucher Count ${N}: Redeem Count +1; other rows unchanged`,
            'Voucher Denomination = Maintenance value; Transaction Amount = Denomination x Voucher Count x Redeem Count (when deployed)',
          ],
        },
        baseName
      );

      const before = await test.step('Voucher count before', async () => {
        const c = await api.count();
        console.log(`[E2E] ${COMPANY_CODE} before: ${JSON.stringify(c)}`);
        expect(c.available, `${COMPANY_CODE} needs ${N} available vouchers`).toBeGreaterThanOrEqual(N);
        return c;
      });

      const settleBefore = await test.step('Voucher Settlement before', async () => {
        const rows = await settlementRows(settlement);
        console.log(`[E2E] Settlement before: ${rows.api.length} rows for ${MERCHANT}`);
        return byGroup(rows.api);
      });

      const redeem = await test.step(`Redeem ${N} voucher(s)`, async () => {
        const r = await api.redeem(reference, N);
        console.log(
          `[E2E] redeem ${reference}: HTTP ${r.httpStatus} ${r.statusCode} "${r.statusDescription}" at ${r.timestamp}, codes ${r.voucherReferences.join(', ')}`
        );
        await testInfo.attach('redeem-response.json', { body: JSON.stringify(r.raw, null, 2), contentType: 'application/json' });
        expect(r.httpStatus, 'redeem HTTP status').toBe(200);
        expect(r.statusCode, 'redeem statusCode').toBe('OK.00.00');
        expect(r.statusDescription).toBe('Redeemed Successfully');
        expect(r.voucherReferences, `${N} voucher codes`).toHaveLength(N);
        expect(new Set(r.voucherReferences).size, 'voucher codes are distinct').toBe(N);
        return r;
      });
      // Settlement groups by the redemption's UTC day ("2026-11-25 06:39:13 +0000").
      const day = redeem.timestamp.slice(0, 10);

      await test.step('Voucher count after', async () => {
        const after = await api.count();
        console.log(`[E2E] ${COMPANY_CODE} after: ${JSON.stringify(after)}`);
        expect.soft(after.redeemed, `redeemed should go up by ${N}`).toBe(before.redeemed + N);
        expect.soft(after.available, `available should go down by ${N}`).toBe(before.available - N);
      });

      await test.step(`Voucher Settlement after: ${day}, Voucher Count ${N} has Redeem Count +1`, async () => {
        const target = groupKey(day, N);
        let rows = await settlementRows(settlement);
        // Settlement may lag the redeem a little: retry a few times.
        for (let i = 0; i < 5 && (byGroup(rows.api).get(target) ?? 0) === (settleBefore.get(target) ?? 0); i++) {
          await page.waitForTimeout(10_000);
          rows = await settlementRows(settlement);
        }
        const after = byGroup(rows.api);
        console.log(`[E2E] ${target}: Redeem Count ${settleBefore.get(target) ?? 0} -> ${after.get(target) ?? 0}`);
        await attachScreenshot(testInfo, { page, baseName, label: 'settlement-after', fullPage: false });
        expect(after.get(target) ?? 0, `Redeem Count for ${target}`).toBe((settleBefore.get(target) ?? 0) + 1);
        const changed = [...new Set([...settleBefore.keys(), ...after.keys()])].filter(
          (k) => k !== target && (settleBefore.get(k) ?? 0) !== (after.get(k) ?? 0)
        );
        expect.soft(changed, 'other Settlement rows should not change').toEqual([]);

        // New columns, once deployed. Different amounts on one date are
        // separate rows, so prefer the row with the Maintenance amount.
        const allowed = (await knownDenominations(page)).get(MERCHANT) ?? new Set<number>();
        const candidates = rows.ui.filter(
          (r) => r['Date'] === day && merchantKey(r['Merchant']) === MERCHANT && r['Voucher Count'] === String(N)
        );
        const uiRow =
          candidates.find((r) => allowed.has(toCentavos(r['Voucher Denomination'] ?? ''))) ?? candidates[0];
        expect(uiRow, `table row for ${target}`).toBeDefined();
        if (!uiRow || !('Voucher Denomination' in uiRow)) {
          testInfo.annotations.push({ type: 'note', description: 'Voucher Denomination not on the page yet: denomination checks skipped' });
          console.log('[E2E] Voucher Denomination column not on the page yet: skipping denomination checks');
          return;
        }
        const allowedText = [...allowed].map((c) => (c / 100).toFixed(2)).join(', ');
        const denom = toCentavos(uiRow['Voucher Denomination']);
        const redeemCount = Number(uiRow['Redeem Count'].replace(/,/g, ''));
        const amount = toCentavos(uiRow['Transaction Amount']);
        console.log(
          `[E2E] row: Denomination ${uiRow['Voucher Denomination']} (Maintenance ${allowedText}), Voucher Count ${N}, Redeem Count ${redeemCount}, Transaction Amount ${uiRow['Transaction Amount']} (expected ${((denom * N * redeemCount) / 100).toFixed(2)}); ${candidates.length} row(s) for ${target}`
        );
        expect.soft(allowed.has(denom), `Voucher Denomination ${uiRow['Voucher Denomination']} should be ${MERCHANT}'s Maintenance value (${allowedText})`).toBe(true);
        expect.soft(amount, 'Transaction Amount = Denomination x Voucher Count x Redeem Count').toBe(denom * N * redeemCount);
      });
    }
  );
});
