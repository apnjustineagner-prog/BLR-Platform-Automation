// pages/PLATFORM(SUPERADMIN)/sssReportPage.ts
//
// ==============================================================================
// SSS REPORT MODULE — PAGE OBJECT
// ==============================================================================
//
// Written 2026-12-09, BEFORE the module was deployed: no selector here has
// been seen live yet. Each element is found from a list of candidates (the
// Transaction pages' ids first, since the platform's list pages share them).
// Fix the TODO lines once the page is up, and note what was seen here with
// the date.
//
// Columns are found by header text, never by index, so the order check
// (AC 1) is the only thing that depends on the order.
//
// ==============================================================================

import { expect, type Locator, type Page } from '@playwright/test';

const BASE_URL = 'https://test-web-admin.billeroo.com';

// TODO: the module's URL. Override with SSS_REPORT_PATH until it's known.
export const SSS_REPORT_PATH = process.env.SSS_REPORT_PATH ?? '/report';

export type ReportRow = Record<string, string>;

export class SssReportPage {
  readonly table: Locator;
  readonly dateRangeInput: Locator;
  readonly applyFilterButton: Locator;
  readonly searchInput: Locator;
  readonly processing: Locator;
  readonly exportButton: Locator;
  readonly nextPageButton: Locator;

  constructor(private page: Page) {
    // TODO: confirm once deployed.
    this.table = page.locator('table.dataTable, table').filter({ has: page.locator('thead th') }).first();
    this.dateRangeInput = page.locator('#daterange, input[name="daterange"]').first();
    this.applyFilterButton = page.getByRole('button', { name: /apply filter|search|filter/i }).first();
    this.searchInput = page.locator('.dataTables_filter input, input[type="search"]').first();
    this.processing = page.locator('.dataTables_processing');
    this.exportButton = page
      .getByRole('button', { name: /^\s*export( csv| excel)?\s*$/i })
      .or(page.locator('button.buttons-excel, button.buttons-csv'))
      .first();
    this.nextPageButton = page.locator('.paginate_button.next:not(.disabled)').first();
  }

  async open(): Promise<void> {
    await this.page.goto(`${BASE_URL}${SSS_REPORT_PATH}`, { waitUntil: 'domcontentloaded' });
    await this.table.waitFor({ state: 'visible', timeout: 60_000 });
    await this.waitForTable();
  }

  async waitForTable(): Promise<void> {
    await expect(this.processing).toBeHidden({ timeout: 120_000 });
  }

  // Header texts, in order, as shown.
  async headers(): Promise<string[]> {
    return (await this.table.locator('thead th').allInnerTexts()).map((h) => h.replace(/\s+/g, ' ').trim());
  }

  // Sets the date range filter and runs the search. Dates are YYYY-MM-DD.
  // Uses the daterangepicker API when the page has one (as the Transaction
  // pages do), otherwise types the range into the field.
  async applyDateRange(from: string, to: string): Promise<void> {
    await this.dateRangeInput.waitFor({ state: 'visible', timeout: 30_000 });
    const usedPicker = await this.page.evaluate(
      ([f, t]) => {
        const w = globalThis as any;
        const dp = w.jQuery?.('#daterange').data?.('daterangepicker');
        if (!dp || !w.moment) return false;
        dp.setStartDate(w.moment(f));
        dp.setEndDate(w.moment(t).endOf('day'));
        dp.clickApply();
        return true;
      },
      [from, to]
    );
    if (!usedPicker) await this.dateRangeInput.fill(`${from} - ${to}`); // TODO: confirm the field's format
    if (await this.applyFilterButton.isVisible().catch(() => false)) await this.applyFilterButton.click();
    await this.waitForTable();
    console.log(`[SssReportPage] Date range ${from} to ${to}: ${await this.dateRangeInput.inputValue()}`);
  }

  // Every row on the current table page, keyed by header text.
  async rowsOnPage(): Promise<ReportRow[]> {
    const headers = await this.headers();
    const rows: ReportRow[] = [];
    for (const tr of await this.table.locator('tbody tr').all()) {
      const cells = (await tr.locator('td').allInnerTexts()).map((c) => c.trim());
      if (cells.length < headers.length) continue; // "No data available"
      rows.push(Object.fromEntries(headers.map((h, i) => [h, cells[i]])));
    }
    return rows;
  }

  // Every row across all table pages (for a short date range).
  async allRows(maxPages = 50): Promise<ReportRow[]> {
    const rows = await this.rowsOnPage();
    for (let p = 1; p < maxPages && (await this.nextPageButton.isVisible().catch(() => false)); p++) {
      await this.nextPageButton.click();
      await this.waitForTable();
      rows.push(...(await this.rowsOnPage()));
    }
    return rows;
  }

  // The row whose Payment Reference Number is `prn`, or null. Narrows with
  // the table's search box when there is one.
  async findRowByPrn(prn: string): Promise<{ row: ReportRow; locator: Locator } | null> {
    if (await this.searchInput.isVisible().catch(() => false)) {
      await this.searchInput.fill(prn);
      await this.page.waitForTimeout(800);
      await this.waitForTable();
    }
    const rows = await this.allRows();
    const row = rows.find((r) => r['Payment Reference Number'] === prn) ?? null;
    if (!row) return null;
    return { row, locator: this.table.locator('tbody tr', { hasText: prn }).first() };
  }

  async clearSearch(): Promise<void> {
    if (await this.searchInput.isVisible().catch(() => false)) {
      await this.searchInput.fill('');
      await this.page.waitForTimeout(800);
      await this.waitForTable();
    }
  }

  async hasExport(): Promise<boolean> {
    return this.exportButton.isVisible().catch(() => false);
  }

  // Clicks Export and saves the file under `dir`. Returns its path.
  async export(dir: string): Promise<string> {
    const download = this.page.waitForEvent('download', { timeout: 300_000 });
    await this.exportButton.click();
    const file = await download;
    const path = `${dir}/${file.suggestedFilename()}`;
    await file.saveAs(path);
    console.log(`[SssReportPage] Exported ${file.suggestedFilename()}`);
    return path;
  }
}
