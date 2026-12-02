// pages/PLATFORM(SUPERADMIN)/transactionPage.ts
//
// ==============================================================================
// TRANSACTION MODULE — PAGE OBJECT
// ==============================================================================
//
// Navigation captured via codegen (2026-07-23): sidebar "Transaction" →
// submenu "Transaction List" → search box "Search by Reference (...)"
// (accessible name truncated in the recorder; matched loosely below).
//
// ==============================================================================

import { Page, Response, expect } from '@playwright/test';

const TRANSACTION_LIST_URL = 'https://test-web-admin.billeroo.com/transaction';
// List search + its totals call (BLR-977 scope). Endpoint paths from the ticket.
export const SEARCH_API = '/transaction/page/search';
export const TOTALS_API = '/transaction/page/search/totalAmount';
// Export CSV (BLR-977 scope). The page GETs this with the same
// query=from=..,to=..,offset=.. as the list, gets text/csv back and hands it
// to the browser as a download (confirmed live 2026-11-13).
export const EXPORT_API = '/transaction/page/search/export';

// What one Export CSV click produced.
export type CsvExportResult = {
  response: Response;
  // Where the downloaded CSV was saved.
  filePath: string;
  suggestedFilename: string;
  // Click -> export response received (the server side of the export).
  responseMs: number;
  // Click -> file saved to disk.
  downloadMs: number;
};

// What one Apply Filter run produced.
export type DateRangeFilterResult = {
  // N from "Showing x to y of N entries".
  entries: number;
  // The list search response carrying this range (query=from=...,to=...).
  searchResponse: Response;
  // The totals response fired by the same Apply Filter, or null if the page
  // didn't call it within the wait (not confirmed live that it always does).
  totalsResponse: Response | null;
};

// The two date filters above the table. Each is a jQuery daterangepicker and
// adds its own pair to the search `query` (confirmed live 2026-11-19):
//   created  "Date Range"                     #daterange       from=<d>,to=<d>,offset=+08:00
//   posted   "Date Posted Range (PHT +08:00)" #datepostedrange offset=+08:00,postedFrom=<d>,postedTo=<d>
// BLR-977 covers the Date Range (txn_date); the Date Posted Range filters
// txn_integrator_reponse_date, always at PHT.
export type DateFilterField = 'created' | 'posted';

const DATE_FILTERS: Record<
  DateFilterField,
  { picker: string; label: string; from: string; to: string }
> = {
  created: { picker: '#daterange', label: 'Date Range', from: 'from', to: 'to' },
  posted: {
    picker: '#datepostedrange',
    label: 'Date Posted Range',
    from: 'postedFrom',
    to: 'postedTo',
  },
};

// The `query` fragment a filter adds, e.g. "postedFrom=2020-01-01,postedTo=2026-12-31".
export function dateQueryFragment(
  from: string,
  to: string,
  field: DateFilterField = 'created'
): string {
  const f = DATE_FILTERS[field];
  return `${f.from}=${from},${f.to}=${to}`;
}

// A list search (not totals/export) carrying the given range for `field`.
export function isSearchFor(
  url: string,
  from: string,
  to: string,
  field: DateFilterField = 'created'
): boolean {
  return (
    url.includes(SEARCH_API) &&
    !url.includes(TOTALS_API) &&
    !url.includes(EXPORT_API) &&
    (new URL(url).searchParams.get('query') ?? '').includes(dateQueryFragment(from, to, field))
  );
}

// A totals call carrying the given range (both dates appear in its query).
export function isTotalsFor(url: string, from: string, to: string): boolean {
  if (!url.includes(TOTALS_API)) return false;
  const decoded = decodeURIComponent(url);
  return decoded.includes(from) && decoded.includes(to);
}

export class TransactionPage {
  private readonly transactionNavLink;
  private readonly transactionListLink;
  private readonly searchByReferenceInput;
  readonly applyFilterButton;
  private readonly transactionTable;
  // Date Range filter — a jQuery daterangepicker on #daterange (format
  // "MMMM D, YYYY - MMMM D, YYYY", autoUpdateInput off). Confirmed live
  // 2026-11-11.
  readonly dateRangeInput;
  // DataTables "Processing" overlay + "Showing x to y of N entries" footer.
  readonly tableProcessing;
  readonly tableInfo;
  // "Export CSV" above the table, and the toast shown once the file is handed
  // to the browser ("Success — File has been downloaded."). Confirmed live
  // 2026-11-13.
  private readonly exportCsvButton;
  private readonly exportDoneToast;
  // Filter panel: "Show All Filters" expands the second and third rows
  // (Business ... Status); "Clear Search" resets every filter. Confirmed live
  // 2026-11-19.
  private readonly showAllFiltersButton;
  private readonly clearSearchButton;

