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

import { test, expect, type Locator, type Page } from '@playwright/test';
import {
  TransactionRequestPage,
  readSelect2Options,
  selectSelect2Option,
  type DropdownOption,
  type TrSearchResult,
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
  amount?: string | number | null;
};

// Acceptance criteria as written on BLR-1036 (2026-12-04), and the test data
// each case uses. Shown on the test case card.
const AC: Record<string, { label: string; text: string; testData: string }> = {
  'BLR-1036-access-1': {
    label: 'Access 1',
    text: 'A merchant user and a sub-merchant user with Transaction Request access see "Transaction Request" in the sidebar and can open the page.',
    testData: 'Merchant or sub-merchant user with Transaction Request access',
  },
  'BLR-1036-access-2': {
    label: 'Access 2',
    text: 'An agent user does not see "Transaction Request" in the sidebar, and opening the page sends them to the Dashboard.',
    testData: 'Agent user; /transaction-request URL',
  },
  'BLR-1036-results-1': {
    label: 'Results 1',
    text: 'A merchant user sees only transaction requests of their own business and its sub-merchants.',
    testData: 'Main Level 2 with sub-merchant Sublevel 1; Date Range covers all requests',
  },
  'BLR-1036-results-2': {
    label: 'Results 2',
    text: "A sub-merchant user sees only their own business's transaction requests.",
    testData: 'Sublevel 1 (parent Main Level 2); Date Range covers all requests',
  },
  'BLR-1036-results-3': {
    label: 'Results 3',
    text: 'An integrator, biller or operator user sees transaction requests of their own business and its sub-merchants; choosing a "Business" narrows the list to that business.',
    testData: 'Merchant user Main Level 2 with sub-merchant Sublevel 1',
  },
  'BLR-1036-filters-1': {
    label: 'Filters 1',
    text: '"Business" lists options under "MAIN MERCHANTS" and "SUB MERCHANTS"; for a merchant user it lists only their own business and its sub-merchants.',
    testData: 'Merchant: Main Level 2 / Sublevel 1; admin: all businesses',
  },
  'BLR-1036-filters-2': {
    label: 'Filters 2',
    text: 'A sub-merchant user does not see the "Business" filter.',
    testData: 'Sub-merchant user with Transaction Request access',
  },
  'BLR-1036-filters-3': {
    label: 'Filters 3',
    text: '"Agent" lists options under "MAIN AGENTS" and "SUB AGENTS"; after choosing a Business it lists only that business\'s agents.',
    testData:
      'A Business with main and sub agents (e.g. Sublevel 1: Restys Main Agent, Resty sub agent)',
  },
  'BLR-1036-filters-4': {
    label: 'Filters 4',
    text: 'After choosing a Business and an Agent, "Payment Link" lists only their payment links.',
    testData: 'A Business and Agent with payment links (e.g. Sublevel 1 + Restys Main Agent)',
  },
  'BLR-1036-filters-5': {
    label: 'Filters 5',
    text: 'The Business and Agent options match what the same user sees on the Transaction page.',
    testData: 'Same user on the Transaction page and the Transaction Request page',
  },
};

let role: Role;
let tr: TransactionRequestPage;

test.beforeEach(async ({ page }, testInfo) => {
  role = accountKeyFromProjectName(testInfo.project.name) as Role;
  tr = new TransactionRequestPage(page);
});

// File name base for this test's screenshots: "<case>-<account>", so runs of
// the same case under different accounts don't overwrite each other.
let shotBase: string | undefined;

// The test case row for this run, drawn after the test so Status is ticked.
let caseRow: { title: string; ac: string; testData: string } | undefined;

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== 'skipped') {
    await attachScreenshot(testInfo, { page, baseName: shotBase, label: 'final' });
  }
  shotBase = undefined;
  caseRow = undefined;
});

