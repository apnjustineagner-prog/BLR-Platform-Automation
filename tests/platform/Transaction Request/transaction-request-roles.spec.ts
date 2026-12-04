// tests/platform/Transaction Request/transaction-request-roles.spec.ts
//
// ==============================================================================
// TRANSACTION — TRANSACTION REQUEST — ONE PAGE FOR EVERY ROLE
// ==============================================================================
//
// Ticket: "[Platform] (Transaction Request): One Transaction Request page for
// every role, showing only the user's own businesses" (target branch
// develop_optimization, depends on BLR-977).
//
// Covers the automatable test cases (ids as in the test plan):
//   V1  Merchant user sees Transaction Request in the sidebar and opens it
//   V2  Sub-merchant user sees Transaction Request in the sidebar and opens it
//   V3  Merchant user sees only their business's and sub-merchants' requests
//   V4  Sub-merchant user sees only their own business's requests
//   V5  Total amount matches the listed results
//   V6  Business filter is grouped MAIN MERCHANTS / SUB MERCHANTS
//   V7  Business filter for a merchant user lists only their businesses
//   V8  Agent filter is grouped MAIN AGENTS / SUB AGENTS
//   V9  Choosing a Business narrows Agent to that business's agents
//   V10 Choosing a Business and an Agent narrows Payment Link
//   V11 Business and Agent options match the Transaction page (merchant)
//   V12 Agent options match the Transaction page (sub-merchant)
//   N1  Agent user doesn't see Transaction Request in the sidebar
//   N2  Agent user opening Transaction Request is sent to the Dashboard
//   N3  Sub-merchant user doesn't see the Business filter
// Not here:
//   V13-V16 (admin/integrator/biller/operator unchanged) — admin is
//     transaction-request-baseline.spec.ts; integrator, biller and operator
//     have no test accounts yet
//   V17 (Transaction page unchanged) — re-run tests/platform/Transaction
//
// "Agent narrows to that business's agents" (V9/V10) is checked against the
// Transaction page: same user, same Business (and Agent) picked there, same
// options expected — the ticket says both pages use the same filters.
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
//     sub-merchants, and at least one other business (else V3/V4 pass on any data)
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
} from '../../../pages/PLATFORM(SUPERADMIN)/transactionRequestPage';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { accountKeyFromProjectName } from '../../../utils/accounts';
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
import { captureSearch, runSearch } from '../Transaction/transactionHelpers';

type Role = 'admin' | 'mainMerchant' | 'subMerchant' | 'mainAgent' | 'subAgent';
const MERCHANTS: Role[] = ['mainMerchant', 'subMerchant'];
const AGENTS: Role[] = ['mainAgent', 'subAgent'];
// V9/V10 try at most this many businesses to find ones with agents (admin has 200+).
const MAX_BUSINESSES_TRIED = 15;