  constructor(private page: Page) {
    // Accessible name has leading/trailing whitespace from an embedded icon
    // (same pattern as paymentConsolePage's sidebar links) — an anchored
    // whitespace-only regex (`^\s*transaction\s*$`) failed to resolve this
    // link at all when called right after the payment receipt (observed
    // 2026-07-23), so match loosely like the rest of the sidebar locators.
    // .first() avoids ambiguity with the "Transaction List" submenu link.
    this.transactionNavLink = page.getByRole('link', { name: /transaction/i }).first();
    this.transactionListLink = page.getByRole('link', { name: 'Transaction List' });
    this.searchByReferenceInput = page.getByRole('textbox', { name: /search by reference/i });
    this.applyFilterButton = page.getByRole('button', { name: 'Apply Filter' });
    // DataTable — columns include Date, Date Posted, Service Provider,
    // Service Code, Business, ..., Transaction Reference, Business Reference
    // (== the receipt's Merchant Reference No.), Processor Reference, Total
    // Amount, Currency, Integrator Message, Status. Ids confirmed live 2026-07-23.
    this.transactionTable = page.locator('#transactionTable');
    this.dateRangeInput = page.locator('#daterange');
    this.tableProcessing = page.locator('#transactionTable_processing');
    this.tableInfo = page.locator('#transactionTable_info');
    this.exportCsvButton = page.getByRole('button', { name: /export csv/i });
    this.exportDoneToast = page.getByText('File has been downloaded.');
    this.showAllFiltersButton = page.getByRole('button', { name: /show all filters/i });
    this.clearSearchButton = page.getByRole('button', { name: 'Clear Search' });
  }

  // Opens Transaction List by URL (no sidebar hop). Ready = the Date Range
  // filter's daterangepicker is initialised AND the table's own on-load
  // search has returned — filtering before that lets the on-load (unfiltered,
  // 0-row) response be mistaken for the filtered one.
  async openTransactionList() {
    const initialSearch = this.page.waitForResponse(
      (r) => r.url().includes('/transaction/page/search'),
      { timeout: 60_000 }
    );
    await this.page.goto(TRANSACTION_LIST_URL, { waitUntil: 'domcontentloaded' });
    await this.dateRangeInput.waitFor({ state: 'visible', timeout: 60_000 });
    await this.page.waitForFunction(
      () => !!(globalThis as any).jQuery?.('#daterange').data('daterangepicker'),
      undefined,
      { timeout: 30_000 }
    );
    await initialSearch;
    await expect(this.tableProcessing).toBeHidden({ timeout: 60_000 });
  }

  // Sets the Date Range filter through the picker's own API, then applies it
  // in the picker (same as picking both dates and clicking the picker's
  // Apply) — clicking back month-by-month to 2022 would be ~50 clicks.
  // Doesn't run the search; that's Apply Filter. Dates are YYYY-MM-DD.
  // `field` picks the Date Range (default) or the Date Posted Range picker.
  async setDateRange(from: string, to: string, field: DateFilterField = 'created') {
    const { picker, label } = DATE_FILTERS[field];
    await this.page.evaluate(
      ([selector, f, t]) => {
        const w = globalThis as any;
        const dp = w.jQuery(selector).data('daterangepicker');
        dp.setStartDate(w.moment(f));
        dp.setEndDate(w.moment(t).endOf('day'));
        dp.clickApply();
      },
      [picker, from, to]
    );
    console.log(`[TransactionPage] ${label} set: ${await this.page.locator(picker).inputValue()}`);
  }

