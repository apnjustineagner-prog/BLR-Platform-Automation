// pages/PLATFORM(SUPERADMIN)/transactionRequestPage.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION REQUEST — PAGE OBJECT
// ==============================================================================
//
// Sidebar "Transaction" → "Transaction Request" (/transaction-request).
//
// Seen live 2026-12-02 (admin, BEFORE the "one Transaction Request page for
// every role" change was deployed):
//   - search: GET <api>/transaction-request/page/search?...&query=from>=<d>,
//     to<=<d>,offset=<+hh:mm>[,merchantName=..,agentName=..,paymentLinkName=..]
//     &page=0&size=10&mode=STRICT — rows in `content`, amount field `amount`
//   - totals: GET <api>/transaction-request/page/search/totalAmount?query=<same>
//     → {"amount":"449137167.27"}
//   - filters: Business #merchantName, Agent #agentName, Payment Link
//     #paymentLinkName (select2), filled from /lookup/transaction/merchants,
//     /agents, /paymentLinks — flat lists, no groups
//   - export: DataTables client-side Excel ("Export" button, .xlsx)
//   - the page script throws on load (initTransactionForm reads
//     $('#reference').val().charAt(0) before #reference exists), so the
//     dropdowns never load on the old page
//   - the list search answered HTTP 500 for every range (Transaction List's
//     search too) — an environment problem on that day
//
// After the change the Business / Agent filters are expected to be the
// Transaction page's grouped dropdowns (MAIN MERCHANTS / SUB MERCHANTS,
// MAIN AGENTS / SUB AGENTS). Their element ids aren't known until the change
// is deployed, so each filter is found from a list of candidate ids (the
// Transaction page's id first, then the old page's).
//
// ==============================================================================

import { expect, type Page, type Response } from '@playwright/test';

export const TRANSACTION_REQUEST_PATH = '/transaction-request';
const BASE_URL = 'https://test-web-admin.billeroo.com';
export const TR_SEARCH_API = '/transaction-request/page/search';
export const TR_TOTALS_API = '/transaction-request/page/search/totalAmount';

export type FilterName = 'business' | 'agent' | 'paymentLink';

// Candidate select ids per filter: Transaction page id first, old page id second.
// Update once the deployed page is seen.
export const FILTER_IDS: Record<FilterName, string[]> = {
  business: ['merchantFilter', 'merchantName'],
  agent: ['agentFilter', 'agentName'],
  paymentLink: ['paymentLinkName'],
};

// One entry of a dropdown as the user sees it: the group heading it sits
// under (null when the list has no groups) and its text.
export type DropdownOption = { group: string | null; name: string };

// What one Apply Filter run produced.
export type TrSearchResult = {
  entries: number;
  query: string;
  searchResponse: Response;
  // The totals call fired by the same Apply Filter, or null if none came.
  totalsResponse: Response | null;
};

const isListSearch = (url: string): boolean =>
  url.includes(TR_SEARCH_API) && !url.includes(TR_TOTALS_API);

export class TransactionRequestPage {
  readonly dateRangeInput;
  readonly applyFilterButton;
  readonly showAllFiltersButton;
  readonly tableInfo;
  readonly tableProcessing;
  readonly exportButton;

  constructor(private page: Page) {
    this.dateRangeInput = page.locator('#daterange');
    this.applyFilterButton = page.getByRole('button', { name: 'Apply Filter' });
    this.showAllFiltersButton = page.getByRole('button', { name: /show all filters/i });
    this.tableInfo = page.locator('#transaction-requestTable_info');
    this.tableProcessing = page.locator('#transaction-requestTable_processing');
    // Old page: DataTables excelHtml5 button "Export". Transaction page: "Export CSV".
    // DataTables' Excel button (button.buttons-excel, text "Export", seen on the
    // BLR-1036 page 2026-12-07) didn't match by role name, so the class is the fallback.
    this.exportButton = page
      .getByRole('button', { name: /^\s*export( csv)?\s*$/i })
      .or(page.locator('button.buttons-excel'))
      .first();
  }

  // --- Sidebar --------------------------------------------------------------

  // The sidebar's "Transaction Request" link (not the dashboard card, whose
  // text is "TRANSACTION REQUEST SEE PAYMENTS ...").
  sidebarLink() {
    return this.page
      .locator(`a[href$="${TRANSACTION_REQUEST_PATH}"]`)
      .filter({ hasText: /^\s*Transaction Request\s*$/ });
  }