// One transaction request as the search returns it (fields read here only).
type TrRow = {
  merchantName: string | null;
  agentName: string | null;
  paymentLinkName: string | null;
  amount: number | string | null;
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

function onlyFor(roles: Role[], why = 'not this account’s case') {
  test.skip(!roles.includes(role), `${why} (runs for ${roles.join(', ')})`);
}

function scopeFor(r: 'mainMerchant' | 'subMerchant') {
  const scope = merchantScopes[r];
  if (scope.ownBusiness === 'TODO') {
    throw new Error(`Fill in merchantScopes.${r} in utils/transactionRequestData.ts first`);
  }
  return scope;
}

const names = (options: DropdownOption[]) => options.map((o) => o.name).sort();
const groupsOf = (options: DropdownOption[]) => [
  ...new Set(options.map((o) => o.group).filter((g): g is string => g !== null)),
];
const toAmount = (v: unknown) => Number(String(v ?? '0').replace(/,/g, '')) || 0;
const cents = (n: number) => Math.round(n * 100);

// Every row of the search the page just ran (re-run with size = entries).
async function allRows(page: Page, result: Awaited<ReturnType<TransactionRequestPage['applyFilters']>>) {
  if (result.entries > TR_MAX_ROWS) {
    throw new Error(`${result.entries} entries is over ${TR_MAX_ROWS}; narrow the range`);
  }
  const search = await captureSearch(result.searchResponse);
  const { rows } = await runSearch(page.request, search, { size: Math.max(result.entries, 1) });
  expect(rows.length, 'all rows should come back in one call').toBe(result.entries);
  return rows as unknown as TrRow[];
}

// Opens the Transaction page in a second tab of the same session and reads
// its grouped Business / Agent / Payment Link options after picking `pick`.
async function transactionPageOptions(
  page: Page,
  pick: { business?: string; agent?: string } = {}
): Promise<{ business: DropdownOption[] | null; agent: DropdownOption[]; paymentLink: DropdownOption[] }> {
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

test.describe('Transaction Request — one page for every role', () => {
  // ---------------------------------------------------------------- Access

  test('V1/V2 merchant user sees Transaction Request in the sidebar and opens the page', async () => {
    onlyFor(MERCHANTS);
    expect(await tr.sidebarHasTransactionRequest(), 'sidebar should list Transaction Request').toBe(true);
    await tr.openFromSidebar();
    // The page opens with its filters and table, not an error or redirect.
    await expect(tr.applyFilterButton).toBeVisible();
  });

  test('N1 agent user does not see Transaction Request in the sidebar', async () => {
    onlyFor(AGENTS);
    expect(await tr.sidebarHasTransactionRequest(), 'sidebar should not list Transaction Request').toBe(false);
  });

  test('N2 agent user opening Transaction Request is sent to the Dashboard', async ({ page }) => {
    onlyFor(AGENTS);
    await page.goto('https://test-web-admin.billeroo.com/transaction-request', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page).toHaveURL(/\/dashboard(\?|$)/, { timeout: 30_000 });
  });

  // --------------------------------------------------------------- Results

  test('V3 merchant user sees only requests of their business and its sub-merchants', async ({ page }) => {
    onlyFor(['mainMerchant']);
    const allowed = new Set(allowedBusinesses(scopeFor('mainMerchant')));
    await tr.open();
    const result = await tr.applyDateRange(TR_FROM, TR_TO);
    expect(result.entries, 'the merchant should have transaction requests to check').toBeGreaterThan(0);
    const outside = (await allRows(page, result)).filter((r) => !allowed.has(String(r.merchantName ?? '').trim()));
    expect(
      outside.map((r) => `${r.transactionReference}: ${r.merchantName}`),
      `rows outside ${[...allowed].join(', ')}`
    ).toEqual([]);
  });

  test('V4 sub-merchant user sees only their own business’s requests', async ({ page }) => {
    onlyFor(['subMerchant']);
    const own = scopeFor('subMerchant').ownBusiness;
    await tr.open();
    const result = await tr.applyDateRange(TR_FROM, TR_TO);
    expect(result.entries, 'the sub-merchant should have transaction requests to check').toBeGreaterThan(0);
    const outside = (await allRows(page, result)).filter((r) => String(r.merchantName ?? '').trim() !== own);
    expect(outside.map((r) => `${r.transactionReference}: ${r.merchantName}`), `rows not of ${own}`).toEqual([]);
  });

  test('V5 total amount matches the listed results for the same filters', async ({ page }) => {
    onlyFor(['mainMerchant', 'subMerchant', 'admin']);
    await tr.open();
    let result = await tr.applyDateRange(TR_FROM, TR_TO);
    if (result.entries > TR_MAX_ROWS) {
      const to = new Date().toISOString().slice(0, 10);
      const from = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      result = await tr.applyDateRange(from, to);
    }
    expect(result.entries, 'need several requests to add up').toBeGreaterThan(1);
    const listed = (await allRows(page, result)).reduce((sum, r) => sum + cents(toAmount(r.amount)), 0) / 100;

    expect(result.totalsResponse, 'Apply Filter should call the total amount').not.toBeNull();
    const body = (await result.totalsResponse!.json()) as Record<string, unknown>;
    const apiTotal = toAmount(body.totalAmount ?? body.amount);
    expect(cents(apiTotal), `total amount call vs listed rows (${result.query})`).toBe(cents(listed));

    const shown = await tr.readDisplayedTotal();
    expect(shown, 'the page should show the total amount').not.toBeNull();
    expect(cents(shown!), 'total amount on the page vs listed rows').toBe(cents(listed));
  });

  // --------------------------------------------------------------- Filters

  test('V6 Business filter lists options under MAIN MERCHANTS and SUB MERCHANTS', async () => {
    onlyFor(['mainMerchant', 'admin']);
    await tr.open();
    const options = await tr.readOptions('business');
    expect(groupsOf(options), 'Business group headings').toEqual(BUSINESS_GROUPS);
    expect(options.every((o) => o.group !== null), 'every Business option sits under a heading').toBe(true);
  });

  test('V7 Business filter for a merchant user lists only their business and its sub-merchants', async () => {
    onlyFor(['mainMerchant']);
    const scope = scopeFor('mainMerchant');
    await tr.open();
    const options = await tr.readOptions('business');
    expect(
      options.filter((o) => o.group === 'MAIN MERCHANTS').map((o) => o.name),
      'MAIN MERCHANTS'
    ).toEqual([scope.ownBusiness]);
    expect(
      options.filter((o) => o.group === 'SUB MERCHANTS').map((o) => o.name).sort(),
      'SUB MERCHANTS'
    ).toEqual([...scope.subMerchants].sort());
  });

  test('N3 sub-merchant user does not see the Business filter', async () => {
    onlyFor(['subMerchant']);
    await tr.open();
    expect(await tr.isFilterShown('business'), 'Business filter should be hidden').toBe(false);
    // The page itself works — the other filters are there.
    expect(await tr.isFilterShown('agent'), 'Agent filter should still show').toBe(true);
  });

  test('V8 Agent filter lists options under MAIN AGENTS and SUB AGENTS', async () => {
    onlyFor(['mainMerchant', 'subMerchant', 'admin']);
    await tr.open();
    const options = await tr.readOptions('agent');
    expect(options.length, 'the Agent filter should list agents').toBeGreaterThan(0);
    // A heading is only drawn for a group with agents; both must be headings
    // from the expected pair, and every agent must sit under one.
    const groups = groupsOf(options);
    expect(groups.length, 'Agent options should be grouped').toBeGreaterThan(0);
    for (const g of groups) expect(AGENT_GROUPS, `unexpected Agent heading "${g}"`).toContain(g);
    expect(options.every((o) => o.group !== null), 'every Agent option sits under a heading').toBe(true);
  });

  test('V9 after choosing a Business, Agent lists only that business’s agents', async ({ page }) => {
    onlyFor(['mainMerchant', 'admin']);
    await tr.open();
    const allAgents = names(await tr.readOptions('agent'));
    const businesses = (await tr.readOptions('business')).map((o) => o.name).slice(0, MAX_BUSINESSES_TRIED);
    // Up to two businesses whose Agent list (on the Transaction page) is non-empty.
    let checked = 0;
    for (const business of businesses) {
      if (checked === 2) break;
      const expected = await transactionPageOptions(page, { business });
      if (!expected.agent.length) continue;
      await tr.select('business', business);
      const shown = await tr.readOptions('agent');
      expect(names(shown), `Agent options after Business "${business}" vs Transaction page`).toEqual(
        names(expected.agent)
      );
      for (const a of shown) expect(allAgents, `"${a.name}" should be one of the user’s agents`).toContain(a.name);
      checked++;
    }
    expect(checked, 'need a Business with agents to check').toBeGreaterThan(0);
  });

  test('V10 after choosing a Business and an Agent, Payment Link lists only their payment links', async ({ page }) => {
    onlyFor(['mainMerchant', 'admin']);
    await tr.open();
    const businesses = (await tr.readOptions('business')).map((o) => o.name).slice(0, MAX_BUSINESSES_TRIED);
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
      for (const p of shown) expect(byBusiness, `"${p}" should be one of "${business}"’s payment links`).toContain(p);
      return;
    }
    throw new Error('No Business with an agent found to check Payment Link');
  });

  test('V11/V12 Business and Agent options match the Transaction page for the same user', async ({ page }) => {
    onlyFor(['mainMerchant', 'subMerchant', 'admin']);
    const expected = await transactionPageOptions(page);
    await tr.open();
    if (expected.business) {
      expect(await tr.readOptions('business'), 'Business options vs Transaction page').toEqual(expected.business);
    } else {
      expect(await tr.isFilterShown('business'), 'no Business filter on Transaction page, so none here').toBe(false);
    }
    expect(await tr.readOptions('agent'), 'Agent options vs Transaction page').toEqual(expected.agent);
  });
});