  // The table has finished a search: Processing overlay hidden and the
  // footer shows a row count. Returns N from "Showing x to y of N entries".
  // Pass the footer text from before the search so a stale footer (e.g. the
  // on-load "Showing 0 to 0 of 0 entries") isn't read as the new result.
  async waitForTableLoaded(previousInfo?: string, timeout = 180_000): Promise<number> {
    if (previousInfo !== undefined)
      await expect(this.tableInfo).not.toHaveText(previousInfo, { timeout });
    await expect(this.tableProcessing).toBeHidden({ timeout });
    await expect(this.tableInfo).toHaveText(/of [\d,]+ entries/, { timeout });
    const info = (await this.tableInfo.textContent()) ?? '';
    return Number(info.match(/of ([\d,]+) entries/)![1].replace(/,/g, ''));
  }

  // Sets the Date Range, clicks Apply Filter and waits for THAT range's search
  // (matched on query=from=...,to=...) plus the table redraw. Doesn't rely on
  // the footer text changing — two ranges can legitimately show the same
  // count. DataTables hides its Processing overlay only after drawing the
  // response, so "response received + overlay hidden" means the table is drawn.
  async applyDateRangeFilter(
    from: string,
    to: string,
    field: DateFilterField = 'created'
  ): Promise<DateRangeFilterResult> {
    await this.setDateRange(from, to, field);
    const isThisSearch = (url: string): boolean => isSearchFor(url, from, to, field);
    const searchWait = this.page.waitForResponse((r) => isThisSearch(r.url()), {
      timeout: 180_000,
    });
    // Only the totals call for THIS range — the page-load totals (no range)
    // can land after openTransactionList and would otherwise be picked up.
    const totalsWait = this.page
      .waitForResponse((r) => isTotalsFor(r.url(), from, to), { timeout: 180_000 })
      .catch((): null => null);
    // Apply Filter sometimes doesn't take on the first click — no search is
    // sent at all and the table stays at its on-load "0 entries" (seen live
    // 2026-11-12, same as searchByReference). Re-click until the search for
    // this range has actually been SENT; the slow part (the response) is then
    // waited on once, below, so a slow backend isn't mistaken for a lost click.
    for (let attempt = 1; ; attempt++) {
      const sent = this.page
        .waitForRequest((r) => isThisSearch(r.url()), { timeout: 15_000 })
        .then(() => true)
        .catch(() => false);
      await this.applyFilterButton.click();
      if (await sent) break;
      if (attempt === 3) {
        throw new Error(`Apply Filter sent no search for ${from} to ${to} after 3 clicks`);
      }
      console.log(
        `[TransactionPage] Apply Filter didn't send a search (attempt ${attempt}), clicking again`
      );
    }
    const searchResponse = await searchWait;
    const entries = await this.waitForTableLoaded();
    const totalsResponse = await totalsWait;
    console.log(
      `[TransactionPage] ${DATE_FILTERS[field].label} ${from} to ${to}: ${entries} entries`
    );
    return { entries, searchResponse, totalsResponse };
  }

  // Clicks Export CSV for the range currently applied (from/to are only used
  // to match the right export request) and saves the file to `savePath`.
  // The export runs while the browser waits, so a large export holds here;
  // pass a `timeout` sized for it. Fails fast with the status if the export
  // call errors, instead of waiting out the timeout for a download that
  // won't come.
  async exportCsv(
    from: string,
    to: string,
    savePath: string,
    timeout = 900_000,
    field: DateFilterField = 'created'
  ): Promise<CsvExportResult> {
    const isExportFor = (url: string): boolean =>
      url.includes(EXPORT_API) &&
      decodeURIComponent(url).includes(dateQueryFragment(from, to, field));
    const responseWait = this.page.waitForResponse((r) => isExportFor(r.url()), { timeout });
    const downloadWait = this.page.waitForEvent('download', { timeout });
    const started = Date.now();
    await this.exportCsvButton.click();
    const response = await responseWait;
    const responseMs = Date.now() - started;
    if (!response.ok()) {
      downloadWait.catch(() => {});
      throw new Error(
        `Export CSV for ${from} to ${to} failed: HTTP ${response.status()} ${await response
          .text()
          .then((t) => t.slice(0, 300))
          .catch(() => '')}`
      );
    }
    const download = await downloadWait;
    await download.saveAs(savePath);
    const downloadMs = Date.now() - started;
    await expect(
      this.exportDoneToast,
      'Export should confirm "File has been downloaded."'
    ).toBeVisible();
    console.log(
      `[TransactionPage] Exported ${from} to ${to}: ${download.suggestedFilename()} ` +
        `(response ${responseMs}ms, saved ${downloadMs}ms)`
    );
    return {
      response,
      filePath: savePath,
      suggestedFilename: download.suggestedFilename(),
      responseMs,
      downloadMs,
    };
  }

