// tests/platform/Transaction Request/transaction-request-roles.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION REQUEST — ONE PAGE FOR EVERY ROLE (BLR-1036)
// ==============================================================================
//
// Ticket: BLR-1036 "[Platform] (Transaction Request): One Transaction Request
// page for every role, showing only the user's own businesses" (depends on
// BLR-977). One test per acceptance criterion, as written on 2026-12-04:
//
//   Access 1   Merchant and sub-merchant users see "Transaction Request" in
//              the sidebar and can open the page
//   Access 2   Agent users don't see it in the sidebar; opening the page
//              sends them to the Dashboard
//   Results 1  Merchant user sees only their business's and its
//              sub-merchants' requests
//   Results 2  Sub-merchant user sees only their own business's requests
//   Results 3  Integrator / biller / operator user sees their business and its
//              sub-merchants; choosing a Business narrows the list to it
//   Filters 1  Business is grouped MAIN MERCHANTS / SUB MERCHANTS; a merchant
//              user sees only their business and its sub-merchants
//   Filters 2  Sub-merchant user doesn't see the Business filter
//   Filters 3  Agent is grouped MAIN AGENTS / SUB AGENTS; after choosing a
//              Business it lists only that business's agents
//   Filters 4  After a Business and an Agent, Payment Link lists only theirs
//   Filters 5  Business and Agent options match the Transaction page
// Not here:
//   Regression 1 (admin results and export unchanged) —
//     transaction-request-baseline.spec.ts
//   Regression 2 (Transaction page unchanged) — re-run tests/platform/Transaction
//
// Results 3: the ticket counts integrator, biller and operator users as
// merchant users, so the test runs under the main merchant account. There are
// no separate integrator / biller / operator test accounts yet; add them to
// utils/accounts.ts and to RESULTS_3_ROLES when they exist.
//
// "Agent narrows to that business's agents" (Filters 3/4) is checked against
// the Transaction page: same user, same Business (and Agent) picked there,
// same options expected — the ticket says both pages use the same filters.
//
// Each test runs only under the accounts it's about and is skipped for the
// rest, so the whole file can run per account:
//   npx playwright test "transaction-request-roles" --project=chromium-mainMerchant
//   npx playwright test "transaction-request-roles" --project=chromium-subMerchant
//   npx playwright test "transaction-request-roles" --project=chromium-mainAgent
//   npx playwright test "transaction-request-roles" --project=chromium-admin
//
// Preconditions (test data):
//   - main and sub merchant accounts have Transaction Request permission
//   - transaction requests exist for the main merchant, one of its
//     sub-merchants, and at least one other business (else Results 1/2 pass
//     on any data)
//   - merchantScopes in utils/transactionRequestData.ts is filled in
//
// Read-only — nothing is paid or changed.
//
// ==============================================================================

import { test, expect, type Page } from '@playwright/test';
import {
  TransactionRequestPage,
  readSelect2Options,
  selectSelect2Option,
  type DropdownOption,
  type TrSearchResult,
} from '../../../pages/PLATFORM(SUPERADMIN)/transactionRequestPage';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountForProject, accountKeyFromProjectName } from '../../../utils/accounts';
import { attachScreenshot } from '../../../utils/attachScreenshot';
import {
  AGENT_GROUPS,
  BUSINESS_GROUPS,
  TR_FROM,
  TR_MAX_ROWS,
  TR_TO,
  allowedBusinesses,
  merchantScopes,
} from '../../../utils/transactionRequestData';
import { attachTestCaseCard, type TestCaseCard } from '../Transaction/transactionHelpers';

type Role = 'admin' | 'mainMerchant' | 'subMerchant' | 'mainAgent' | 'subAgent';
const MERCHANTS: Role[] = ['mainMerchant', 'subMerchant'];
const AGENTS: Role[] = ['mainAgent', 'subAgent'];
// Integrator / biller / operator are merchant users (see header).
const RESULTS_3_ROLES: Role[] = ['mainMerchant'];
// Filters 3/4 try at most this many businesses to find ones with agents (admin
// has 200+; each one without agents costs ~20s, and AltPayNet Corp. III, the
// first admin business with agents, is 3rd — seen 2026-12-07).
const MAX_BUSINESSES_TRIED = 6;
const TAGS = { tag: ['@regression'] };

// One transaction request as the search returns it (fields read here only).
type TrRow = {
  merchantName: string | null;
  agentName: string | null;
  paymentLinkName: string | null;
  transactionReference: string | null;
};

