// tests/platform/Transaction/transaction-list-filters.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION LIST — FILTERS — REGRESSION
// ==============================================================================
//
// Checks that every filter on Transaction Management > Transaction List works:
// Date Range, Time zone, Date Posted Range (PHT +08:00), Search by Reference,
// Business, Agent, Payment Link, Payment Option, Identifier, Total Amount,
// Processor, Service Provider, Status — and Clear Search.
//
// Each test:
//   1. Opens Transaction List and sets the base Date Range (last 30 days) —
//      the list shows nothing without a Date Range.
//   2. Sets ONE filter through the UI (select2 dropdown or textbox).
//   3. Clicks Apply Filter and checks:
//        - the search sent the filter (query=...,<name>=<value>)
//        - the list returned at least one entry
//        - every row shown matches the filter value
//
// Filter values come from a sample of real transactions in the base range
// (1,000 rows, fetched once per run), so nothing is hard-coded and every
// value has data. A dropdown value must also be in the dropdown: if the
// sample's value isn't listed, the first listed option with transactions is
// used instead (and the missing value is logged). Agent and Payment Link
// depend on Business (the Payment Link list is empty until a Business is
// picked), so those tests pick a Business first.
//
// Agent has two tests, both over the whole history (2020 to year end) since
// few agents have recent transactions:
//   - an agent whose results are only that agent (today: Restys Main Agent)
//   - an agent whose name is part of other agents' names (today: "Test Agent")
//
// Known product behavior (seen 2026-11-20, admin):
//   - Agent filter matches part of the name: picking "Test Agent" also
//     returns "Test Agent HA", "Nisha Test Agent", "Test Agent JP", ... (1,114
//     entries). The partial-name Agent test fails until this is fixed.
//   - Agent "Test Agent HA" (Business "Test Merchant HA") has transactions
//     but is not in the Agent dropdown (the agent lookup for that Business
//     returns []), so users can't pick it.
//   - "Test Agent" is listed three times in the Agent dropdown.
//
// Read-only — nothing is paid or changed.
//
// Run (admin):
//   npx playwright test "transaction-list-filters" --project=chromium-admin
// All accounts (serialized — concurrent OTP logins race for codes in the inbox):
//   npx playwright test "transaction-list-filters" --workers=1
// Filters a role doesn't have (e.g. Business for merchant consoles) are skipped.
//
// ==============================================================================

import { test, type Page } from '@playwright/test';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import {
  ALL_TRANSACTIONS_FROM,
  ALL_TRANSACTIONS_TO,
  FILTER_BASE_FROM,
  FILTER_BASE_TO,
  FILTER_SAMPLE_SIZE,
} from '../../../utils/transactionData';
import {
  attachTestCaseCard,
  dayAtOffset,
  expect,
  captureSearch,
  runSearch,
  type CapturedSearch,
  hasValue,
  mostCommon,
  searchRows,
  type TransactionRow,
} from './transactionHelpers';

const FROM = FILTER_BASE_FROM;
const TO = FILTER_BASE_TO;
const BASE_OFFSET = '+08:00';
// Whole history, for the Agent tests (few agents have recent transactions).
const ALL_FROM = ALL_TRANSACTIONS_FROM;
const ALL_TO = ALL_TRANSACTIONS_TO;

// One filter checked the same way: set it, apply, every row matches.
type FilterCase = {
  name: string;
  control: 'select' | 'text';
  id: string;
  // Name the search sends it as in `query`.
  param: string;
  // Field in the search rows it filters on.
  field: keyof TransactionRow;
  // Pick the sample row's Business first (dependent dropdowns).
  needsBusiness?: boolean;
  // Does a returned row satisfy the filter value?
  matches: (row: TransactionRow, value: string) => boolean;
};

const same = (a: unknown, b: string) => String(a ?? '').trim() === b.trim();
const contains = (a: unknown, b: string) =>
  String(a ?? '')
    .toLowerCase()
    .includes(b.toLowerCase());