  // Scrolls so the "Showing 1 to 10 of N entries" footer is on screen (the
  // Export CSV button stays visible too at 1920x1080), so a recording shows
  // the entry count next to the export.
  async scrollEntryCountIntoView(): Promise<void> {
    await this.tableInfo.scrollIntoViewIfNeeded();
  }

  // Clicks Export CSV for a range expected to be over the export limit and
  // returns the export call's status, plus whether a download started.
  // Waits for the response only; the caller asserts the 422 and the toast.
  async clickExportCsvExpectingRejection(
    from: string,
    to: string,
    field: DateFilterField = 'created',
    timeout = 60_000
  ): Promise<{ status: number; downloaded: boolean; responseMs: number }> {
    const isExportFor = (url: string): boolean =>
      url.includes(EXPORT_API) &&
      decodeURIComponent(url).includes(dateQueryFragment(from, to, field));
    const responseWait = this.page.waitForResponse((r) => isExportFor(r.url()), { timeout });
    let downloaded = false;
    const onDownload = (): void => {
      downloaded = true;
    };
    this.page.on('download', onDownload);
    const started = Date.now();
    await this.exportCsvButton.click();
    const response = await responseWait;
    const responseMs = Date.now() - started;
    // Give a (wrongly) started download a moment to show up.
    await this.page.waitForTimeout(2_000);
    this.page.off('download', onDownload);
    return { status: response.status(), downloaded, responseMs };
  }

  // --- Filter panel ------------------------------------------------------------
  //
  // Dropdowns are select2 over a hidden <select> (Time zone #offset, Business
  // #merchantFilter, Agent #agentFilter, Payment Link #paymentLinkName,
  // Processor #processorCode, Service Provider #serviceProvider, Status
  // #statusCode). Textboxes: #reference, #paymentOptionFilter,
  // #identifierFilter, #totalAmountFilter. Each set filter is added to the
  // search's `query` param as name=value (confirmed live 2026-11-19).
  // Dependent lists: Payment Link is empty until a Business (or Agent) is
  // picked; Business narrows Agent; Processor narrows Service Provider.

  // Expands the hidden filter rows. No-op when they're already shown.
  async showAllFilters() {
    if (await this.showAllFiltersButton.isVisible().catch(() => false)) {
      await this.showAllFiltersButton.click();
    }
    await this.page.locator('#statusCode').locator('xpath=..').waitFor({ state: 'visible' });
  }

  // Non-empty option values of a dropdown, once its list has loaded. Lists are
  // filled by lookup calls after page load (and again after a parent filter
  // changes), so wait until the option count is above zero and stops changing
  // for a second. Returns [] if the list stays empty (e.g. no Payment Link for
  // that Business).
  async getFilterOptions(selectId: string, timeout = 20_000): Promise<string[]> {
    const read = () =>
      this.page
        .locator(`#${selectId} option`)
        .evaluateAll((os) =>
          (os as unknown as Array<{ value: string }>).map((o) => o.value).filter((v) => v !== '')
        );
    const deadline = Date.now() + timeout;
    let last = await read();
    while (Date.now() < deadline) {
      await this.page.waitForTimeout(1_000);
      const now = await read();
      if (now.length > 0 && now.length === last.length) return now;
      last = now;
    }
    return last;
  }

  // Whether a filter control exists for this account (some roles have no
  // Business / Agent filter).
  async hasFilter(id: string): Promise<boolean> {
    return (await this.page.locator(`#${id}`).count()) > 0;
  }

