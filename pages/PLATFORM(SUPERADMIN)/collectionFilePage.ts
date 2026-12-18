// pages/PLATFORM(SUPERADMIN)/collectionFilePage.ts
//
// ==============================================================================
// SETTLEMENT — COLLECTION FILE MANAGEMENT — PAGE OBJECT (BLR-1051)
// ==============================================================================
//
// /collection-file (seen 2026-12-14):
//   #daterange (daterangepicker), #processorFilter and #statusFilter (select2),
//   #filterBtn "Apply Filter", #clearFilterBtn "Clear Search", DataTables list.
// The list loads from GET /collection/page/search; each row's action history
// comes from GET /collection/select/{uuid}/logs. That call needs the page's
// Authorization header (a fetch from the page fails on CORS), so it's made with
// the header captured from the page's own search request. The header is never
// logged.
//
// Read-only except createCollectionFile() and approveCollectionFile(), used
// only by the opt-in live upload test (POT_UPLOAD=1). Approving uploads the
// files to the real SSS / PAG-IBIG file collection server on test.
//
// ==============================================================================
import { expect, type Locator, type Page, type Request } from '@playwright/test';
import { selectSelect2Option } from './transactionRequestPage';

const BASE_URL = 'https://test-web-admin.billeroo.com';
const API_URL = 'https://test-web-api.billeroo.com';
const SEARCH = /\/collection\/page\/search/;

export type CollectionFile = {
  uuid: string;
  collectionDate: string;
  processor: { code: string; name: string };
  collectionFileName: string | null;
  remitReportName: string | null;
  proofOfDepositUrl: string | null;
  depositAmount: number;
  transactionCount: number;
  status: string;
};

export type CollectionLog = {
  action: string;
  previousStatus?: string;
  newStatus?: string;
  notes?: string;
  createdDate?: string;
  [key: string]: unknown;
};

export type SearchResult = { rows: CollectionFile[]; total: number; query: URLSearchParams };

export class CollectionFilePage {
  private readonly dateRangeInput: Locator;
  private readonly applyFilterButton: Locator;
  private readonly clearSearchButton: Locator;
  readonly table: Locator;
  private readonly headerTable: Locator;
  readonly tableInfo: Locator;
  readonly filters: Locator;
  private authHeaders: Record<string, string> = {};

  constructor(private readonly page: Page) {
    this.dateRangeInput = page.locator('#daterange');
    this.applyFilterButton = page.getByRole('button', { name: 'Apply Filter' });
    this.clearSearchButton = page.getByRole('button', { name: 'Clear Search' });
    // DataTables (scrollX) draws a header-only copy first; the rows are in
    // the table inside .dataTables_scrollBody.
    this.table = page
      .locator('.dataTables_scrollBody table, table.dataTable')
      .filter({ has: page.locator('tbody tr') })
      .first();
    this.headerTable = page.locator('.dataTables_scrollHead table, table.dataTable').first();
    this.tableInfo = page.locator('.dataTables_info').first();
    this.filters = this.applyFilterButton.locator(
      'xpath=ancestor::div[contains(@class,"card")][1]'
    );
    page.on('request', (r: Request) => {
      if (SEARCH.test(r.url())) {
        const h = r.headers();
        if (h['authorization']) this.authHeaders = { authorization: h['authorization'] };
      }
    });
  }

  async goTo(): Promise<SearchResult> {
    const first = this.page.waitForResponse(SEARCH, { timeout: 120_000 });
    await this.page.goto(`${BASE_URL}/collection-file`, { waitUntil: 'domcontentloaded' });
    return this.readSearch(await first);
  }

  async selectProcessor(name: string): Promise<void> {
    await selectSelect2Option(this.page, 'processorFilter', name);
  }

  async selectStatus(name: string): Promise<void> {
    await selectSelect2Option(this.page, 'statusFilter', name);
  }

  // Sets the range with the page's daterangepicker. Dates are YYYY-MM-DD.
  async setDateRange(from: string, to: string): Promise<void> {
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
  }

