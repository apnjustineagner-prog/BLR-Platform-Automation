// pages/PLATFORM(SUPERADMIN)/voucherSettlementPage.ts
//
// ==============================================================================
// VOUCHER — VOUCHER SETTLEMENT LIST — PAGE OBJECT (BLR-1039)
// ==============================================================================
//
// Sidebar "Voucher" -> "Voucher Settlement" (/voucher-settlement). Confirmed
// live on test, admin, 2026-11-25 (before the denomination feature shipped):
//   Table      #voucherSettlementTable (server-side DataTables, scrollX: the
//              header is cloned, so headers are read through the DataTables
//              API, not the DOM)
//   Filters    Date Range #daterange (jQuery daterangepicker), Merchant
//              #accountCredentialName (select2). Apply Filter #filterBtn.
//              Apply with no filter is refused ("No filters selected").
//   Search     GET /voucher/page/settlement?...&query=<filters>
//              e.g. from>=2026-10-01,to<=2026-10-31,offset=+00:00
//   Buttons    Show N rows (10 / 100 / 1,000 / 10,000), Columns (colvis),
//              Copy, Export (Excel, CSV)
//   Export     Built in the browser (no API call), visible columns only,
//              from the rows loaded on the page. So Export holds the current
//              page, not every entry: set the page length first.
//              Excel: row 1 is the title "Billeroo - Voucher Settlement List",
//              row 2 the header; dates are Excel serial numbers.
//
// ==============================================================================

import { Locator, Page, Response, expect } from '@playwright/test';

const VOUCHER_SETTLEMENT_URL = 'https://test-web-admin.billeroo.com/voucher-settlement';
export const SETTLEMENT_SEARCH_API = '/voucher/page/settlement?';
const TABLE_ID = 'voucherSettlementTable';

export type SettlementExportFormat = 'CSV' | 'Excel';
export const SETTLEMENT_EXPORT_EXT: Record<SettlementExportFormat, string> = {
  CSV: 'csv',
  Excel: 'xlsx',
};

export type DataTableColumn = { title: string; visible: boolean };

// --- DataTables helpers shared with the Voucher Maintenance page -------------

// Every column of a DataTable (visible or not), in order, through its API.
export async function dataTableColumns(page: Page, tableId: string): Promise<DataTableColumn[]> {
  return page.evaluate((id) => {
    const dt = (globalThis as any).jQuery(`#${id}`).DataTable();
    const out: { title: string; visible: boolean }[] = [];
    dt.columns().every(function (this: any) {
      out.push({
        title: String(this.header().textContent ?? '').trim(),
        visible: Boolean(this.visible()),
      });
    });
    return out;
  }, tableId);
}

// Rows currently drawn in a DataTable, as { visible header -> cell text }.
export async function dataTableRows(
  page: Page,
  tableId: string
): Promise<Record<string, string>[]> {
  const headers = (await dataTableColumns(page, tableId))
    .filter((c) => c.visible)
    .map((c) => c.title);
  const cells = await page
    .locator(`#${tableId} tbody tr`)
    .evaluateAll((trs) =>
      trs
        .map((tr) =>
          Array.from(tr.querySelectorAll('td')).map((td) => ((td as { textContent: string | null }).textContent ?? '').trim())
        )
        // "No Settlement Record" placeholder row is a single cell.
        .filter((r) => r.length > 1)
    );
  return cells.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
}

// Show N rows -> pick `label` (e.g. "1,000"); waits for the search it sends
// when `searchApi` is given.
export async function setDataTablePageLength(
  page: Page,
  label: string,
  searchApi?: string
): Promise<void> {
  await page.locator('.dt-buttons .buttons-page-length').click();
  const item = page.locator('.dt-button-collection').getByText(label, { exact: true });
  await expect(item, `Page length menu should offer ${label}`).toBeVisible();
  const search = searchApi
    ? page.waitForResponse((r) => r.url().includes(searchApi), { timeout: 180_000 })
    : null;
  await item.click();
  await search;
  await closeDataTableMenu(page);
  console.log(`[DataTable] page length = ${label}`);
}