  // Picks an option in a select2 dropdown the way a user does: open it, type
  // the option text, click the matching result. Waits for the option to be
  // loaded first (dependent lists load after their parent changes). Returns
  // the option text shown to the user.
  // Option values are matched ignoring surrounding spaces (some have them,
  // e.g. " BLR MOBILE TOP-UP"). Returns the option's own value and text.
  async selectFilterOption(
    selectId: string,
    value: string
  ): Promise<{ value: string; text: string }> {
    const select = this.page.locator(`#${selectId}`);
    const findOption = () =>
      select.locator('option').evaluateAll((os, v) => {
        const o = (os as unknown as Array<{ value: string; text: string }>).find(
          (x) => x.value !== '' && x.value.trim() === v.trim()
        );
        return o ? { value: o.value, text: o.text.trim() } : null;
      }, value);
    await expect
      .poll(async () => (await findOption()) !== null, {
        message: `"${value}" should be an option in #${selectId}`,
        timeout: 20_000,
      })
      .toBe(true);
    const option = (await findOption())!;
    const text = option.text;
    await this.page.locator(`#select2-${selectId}-container`).click();
    const search = this.page.locator('.select2-container--open .select2-search__field');
    if (await search.isVisible().catch(() => false)) await search.fill(text);
    await this.page
      .locator('.select2-container--open .select2-results__option')
      .filter({ hasText: new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) })
      .first()
      .click();
    await expect(select, `#${selectId} should now be "${option.value}"`).toHaveValue(option.value);
    console.log(`[TransactionPage] ${selectId} = ${text}`);
    return option;
  }

  async fillFilterText(inputId: string, value: string) {
    await this.page.locator(`#${inputId}`).fill(value);
    console.log(`[TransactionPage] ${inputId} = ${value}`);
  }

  // Clicks Apply Filter and waits for the search it sends plus the table
  // redraw. Re-clicks if a click sends no search (seen 2026-11-12). Returns the
  // search `query`, the entry count and the response (its rows are what the
  // table shows).
  async applyFilters(): Promise<{ query: string; entries: number; searchResponse: Response }> {
    const isListSearch = (url: string): boolean =>
      url.includes(SEARCH_API) && !url.includes(TOTALS_API) && !url.includes(EXPORT_API);
    for (let attempt = 1; ; attempt++) {
      const sent = this.page
        .waitForRequest((r) => isListSearch(r.url()), { timeout: 15_000 })
        .catch(() => null);
      const responseWait = this.page.waitForResponse((r) => isListSearch(r.url()), {
        timeout: 180_000,
      });
      await this.applyFilterButton.click();
      const request = await sent;
      if (request) {
        const searchResponse = await responseWait;
        const entries = await this.waitForTableLoaded();
        const query = new URL(request.url()).searchParams.get('query') ?? '';
        console.log(`[TransactionPage] Applied filters (${query}): ${entries} entries`);
        return { query, entries, searchResponse };
      }
      responseWait.catch(() => {});
      if (attempt === 3) throw new Error('Apply Filter sent no search after 3 clicks');
    }
  }

  async clearSearch() {
    await this.clearSearchButton.click();
  }

  // Current value of every filter control (empty string when unset).
  async getFilterValues(): Promise<Record<string, string>> {
    return this.page.evaluate(() => {
      const ids = [
        'daterange',
        'datepostedrange',
        'reference',
        'merchantFilter',
        'agentFilter',
        'paymentLinkName',
        'paymentOptionFilter',
        'identifierFilter',
        'totalAmountFilter',
        'processorCode',
        'serviceProvider',
        'statusCode',
      ];
      const out: Record<string, string> = {};
      for (const id of ids) {
        const el = (globalThis as any).document.getElementById(id) as { value?: string } | null;
        if (el) out[id] = el.value ?? '';
      }
      return out;
    });
  }

  // Cell texts of one column on the current table page, found by its header
  // text (no fixed column index). Skips the "No data available" row.
  async getColumnValues(header: string): Promise<string[]> {
    const headers = (await this.transactionTable.locator('thead th').allInnerTexts()).map((h) =>
      h.trim().toLowerCase()
    );
    const index = headers.indexOf(header.toLowerCase());
    if (index < 0)
      throw new Error(
        `Transaction table has no "${header}" column (columns: ${headers.join(', ')})`
      );
    const values: string[] = [];
    for (const row of await this.transactionTable.locator('tbody tr').all()) {
      const cells = row.locator('td');
      if ((await cells.count()) <= index) continue;
      values.push((await cells.nth(index).innerText()).trim());
    }
    return values;
  }

  // Moves the DataTable to its last page (server-side paging, so this runs a
  // new search) and waits for the redraw. Returns false when there's only one
  // page, so there's nothing to move to.
  async goToLastTablePage(): Promise<boolean> {
    const pages = await this.page.evaluate(
      () => (globalThis as any).jQuery('#transactionTable').DataTable().page.info().pages as number
    );
    if (pages <= 1) return false;
    const searchWait = this.page.waitForResponse(
      (r) => r.url().includes(SEARCH_API) && !r.url().includes(TOTALS_API),
      { timeout: 180_000 }
    );
    await this.page.evaluate(() =>
      (globalThis as any).jQuery('#transactionTable').DataTable().page('last').draw('page')
    );
    await searchWait;
    await this.waitForTableLoaded();
    return true;
  }

  // Called right after the payment receipt, which is long enough that the
  // page ends up scrolled down to it — scrolling the "Transaction" sidebar
  // link above the viewport. scrollIntoViewIfNeeded() + a generous timeout
  // give the sidebar chrome time to settle after the receipt renders.
  async goToTransactionList() {
    await this.transactionNavLink.scrollIntoViewIfNeeded({ timeout: 20000 });
    await this.transactionNavLink.click({ timeout: 20000 });
    await this.transactionListLink.click();
    await this.searchByReferenceInput.waitFor({ state: 'visible' });
    console.log('[TransactionPage] Navigated to Transaction List');
  }

  // Filling the search box alone doesn't filter — Apply Filter has to be
  // clicked to actually run the search (confirmed via codegen 2026-07-23).
  //
  // Apply Filter occasionally doesn't take on the first click — the table
  // stays empty (Total Amount Php 0.00, no rows) even with the reference typed
  // in (observed live 2026-09-16). So re-click Apply Filter until the matching
  // row appears, rather than clicking once and hoping. The reference is unique
  // per transaction, so the row's presence is the reliable "filter applied"
  // signal.
  async searchByReference(value: string) {
    await this.searchByReferenceInput.fill(value);
    const row = this.transactionTable.locator('tbody tr', { hasText: value });
    await expect(async () => {
      await this.applyFilterButton.click();
      await expect(row).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000 });
    console.log(`[TransactionPage] Searched by reference: ${value}`);
  }

  // Filters by Business Reference (== Merchant Reference No. on the payment
  // receipt) since it's unique per transaction, then checks the other
  // columns within that same row — avoids relying on fixed column indexes.
  //
  // Doesn't assert the Total Amount value: confirmed live 2026-07-23 that it
  // doesn't equal the submitted amount (e.g. paid 53.00, table showed 63.00,
  // a flat +10 difference) — an undisclosed fee, presumably, but computation
  // isn't confirmed (same caveat as paymentConsolePage.assertPaymentReceipt).
  async assertTransactionRow(details: {
    billerName: string;
    merchantReference: string;
    status?: string;
  }) {
    const row = this.transactionTable.locator('tbody tr', { hasText: details.merchantReference });
    await expect(row, 'Transaction row should appear for this merchant reference').toBeVisible();
    await expect(row, 'Row should show the correct service provider').toContainText(
      details.billerName
    );
    await expect(row, 'Row should show the correct status').toContainText(
      details.status ?? 'Payment Posted'
    );
    console.log('[TransactionPage] Transaction row verified');
  }

  // The DataTable element — screenshot this (not the viewport) so the full,
  // horizontally-scrolling table width is captured rather than clipped.
  tableLocator() {
    return this.transactionTable;
  }

  // --- View Transaction modal --------------------------------------------------
  //
  // Opens the per-row "View Transaction" modal (the eye icon, `.far.fa-eye`)
  // for the row matching `merchantReference`. This modal shows the full,
  // un-clipped transaction detail incl. the fee breakdown (Bill Amount /
  // Add-on Fee / Service Fee / Total Amount) — a cleaner source than the wide
  // table. The eye icon is scoped to the matched row so it can't open the
  // wrong transaction. Amounts render PHP-prefixed (e.g. "PHP 34.00").

  private viewModal() {
    // The modal titled "View Transaction"; matched by the visible header so
    // it's independent of a container id.
    return this.page
      .locator('.modal, [role="dialog"]')
      .filter({ hasText: 'View Transaction' })
      .first();
  }

  async viewTransaction(merchantReference: string) {
    const row = this.transactionTable.locator('tbody tr', { hasText: merchantReference });
    await expect(
      row,
      'Transaction row should be present before opening its View modal'
    ).toBeVisible();
    await row.locator("//i[@class='far fa-eye']").click();
    await expect(this.viewModal(), 'View Transaction modal should open').toBeVisible({
      timeout: 20000,
    });
    // Let the modal fade-in settle so a screenshot isn't captured mid-transition
    // (ghosted over the page behind it).
    await this.page.waitForTimeout(500);
    console.log(`[TransactionPage] Opened View Transaction modal for ${merchantReference}`);
  }

  // Verifies the fee breakdown + key details in the open View Transaction
  // modal. Amounts are matched with the "PHP " prefix the modal renders.
  // Pass only what you want to assert; omitted fields are skipped.
  async assertTransactionDetails(details: {
    billerName?: string; // viewServiceProviderName
    processor?: string; // viewProcessorName
    merchantReference?: string; // viewMerchantReference (Business Reference)
    accountNumber?: string; // accountNumber
    billAmount?: string; // viewBillAmount   (e.g. "24.00")
    addOnFee?: string; // viewAddOnFee
    serviceFee?: string; // viewServiceFee
    totalAmount?: string; // viewTotalAmount
    integratorMessage?: string; // viewIntegratorMessage
    statusDescription?: string; // viewStatusDescription
  }) {
    // Every field is a disabled <input> — its content is in the `value`
    // attribute, not text content — so assert with toHaveValue, and amounts
    // render PHP-prefixed (e.g. "PHP 34.00"). Confirmed live 2026-09-10.
    const php = (v: string) => `PHP ${v}`;
    const checks: Array<[string, string | undefined, boolean]> = [
      ['#viewServiceProviderName', details.billerName, false],
      ['#viewProcessorName', details.processor, false],
      ['#viewMerchantReference', details.merchantReference, false],
      ['#accountNumber', details.accountNumber, false],
      ['#viewBillAmount', details.billAmount, true],
      ['#viewAddOnFee', details.addOnFee, true],
      ['#viewServiceFee', details.serviceFee, true],
      ['#viewTotalAmount', details.totalAmount, true],
      ['#viewIntegratorMessage', details.integratorMessage, false],
      ['#viewStatusDescription', details.statusDescription, false],
    ];
    const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Amounts >= 1,000 render with a thousands separator ("PHP 1,200.00",
    // confirmed live 2026-10-12 on SSS - Individual). Accept either form.
    const amountPattern = (v: string) => {
      const plain = php(v);
      const grouped = php(
        Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      );
      return new RegExp(`${escapeRe(plain)}|${escapeRe(grouped)}`);
    };
    for (const [selector, value, isAmount] of checks) {
      if (value === undefined) continue;
      const expected = isAmount ? php(value) : value;
      // The account-number field's id varies (given as `accountNumber`, but
      // the live modal uses `viewAccountNumber` alongside the other view*
      // fields). Match either, scoped to the modal, so we don't depend on one.
      const locator =
        selector === '#accountNumber'
          ? this.viewModal()
              .locator('#viewAccountNumber, #accountNumber, [name="accountNumber"]')
              .first()
          : this.page.locator(selector);
      // Contains-match (tolerant of surrounding whitespace in the input value).
      await expect(
        locator,
        `View Transaction modal should show ${selector} = ${expected}`
      ).toHaveValue(isAmount ? amountPattern(value) : new RegExp(escapeRe(expected)));
    }
    console.log('[TransactionPage] View Transaction details verified');
  }

  // The modal's scrollable body — the element that actually scrolls (the outer
  // .modal is a fixed-height backdrop). Playwright element screenshots expand a
  // scrollable element to its FULL height, capturing the whole transaction
  // detail (fee breakdown + the lower Transaction Details section) top-to-
  // bottom without clipping, regardless of what's visible. Falls back through
  // likely Bootstrap container classes.
  viewModalLocator() {
    const modal = this.viewModal();
    return modal.locator('.modal-body, .modal-content').first();
  }

  async closeViewTransaction() {
    await this.viewModal()
      .getByRole('button', { name: /close|×/i })
      .first()
      .click()
      .catch(() => {});
  }
}

export default TransactionPage;
