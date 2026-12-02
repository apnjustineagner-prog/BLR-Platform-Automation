// pages/PLATFORM(SUPERADMIN)/voucherPaymentPage.ts
//
// ==============================================================================
// VOUCHER — VOUCHER PAYMENT LIST — PAGE OBJECT (BLR-1031)
// ==============================================================================
//
// Sidebar "Voucher" -> "Voucher Payment" (/voucher-payment). Confirmed live on
// test, admin, 2026-11-24:
//   Filters    Date Range #daterange (jQuery daterangepicker), Time zone
//              #offset, Merchant #accountCredentialName, Agent #companyCode,
//              Voucher Payment Status #voucherPaymentStatus (all select2),
//              Payment Order Reference #invoiceReference, Reference Number
//              #referenceNumber. Apply Filter #filterBtn.
//   Search     GET /voucher/payment/page/search?...&query=<filters>
//              e.g. from>=2026-11-01,to<=2026-11-30,voucherPaymentStatus=PROCESSING,offset=+00:00
//   Export     "Export" opens a menu (Excel, CSV). Both are built server-side:
//              GET /voucher/payment/page/search/export?format=csv|xlsx&query=<same filters>
//              and the browser saves the file; toast "File has been downloaded."
//
// ==============================================================================

import { Locator, Page, Response, expect } from '@playwright/test';

const VOUCHER_PAYMENT_URL = 'https://test-web-admin.billeroo.com/voucher-payment';
export const VOUCHER_SEARCH_API = '/voucher/payment/page/search?';
export const VOUCHER_EXPORT_API = '/voucher/payment/page/search/export';

export type VoucherSelectId = 'accountCredentialName' | 'companyCode' | 'voucherPaymentStatus';

// Export menu items and the `format` each sends.
export type VoucherExportFormat = 'CSV' | 'Excel';
export const VOUCHER_EXPORT_FORMATS: Record<VoucherExportFormat, { param: string; ext: string }> = {
  CSV: { param: 'csv', ext: 'csv' },
  Excel: { param: 'xlsx', ext: 'xlsx' },
};

export type VoucherExportResult = {
  response: Response;
  filePath: string;
  suggestedFilename: string;
  // Click on the menu item -> export response received.
  responseMs: number;
  // Click on the menu item -> file saved.
  downloadMs: number;
};

export class VoucherPaymentPage {
  private readonly page: Page;
  private readonly dateRangeInput: Locator;
  private readonly applyFilterButton: Locator;
  private readonly tableInfo: Locator;
  private readonly tableProcessing: Locator;
  private readonly exportButton: Locator;
  private readonly exportMenu: Locator;
  private readonly exportDoneToast: Locator;

  constructor(page: Page) {
    this.page = page;
    this.dateRangeInput = page.locator('#daterange');
    this.applyFilterButton = page.getByRole('button', { name: 'Apply Filter' });
    this.tableInfo = page.locator('.dataTables_info');
    this.tableProcessing = page.locator('.dataTables_processing');
    // DataTables "Export" collection button above the table (not the sidebar link).
    this.exportButton = page.locator('.dt-buttons').getByRole('button', { name: /export/i });
    // Menu opened by Export. Its items aren't found by button role + name
    // (live 2026-11-24), so items are matched by text inside it.
    this.exportMenu = page.locator('.dt-button-collection');
    this.exportDoneToast = page.getByText('File has been downloaded.');
  }

  // Opens the Voucher Payment list and waits for its first search and the
  // date picker to be ready.
  async goToVoucherPayment(): Promise<void> {
    const firstSearch = this.page.waitForResponse((r) => r.url().includes(VOUCHER_SEARCH_API), {
      timeout: 120_000,
    });
    await this.page.goto(VOUCHER_PAYMENT_URL, { waitUntil: 'domcontentloaded' });
    await this.dateRangeInput.waitFor({ state: 'visible', timeout: 60_000 });
    await this.page.waitForFunction(
      () => !!(globalThis as any).jQuery?.('#daterange').data('daterangepicker'),
      undefined,
      { timeout: 30_000 }
    );
    await firstSearch;
    await this.getEntryCount();
  }

  // Sets the Date Range through the picker's API (same as picking both dates
  // and clicking the picker's Apply). Dates are YYYY-MM-DD.
  async selectDateRange(from: string, to: string): Promise<void> {
    await this.page.evaluate(
      ([f, t]) => {
        const w = globalThis as any;
        const dp = w.jQuery('#daterange').data('daterangepicker');
        dp.setStartDate(w.moment(f));
        dp.setEndDate(w.moment(t).endOf('day'));
        dp.clickApply();
      },
      [from, to]
    );
    console.log(`[VoucherPaymentPage] Date Range = ${await this.dateRangeInput.inputValue()}`);
  }