const FILTERS: FilterCase[] = [
  {
    name: 'Business',
    control: 'select',
    id: 'merchantFilter',
    param: 'merchantName',
    field: 'merchantName',
    matches: (r, v) => same(r.merchantName, v),
  },
  // Agent has its own two tests below (see "Agent").
  {
    name: 'Payment Link',
    control: 'select',
    id: 'paymentLinkName',
    param: 'paymentLinkName',
    field: 'paymentLinkName',
    needsBusiness: true,
    matches: (r, v) => same(r.paymentLinkName, v),
  },
  {
    name: 'Processor',
    control: 'select',
    id: 'processorCode',
    param: 'processorCode',
    field: 'processorCode',
    matches: (r, v) => same(r.processorCode, v),
  },
  {
    name: 'Service Provider',
    control: 'select',
    id: 'serviceProvider',
    param: 'serviceProvider',
    field: 'serviceProviderName',
    matches: (r, v) => same(r.serviceProviderName, v),
  },
  {
    name: 'Status',
    control: 'select',
    id: 'statusCode',
    param: 'statusCode',
    field: 'statusCode',
    matches: (r, v) => same(r.statusCode, v),
  },
  {
    name: 'Payment Option',
    control: 'text',
    id: 'paymentOptionFilter',
    param: 'paymentOption',
    field: 'paymentOption',
    matches: (r, v) => contains(r.paymentOption, v),
  },
  {
    name: 'Identifier',
    control: 'text',
    id: 'identifierFilter',
    param: 'identifier',
    field: 'identifier',
    matches: (r, v) => contains(r.identifier, v),
  },
  {
    name: 'Total Amount',
    control: 'text',
    id: 'totalAmountFilter',
    param: 'totalAmount',
    field: 'totalAmount',
    matches: (r, v) => Number(r.totalAmount) === Number(v),
  },
  {
    name: 'Search by Reference',
    control: 'text',
    id: 'reference',
    param: 'reference',
    field: 'transactionReference',
    matches: (r, v) =>
      [r.transactionReference, r.merchantReference, r.processorReference].some((x) =>
        contains(x, v)
      ),
  },
];