  async clickApplyFilter(): Promise<SearchResult> {
    const search = this.page.waitForResponse(SEARCH, { timeout: 120_000 });
    await this.applyFilterButton.click();
    return this.readSearch(await search);
  }

  // Clicks Clear Search. Returns the search it triggered, or null when it
  // didn't reload the list within 10s (seen 2026-12-14: it only empties the
  // filter fields).
  async clickClearSearch(): Promise<SearchResult | null> {
    const search = this.page.waitForResponse(SEARCH, { timeout: 10_000 }).catch(() => null);
    await this.clearSearchButton.click();
    const response = await search;
    return response ? this.readSearch(response) : null;
  }

  async getFilterValues(): Promise<{ processor: string; status: string; dateRange: string }> {
    const text = (id: string) => this.page.locator(`#select2-${id}-container`).innerText();
    return {
      processor: (await text('processorFilter')).replace(/^×\s*/, '').trim(),
      status: (await text('statusFilter')).replace(/^×\s*/, '').trim(),
      dateRange: await this.dateRangeInput.inputValue(),
    };
  }

  // "Showing 1 to 10 of N entries" -> N.
  async getShownTotal(): Promise<number> {
    await expect(this.tableInfo).toContainText(/entries/);
    const m = (await this.tableInfo.innerText()).replace(/,/g, '').match(/of (\d+) entries/);
    return m ? Number(m[1]) : 0;
  }

  // The rows on the current table page, as cell texts keyed by header.
  async getTableRows(): Promise<Record<string, string>[]> {
    const headers = (await this.headerTable.locator('thead th').allTextContents()).map((h) =>
      h.trim()
    );
    const out: Record<string, string>[] = [];
    for (const tr of await this.table.locator('tbody tr').all()) {
      const cells = (await tr.locator('td').allInnerTexts()).map((c) => c.trim());
      if (cells.length < headers.length) continue;
      out.push(Object.fromEntries(headers.map((h, i) => [h, cells[i]])));
    }
    return out;
  }

  // All collection files matching the query the page last sent (every page).
  async searchAll(query: URLSearchParams): Promise<CollectionFile[]> {
    const q = new URLSearchParams(query);
    q.set('size', '1000');
    q.set('page', '0');
    const r = await this.page.request.get(`${API_URL}/collection/page/search?${q}`, {
      headers: this.authHeaders,
    });
    expect(r.status(), 'collection search').toBe(200);
    return ((await r.json()).content ?? []) as CollectionFile[];
  }

  async getLogs(uuid: string): Promise<CollectionLog[]> {
    const r = await this.page.request.get(`${API_URL}/collection/select/${uuid}/logs`, {
      headers: this.authHeaders,
    });
    expect(r.status(), `logs of ${uuid}`).toBe(200);
    const body = await r.json();
    const logs = (
      Array.isArray(body) ? body : (body.content ?? body.data ?? [])
    ) as CollectionLog[];
    // The API lists newest first; return them oldest first.
    return [...logs].sort((a, b) =>
      String(a.createdDate ?? '').localeCompare(String(b.createdDate ?? ''))
    );
  }

  // --- Create / approve (live; opt-in test only) ---------------------------

  get addModal(): Locator {
    return this.page.locator('#addCollectionFileModal');
  }

  get approveModal(): Locator {
    return this.page.locator('#approveCollectionFileModal');
  }

  async openAddCollectionFile(): Promise<void> {
    await this.page.locator('#addCollectionFileModalButton').click();
    await expect(this.addModal).toBeVisible();
  }

  // Fills Date of Collection (YYYY-MM-DD) and Processor in the Add modal.
  async fillAddCollectionFile(date: string, processor: string): Promise<void> {
    await this.page.evaluate((d) => {
      const w = globalThis as any;
      const dp = w.jQuery('#addCollectionFileDate').data('daterangepicker');
      dp.setStartDate(w.moment(d));
      dp.setEndDate(w.moment(d));
      dp.clickApply();
    }, date);
    await expect(this.page.locator('#addCollectionFileDate')).toHaveValue(date);
    await selectSelect2Option(this.page, 'addCollectionFileProcessor', processor);
  }