  // Picks a select2 option the way a user does: open, type, click the result.
  // `text` is the option text shown in the dropdown, matched exactly.
  async selectFilterOption(selectId: VoucherSelectId, text: string): Promise<string> {
    const select = this.page.locator(`#${selectId}`);
    const findValue = (): Promise<string | null> =>
      select.locator('option').evaluateAll((os, t) => {
        const o = (os as unknown as Array<{ value: string; text: string }>).find(
          (x) => x.value !== '' && x.text.trim() === t
        );
        return o ? o.value : null;
      }, text);
    await expect
      .poll(findValue, {
        message: `"${text}" should be an option in #${selectId}`,
        timeout: 20_000,
      })
      .not.toBeNull();
    const value = (await findValue())!;
    await this.page.locator(`#select2-${selectId}-container`).click();
    const search = this.page.locator('.select2-container--open .select2-search__field');
    if (await search.isVisible().catch(() => false)) await search.fill(text);
    await this.page
      .locator('.select2-container--open .select2-results__option')
      .filter({ hasText: new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) })
      .first()
      .click();
    await expect(select, `#${selectId} should now be "${text}"`).toHaveValue(value);
    console.log(`[VoucherPaymentPage] ${selectId} = ${text}`);
    return value;
  }

  // Clicks Apply Filter, waits for the search it sends and the redraw, and
  // returns N from "Showing x to y of N entries".
  async clickApplyFilter(): Promise<{ entries: number; searchResponse: Response }> {
    const searchWait = this.page.waitForResponse((r) => r.url().includes(VOUCHER_SEARCH_API), {
      timeout: 180_000,
    });
    await this.applyFilterButton.click();
    const searchResponse = await searchWait;
    const entries = await this.getEntryCount();
    const query = new URL(searchResponse.url()).searchParams.get('query') ?? '';
    console.log(`[VoucherPaymentPage] Apply Filter (query="${query}"): ${entries} entries`);
    return { entries, searchResponse };
  }

  // N from "Showing x to y of N entries" once the table has drawn (0 when the
  // footer shows no entries).
  async getEntryCount(timeout = 180_000): Promise<number> {
    await expect(this.tableProcessing).toBeHidden({ timeout });
    await expect(this.tableInfo).toHaveText(/of [\d,]+ entries|0 entries/, { timeout });
    const info = (await this.tableInfo.textContent()) ?? '';
    const m = info.match(/of ([\d,]+) entries/);
    return m ? Number(m[1].replace(/,/g, '')) : 0;
  }

  // Ids of the "File has been downloaded." toasts currently on the page.
  private async doneToastIds(): Promise<string[]> {
    return this.exportDoneToast.evaluateAll((els) =>
      els.map((el) => el.closest('[id^="toast-"]')?.id ?? '').filter(Boolean)
    );
  }

  // Scrolls so the entry count is on screen (for the recording).
  async scrollEntryCountIntoView(): Promise<void> {
    await this.tableInfo.scrollIntoViewIfNeeded();
  }

  // Export -> CSV or Excel for the filters currently applied; saves the file
  // to `savePath`. Fails with the status if the export call errors.
  async exportFile(
    format: VoucherExportFormat,
    savePath: string,
    timeout = 600_000
  ): Promise<VoucherExportResult> {
    await this.exportButton.click();
    const option = this.exportMenu.getByText(format, { exact: true });
    await expect(option, `Export menu should offer ${format}`).toBeVisible();
    const { param } = VOUCHER_EXPORT_FORMATS[format];
    const responseWait = this.page.waitForResponse(
      (r) =>
        r.url().includes(VOUCHER_EXPORT_API) &&
        new URL(r.url()).searchParams.get('format') === param,
      { timeout }
    );
    const downloadWait = this.page.waitForEvent('download', { timeout });
    const toastsBefore = await this.doneToastIds();
    const started = Date.now();
    await option.click();
    const response = await responseWait;
    const responseMs = Date.now() - started;
    if (!response.ok()) {
      downloadWait.catch(() => {});
      throw new Error(
        `Voucher Payment Export ${format} failed: HTTP ${response.status()} ${await response
          .text()
          .then((t) => t.slice(0, 300))
          .catch(() => '')}`
      );
    }
    const download = await downloadWait;
    await download.saveAs(savePath);
    const downloadMs = Date.now() - started;
    // A toast from an earlier export can still be on screen, so wait for one
    // that wasn't there before this click (toasts get a fresh id each time).
    await expect
      .poll(async () => (await this.doneToastIds()).some((id) => !toastsBefore.includes(id)), {
        message: `Export ${format} should confirm "File has been downloaded."`,
        timeout: 15_000,
      })
      .toBe(true);
    console.log(
      `[VoucherPaymentPage] Exported ${download.suggestedFilename()} (response ${responseMs}ms, saved ${downloadMs}ms)`
    );
    return {
      response,
      filePath: savePath,
      suggestedFilename: download.suggestedFilename(),
      responseMs,
      downloadMs,
    };
  }
}

export default VoucherPaymentPage;