test.describe('Transaction — Transaction List — Filters — Regression', () => {
  // In order, in one worker (one shared sample), but a failing filter does not
  // skip the rest — each filter is reported on its own.
  test.describe.configure({ mode: 'default' });

  let sample: TransactionRow[] = [];
  // The base Date Range search, kept to re-run with an extra filter (checks a
  // dropdown option has transactions before the test uses it).
  let baseSearch: CapturedSearch;
  let baseQuery = '';

  test.beforeAll(async ({ browser }, testInfo) => {
    testInfo.setTimeout(300_000);
    const account = accountForProject(testInfo.project.name);
    const context = await browser.newContext({
      storageState: account.storageStateFile,
      timezoneId: 'Asia/Manila',
    });
    const page = await context.newPage();
    const transactions = new TransactionPage(page);
    await transactions.openTransactionList();
    await transactions.setDateRange(FROM, TO);
    const { searchResponse, query } = await transactions.applyFilters();
    baseSearch = await captureSearch(searchResponse);
    baseQuery = query;
    // The test server sometimes drops a large request (ECONNRESET, seen
    // 2026-11-20); retry with smaller samples rather than fail every test.
    for (const size of [FILTER_SAMPLE_SIZE, 500, 200]) {
      try {
        sample = (await runSearch(page.request, baseSearch, { size })).rows;
        break;
      } catch (err) {
        console.log(
          `[filters] sample of ${size} failed (${(err as Error).message.split('\n')[0]}), retrying smaller`
        );
      }
    }
    if (!sample.length) throw new Error('Could not sample transactions for the filter values');
    await context.close();
    console.log(`[filters] sampled ${sample.length} transactions from ${FROM} to ${TO}`);
  });

  let transactions: TransactionPage;

  // Whether the base range plus this filter returns any transaction.
  async function hasTransactions(page: Page, extra: string): Promise<boolean> {
    const { total } = await runSearch(page.request, baseSearch, {
      size: 1,
      query: `${baseQuery},${extra}`,
    });
    return total > 0;
  }

  // Values of `field` in the sample, most common first (only real values).
  function sampleValues(field: keyof TransactionRow, rows: TransactionRow[] = sample): string[] {
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (!hasValue(r[field])) continue;
      const v = String(r[field]).trim();
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  }

  // Picks the value a filter test uses, and (for dependent dropdowns) the
  // Business to pick first. Leaves the page with that Business selected.
  //   text:     the most common sample value (without commas, since `query`
  //             is comma-separated)
  //   dropdown: the most common sample value that is also an option;
  //             otherwise the first option the API returns transactions for.
  // A sample value missing from its dropdown is logged — users can't pick it.
  async function chooseValue(
    page: Page,
    f: FilterCase
  ): Promise<{ value: string; business: string } | null> {
    if (f.control === 'text') {
      // A value with a comma would split `query`, so search by the part
      // before the first comma (e.g. identifier "SURNM5, GIVNM5" -> "SURNM5"),
      // and only use it if it returns transactions.
      const candidates = [
        ...new Set(sampleValues(f.field).map((x) => x.split(',')[0].trim())),
      ].filter(Boolean);
      for (const v of candidates.slice(0, 5)) {
        if (!sampleValues(f.field).includes(v) && !(await hasTransactions(page, `${f.param}=${v}`)))
          continue;
        return { value: v, business: '' };
      }
      return null;
    }
    const tryOptions = async (business: string, preferred: string[]): Promise<string | null> => {
      const options = (await transactions.getFilterOptions(f.id)).map((o) => o.trim());
      const inList = preferred.find((v) => options.includes(v));
      const missing = preferred.filter((v) => !options.includes(v));
      if (missing.length) {
        console.log(
          `[filters] ${f.name}: in transactions but not in the dropdown${business ? ` for ${business}` : ''}: ${missing.slice(0, 5).join(', ')}`
        );
      }
      if (inList) return inList;
      const prefix = business ? `merchantName=${business},` : '';
      for (const o of options.slice(0, 25)) {
        if (await hasTransactions(page, `${prefix}${f.param}=${o}`)) return o;
      }
      return null;
    };
    if (!f.needsBusiness) {
      const v = await tryOptions('', sampleValues(f.field));
      return v ? { value: v, business: '' } : null;
    }
    // Dependent dropdown: try the Businesses whose transactions have a value.
    const withValue = sample.filter((r) => hasValue(r[f.field]));
    for (const business of sampleValues('merchantName', withValue).slice(0, 3)) {
      // Picking a Business reloads the Agent and Payment Link lists
      // (/lookup/agent/..., /lookup/transaction/payment-links?merchantId=...).
      const reloaded = page
        .waitForResponse(
          (r) =>
            /\/lookup\/(agent|transaction\/payment-links)/.test(r.url()) &&
            /merchantId=[^&]/.test(r.url()),
          { timeout: 20_000 }
        )
        .catch(() => null);
      await transactions.selectFilterOption('merchantFilter', business);
      await reloaded;
      const preferred = sampleValues(
        f.field,
        withValue.filter((r) => same(r.merchantName, business))
      );
      const v = await tryOptions(business, preferred);
      if (v) return { value: v, business };
    }
    // None worked: reload without a Business and use the full list.
    await transactions.openTransactionList();
    await transactions.showAllFilters();
    await transactions.setDateRange(FROM, TO);
    const v = await tryOptions('', sampleValues(f.field));
    return v ? { value: v, business: '' } : null;
  }

  test.beforeEach(async ({ page }) => {
    test.setTimeout(240_000);
    transactions = new TransactionPage(page);
    await transactions.openTransactionList();
    await transactions.showAllFilters();
    await transactions.setDateRange(FROM, TO);
  });

  test.use({ timezoneId: 'Asia/Manila' });

  // --- Date Range ------------------------------------------------------------

  test(
    'Transaction List shows only transactions in the range when a Date Range is applied',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const baseName = 'transaction-filter-date-range';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title:
            'Transaction List shows only transactions in the range when a Date Range is applied',
          preconditions: [
            `Logged in as ${accountForProject(testInfo.project.name).label}`,
            'Time zone (UTC+08:00) Asia/Manila',
          ],
          steps: [
            'Open Transaction List',
            `Set Date Range to ${FROM} - ${TO}`,
            'Click Apply Filter',
          ],
          expected: [
            'The search is sent with the range',
            'At least one entry is listed',
            'Every row is dated inside the range',
          ],
        },
        baseName
      );

      const { query, entries, searchResponse } = await test.step('Apply the Date Range', () =>
        transactions.applyFilters());
      await test.step('Every row is inside the range', async () => {
        expect(query, 'Search should carry the Date Range').toContain(`from=${FROM},to=${TO}`);
        expect(entries, 'Date Range should return transactions').toBeGreaterThan(0);
        const outside = (await searchRows(searchResponse)).filter((r) => {
          const day = dayAtOffset(r.transactionDate, BASE_OFFSET);
          return day < FROM || day > TO;
        });
        expect(outside, 'Rows outside the Date Range').toEqual([]);
      });
      await attachScreenshot(testInfo, {
        locator: transactions.tableLocator(),
        baseName,
        label: 'filtered',
      });
    }
  );

  // --- Time zone -------------------------------------------------------------

  test(
    'Dates are shown at the chosen offset when Time zone is changed to UTC+00:00',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const baseName = 'transaction-filter-time-zone';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: 'Dates are shown at the chosen offset when Time zone is changed to UTC+00:00',
          preconditions: [
            `Logged in as ${accountForProject(testInfo.project.name).label}`,
            `Date Range ${FROM} - ${TO}`,
          ],
          steps: ['Pick Time zone (UTC+00:00)', 'Click Apply Filter'],
          expected: [
            'The search is sent with offset=+00:00',
            'At least one entry is listed',
            'Date Created is shown with +00:00',
          ],
        },
        baseName
      );

      await test.step('Pick Time zone UTC+00:00', () =>
        transactions.selectFilterOption('offset', '+00:00'));
      const { query, entries } = await test.step('Apply', () => transactions.applyFilters());
      await test.step('Dates are shown at +00:00', async () => {
        expect(query, 'Search should carry the new offset').toContain('offset=+00:00');
        expect(entries, 'Time zone change should still return transactions').toBeGreaterThan(0);
        const dates = await transactions.getColumnValues('Date Created');
        expect(dates.length, 'Rows should be shown').toBeGreaterThan(0);
        for (const d of dates)
          expect(d, 'Date Created should show the chosen offset').toContain('+00:00');
      });
      await attachScreenshot(testInfo, {
        locator: transactions.tableLocator(),
        baseName,
        label: 'filtered',
      });
    }
  );

  // --- Date Posted Range -----------------------------------------------------

  test(
    'Transaction List shows only transactions posted that day when a Date Posted Range is applied',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const pick = mostCommon(
        sample.map((r) => ({ ...r, datePosted: r.datePosted ? r.datePosted.slice(0, 10) : null })),
        'datePosted'
      );
      test.skip(!pick, 'No posted transaction in the sample');
      const day = pick!.value;
      const baseName = 'transaction-filter-date-posted';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title:
            'Transaction List shows only transactions posted that day when a Date Posted Range is applied',
          preconditions: [
            `Logged in as ${accountForProject(testInfo.project.name).label}`,
            `Date Range ${FROM} - ${TO}`,
          ],
          steps: [`Set Date Posted Range (PHT +08:00) to ${day} - ${day}`, 'Click Apply Filter'],
          expected: [
            'The search is sent with postedFrom/postedTo',
            'At least one entry is listed',
            `Every row was posted on ${day}`,
          ],
        },
        baseName
      );

      await test.step(`Set Date Posted Range to ${day}`, () =>
        transactions.setDateRange(day, day, 'posted'));
      const { query, entries, searchResponse } = await test.step('Apply', () =>
        transactions.applyFilters());
      await test.step(`Every row was posted on ${day}`, async () => {
        expect(query, 'Search should carry the Date Posted Range').toContain(
          `postedFrom=${day},postedTo=${day}`
        );
        expect(entries, 'Date Posted Range should return transactions').toBeGreaterThan(0);
        const other = (await searchRows(searchResponse)).filter(
          (r) => (r.datePosted ?? '').slice(0, 10) !== day
        );
        expect(other, `Rows not posted on ${day}`).toEqual([]);
      });
      await attachScreenshot(testInfo, {
        locator: transactions.tableLocator(),
        baseName,
        label: 'filtered',
      });
    }
  );

  // --- One-value filters -----------------------------------------------------

  for (const f of FILTERS) {
    test(
      `Transaction List shows only matching transactions when the ${f.name} filter is applied`,
      { tag: ['@regression'] },
      async ({ page }, testInfo) => {
        test.skip(
          !(await transactions.hasFilter(f.id)),
          `${f.name} filter is not available for this account`
        );
        const choice = await test.step(`Choose a ${f.name} value that has transactions`, () =>
          chooseValue(page, f));
        test.skip(!choice, `No ${f.name} value with transactions in ${FROM} - ${TO}`);
        const { value, business } = choice!;
        const baseName = `transaction-filter-${f.name.toLowerCase().replace(/\s+/g, '-')}`;

        await attachTestCaseCard(
          testInfo,
          page,
          {
            title: `Transaction List shows only matching transactions when the ${f.name} filter is applied`,
            preconditions: [
              `Logged in as ${accountForProject(testInfo.project.name).label}`,
              `Date Range ${FROM} - ${TO}`,
            ],
            steps: [
              ...(business
                ? [`Pick Business "${business}" (the ${f.name} list depends on it)`]
                : []),
              `${f.control === 'select' ? 'Pick' : 'Type'} ${f.name} "${value}"`,
              'Click Apply Filter',
            ],
            expected: [
              `The search is sent with ${f.param}`,
              'At least one entry is listed',
              `Every row matches ${f.name} "${value}"`,
            ],
          },
          baseName
        );

        // chooseValue() has already picked `business` for dependent dropdowns.
        let sentValue = value;
        await test.step(`Set ${f.name} "${value}"`, async () => {
          if (f.control === 'select')
            sentValue = (await transactions.selectFilterOption(f.id, value)).value;
          else await transactions.fillFilterText(f.id, value);
        });
        const { query, entries, searchResponse } = await test.step('Apply', () =>
          transactions.applyFilters());
        await test.step(`Every row matches ${f.name} "${value}"`, async () => {
          expect(query, `Search should carry ${f.name}`).toContain(`${f.param}=${sentValue}`);
          expect(entries, `${f.name} "${value}" should return transactions`).toBeGreaterThan(0);
          const rows = await searchRows(searchResponse);
          expect(rows.length, 'Rows should be shown').toBeGreaterThan(0);
          const wrong = rows
            .filter((r) => !f.matches(r, value))
            .map((r) => ({ ref: r.transactionReference, [f.field]: r[f.field] }));
          expect(wrong, `Rows that don't match ${f.name} "${value}"`).toEqual([]);
        });
        await attachScreenshot(testInfo, {
          locator: transactions.tableLocator(),
          baseName,
          label: 'filtered',
        });
      }
    );
  }

  // --- Agent -----------------------------------------------------------------
  //
  // Agents with transactions are few, so both Agent tests use the whole
  // history (2020 to the end of this year) instead of the 30-day base range.
  // The agent is chosen from the dropdown by what the search returns for it
  // (first 50 rows), so nothing is hard-coded.

  // Agent names in the dropdown (each once), in dropdown order.
  async function agentOptions(): Promise<string[]> {
    return [...new Set((await transactions.getFilterOptions('agentFilter')).map((o) => o.trim()))];
  }

  async function agentRows(page: Page, agent: string): Promise<{ total: number; names: string[] }> {
    const { rows, total } = await runSearch(page.request, baseSearch, {
      size: 50,
      query: `from=${ALL_FROM},to=${ALL_TO},offset=${BASE_OFFSET},agentName=${agent}`,
    });
    return { total, names: [...new Set(rows.map((r) => String(r.agentName ?? '').trim()))] };
  }

  // Picks the agent via the UI over the whole history, applies, and checks
  // every row shown is that agent.
  async function applyAgentAndCheck(agent: string): Promise<void> {
    await test.step(`Set Date Range ${ALL_FROM} - ${ALL_TO}`, () =>
      transactions.setDateRange(ALL_FROM, ALL_TO));
    const sent = await test.step(`Pick Agent "${agent}"`, () =>
      transactions.selectFilterOption('agentFilter', agent));
    const { query, entries, searchResponse } = await test.step('Apply', () =>
      transactions.applyFilters());
    await test.step(`Every row is agent "${agent}"`, async () => {
      expect(query, 'Search should carry the Agent').toContain(`agentName=${sent.value}`);
      expect(entries, `Agent "${agent}" should return transactions`).toBeGreaterThan(0);
      const wrong = (await searchRows(searchResponse))
        .filter((r) => !same(r.agentName, agent))
        .map((r) => ({ ref: r.transactionReference, agentName: r.agentName }));
      expect(wrong, `Rows of other agents shown for Agent "${agent}"`).toEqual([]);
    });
  }

  test(
    'Transaction List shows only that agent’s transactions when the Agent filter is applied',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        !(await transactions.hasFilter('agentFilter')),
        'Agent filter is not available for this account'
      );
      // First agent whose results are all that agent (today: Restys Main Agent).
      const agent = await test.step('Choose an agent with transactions', async () => {
        for (const a of await agentOptions()) {
          const { total, names } = await agentRows(page, a);
          if (total > 0 && names.every((n) => n === a)) return a;
        }
        return null;
      });
      test.skip(!agent, `No agent with transactions in ${ALL_FROM} - ${ALL_TO}`);
      const baseName = 'transaction-filter-agent';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title:
            'Transaction List shows only that agent’s transactions when the Agent filter is applied',
          preconditions: [`Logged in as ${accountForProject(testInfo.project.name).label}`],
          steps: [
            `Set Date Range ${ALL_FROM} - ${ALL_TO}`,
            `Pick Agent "${agent}"`,
            'Click Apply Filter',
          ],
          expected: [
            'The search is sent with agentName',
            'At least one entry is listed',
            `Every row is agent "${agent}"`,
          ],
        },
        baseName
      );
      await applyAgentAndCheck(agent!);
      await attachScreenshot(testInfo, {
        locator: transactions.tableLocator(),
        baseName,
        label: 'filtered',
      });
    }
  );

  test(
    'Transaction List shows only that agent’s transactions when the agent’s name is part of other agents’ names',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        !(await transactions.hasFilter('agentFilter')),
        'Agent filter is not available for this account'
      );
      // An agent whose name appears inside other agents' names and that has
      // transactions (today: "Test Agent" vs "Test Agent HA", "Test Agent JP"...).
      const agent =
        await test.step('Choose an agent whose name is part of other names', async () => {
          const options = await agentOptions();
          for (const a of options) {
            if (
              !options.some((o) => o !== a && o.includes(a)) &&
              !sampleValues('agentName').some((n) => n !== a && n.includes(a))
            )
              continue;
            if ((await agentRows(page, a)).total > 0) return a;
          }
          return null;
        });
      test.skip(!agent, 'No agent whose name is part of another agent name has transactions');
      const baseName = 'transaction-filter-agent-partial-name';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title:
            'Transaction List shows only that agent’s transactions when the agent’s name is part of other agents’ names',
          preconditions: [
            `Logged in as ${accountForProject(testInfo.project.name).label}`,
            `Other agents' names contain "${agent}"`,
          ],
          steps: [
            `Set Date Range ${ALL_FROM} - ${ALL_TO}`,
            `Pick Agent "${agent}"`,
            'Click Apply Filter',
          ],
          expected: [
            `Every row is agent "${agent}" — no agent whose name only contains "${agent}"`,
          ],
        },
        baseName
      );
      // Known defect (2026-11-20): the filter matches part of the name, so
      // "Test Agent" also returns "Test Agent HA", "Nisha Test Agent", ...
      // This test fails until that is fixed.
      try {
        await applyAgentAndCheck(agent!);
      } finally {
        await attachScreenshot(testInfo, {
          locator: transactions.tableLocator(),
          baseName,
          label: 'filtered',
        });
      }
    }
  );

  // --- Clear Search ----------------------------------------------------------

  test(
    'Every filter is reset when Clear Search is clicked',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const baseName = 'transaction-filter-clear-search';
      const status = mostCommon(sample, 'statusCode');
      const reference =
        sample.find((r) => hasValue(r.transactionReference))?.transactionReference ?? 'TEST';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title: 'Every filter is reset when Clear Search is clicked',
          preconditions: [`Logged in as ${accountForProject(testInfo.project.name).label}`],
          steps: [`Set Date Range ${FROM} - ${TO}, a reference and a Status`, 'Click Clear Search'],
          expected: ['Date Range, Date Posted Range, Reference and every dropdown are empty'],
        },
        baseName
      );

      await test.step('Set a few filters', async () => {
        await transactions.fillFilterText('reference', reference);
        if (status) await transactions.selectFilterOption('statusCode', status.value);
      });
      await test.step('Click Clear Search', () => transactions.clearSearch());
      await test.step('Every filter is empty', async () => {
        await expect
          .poll(
            async () =>
              Object.entries(await transactions.getFilterValues()).filter(([, v]) => v !== ''),
            {
              message: 'Filters still set after Clear Search',
              timeout: 15_000,
            }
          )
          .toEqual([]);
      });
      await attachScreenshot(testInfo, { page, baseName, label: 'cleared', fullPage: false });
    }
  );
});