let role: Role;
let tr: TransactionRequestPage;

test.beforeEach(async ({ page }, testInfo) => {
  role = accountKeyFromProjectName(testInfo.project.name) as Role;
  tr = new TransactionRequestPage(page);
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== 'skipped') {
    await attachScreenshot(testInfo, { page, label: 'final' });
  }
});

function onlyFor(roles: Role[], why = 'not this account’s case'): void {
  test.skip(!roles.includes(role), `${why} (runs for ${roles.join(', ')})`);
}

// Skip check first, then the written test case card.
async function start(
  roles: Role[],
  page: Page,
  testInfo: Parameters<typeof attachTestCaseCard>[0],
  baseName: string,
  card: Omit<TestCaseCard, 'preconditions'> & { preconditions?: string[] }
): Promise<void> {
  onlyFor(roles);
  await attachTestCaseCard(
    testInfo,
    page,
    {
      ...card,
      preconditions: [
        `Logged in as ${accountForProject(testInfo.project.name).label}`,
        ...(card.preconditions ?? []),
      ],
    },
    baseName
  );
}

function scopeFor(r: 'mainMerchant' | 'subMerchant') {
  const scope = merchantScopes[r];
  if (scope.ownBusiness === 'TODO') {
    throw new Error(`Fill in merchantScopes.${r} in utils/transactionRequestData.ts first`);
  }
  return scope;
}

const names = (options: DropdownOption[]): string[] => options.map((o) => o.name).sort();
const groupsOf = (options: DropdownOption[]): string[] => [
  ...new Set(options.map((o) => o.group).filter((g): g is string => g !== null)),
];
const businessOf = (r: TrRow): string => String(r.merchantName ?? '').trim();
const describeRows = (rows: TrRow[]): string[] =>
  rows.map((r) => `${r.transactionReference}: ${r.merchantName}`);

// Every row of the search the page just ran (re-run with size = entries).
async function allRows(page: Page, result: TrSearchResult): Promise<TrRow[]> {
  if (result.entries > TR_MAX_ROWS) {
    throw new Error(`${result.entries} entries is over ${TR_MAX_ROWS}; narrow the range`);
  }
  // Re-run the search with the page's own auth headers (cookies alone answer
  // HTTP 401). request().headers() is what Playwright already has.
  const headers = Object.fromEntries(
    Object.entries(result.searchResponse.request().headers()).filter(
      ([k]) => !k.startsWith(':') && !['host', 'content-length', 'cookie'].includes(k.toLowerCase())
    )
  );
  const url = new URL(result.searchResponse.url());
  url.searchParams.set('page', '0');
  url.searchParams.set('size', String(Math.max(result.entries, 1)));
  const response = await page.request.get(url.toString(), { headers, timeout: 60_000 });
  expect(response.ok(), `search re-run answered HTTP ${response.status()}`).toBe(true);
  const rows = ((await response.json()) as { content?: TrRow[] }).content ?? [];
  expect(rows.length, 'all rows should come back in one call').toBe(result.entries);
  return rows as unknown as TrRow[];
}

// Opens the Transaction page in a second tab of the same session and reads
// its grouped Business / Agent / Payment Link options after picking `pick`.
async function transactionPageOptions(
  page: Page,
  pick: { business?: string; agent?: string } = {}
): Promise<{
  business: DropdownOption[] | null;
  agent: DropdownOption[];
  paymentLink: DropdownOption[];
}> {
  const other = await page.context().newPage();
  try {
    const txn = new TransactionPage(other);
    await txn.openTransactionList();
    await txn.showAllFilters();
    const hasBusiness = await txn.hasFilter('merchantFilter');
    if (pick.business) await selectSelect2Option(other, 'merchantFilter', pick.business);
    if (pick.agent) await selectSelect2Option(other, 'agentFilter', pick.agent);
    return {
      business: hasBusiness ? await readSelect2Options(other, 'merchantFilter') : null,
      agent: await readSelect2Options(other, 'agentFilter'),
      paymentLink: await readSelect2Options(other, 'paymentLinkName'),
    };
  } finally {
    await other.close();
  }
}