  // Submits the Add modal and returns the POST response status and body.
  async submitAddCollectionFile(): Promise<{ status: number; body: string }> {
    const post = this.page.waitForResponse(
      (r) =>
        /test-web-api/.test(r.url()) &&
        /collection/.test(r.url()) &&
        r.request().method() === 'POST',
      { timeout: 180_000 }
    );
    await this.page.locator('#addCollectionFileButton').click();
    const r = await post;
    return { status: r.status(), body: await r.text().catch(() => '') };
  }

  row(text: string): Locator {
    return this.table.locator('tbody tr').filter({ hasText: text });
  }

  // Opens the approve dialog from the row's first action button (thumbs up).
  // Seen 2026-12-15: the page asks for the user's password first (Password
  // Verification), then opens the approve dialog.
  async openApprove(row: Locator, password: string): Promise<void> {
    await row.locator('td').last().locator('button, a').first().click();
    const verify = this.page.locator('#passwordVerificationModal');
    await expect(verify.or(this.approveModal).first()).toBeVisible({ timeout: 15_000 });
    if (await verify.isVisible()) {
      await this.page.locator('#verifyPassword').fill(password);
      await this.page.locator('#verifyPasswordButton').click();
    }
    await expect(this.approveModal).toBeVisible({ timeout: 30_000 });
  }

  async attachProofOfDeposit(file: string): Promise<void> {
    await this.page.locator('#proofOfDeposit').setInputFiles(file);
  }

  async confirmApprove(): Promise<void> {
    await this.page.locator('#approveCollectionFileButton').click();
  }

  get passwordModal(): Locator {
    return this.page.locator('#passwordVerificationModal');
  }

  get rejectModal(): Locator {
    return this.page.locator('#rejectCollectionFileModal');
  }

  // Opens the reject dialog from the row's second action button (thumbs
  // down), answering the password check when the page asks for it.
  async openReject(row: Locator, password: string): Promise<void> {
    await row.locator('td').last().locator('button, a').nth(1).click();
    const verify = this.page.locator('#passwordVerificationModal');
    await expect(verify.or(this.rejectModal).first()).toBeVisible({ timeout: 15_000 });
    if (await verify.isVisible()) {
      await this.page.locator('#verifyPassword').fill(password);
      await this.page.locator('#verifyPasswordButton').click();
    }
    await expect(this.rejectModal).toBeVisible({ timeout: 30_000 });
  }

  async fillRejectRemarks(text: string): Promise<void> {
    await this.page.locator('#remarks').fill(text);
  }

  async confirmReject(): Promise<void> {
    await this.page.locator('#rejectCollectionFileButton').click();
  }

  // Polls the API until the file reaches one of `statuses` (or times out).
  async waitForStatus(
    uuid: string,
    query: URLSearchParams,
    statuses: string[],
    timeoutMs = 180_000
  ): Promise<CollectionFile> {
    let last: CollectionFile | undefined;
    await expect
      .poll(
        async () => {
          last = (await this.searchAll(query)).find((f) => f.uuid === uuid);
          return last?.status ?? 'missing';
        },
        {
          message: `collection file ${uuid} status`,
          timeout: timeoutMs,
          intervals: [2_000, 3_000, 5_000],
        }
      )
      .toMatch(new RegExp(`^(${statuses.join('|')})$`));
    return last!;
  }

  private async readSearch(response: import('@playwright/test').Response): Promise<SearchResult> {
    expect(response.status(), 'collection search').toBe(200);
    const body = await response.json();
    await expect(this.table.locator('tbody tr').first()).toBeVisible();
    return {
      rows: (body.content ?? []) as CollectionFile[],
      total: Number(body.totalElements ?? 0),
      query: new URL(response.url()).searchParams,
    };
  }
}

export default CollectionFilePage;