  // Opens the dashboard and reports whether the sidebar has the link.
  async sidebarHasTransactionRequest(): Promise<boolean> {
    await this.page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'domcontentloaded' });
    // The sidebar is drawn with the page; wait for any sidebar link first so
    // "0 links" isn't read before the menu exists.
    await this.page
      .getByRole('link', { name: /dashboard/i })
      .first()
      .waitFor({ state: 'visible', timeout: 60_000 });
    return (await this.sidebarLink().count()) > 0;
  }

  // The sidebar's "Transaction" group toggle (its link is href="#").
  sidebarTransactionGroup() {
    return this.page
      .locator('a[href="#"]')
      .filter({ hasText: /^\s*Transaction\s*$/ })
      .first();
  }

  // On the Dashboard, expands the sidebar's "Transaction" group so its links
  // show. Returns the Transaction Request link (may not exist for the user).
  async revealSidebarLink() {
    await this.page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'domcontentloaded' });
    await this.page
      .getByRole('link', { name: /dashboard/i })
      .first()
      .waitFor({ state: 'visible', timeout: 60_000 });
    const link = this.sidebarLink().first();
    if (!(await link.isVisible().catch(() => false))) {
      const group = this.sidebarTransactionGroup();
      if (await group.isVisible().catch(() => false)) {
        await group.click();
        // Let the submenu finish sliding open before anyone screenshots it.
        await this.page.waitForTimeout(500);
      }
    }
    return link;
  }

  // Sidebar "Transaction" → "Transaction Request", as a user does.
  async openFromSidebar(): Promise<void> {
    const link = await this.revealSidebarLink();
    await link.click();
    await this.waitForReady();
  }

  // --- Page -----------------------------------------------------------------

  async open(): Promise<void> {
    await this.page.goto(`${BASE_URL}${TRANSACTION_REQUEST_PATH}`, {
      waitUntil: 'domcontentloaded',
    });
    await this.waitForReady();
  }

  // Ready = on the page and the Date Range picker is set up.
  async waitForReady(): Promise<void> {
    await expect(this.page).toHaveURL(new RegExp(`${TRANSACTION_REQUEST_PATH}(\\?|$)`));
    await this.dateRangeInput.waitFor({ state: 'visible', timeout: 60_000 });
    await this.page.waitForFunction(
      () => !!(globalThis as any).jQuery?.('#daterange').data('daterangepicker'),
      undefined,
      { timeout: 30_000 }
    );
  }

  async showAllFilters(): Promise<void> {
    if (await this.showAllFiltersButton.isVisible().catch(() => false)) {
      await this.showAllFiltersButton.click();
    }
  }

  // --- Filters --------------------------------------------------------------

  // The id of the filter's <select> on this page, or null when the page
  // doesn't have it (e.g. Business for a sub-merchant user).
  async filterId(filter: FilterName, page: Page = this.page): Promise<string | null> {
    for (const id of FILTER_IDS[filter]) {
      if ((await page.locator(`select#${id}`).count()) > 0) return id;
    }
    return null;
  }

  // Whether the user can see the filter: the select exists and its select2
  // box is visible once all filters are shown.
  async isFilterShown(filter: FilterName): Promise<boolean> {
    const id = await this.filterId(filter);
    if (!id) return false;
    await this.showAllFilters();
    return this.page.locator(`#select2-${id}-container`).isVisible();
  }

  async readOptions(filter: FilterName): Promise<DropdownOption[]> {
    const id = await this.filterId(filter);
    if (!id) throw new Error(`Transaction Request page has no ${filter} filter`);
    await this.showAllFilters();
    return readSelect2Options(this.page, id);
  }

  // Picks an option by its text, as a user does. Waits until it's listed.
  async select(filter: FilterName, name: string): Promise<void> {
    const id = await this.filterId(filter);
    if (!id) throw new Error(`Transaction Request page has no ${filter} filter`);
    await this.showAllFilters();
    await selectSelect2Option(this.page, id, name);
  }

  // --- Search ---------------------------------------------------------------

  // Sets the Date Range through the picker's own API (same as picking both
  // days and clicking the picker's Apply). Dates are YYYY-MM-DD.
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

  // Clicks Apply Filter and waits for the list search, the table redraw and
  // (up to 5s more) the totals call, if the page still sends one. Re-clicks if a click sends no search (Transaction List
  // does this now and then; assumed the same here).
  async applyFilters(): Promise<TrSearchResult> {
    for (let attempt = 1; ; attempt++) {
      const sent = this.page
        .waitForRequest((r) => isListSearch(r.url()), { timeout: 15_000 })
        .catch(() => null);
      const searchWait = this.page.waitForResponse((r) => isListSearch(r.url()), {
        timeout: 180_000,
      });
      const totalsWait = this.page
        .waitForResponse((r) => r.url().includes(TR_TOTALS_API), { timeout: 180_000 })
        .catch((): null => null);
      await this.applyFilterButton.click();
      const request = await sent;
      if (!request) {
        searchWait.catch(() => {});
        if (attempt === 3) throw new Error('Apply Filter sent no search after 3 clicks');
        continue;
      }
      const searchResponse = await searchWait;
      expect(
        searchResponse.ok(),
        `Transaction Request search answered HTTP ${searchResponse.status()}`
      ).toBe(true);
      const entries = await this.waitForTableLoaded();
      // BLR-1036 removed the total amount, so the totals call may never come.
      // Give it 5s after the table draws instead of the full 180s (waiting the
      // full time ran the tests past their timeout, 2026-12-07).
      const totalsResponse = await Promise.race([
        totalsWait,
        this.page.waitForTimeout(5_000).then((): null => null),
      ]);
      const query = new URL(request.url()).searchParams.get('query') ?? '';
      console.log(`[TransactionRequestPage] Applied (${query}): ${entries} entries`);
      return { entries, query, searchResponse, totalsResponse };
    }
  }

  async applyDateRange(from: string, to: string): Promise<TrSearchResult> {
    await this.setDateRange(from, to);
    return this.applyFilters();
  }

  // Returns N from "Showing x to y of N entries" once the table has drawn.
  async waitForTableLoaded(timeout = 180_000): Promise<number> {
    await expect(this.tableProcessing).toBeHidden({ timeout });
    await expect(this.tableInfo).toHaveText(/of [\d,]+ entries/, { timeout });
    const info = (await this.tableInfo.textContent()) ?? '';
    return Number(info.match(/of ([\d,]+) entries/)![1].replace(/,/g, ''));
  }

  // The results table's body (the listed requests).
  tableBody() {
    return this.page.locator('#transaction-requestTable tbody');
  }

  // The "Total Amount" label's container (label + value), for screenshots.
  totalAmountLabel() {
    return this.page
      .locator(':not(th):not(label) > span, :not(th) > div')
      .filter({ hasText: /^\s*Total Amount\s*$/ })
      .first()
      .locator('xpath=..');
  }

  // The total amount shown above the table, or null if the page shows none.
  // The old page has a "Total Amount" label with no value; the Transaction
  // page shows "Total Amount PHP 1,234.56". Confirm the locator after deploy.
  async readDisplayedTotal(): Promise<number | null> {
    const label = this.page
      .locator(':not(th):not(label) > span, :not(th) > div')
      .filter({ hasText: /^\s*Total Amount\s*$/ })
      .first();
    if (!(await label.count())) return null;
    const text = (await label.locator('xpath=..').innerText()).replace(/\s+/g, ' ');
    const m = text.match(/Total Amount\s*(?:PHP|₱)?\s*(-?[\d,]+(?:\.\d+)?)/i);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  }
}

