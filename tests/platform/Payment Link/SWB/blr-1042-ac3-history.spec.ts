// tests/platform/Payment Link/SWB/blr-1042-ac3-history.spec.ts
//
// BLR-1042 AC3 — Transaction history (Platform, super admin) for the foreign
// pay that was NOT posted. Re-checkable without paying.
//
// Run:
//   BLR1042_USD_REF=B261207033552598TW2B BLR1042_PHP_REF=B2612070336599AXIUPS \
//   npx playwright test "tests/platform/Payment Link/SWB/blr-1042-ac3-history.spec.ts" \
//     --project=chromium-admin --no-deps --retries=0 --workers=1
import { test, expect } from '@playwright/test';
import { TransactionPage } from '../../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { attachScreenshot } from '../../../../utils/attachScreenshot';

const USD_REF = process.env.BLR1042_USD_REF ?? '';
const PHP_REF = process.env.BLR1042_PHP_REF ?? '';

test('BLR-1042 AC3 — Transaction history shows Transaction Failed for the foreign pay on an already-paid PRN', async ({ page }, testInfo) => {
  testInfo.setTimeout(300_000);
  expect(USD_REF, 'set BLR1042_USD_REF').toMatch(/^B\d{12}/);
  const tx = new TransactionPage(page);
  await tx.openTransactionList();

  for (const [ref, label] of [[USD_REF, 'usd-not-posted'], [PHP_REF, 'php-posted']] as const) {
    if (!ref) continue;
    await tx.searchByReference(ref);
    const row = page.locator('#transactionTable tbody tr', { hasText: ref });
    const text = (await row.innerText()).replace(/\s+/g, ' ');
    console.log(`[BLR-1042 AC3 history] ${label} ${ref}: ${text}`);
    // Headers of the cloned DataTables header; scroll so Reference..Status columns show.
    const headers = await page.locator('.dataTables_scrollHead thead th').allInnerTexts();
    console.log(`[BLR-1042 AC3 history] headers: ${JSON.stringify(headers.map((h) => h.trim()))}`);
        const statusIdx = headers.findIndex((h) => /^Status$/i.test(h.trim()));
    if (statusIdx >= 0) await row.locator('td').nth(statusIdx).evaluate((td: any) => td.scrollIntoView({ inline: 'end', block: 'center' }));
    await attachScreenshot(testInfo, { page, baseName: `BLR-1042-AC3-8-history-${label}`, fullPage: false });
    if (label === 'usd-not-posted') expect.soft(text, 'Transaction Failed').toMatch(/fail/i);
  }
});