// DataTables menus leave a backdrop that blocks clicks until it's clicked.
// The backdrop can appear a moment after the menu, so retry: click it if it's
// there, else press Escape, until the menu is gone.
export async function closeDataTableMenu(page: Page): Promise<void> {
  const backdrop = page.locator('.dt-button-background');
  const menu = page.locator('.dt-button-collection');
  await expect(async () => {
    if (!(await menu.isVisible().catch(() => false))) return;
    if (await backdrop.isVisible().catch(() => false)) await backdrop.click({ force: true });
    else await page.keyboard.press('Escape');
    await expect(menu).toBeHidden({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}

// "Showing x to y of N entries" -> N once the table has drawn (0 when empty).
export async function dataTableEntryCount(page: Page, timeout = 180_000): Promise<number> {
  await expect(page.locator('.dataTables_processing')).toBeHidden({ timeout });
  const info = page.locator('.dataTables_info');
  await expect(info).toHaveText(/of [\d,]+ entries|0 entries/, { timeout });
  const m = ((await info.textContent()) ?? '').match(/of ([\d,]+) entries/);
  return m ? Number(m[1].replace(/,/g, '')) : 0;
}

// --- Page object --------------------------------------------------------------

export type SettlementExportResult = { filePath: string; suggestedFilename: string };

export class VoucherSettlementPage {
  private readonly page: Page;
  private readonly dateRangeInput: Locator;
  private readonly applyFilterButton: Locator;
  private readonly tableInfo: Locator;
  private readonly columnsButton: Locator;
  private readonly exportButton: Locator;
  private readonly menu: Locator;

  constructor(page: Page) {
    this.page = page;
    this.dateRangeInput = page.locator('#daterange');
    this.applyFilterButton = page.locator('#filterBtn');
    this.tableInfo = page.locator('.dataTables_info');
    this.columnsButton = page.locator('.dt-buttons .buttons-colvis');
    this.exportButton = page.locator('.dt-buttons').getByRole('button', { name: /export/i });
    this.menu = page.locator('.dt-button-collection');
  }

  // Opens Voucher Settlement and waits for the first search and the date
  // picker to be ready.
  async goToVoucherSettlement(): Promise<void> {
    const firstSearch = this.page.waitForResponse(
      (r) => r.url().includes(SETTLEMENT_SEARCH_API),
      { timeout: 120_000 }
    );
    await this.page.goto(VOUCHER_SETTLEMENT_URL, { waitUntil: 'domcontentloaded' });
    await this.dateRangeInput.waitFor({ state: 'visible', timeout: 60_000 });
    await this.page.waitForFunction(
      () => !!(globalThis as any).jQuery?.('#daterange').data('daterangepicker'),
      undefined,
      { timeout: 30_000 }
    );
    await firstSearch;
    await this.getEntryCount();
  }

  async getEntryCount(): Promise<number> {
    return dataTableEntryCount(this.page);
  }

  async scrollEntryCountIntoView(): Promise<void> {
    await this.tableInfo.scrollIntoViewIfNeeded();
  }

  // Every column, visible or hidden, in table order.
  async columns(): Promise<DataTableColumn[]> {
    return dataTableColumns(this.page, TABLE_ID);
  }

  async visibleColumns(): Promise<string[]> {
    return (await this.columns()).filter((c) => c.visible).map((c) => c.title);
  }

  // Rows on the current page as { header -> cell text }.
  async rows(): Promise<Record<string, string>[]> {
    return dataTableRows(this.page, TABLE_ID);
  }

  async setPageLength(label: string): Promise<void> {
    await setDataTablePageLength(this.page, label, SETTLEMENT_SEARCH_API);
    await this.getEntryCount();
  }

  // Columns menu item labels (closes the menu again).
  async columnsMenuItems(): Promise<string[]> {
    await this.columnsButton.click();
    await expect(this.menu).toBeVisible();
    const items = (await this.menu.locator('button, a').allTextContents()).map((t) => t.trim());
    await closeDataTableMenu(this.page);
    return items;
  }

  // Columns -> click `title` to show/hide it (closes the menu again).
  async toggleColumn(title: string): Promise<void> {
    await this.columnsButton.click();
    const item = this.menu.locator('button, a').filter({ hasText: new RegExp(`^\\s*${escapeRegex(title)}\\s*$`) });
    await expect(item, `Columns menu should offer "${title}"`).toBeVisible();
    await item.click();
    await closeDataTableMenu(this.page);
    console.log(`[VoucherSettlementPage] toggled column "${title}"`);
  }

  // Sets the Date Range through the picker's API (same as picking both dates
  // and clicking Apply in the picker). Dates are YYYY-MM-DD.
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
    console.log(`[VoucherSettlementPage] Date Range = ${await this.dateRangeInput.inputValue()}`);
  }

  // Picks a Merchant the way a user does: open the select2, type, click.
  // `name` is matched against the option text, trimmed (some merchant names
  // end in a space, e.g. "Quanby Legal ").
  async selectMerchant(name: string): Promise<void> {
    const select = this.page.locator('#accountCredentialName');
    const findValue = (): Promise<string | null> =>
      select.locator('option').evaluateAll((os, n) => {
        const o = (os as unknown as Array<{ value: string; text: string }>).find(
          (x) => x.value !== '' && x.text.trim() === n
        );
        return o ? o.value : null;
      }, name.trim());
    await expect
      .poll(findValue, { message: `"${name}" should be a Merchant option`, timeout: 20_000 })
      .not.toBeNull();
    const value = (await findValue())!;
    await this.page.locator('#select2-accountCredentialName-container').click();
    const search = this.page.locator('.select2-container--open .select2-search__field');
    if (await search.isVisible().catch(() => false)) await search.fill(name.trim());
    await this.page
      .locator('.select2-container--open .select2-results__option')
      .filter({ hasText: new RegExp(`^\\s*${escapeRegex(name.trim())}\\s*$`) })
      .first()
      .click();
    await expect(select, `Merchant should now be "${name}"`).toHaveValue(value);
    console.log(`[VoucherSettlementPage] Merchant = ${name}`);
  }

  // Clicks Apply Filter, waits for the search and the redraw; returns N.
  async clickApplyFilter(): Promise<{ entries: number; searchResponse: Response }> {
    const searchWait = this.page.waitForResponse(
      (r) => r.url().includes(SETTLEMENT_SEARCH_API),
      { timeout: 180_000 }
    );
    await this.applyFilterButton.click();
    const searchResponse = await searchWait;
    const entries = await this.getEntryCount();
    const query = new URL(searchResponse.url()).searchParams.get('query') ?? '';
    console.log(`[VoucherSettlementPage] Apply Filter (query="${query}"): ${entries} entries`);
    return { entries, searchResponse };
  }

  // Export -> CSV or Excel; saves the file to `savePath`. Export is built in
  // the browser, so there is no API response to wait for, only the download.
  async exportFile(format: SettlementExportFormat, savePath: string): Promise<SettlementExportResult> {
    await this.exportButton.click();
    const option = this.menu.getByText(format, { exact: true });
    await expect(option, `Export menu should offer ${format}`).toBeVisible();
    const downloadWait = this.page.waitForEvent('download', { timeout: 120_000 });
    await option.click();
    const download = await downloadWait;
    await download.saveAs(savePath);
    await closeDataTableMenu(this.page);
    console.log(`[VoucherSettlementPage] Exported ${download.suggestedFilename()}`);
    return { filePath: savePath, suggestedFilename: download.suggestedFilename() };
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export default VoucherSettlementPage;