// ------------------------------------------------------------------------------
// select2 helpers — shared with the Transaction page (same widget)
// ------------------------------------------------------------------------------

// Reads a select2 dropdown the way it's shown: opens it and walks the result
// list. Grouped lists render a heading item ("MAIN MERCHANTS") followed by
// its options as siblings (the <optgroup>s in the <select> are empty — seen
// on the Transaction page 2026-12-02), so each option takes the last heading
// above it. Waits until the list stops growing (it fills from lookup calls).
export async function readSelect2Options(page: Page, selectId: string): Promise<DropdownOption[]> {
  // Let the lookups fill the <select> first: option count > 1 (placeholder)
  // and stable for a second, or 20s with whatever is there.
  const count = () => page.locator(`#${selectId} option`).count();
  let last = await count();
  for (const deadline = Date.now() + 20_000; Date.now() < deadline; ) {
    await page.waitForTimeout(1_000);
    const now = await count();
    if (now > 1 && now === last) break;
    last = now;
  }
  await page.locator(`#select2-${selectId}-container`).click();
  const results = page.locator(`#select2-${selectId}-results`);
  await results.waitFor({ state: 'visible' });
  const options = await results.evaluate((root: any) => {
    const out: Array<{ group: string | null; name: string }> = [];
    let group: string | null = null;
    for (const li of Array.from(root.children) as any[]) {
      const heading = li.querySelector(':scope > .select2-results__group');
      if (heading) {
        group = (heading.textContent ?? '').trim();
        // A real <optgroup> nests its options; take those too.
        for (const child of Array.from(
          li.querySelectorAll('li.select2-results__option')
        ) as any[]) {
          out.push({ group, name: (child.textContent ?? '').trim() });
        }
        continue;
      }
      if (li.classList.contains('select2-results__message')) continue; // "No results found"
      out.push({ group, name: (li.textContent ?? '').trim() });
    }
    return out;
  });
  await page.keyboard.press('Escape');
  return options.filter((o) => o.name !== '' && !/^select /i.test(o.name));
}

// Picks a select2 option by its visible text and waits for the <select> to take it.
export async function selectSelect2Option(page: Page, selectId: string, name: string) {
  const select = page.locator(`#${selectId}`);
  await expect
    .poll(
      () =>
        select
          .locator('option')
          .evaluateAll((os, n) => os.some((o) => (o.textContent ?? '').trim() === n), name),
      { message: `"${name}" should be listed in #${selectId}`, timeout: 20_000 }
    )
    .toBe(true);
  await page.locator(`#select2-${selectId}-container`).click();
  const search = page.locator('.select2-container--open .select2-search__field');
  if (await search.isVisible().catch(() => false)) await search.fill(name);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page
    .locator('.select2-container--open .select2-results__option--selectable')
    .filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) })
    .first()
    .click();
  await expect
    .poll(() => select.evaluate((s: any) => (s.options[s.selectedIndex]?.text ?? '').trim()), {
      message: `#${selectId} should now show "${name}"`,
    })
    .toBe(name);
  console.log(`[select2] ${selectId} = ${name}`);
}

export default TransactionRequestPage;