const firstLine = (s: string): string =>
  // Drop ANSI colour codes Playwright puts in error messages.
  s.replace(/\u001b\[[0-9;]*m/g, '').split('\n').find((l) => l.trim()) ?? s;

const esc = (s: string): string =>
  s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

// The test case as one row of the ticket's "Test Cases" table (Test Case
// Title + AC | Test Data | Remark | Status), with Status ticked from the run.
async function attachCaseRow(
  testInfo: Parameters<typeof attachTestCaseCard>[0],
  page: Page,
  row: { title: string; ac: string; testData: string; remark: string; passed: boolean }
): Promise<void> {
  const box = (on: boolean, text: string, color: string) =>
    `<div class="st" style="color:${color}"><span class="cb${on ? ' on' : ''}" style="${
      on ? `background:${color};border-color:${color}` : ''
    }">${on ? '✓' : ''}</span>${text}</div>`;
  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 12px; background: #fff;
      font: 13px/1.6 Inter, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #172b4d; }
    .wrap { width: 920px; }
    .cap { font-size: 13px; margin: 0 0 6px 6px; }
    .panel { background: #f1f2f4; border-radius: 8px; padding: 14px 6px 6px; }
    .panel h1 { font-size: 15px; font-weight: 600; margin: 0 0 12px 8px; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; background: #fff;
      border: 1px solid #dcdfe4; border-radius: 8px; overflow: hidden; }
    th { text-align: left; font-weight: 600; padding: 9px 8px; background: #f7f8f9;
      border-bottom: 1px solid #dcdfe4; }
    td { vertical-align: top; padding: 10px 8px; }
    th + th, td + td { border-left: 1px solid #dcdfe4; }
    .title { font-weight: 700; }
    .ac { margin-top: 14px; }
    .st { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
    .cb { width: 13px; height: 13px; border: 1px solid #8590a2; border-radius: 2px;
      color: #fff; font-size: 10px; line-height: 11px; text-align: center; }
  </style></head><body><div class="wrap">
    <div class="cap">Test Cases</div>
    <div class="panel"><h1>Valid Tests</h1>
      <table>
        <tr><th style="width:25%">Test Case Title</th><th style="width:25%">Test Data</th>
          <th style="width:25%">Remark</th><th>Status</th></tr>
        <tr>
          <td><div class="title">${esc(row.title)}</div><div class="ac">AC: ${esc(row.ac)}</div></td>
          <td>${esc(row.testData)}</td>
          <td>${esc(row.remark)}</td>
          <td>${box(row.passed, 'Test Passed', '#216e4e')}${box(!row.passed, 'Test Failed', '#ae2e24')}</td>
        </tr>
      </table>
    </div>
  </div></body></html>`;
  const cardPage = await page.context().newPage();
  try {
    await cardPage.setContent(html, { waitUntil: 'load' });
    const buffer = await cardPage.locator('.wrap').screenshot();
    await attachScreenshot(testInfo, { buffer, baseName: shotBase, label: 'test-case' });
  } finally {
    await cardPage.close();
  }
}

// Screenshot taken at the moment a check runs. `mark` gets a red outline and
// `note` a red label beside it, so the reader sees what was checked; both
// are removed afterwards. Viewport only unless fullPage (an open dropdown
// sits near the top of the page).
async function evidence(
  page: Page,
  testInfo: Parameters<typeof attachTestCaseCard>[0],
  label: string,
  opts: { mark?: Locator; note?: string; fullPage?: boolean } = {}
): Promise<void> {
  const marked = opts.mark && (await opts.mark.count()) > 0 ? opts.mark.first() : null;
  if (marked) {
    await marked.evaluate((el: any, note: string | null) => {
      const d = (globalThis as any).document;
      el.dataset.prevOutline = el.style.outline;
      el.style.outline = '3px solid #e5383b';
      el.style.outlineOffset = '2px';
      if (!note) return;
      const r = el.getBoundingClientRect();
      const tag = d.createElement('div');
      tag.id = 'pot-note';
      tag.textContent = note;
      Object.assign(tag.style, {
        position: 'fixed', zIndex: '2147483647', maxWidth: '420px',
        background: '#e5383b', color: '#fff', font: '600 14px/1.4 -apple-system, Segoe UI, sans-serif',
        padding: '6px 10px', borderRadius: '4px', boxShadow: '0 2px 6px rgba(0,0,0,.25)',
        pointerEvents: 'none',
      });
      d.body.appendChild(tag);
      // Right of the element if there's room, else below it.
      const w = tag.offsetWidth;
      const vw = (globalThis as any).innerWidth;
      if (r.right + 14 + w < vw) {
        tag.style.left = `${r.right + 14}px`;
        tag.style.top = `${Math.max(4, r.top + r.height / 2 - tag.offsetHeight / 2)}px`;
      } else {
        tag.style.left = `${Math.max(4, Math.min(r.left, vw - w - 8))}px`;
        tag.style.top = `${r.bottom + 10}px`;
      }
    }, opts.note ?? null);
  }
  try {
    await attachScreenshot(testInfo, {
      page,
      baseName: shotBase,
      label,
      fullPage: opts.fullPage ?? false,
    });
  } finally {
    if (marked) {
      await marked
        .evaluate((el: any) => {
          el.style.outline = el.dataset.prevOutline ?? '';
          el.style.outlineOffset = '';
          (globalThis as any).document.getElementById('pot-note')?.remove();
        })
        .catch(() => {});
    }
  }
}

function onlyFor(roles: Role[], why = 'not this account’s case'): void {
  test.skip(!roles.includes(role), `${why} (runs for ${roles.join(', ')})`);
}

// Per-account text: one string for every account, or one per account.
type PerRole = string | Partial<Record<Role, string>>;
const forRole = (v: PerRole | undefined, fallback: string): string =>
  (typeof v === 'string' ? v : v?.[role]) ?? fallback;

// Skip check first, then note the test case row (drawn in afterEach, once
// the result is known).
async function start(
  roles: Role[],
  _page: Page,
  _testInfo: Parameters<typeof attachTestCaseCard>[0],
  baseName: string,
  card: Omit<TestCaseCard, 'preconditions' | 'title' | 'testData'> & {
    title: PerRole;
    testData?: PerRole;
    preconditions?: string[];
  }
): Promise<void> {
  onlyFor(roles);
  shotBase = `${baseName}-${role}`;
  const ac = AC[baseName];
  caseRow = {
    title: forRole(card.title, ''),
    ac: ac?.label ?? baseName,
    testData: forRole(card.testData, ac?.testData ?? ''),
  };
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
// "Sublevel 1 (2), Main Level 2 (1)" — rows per business, for screenshot labels.
const perBusiness = (rows: TrRow[]): string => {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(businessOf(r), (counts.get(businessOf(r)) ?? 0) + 1);
  return [...counts.entries()].map(([b, n]) => `${b} (${n})`).join(', ') || 'none';
};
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
  pick: { business?: string; agent?: string } = {},
  shot?: { testInfo: Parameters<typeof attachTestCaseCard>[0]; filter: string; label: string }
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
    const result = {
      business: hasBusiness ? await readSelect2Options(other, 'merchantFilter') : null,
      agent: await readSelect2Options(other, 'agentFilter'),
      paymentLink: await readSelect2Options(other, 'paymentLinkName'),
    };
    if (shot) {
      const list =
        shot.filter === 'merchantFilter' ? result.business ?? [] :
        shot.filter === 'agentFilter' ? result.agent : result.paymentLink;
      await shotDropdown(other, shot.testInfo, shot.filter, shot.label,
        `Transaction page${pick.business ? ` ("${pick.business}")` : ''}: ${names(list).join(', ') || 'none'}`);
    }
    return result;
  } finally {
    await other.close();
  }
}

// The filter's select id on the Transaction Request page.
async function idOf(filter: 'business' | 'agent' | 'paymentLink'): Promise<string> {
  const id = await tr.filterId(filter);
  if (!id) throw new Error(`Transaction Request page has no ${filter} filter`);
  return id;
}

// Opens a select2 dropdown, screenshots it outlined with `note`, closes it.
async function shotDropdown(
  p: Page,
  testInfo: Parameters<typeof attachTestCaseCard>[0],
  selectId: string,
  label: string,
  note: string
): Promise<void> {
  await p.locator(`#select2-${selectId}-container`).click();
  await p.locator(`#select2-${selectId}-results`).waitFor({ state: 'visible' });
  await evidence(p, testInfo, label, {
    mark: p.locator('.select2-container--open .select2-dropdown').last(),
    note,
  });
  await p.keyboard.press('Escape');
}

// Picks the first Business whose Agent list passes `ok`; returns its name.
async function businessWithAgents(ok: (agents: DropdownOption[]) => boolean): Promise<string> {
  const businesses = (await tr.readOptions('business')).map((o) => o.name).slice(0, MAX_BUSINESSES_TRIED);
  for (const business of businesses) {
    await tr.select('business', business);
    if (ok(await tr.readOptions('agent'))) return business;
  }
  throw new Error(`test data: no Business among ${businesses.join(', ')} has the agents this case needs`);
}

test.describe('BLR-1036 Transaction Request — one page for every role', () => {
  // ---------------------------------------------------------------- Access

  test(
    'Access 1: merchant and sub-merchant users see Transaction Request in the sidebar and can open the page',
    TAGS,
    async ({ page }, testInfo) => {
      await start(MERCHANTS, page, testInfo, 'BLR-1036-access-1', {
        title: {
          mainMerchant: 'Merchant user sees Transaction Request in the sidebar and opens the page',
          subMerchant: 'Sub-merchant user sees Transaction Request in the sidebar and opens the page',
        },
        testData: {
          mainMerchant: 'Merchant user with Transaction Request access',
          subMerchant: 'Sub-merchant user with Transaction Request access',
        },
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
        const link = await tr.revealSidebarLink();
        await expect(link, 'Transaction Request link shows in the sidebar').toBeVisible();
        await evidence(page, testInfo, 'sidebar', {
          mark: link,
          note: 'Transaction Request is listed in the sidebar',
        });
      });
      await test.step('Open the page from the sidebar', async () => {
        await tr.openFromSidebar();
        await expect(tr.applyFilterButton, 'the page should show its filters').toBeVisible();
        // Let the first table load finish so the screenshot shows the page, not a spinner.
        await tr.waitForTableLoaded();
        await evidence(page, testInfo, 'page-opened', {
          mark: page.getByText('Transaction Request Management', { exact: true }),
          note: 'Transaction Request page opened from the sidebar',
        });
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
        // Expand Transaction if the agent has it, so the shot shows what's under it.
        await tr.revealSidebarLink();
        const group = tr.sidebarTransactionGroup();
        const hasGroup = await group.isVisible().catch(() => false);
        await evidence(page, testInfo, 'sidebar', {
          mark: hasGroup
            ? group.locator('xpath=..')
            : page.locator('a[href$="/dashboard"]').filter({ hasText: 'Dashboard' }).first(),
          note: hasGroup
            ? 'No Transaction Request under Transaction'
            : 'No Transaction Request in the sidebar',
        });
      });
      await test.step('Opening the page redirects to the Dashboard', async () => {
        await page.goto('https://test-web-admin.billeroo.com/transaction-request', {
          waitUntil: 'domcontentloaded',
        });
        await expect(page).toHaveURL(/\/dashboard(\?|$)/, { timeout: 30_000 });
        await page
          .getByText('CONSOLE', { exact: true })
          .first()
          .waitFor({ state: 'visible', timeout: 30_000 })
          .catch(() => {});
        await evidence(page, testInfo, 'redirected', {
          mark: page.locator('a[href$="/dashboard"]').filter({ hasText: 'Dashboard' }).first(),
          note: 'Opened /transaction-request directly → sent to the Dashboard',
        });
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
        testData: 'Merchant user; requests exist for their business, a sub-merchant and another business',
        steps: [`Open Transaction Request`, `Set Date Range ${TR_FROM} - ${TR_TO}`, 'Apply Filter'],
        expected: ['Every listed request belongs to the merchant or one of its sub-merchants'],
      });
      const scope = scopeFor('mainMerchant');
      const allowed = new Set(allowedBusinesses(scope));
      await tr.open();
      const result = await tr.applyDateRange(TR_FROM, TR_TO);
      expect(result.entries, 'the merchant should have transaction requests').toBeGreaterThan(0);
      const rows = await allRows(page, result);
      const outside = rows.filter((r) => !allowed.has(businessOf(r)));
      await evidence(page, testInfo, 'results', {
        mark: tr.tableBody(),
        note: `${rows.length} request(s): ${perBusiness(rows)} (allowed: ${[...allowed].join(', ')})`,
      });
      expect(describeRows(outside), `rows outside ${[...allowed].join(', ')}`).toEqual([]);
      // Test data the case needs: requests of the merchant's own business AND of
      // a sub-merchant, so the list shows both. Soft, so the scope check above
      // still decides the result if only the data is missing.
      expect
        .soft(
          rows.filter((r) => businessOf(r) === scope.ownBusiness).length,
          `test data: "${scope.ownBusiness}" (own business) has no transaction requests`
        )
        .toBeGreaterThan(0);
      expect
        .soft(
          rows.filter((r) => scope.subMerchants.includes(businessOf(r))).length,
          'test data: no sub-merchant transaction requests'
        )
        .toBeGreaterThan(0);
    }
  );

  test(
    'Results 2: sub-merchant user sees only their own business’s transaction requests',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['subMerchant'], page, testInfo, 'BLR-1036-results-2', {
        title: 'Sub-merchant user sees only their own business’s transaction requests',
        testData: 'Sub-merchant user; requests exist for their business, its parent and another business',
        steps: [`Open Transaction Request`, `Set Date Range ${TR_FROM} - ${TR_TO}`, 'Apply Filter'],
        expected: ['Every listed request belongs to the sub-merchant’s own business'],
      });
      const own = scopeFor('subMerchant').ownBusiness;
      await tr.open();
      const result = await tr.applyDateRange(TR_FROM, TR_TO);
      expect(result.entries, 'the sub-merchant should have transaction requests').toBeGreaterThan(0);
      const rows = await allRows(page, result);
      await evidence(page, testInfo, 'results', {
        mark: tr.tableBody(),
        note: `${rows.length} request(s): ${perBusiness(rows)} (allowed: ${own} only)`,
      });
      expect(describeRows(rows.filter((r) => businessOf(r) !== own)), `rows not of ${own}`).toEqual(
        []
      );
    }
  );

  test(
    'Results 3: integrator, biller or operator user sees their business and sub-merchants, and choosing a Business narrows the list',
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
      await tr.open();
      const first = await tr.applyDateRange(TR_FROM, TR_TO);
      expect(first.entries, 'the user should have transaction requests').toBeGreaterThan(0);
      const rows = await allRows(page, first);
      await evidence(page, testInfo, 'no-business', {
        mark: tr.tableBody(),
        note: `No Business picked: ${rows.length} request(s): ${perBusiness(rows)}`,
      });
      expect(
        describeRows(rows.filter((r) => !allowed.has(businessOf(r)))),
        'rows outside the user’s businesses'
      ).toEqual([]);
      // Prefer the least frequent business, so narrowing is visible.
      const counts = new Map<string, number>();
      for (const r of rows) counts.set(businessOf(r), (counts.get(businessOf(r)) ?? 0) + 1);
      const business = [...counts.entries()].sort((x, y) => x[1] - y[1])[0][0];
      await tr.select('business', business);
      const narrowed = await tr.applyDateRange(TR_FROM, TR_TO);
      const narrowedRows = await allRows(page, narrowed);
      await evidence(page, testInfo, 'business-picked', {
        mark: tr.tableBody(),
        note: `Business "${business}": ${narrowedRows.length} request(s): ${perBusiness(narrowedRows)}`,
      });
      expect(narrowed.entries, `"${business}" request count`).toBe(counts.get(business));
      expect(
        describeRows(narrowedRows.filter((r) => businessOf(r) !== business)),
        `rows not of "${business}"`
      ).toEqual([]);
    }
  );

  // --------------------------------------------------------------- Filters
  // One test per row of the ticket's Test Cases table (merchant users).

  test(
    'Filters 1a: Business filter lists options under MAIN MERCHANTS and SUB MERCHANTS',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-1a', {
        title: 'Business filter lists options under MAIN MERCHANTS and SUB MERCHANTS',
        testData: 'Merchant user',
        steps: ['Open Transaction Request', 'Open the Business dropdown'],
        expected: ['Options sit under MAIN MERCHANTS and SUB MERCHANTS'],
      });
      await tr.open();
      const options = await tr.readOptions('business');
      await shotDropdown(page, testInfo, await idOf('business'), 'business-dropdown',
        `Grouped: ${groupsOf(options).join(' / ') || 'no headings'}`);
      expect(groupsOf(options), 'Business group headings').toEqual(BUSINESS_GROUPS);
      expect(options.every((o) => o.group !== null), 'every option sits under a heading').toBe(true);
    }
  );

  test(
    'Filters 1b: Business filter for a merchant user lists only their own business and its sub-merchants',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-1b', {
        title: 'Business filter for a merchant user lists only their own business and its sub-merchants',
        testData: 'Merchant user with at least one sub-merchant',
        steps: ['Open Transaction Request', 'Open the Business dropdown'],
        expected: ['MAIN MERCHANTS: their business; SUB MERCHANTS: its sub-merchants; nothing else'],
      });
      const scope = scopeFor('mainMerchant');
      await tr.open();
      const options = await tr.readOptions('business');
      const main = options.filter((o) => o.group === 'MAIN MERCHANTS').map((o) => o.name);
      const subs = options.filter((o) => o.group === 'SUB MERCHANTS').map((o) => o.name).sort();
      await shotDropdown(page, testInfo, await idOf('business'), 'business-dropdown',
        `Main: ${main.join(', ') || 'none'} · Sub: ${subs.join(', ') || 'none'} (own business ${scope.ownBusiness})`);
      expect(scope.subMerchants.length, 'test data: merchant needs a sub-merchant').toBeGreaterThan(0);
      expect(main, 'MAIN MERCHANTS').toEqual([scope.ownBusiness]);
      expect(subs, 'SUB MERCHANTS').toEqual([...scope.subMerchants].sort());
    }
  );

  test(
    'Filters 2: sub-merchant user does not see the Business filter',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['subMerchant'], page, testInfo, 'BLR-1036-filters-2', {
        title: 'Sub-merchant user does not see the Business filter',
        testData: 'Sub-merchant user',
        steps: ['Open Transaction Request', 'Show all filters'],
        expected: ['No Business filter', 'The Agent filter is still shown'],
      });
      await tr.open();
      const businessShown = await tr.isFilterShown('business');
      const agentShown = await tr.isFilterShown('agent');
      await tr.waitForTableLoaded();
      await evidence(page, testInfo, 'filters', {
        // The whole filter panel, so the label sits below it, clear of the fields.
        mark: tr.applyFilterButton.locator('xpath=ancestor::form[1] | ancestor::div[contains(@class,"card")][1]').first(),
        note: businessShown ? 'Business filter IS shown' : 'No Business filter (Agent and Payment Link only)',
      });
      expect(businessShown, 'Business filter should be hidden').toBe(false);
      expect(agentShown, 'Agent filter should still show').toBe(true);
    }
  );

  test(
    'Filters 3a: Agent filter lists options under MAIN AGENTS and SUB AGENTS',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-3a', {
        title: 'Agent filter lists options under MAIN AGENTS and SUB AGENTS',
        testData: 'Merchant user; business with main and sub agents',
        steps: ['Open Transaction Request', 'Pick a Business with main and sub agents', 'Open Agent'],
        expected: ['Agent options sit under MAIN AGENTS and SUB AGENTS'],
      });
      await tr.open();
      // Agent options load only after a Business is picked (seen 2026-12-07).
      const business = await businessWithAgents((agents) =>
        AGENT_GROUPS.every((g) => agents.some((o) => o.group === g))
      );
      const agents = await tr.readOptions('agent');
      await shotDropdown(page, testInfo, await idOf('agent'), 'agent-dropdown',
        `Business "${business}": grouped ${groupsOf(agents).join(' / ')}`);
      expect(groupsOf(agents), 'Agent group headings').toEqual(AGENT_GROUPS);
      expect(agents.every((o) => o.group !== null), 'every option sits under a heading').toBe(true);
    }
  );

  test(
    'Filters 3b: after choosing a Business, the Agent filter lists only that business’s agents',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(240_000);
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-3b', {
        title: 'After choosing a Business, the Agent filter lists only that business’s agents',
        testData: 'Merchant user; two businesses with different agents',
        steps: ['Open Transaction Request', 'Pick each Business in turn', 'Open Agent'],
        expected: ['Agent lists only the picked business’s agents (same as the Transaction page)'],
      });
      await tr.open();
      const businesses = (await tr.readOptions('business')).map((o) => o.name);
      expect(businesses.length, 'test data: two businesses').toBeGreaterThanOrEqual(2);
      const seen: string[][] = [];
      for (const [i, business] of businesses.slice(0, 2).entries()) {
        const expected = await transactionPageOptions(page, { business });
        await tr.select('business', business);
        const shown = await tr.readOptions('agent');
        await shotDropdown(page, testInfo, await idOf('agent'), `agent-dropdown-${i + 1}`,
          `Business "${business}": ${names(shown).join(', ') || 'no agents'} (Transaction page: ${names(expected.agent).join(', ') || 'none'})`);
        expect(names(shown), `Agent options after "${business}" vs Transaction page`).toEqual(
          names(expected.agent)
        );
        seen.push(names(shown));
      }
      expect
        .soft(seen[0].join('|') !== seen[1].join('|'), 'test data: the two businesses should have different agents')
        .toBe(true);
    }
  );

  test(
    'Filters 4: after choosing a Business and an Agent, Payment Link lists only their payment links',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(300_000);
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-4', {
        title: 'After choosing a Business and an Agent, Payment Link lists only their payment links',
        testData: 'Business and agent with payment links; another agent with different payment links',
        steps: ['Open Transaction Request', 'Pick a Business, then each Agent', 'Open Payment Link'],
        expected: ['Payment Link lists only that Business and Agent’s links (same as the Transaction page)'],
      });
      await tr.open();
      const business = await businessWithAgents((agents) => agents.length >= 2);
      const agents = (await tr.readOptions('agent')).map((o) => o.name).slice(0, 2);
      const seen: string[][] = [];
      for (const [i, agent] of agents.entries()) {
        const expected = await transactionPageOptions(page, { business, agent });
        await tr.select('agent', agent);
        const shown = await tr.readOptions('paymentLink');
        await shotDropdown(page, testInfo, await idOf('paymentLink'), `payment-link-dropdown-${i + 1}`,
          `"${business}" + "${agent}": ${names(shown).join(', ') || 'no links'}`);
        expect(names(shown), `Payment Link after "${business}" + "${agent}" vs Transaction page`).toEqual(
          names(expected.paymentLink)
        );
        seen.push(names(shown));
      }
      expect.soft(seen[0].length, `test data: "${agents[0]}" should have payment links`).toBeGreaterThan(0);
      expect
        .soft(seen[0].join('|') !== seen[1]?.join('|'), 'test data: the two agents should have different payment links')
        .toBe(true);
    }
  );

  test(
    'Filters 5a: Business and Agent options match the Transaction page for a merchant user',
    TAGS,
    async ({ page }, testInfo) => {
      testInfo.setTimeout(240_000);
      await start(['mainMerchant'], page, testInfo, 'BLR-1036-filters-5a', {
        title: 'Business and Agent options match the Transaction page for a merchant user',
        testData: 'Merchant user; Transaction page and Transaction Request page',
        steps: ['Read Business and Agent on the Transaction page', 'Read them on Transaction Request'],
        expected: ['Same Business options', 'Same Agent options for the same Business'],
      });
      const txBusiness = await transactionPageOptions(page, {}, { testInfo, filter: 'merchantFilter', label: 'transaction-business' });
      await tr.open();
      const trBusiness = await tr.readOptions('business');
      await shotDropdown(page, testInfo, await idOf('business'), 'tr-business',
        `Transaction Request: ${trBusiness.length} Business option(s), Transaction page: ${txBusiness.business?.length ?? 0}`);
      expect(trBusiness, 'Business options vs Transaction page').toEqual(txBusiness.business);
      const business = await businessWithAgents((a) => a.length > 0);
      const txAgent = await transactionPageOptions(page, { business }, { testInfo, filter: 'agentFilter', label: 'transaction-agent' });
      const trAgent = await tr.readOptions('agent');
      await shotDropdown(page, testInfo, await idOf('agent'), 'tr-agent',
        `"${business}": Transaction Request ${names(trAgent).join(', ')} · Transaction page ${names(txAgent.agent).join(', ')}`);
      expect(trAgent, `Agent options for "${business}" vs Transaction page`).toEqual(txAgent.agent);
    }
  );

  test(
    'Filters 5b: Agent options match the Transaction page for a sub-merchant user',
    TAGS,
    async ({ page }, testInfo) => {
      await start(['subMerchant'], page, testInfo, 'BLR-1036-filters-5b', {
        title: 'Agent options match the Transaction page for a sub-merchant user',
        testData: 'Sub-merchant user; Transaction page and Transaction Request page',
        steps: ['Read Agent on the Transaction page', 'Read Agent on Transaction Request'],
        expected: ['Same Agent options'],
      });
      const tx = await transactionPageOptions(page, {}, { testInfo, filter: 'agentFilter', label: 'transaction-agent' });
      await tr.open();
      const trAgent = await tr.readOptions('agent');
      await shotDropdown(page, testInfo, await idOf('agent'), 'tr-agent',
        `Transaction Request: ${names(trAgent).join(', ') || 'none'} · Transaction page: ${names(tx.agent).join(', ') || 'none'}`);
      expect(trAgent, 'Agent options vs Transaction page').toEqual(tx.agent);
    }
  );
});