test.describe('BLR-1036 Transaction Request — one page for every role', () => {
  // ---------------------------------------------------------------- Access

  test(
    'Access 1: merchant and sub-merchant users see Transaction Request in the sidebar and can open the page',
    TAGS,
    async ({ page }, testInfo) => {
      await start(MERCHANTS, page, testInfo, 'BLR-1036-access-1', {
        title:
          'Merchant and sub-merchant users see Transaction Request in the sidebar and can open the page',
        preconditions: ['The account has Transaction Request access'],
        steps: ['Open the Dashboard', 'Click Transaction → Transaction Request in the sidebar'],
        expected: [
          'The sidebar lists Transaction Request',
          'The Transaction Request page opens with its filters',
        ],
      });
      await test.step('Sidebar lists Transaction Request', async () => {
        expect(
          await tr.sidebarHasTransactionRequest(),
          'sidebar should list Transaction Request'
        ).toBe(true);
      });
      await test.step('Open the page from the sidebar', async () => {
        await tr.openFromSidebar();
        await expect(tr.applyFilterButton, 'the page should show its filters').toBeVisible();
      });
    }
  );

  test(
    'Access 2: agent user does not see Transaction Request in the sidebar and is sent to the Dashboard',
    TAGS,
    async ({ page }, testInfo) => {
      await start(AGENTS, page, testInfo, 'BLR-1036-access-2', {
        title:
          'Agent user does not see Transaction Request in the sidebar and is sent to the Dashboard',
        steps: ['Open the Dashboard', 'Open /transaction-request directly'],
        expected: [
          'The sidebar has no Transaction Request link',
          'The user lands on the Dashboard',
        ],
      });
      await test.step('Sidebar has no Transaction Request', async () => {
        expect(
          await tr.sidebarHasTransactionRequest(),
          'sidebar should not list Transaction Request'
        ).toBe(false);
      });
      await test.step('Opening the page redirects to the Dashboard', async () => {
        await page.goto('https://test-web-admin.billeroo.com/transaction-request', {
          waitUntil: 'domcontentloaded',
        });
        await expect(page).toHaveURL(/\/dashboard(\?|$)/, { timeout: 30_000 });
      });
    }
  );

  // --------------------------------------------------------------- Results

  test(
    'Results 1: merchant user sees only transaction requests of their own business and its sub-merchants',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-results-1', {
        title:
          'Merchant user sees only transaction requests of their own business and its sub-merchants',
        preconditions: ['Requests exist for the merchant, a sub-merchant and another business'],
        steps: [
          `Open Transaction Request`,
          `Set Date Range ${TR_FROM} - ${TR_TO}`,
          'Click Apply Filter',
        ],
        expected: ['Every listed request belongs to the merchant or one of its sub-merchants'],
      });
      const allowed = new Set(allowedBusinesses(scopeFor('mainMerchant')));
      const result = await test.step('Search the whole history', async () => {
        await tr.open();
        return tr.applyDateRange(TR_FROM, TR_TO);
      });
      await test.step('Every row is the merchant’s or a sub-merchant’s', async () => {
        expect(
          result.entries,
          'the merchant should have transaction requests to check'
        ).toBeGreaterThan(0);
        const outside = (await allRows(page, result)).filter((r) => !allowed.has(businessOf(r)));
        expect(describeRows(outside), `rows outside ${[...allowed].join(', ')}`).toEqual([]);
      });
    }
  );

  test(
    'Results 2: sub-merchant user sees only their own business’s transaction requests',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['subMerchant'], page, testInfo, 'BLR-1036-results-2', {
        title: 'Sub-merchant user sees only their own business’s transaction requests',
        preconditions: ['Requests exist for the sub-merchant, its parent and another business'],
        steps: [
          `Open Transaction Request`,
          `Set Date Range ${TR_FROM} - ${TR_TO}`,
          'Click Apply Filter',
        ],
        expected: ['Every listed request belongs to the sub-merchant’s own business'],
      });
      const own = scopeFor('subMerchant').ownBusiness;
      const result = await test.step('Search the whole history', async () => {
        await tr.open();
        return tr.applyDateRange(TR_FROM, TR_TO);
      });
      await test.step('Every row is the sub-merchant’s', async () => {
        expect(
          result.entries,
          'the sub-merchant should have transaction requests to check'
        ).toBeGreaterThan(0);
        const outside = (await allRows(page, result)).filter((r) => businessOf(r) !== own);
        expect(describeRows(outside), `rows not of ${own}`).toEqual([]);
      });
    }
  );

  test(
    'Results 3: merchant user (integrator, biller or operator) sees their business and sub-merchants, and choosing a Business narrows the list',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(240_000);
      await start(RESULTS_3_ROLES, page, testInfo, 'BLR-1036-results-3', {
        title:
          'Integrator, biller or operator user sees transaction requests of their own business and its sub-merchants; choosing a Business narrows the list to that business',
        preconditions: ['The business has at least one sub-merchant with transaction requests'],
        steps: [
          `Open Transaction Request, Date Range ${TR_FROM} - ${TR_TO}, Apply Filter`,
          'Pick a Business that has requests, Apply Filter',
        ],
        expected: [
          'Without a Business, every row is the user’s business or a sub-merchant',
          'With a Business, every row is that business',
        ],
      });
      const allowed = new Set(allowedBusinesses(scopeFor('mainMerchant')));
      const rows =
        await test.step('Without a Business: own business and sub-merchants only', async () => {
          await tr.open();
          const result = await tr.applyDateRange(TR_FROM, TR_TO);
          expect(
            result.entries,
            'the user should have transaction requests to check'
          ).toBeGreaterThan(0);
          const all = await allRows(page, result);
          expect(
            describeRows(all.filter((r) => !allowed.has(businessOf(r)))),
            'rows outside the user’s businesses'
          ).toEqual([]);
          return all;
        });
      await test.step('With a Business: that business only', async () => {
        // Prefer a business other than the most frequent one, so narrowing is visible.
        const counts = new Map<string, number>();
        for (const r of rows) counts.set(businessOf(r), (counts.get(businessOf(r)) ?? 0) + 1);
        const byCount = [...counts.entries()].sort((a, b) => a[1] - b[1]).map(([b]) => b);
        const business = byCount[0];
        await tr.select('business', business);
        const result = await tr.applyDateRange(TR_FROM, TR_TO);
        expect(result.entries, `"${business}" has requests`).toBe(counts.get(business));
        const other = (await allRows(page, result)).filter((r) => businessOf(r) !== business);
        expect(describeRows(other), `rows not of "${business}"`).toEqual([]);
      });
    }
  );

  // --------------------------------------------------------------- Filters

  test(
    'Filters 1: Business lists MAIN MERCHANTS and SUB MERCHANTS, and only the merchant’s own businesses',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant', 'admin'], page, testInfo, 'BLR-1036-filters-1', {
        title:
          'Business lists options under MAIN MERCHANTS and SUB MERCHANTS; for a merchant user it lists only their own business and its sub-merchants',
        steps: ['Open Transaction Request', 'Open the Business dropdown'],
        expected: [
          'Options sit under MAIN MERCHANTS and SUB MERCHANTS',
          'Merchant user: MAIN MERCHANTS is their business, SUB MERCHANTS are its sub-merchants',
        ],
      });
      await tr.open();
      const options = await tr.readOptions('business');
      await test.step('Grouped MAIN MERCHANTS / SUB MERCHANTS', async () => {
        expect(groupsOf(options), 'Business group headings').toEqual(BUSINESS_GROUPS);
        expect(
          options.every((o) => o.group !== null),
          'every Business option sits under a heading'
        ).toBe(true);
      });
      if (role === 'mainMerchant') {
        await test.step('Only the merchant’s business and its sub-merchants', async () => {
          const scope = scopeFor('mainMerchant');
          expect(
            options.filter((o) => o.group === 'MAIN MERCHANTS').map((o) => o.name),
            'MAIN MERCHANTS'
          ).toEqual([scope.ownBusiness]);
          expect(
            options
              .filter((o) => o.group === 'SUB MERCHANTS')
              .map((o) => o.name)
              .sort(),
            'SUB MERCHANTS'
          ).toEqual([...scope.subMerchants].sort());
        });
      }
    }
  );

  test(
    'Filters 2: sub-merchant user does not see the Business filter',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['subMerchant'], page, testInfo, 'BLR-1036-filters-2', {
        title: 'Sub-merchant user does not see the Business filter',
        steps: ['Open Transaction Request', 'Show all filters'],
        expected: ['No Business filter', 'The Agent filter is still shown'],
      });
      await tr.open();
      expect(await tr.isFilterShown('business'), 'Business filter should be hidden').toBe(false);
      // The page itself works — the other filters are there.
      expect(await tr.isFilterShown('agent'), 'Agent filter should still show').toBe(true);
    }
  );

  test(
    'Filters 3: Agent lists MAIN AGENTS and SUB AGENTS, and only the chosen Business’s agents',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(300_000);
      await start(['mainMerchant', 'subMerchant', 'admin'], page, testInfo, 'BLR-1036-filters-3', {
        title:
          'Agent lists options under MAIN AGENTS and SUB AGENTS; after choosing a Business it lists only that business’s agents',
        steps: [
          'Open Transaction Request',
          'Pick a Business that has agents (sub-merchant: no Business)',
          'Open the Agent dropdown',
        ],
        expected: [
          'Agent options sit under MAIN AGENTS / SUB AGENTS',
          'After a Business, Agent lists only that business’s agents (same as the Transaction page)',
        ],
      });
      // Agent options only load once a Business is picked (seen 2026-12-07,
      // same on the Transaction page). A sub-merchant has no Business filter
      // (Filters 2), so its Agent list loads on its own.
      const assertGrouped = (agents: DropdownOption[], where: string): void => {
        // A heading is only drawn for a group with agents; each must be from
        // the expected pair, and every agent must sit under one.
        for (const g of groupsOf(agents)) {
          expect(AGENT_GROUPS, `unexpected Agent heading "${g}" (${where})`).toContain(g);
        }
        expect(
          agents.every((o) => o.group !== null),
          `every Agent option sits under a heading (${where})`
        ).toBe(true);
      };
      await tr.open();
      if (role === 'subMerchant') {
        await test.step('Grouped MAIN AGENTS / SUB AGENTS', async () => {
          const agents = await tr.readOptions('agent');
          expect(agents.length, 'the Agent filter should list agents').toBeGreaterThan(0);
          assertGrouped(agents, 'no Business');
        });
        return;
      }
      await test.step('After a Business: grouped, and only that business’s agents', async () => {
        const businesses = (await tr.readOptions('business'))
          .map((o) => o.name)
          .slice(0, MAX_BUSINESSES_TRIED);
        let checked = 0;
        for (const business of businesses) {
          if (checked === 1) break;
          const expected = await transactionPageOptions(page, { business });
          if (!expected.agent.length) continue;
          await tr.select('business', business);
          const shown = await tr.readOptions('agent');
          assertGrouped(shown, `Business "${business}"`);
          expect(
            names(shown),
            `Agent options after Business "${business}" vs Transaction page`
          ).toEqual(names(expected.agent));
          checked++;
        }
        expect(checked, 'need a Business with agents to check').toBeGreaterThan(0);
      });
    }
  );

  test(
    'Filters 4: after choosing a Business and an Agent, Payment Link lists only their payment links',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(300_000);
      await start(['mainMerchant', 'admin'], page, testInfo, 'BLR-1036-filters-4', {
        title:
          'After choosing a Business and an Agent, Payment Link lists only their payment links',
        steps: ['Open Transaction Request', 'Pick a Business, then an Agent', 'Open Payment Link'],
        expected: [
          'Payment Link lists only that Business and Agent’s links (same as the Transaction page)',
        ],
      });
      await tr.open();
      const businesses = (await tr.readOptions('business'))
        .map((o) => o.name)
        .slice(0, MAX_BUSINESSES_TRIED);
      for (const business of businesses) {
        const forBusiness = await transactionPageOptions(page, { business });
        const agent = forBusiness.agent[0]?.name;
        if (!agent) continue;
        const expected = await transactionPageOptions(page, { business, agent });
        await tr.select('business', business);
        const byBusiness = names(await tr.readOptions('paymentLink'));
        await tr.select('agent', agent);
        const shown = names(await tr.readOptions('paymentLink'));
        expect(shown, `Payment Link after "${business}" + "${agent}" vs Transaction page`).toEqual(
          names(expected.paymentLink)
        );
        for (const p of shown) {
          expect(byBusiness, `"${p}" should be one of "${business}"’s payment links`).toContain(p);
        }
        return;
      }
      throw new Error('No Business with an agent found to check Payment Link');
    }
  );

  test(
    'Filters 5: Business and Agent options match what the same user sees on the Transaction page',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant', 'subMerchant', 'admin'], page, testInfo, 'BLR-1036-filters-5', {
        title: 'Business and Agent options match what the same user sees on the Transaction page',
        steps: [
          'Read Business and Agent on the Transaction page',
          'Read them on Transaction Request',
        ],
        expected: ['Same Business options (or none on both)', 'Same Agent options'],
      });
      const expected = await transactionPageOptions(page);
      await tr.open();
      if (expected.business) {
        expect(await tr.readOptions('business'), 'Business options vs Transaction page').toEqual(
          expected.business
        );
      } else {
        expect(
          await tr.isFilterShown('business'),
          'no Business filter on Transaction page, so none here'
        ).toBe(false);
      }
      expect(await tr.readOptions('agent'), 'Agent options vs Transaction page').toEqual(
        expected.agent
      );
    }
  );
});
