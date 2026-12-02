// pages/PLATFORM(SUPERADMIN)/voucherMaintenancePage.ts
//
// ==============================================================================
// VOUCHER — VOUCHER MAINTENANCE — PAGE OBJECT
// ==============================================================================
//
// Sidebar "Voucher" -> "Voucher Maintenance" (/voucher-maintenance). One row
// per merchant configuration. Confirmed live on test, admin, 2026-11-25:
//   Table   #voucherMaintenanceTable: Actions, Date Created, Facilitator,
//           Merchant, Voucher Purpose, Threshold Value, Voucher Denomination
//           (e.g. "60.00")
//   Search  GET /voucher/maintenance/page/search?...
//   No Export button.
//
// Mostly read-only: Create / Edit / Delete change shared config that other
// teams' vouchers use. One exception, editDenomination(), changes only the
// Voucher Denomination of one merchant. The BLR-1039 edge case uses it on
// "Internal voucher test" (agreed 2026-12-01), always restoring the value.
//   Edit modal  .editButton on the row -> GET /voucher/maintenance/select/<uuid>
//               fields #editMerchant (select), #editAmount (Voucher
//               Denomination, number), Save #editVoucherMaintenanceButton
//               -> PUT /voucher/maintenance/<uuid>
//   Caution     #editMerchant lists only merchants that are free, plus the
//               row's own merchant. Seen 2026-12-01: the "Internal voucher
//               test v4" row is missing its own merchant, so the modal opens
//               with no merchant. editDenomination() refuses to save when the
//               merchant isn't preselected.
//   Matching    rows are matched on the exact Merchant cell ("Internal voucher
//               test" must not match "... v4").
//
// ==============================================================================

import { Page, expect } from '@playwright/test';
import {
  dataTableEntryCount,
  dataTableRows,
  setDataTablePageLength,
} from './voucherSettlementPage';

const VOUCHER_MAINTENANCE_URL = 'https://test-web-admin.billeroo.com/voucher-maintenance';
const MAINTENANCE_SEARCH_API = '/voucher/maintenance/page/search?';
const TABLE_ID = 'voucherMaintenanceTable';
const SELECT_API = '/voucher/maintenance/select/';
const UPDATE_API = /\/voucher\/maintenance\/[0-9a-f-]{36}(\?|$)/;

export type MaintenanceConfig = {
  merchant: string;
  facilitator: string;
  denomination: string;
  dateCreated: string;
};

export class VoucherMaintenancePage {
  constructor(private readonly page: Page) {}

  async goToVoucherMaintenance(): Promise<void> {
    const firstSearch = this.page.waitForResponse(
      (r) => r.url().includes(MAINTENANCE_SEARCH_API),
      { timeout: 120_000 }
    );
    await this.page.goto(VOUCHER_MAINTENANCE_URL, { waitUntil: 'domcontentloaded' });
    await firstSearch;
    await dataTableEntryCount(this.page);
  }

  // Every merchant configuration (puts all rows on one page first).
  async configs(): Promise<MaintenanceConfig[]> {
    const entries = await dataTableEntryCount(this.page);
    if (entries > 10) {
      await setDataTablePageLength(this.page, '1,000', MAINTENANCE_SEARCH_API);
      await dataTableEntryCount(this.page);
    }
    const rows = await dataTableRows(this.page, TABLE_ID);
    if (rows.length < Math.min(entries, 1000)) {
      throw new Error(`Voucher Maintenance: read ${rows.length} of ${entries} configurations`);
    }
    return rows.map((r) => ({
      merchant: r['Merchant'] ?? '',
      facilitator: r['Facilitator'] ?? '',
      denomination: r['Voucher Denomination'] ?? '',
      dateCreated: r['Date Created'] ?? '',
    }));
  }

  // Current Voucher Denomination of one merchant ("60.00"), exact match.
  async denominationOf(merchant: string): Promise<string> {
    const matches = (await this.configs()).filter((c) => c.merchant.trim() === merchant.trim());
    if (matches.length !== 1) {
      throw new Error(`Voucher Maintenance: ${matches.length} configurations for "${merchant}" (expected 1)`);
    }
    return matches[0].denomination;
  }

  // Edit -> Voucher Denomination = `amount` -> Save, for the one row whose
  // Merchant is exactly `merchant`. Nothing else in the form is touched.
  // Throws (without saving) if the modal does not show the row's own merchant.
  async editDenomination(merchant: string, amount: string): Promise<void> {
    await this.configs(); // every row on one page
    const row = this.page
      .locator(`#${TABLE_ID} tbody tr`)
      .filter({ has: this.page.locator('td', { hasText: new RegExp(`^\\s*${escapeRegex(merchant.trim())}\\s*$`) }) });
    await expect(row, `one Voucher Maintenance row for "${merchant}"`).toHaveCount(1);

    const selectWait = this.page.waitForResponse((r) => r.url().includes(SELECT_API), { timeout: 60_000 });
    await row.locator('.editButton').click();
    const config = await (await selectWait).json();
    const merchantSelect = this.page.locator('#editMerchant');
    await expect
      .poll(() => merchantSelect.inputValue(), {
        message: `Edit modal should preselect the merchant of "${merchant}" (not saving otherwise)`,
        timeout: 20_000,
      })
      .not.toBe('');
    const shown = (await merchantSelect.locator('option:checked').textContent())?.trim();
    if (shown !== merchant.trim()) {
      throw new Error(`Edit modal shows merchant "${shown}", expected "${merchant}": not saving`);
    }
    const amountInput = this.page.locator('#editAmount');
    await expect(amountInput).toHaveValue(String(config.amount));
    await amountInput.fill(amount);

    const putWait = this.page.waitForResponse(
      (r) => r.request().method() === 'PUT' && UPDATE_API.test(r.url()),
      { timeout: 60_000 }
    );
    await this.page.locator('#editVoucherMaintenanceButton').click();
    // A confirmation dialog may come before the PUT; confirm it if it does.
    const confirm = this.page.locator('.swal2-confirm:visible');
    let put = null as Awaited<typeof putWait> | null;
    void putWait.then((r) => (put = r), () => undefined);
    for (let i = 0; i < 30 && !put; i++) {
      if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => undefined);
      await this.page.waitForTimeout(500);
    }
    const response = put ?? (await putWait);
    const body = await response.text().catch(() => '');
    if (!response.ok()) throw new Error(`Save Voucher Maintenance "${merchant}": HTTP ${response.status()} ${body.slice(0, 300)}`);
    console.log(`[VoucherMaintenancePage] "${merchant}" Voucher Denomination ${config.amount} -> ${amount} (HTTP ${response.status()})`);
    // Close the success dialog, if any, and reload so the table shows the value.
    if (await confirm.isVisible().catch(() => false)) await confirm.click().catch(() => undefined);
    await this.goToVoucherMaintenance();
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default VoucherMaintenancePage;
