// tests/platform/Transaction/transactionHelpers.ts
//
// ==============================================================================
// TRANSACTION LIST — DATE RANGE FILTER — SHARED FLOW (BLR-977)
// ==============================================================================
//
// Shared by transaction-list-date-range.spec.ts:
//   - attachTestCaseCard   screenshot of the written test case (start of test)
//   - runDateRange         Apply Filter for one range -> count, total, ids
//   - assertRowsInRange    every row's Date on the first + last page is in range
//   - snapshot helpers     save a run (V1/V2) and compare V2 against V1
//
// Confirmed live 2026-11-12 (Main Merchant):
//   - search: GET /transaction/page/search?...&query=from=<d>,to=<d>,offset=+08:00
//     &page=0&size=10 — the browser's offset IS sent; rows in `content`, id `uuid`
//   - totals: GET /transaction/page/search/totalAmount?query=<same>, body
//     {"totalAmount":"16538.26","billAmount":"18208.39"}
//   - txn_date is the "Date Created" column
// Not yet confirmed: whether the search honours a large `size` in one call
// (fetchTransactionIds returns null if fewer rows come back than the count).
//
// ==============================================================================

import fs from 'fs';
import path from 'path';
import {
  expect,
  type APIRequestContext,
  type Page,
  type Response,
  type TestInfo,
} from '@playwright/test';
import { TransactionPage } from '../../../pages/PLATFORM(SUPERADMIN)/transactionPage';
import { attachScreenshot } from '../../../utils/attachScreenshot';

export { expect };

export const SNAPSHOT_DIR = path.resolve(
  process.cwd(),
  'benchmarks',
  'transaction-list-date-range',
  'snapshots'
);

// Upper bound on rows pulled when collecting transaction ids for the V1/V2
// comparison. Larger ranges are compared on count + total only.
const MAX_ID_ROWS = Number(process.env.BLR977_MAX_ID_ROWS ?? 5000);

// Field names tried, in order, for a transaction's unique id in the search rows.
// `uuid` is what the rows carry (confirmed live 2026-11-12).
const ID_KEYS = [
  'uuid',
  'txnId',
  'txn_id',
  'transactionId',
  'id',
  'transactionReference',
  'txnReference',
  'referenceNumber',
];

// ------------------------------------------------------------------------------
// Test case card
// ------------------------------------------------------------------------------

export type TestCaseCard = {
  title: string;
  preconditions: string[];
  steps: string[];
  expected: string[];
  // Optional, shown when given: ticket key, AC label (e.g. "Filters 1"), the
  // AC text as written on the ticket, the test data, and the account used.
  ticket?: string;
  ac?: string;
  acText?: string;
  testData?: string;
  account?: string;
};
const escapeHtml = (s: string): string =>
  s.replace(
    /[<>&"]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c] as string
  );
// Renders the written test case as a card laid out like the Jira Test Cases
// table (Test Case Title + AC | Test Data), then the AC text, steps and
// expected results, and attaches a screenshot of just the card.
export async function attachTestCaseCard(
  testInfo: TestInfo,
  page: Page,
  card: TestCaseCard,
  baseName: string
): Promise<void> {
  const items = (list: string[]): string => list.map((i) => `<li>${escapeHtml(i)}</li>`).join('');
  const runAt = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', hour12: false });
  const testData = [
    card.account ? `Logged in as ${card.account}` : '',
    card.testData ?? '',
    ...card.preconditions,
  ].filter(Boolean);
  const html = `<!doctype html><html><head><style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 16px; background: #fff;
      font: 14px/1.55 -apple-system, 'Segoe UI', Roboto, sans-serif; color: #172b4d; }
    .card { width: 900px; border: 1px solid #dfe1e6; border-radius: 8px; overflow: hidden; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f4f5f7; text-align: left; font-weight: 600; padding: 10px 14px;
      border-bottom: 1px solid #dfe1e6; }
    th + th, td + td { border-left: 1px solid #dfe1e6; }
    td { vertical-align: top; padding: 12px 14px; }
    .title { font-weight: 700; }
    .aclabel { margin-top: 12px; }
    .block { border-top: 1px solid #dfe1e6; padding: 12px 14px; }
    h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #5e6c84;
      margin: 0 0 6px; }
    blockquote { margin: 0; padding: 8px 12px; background: #f4f5f7; border-left: 3px solid #0b7a3e;
      border-radius: 3px; }
    ol, ul { margin: 0; padding-left: 22px; }
    li { margin: 2px 0; }
    .foot { border-top: 1px solid #dfe1e6; padding: 8px 14px; font-size: 12px; color: #5e6c84; }
  </style></head><body><div class="card">
    <table>
      <tr><th style="width:55%">Test Case Title</th><th>Test Data</th></tr>
      <tr>
        <td><div class="title">${escapeHtml(card.title)}</div>
          ${card.ac ? `<div class="aclabel">AC: ${escapeHtml(card.ac)}</div>` : ''}</td>
        <td>${testData.map(escapeHtml).join('<br>')}</td>
      </tr>
    </table>
    ${card.acText ? `<div class="block"><h2>Acceptance criterion</h2><blockquote>${escapeHtml(card.acText)}</blockquote></div>` : ''}
    <div class="block"><h2>Steps</h2><ol>${items(card.steps)}</ol></div>
    <div class="block"><h2>Expected results</h2><ul>${items(card.expected)}</ul></div>
    <div class="foot">${escapeHtml([card.ticket, `Run ${runAt}`].filter(Boolean).join(' · '))}</div>
  </div></body></html>`;
  const cardPage = await page.context().newPage();
  try {
    await cardPage.setContent(html, { waitUntil: 'load' });
    const buffer = await cardPage.locator('.card').screenshot();
    await attachScreenshot(testInfo, { buffer, baseName, label: 'test-case' });
  } finally {
    await cardPage.close();
  }
}
// ------------------------------------------------------------------------------
// Dates
// ------------------------------------------------------------------------------

// YYYY-MM-DD of the day before `day` (calendar arithmetic, no timezone).
export function previousDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number): string => String(n).padStart(2, '0');

// Calendar day (YYYY-MM-DD) of a Date cell as displayed. Accepts
// "2026-10-15 13:05:00", "10/15/2026 1:05 PM", "October 15, 2026 ..." and
// "Oct 15, 2026 ...". Throws with the raw text if the format is unknown, so
// a new format shows up clearly instead of passing silently.
export function toDayKey(display: string): string {
  const text = display.trim();
  let m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${pad(Number(m[1]))}-${pad(Number(m[2]))}`;
  m = text.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (m) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (month >= 0) return `${m[3]}-${pad(month + 1)}-${pad(Number(m[2]))}`;
  }
  throw new Error(`Unrecognised Date cell format: "${display}" — add it to toDayKey()`);
}

// ------------------------------------------------------------------------------
// Response parsing
// ------------------------------------------------------------------------------

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

// First numeric value under a key containing "total" (or the body itself when
// it's a bare number). Null when nothing numeric is found.
function findTotal(value: unknown, depth = 0): number | null {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^-?[\d,]+(\.\d+)?$/.test(value.trim()))
    return Number(value.replace(/,/g, ''));
  if (!value || typeof value !== 'object' || depth > 3) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  for (const [k, v] of entries) {
    if (/total/i.test(k)) {
      const n = findTotal(v, depth + 1);
      if (n !== null) return n;
    }
  }
  for (const [, v] of entries) {
    if (v && typeof v === 'object') {
      const n = findTotal(v, depth + 1);
      if (n !== null) return n;
    }
  }
  return null;
}

export async function parseTotal(response: Response | null): Promise<number | null> {
  if (!response) return null;
  const n = findTotal(await readJson(response));
  return n === null ? null : Math.round(n * 100) / 100;
}

// The row array of a search response: the body itself if it's an array, else
// the first array of objects found under it (e.g. Spring's `content`).
function findRows(value: unknown, depth = 0): Record<string, unknown>[] | null {
  if (Array.isArray(value))
    return value.every((v) => v && typeof v === 'object')
      ? (value as Record<string, unknown>[])
      : null;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  for (const v of Object.values(value as Record<string, unknown>)) {
    const rows = findRows(v, depth + 1);
    if (rows) return rows;
  }
  return null;
}

// Re-runs the captured search as page 0 with `size` = all rows, using the
// same headers (auth), and returns every transaction id. Null when the rows
// or an id field can't be found, or the server returned fewer rows than the
// count (e.g. it caps `size`) — the ids would be incomplete.
export async function fetchTransactionIds(
  page: Page,
  searchResponse: Response,
  entries: number
): Promise<{ idKey: string; ids: string[] } | null> {
  if (entries === 0) return { idKey: '-', ids: [] };
  if (entries > MAX_ID_ROWS) return null;
  const url = new URL(searchResponse.url());
  url.searchParams.set('page', '0');
  url.searchParams.set('size', String(entries));
  // DataTables' own paging params ride along on the same request.
  url.searchParams.set('start', '0');
  url.searchParams.set('length', String(entries));
  const headers = Object.fromEntries(
    Object.entries(await searchResponse.request().allHeaders()).filter(
      ([k]) => !k.startsWith(':') && !['host', 'content-length', 'cookie'].includes(k.toLowerCase())
    )
  );
  const response = await page.request.get(url.toString(), { headers, timeout: 300_000 });
  if (!response.ok()) return null;
  const rows = findRows(await response.json().catch(() => undefined));
  if (!rows || rows.length !== entries) return null;
  const idKey = ID_KEYS.find((k) => rows[0][k] !== undefined && rows[0][k] !== null);
  if (!idKey) return null;
  return { idKey, ids: rows.map((r) => String(r[idKey])).sort() };
}

// ------------------------------------------------------------------------------
// One range
// ------------------------------------------------------------------------------

export type RangeResult = {
  from: string;
  to: string;
  entries: number;
  total: number | null;
  // Null when the ids couldn't be collected completely (see fetchTransactionIds).
  ids: string[] | null;
  idKey: string | null;
  // `offset` query param the app sent with the search, if any — shows whether
  // the browser timezone actually reaches the backend.
  offsetParam: string | null;
};

export async function runDateRange(
  page: Page,
  transactions: TransactionPage,
  from: string,
  to: string,
  opts: { collectIds?: boolean } = {}
): Promise<RangeResult> {
  const { entries, searchResponse, totalsResponse } = await transactions.applyDateRangeFilter(
    from,
    to
  );
  // Body is {"totalAmount":"16538.26","billAmount":"..."} (confirmed live
  // 2026-11-12). A range with no rows answers without a number — that's 0.
  const total = (await parseTotal(totalsResponse)) ?? (totalsResponse && entries === 0 ? 0 : null);
  const idResult = opts.collectIds
    ? await fetchTransactionIds(page, searchResponse, entries)
    : null;
  const params = new URL(searchResponse.url()).searchParams;
  const offsetParam =
    params.get('offset') ?? (params.get('query') ?? '').match(/offset=([^,]+)/)?.[1] ?? null;
  return {
    from,
    to,
    entries,
    total,
    ids: idResult?.ids ?? null,
    idKey: idResult?.idKey ?? null,
    offsetParam,
  };
}

// Every row's Date on the first page and the last page falls inside
// [from, to]. The list is checked at both ends so rows on the first and last
// day of the range are looked at, whichever way the table is sorted.
export async function assertRowsInRange(
  transactions: TransactionPage,
  from: string,
  to: string
): Promise<void> {
  const check = async (where: string): Promise<void> => {
    // txn_date is shown as "Date Created" (confirmed live 2026-11-12).
    const dates = await transactions.getColumnValues('Date Created');
    for (const value of dates) {
      const day = toDayKey(value);
      expect(
        day >= from && day <= to,
        `${where}: row dated "${value}" is outside ${from} to ${to}`
      ).toBe(true);
    }
  };
  await check('First page');
  if (await transactions.goToLastTablePage()) await check('Last page');
}

// ------------------------------------------------------------------------------
// V1 / V2 snapshot
// ------------------------------------------------------------------------------

export type Snapshot = {
  label: string;
  account: string;
  timezone: string;
  measuredAt: string;
  ranges: Record<string, RangeResult>;
};

export function snapshotFile(label: string, account: string, timezoneId: string): string {
  return path.join(
    SNAPSHOT_DIR,
    `${label}-${account}-${timezoneId.replace(/[^A-Za-z0-9]+/g, '_')}.json`
  );
}

export function writeSnapshot(snapshot: Snapshot): string {
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
  const file = snapshotFile(snapshot.label, snapshot.account, snapshot.timezone);
  fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
  return file;
}

export function readSnapshot(label: string, account: string, timezoneId: string): Snapshot | null {
  const file = snapshotFile(label, account, timezoneId);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot) : null;
}

// Compares each range against the baseline run. The range runs to the end of
// the current year, so transactions made between V1 and V2 legitimately show
// up in V2. So:
//   - every V1 transaction id must still be returned (none missing)
//   - V2 count = V1 count + the ids that are new in V2
//   - new ids are listed in the log so they can be eyeballed
// Without ids in both runs, only "V2 count >= V1 count" can be checked.
// Soft, so every difference is reported, not just the first.
export function assertMatchesBaseline(current: Snapshot, baseline: Snapshot): void {
  for (const [key, now] of Object.entries(current.ranges)) {
    const before = baseline.ranges[key];
    if (!before) {
      console.log(`[BLR-977] ${key}: not in ${baseline.label}, skipped`);
      continue;
    }
    const where = `${key} (${now.from} to ${now.to}) ${current.label} vs ${baseline.label}`;
    if (now.ids && before.ids) {
      const nowIds = new Set(now.ids);
      const beforeIds = new Set(before.ids);
      const missing = before.ids.filter((id) => !nowIds.has(id));
      const added = now.ids.filter((id) => !beforeIds.has(id));
      expect
        .soft(missing, `${where}: ${baseline.label} transactions no longer returned (${now.idKey})`)
        .toEqual([]);
      expect
        .soft(now.entries, `${where}: row count = ${baseline.label} count + new transactions`)
        .toBe(before.entries + added.length);
      if (added.length === 0 && now.total !== null && before.total !== null) {
        expect.soft(now.total, `${where}: total amount`).toBe(before.total);
      }
      console.log(
        `[BLR-977] ${key}: ${missing.length} missing, ${added.length} new since ${baseline.label}` +
          (added.length
            ? ` (${added.slice(0, 20).join(', ')}${added.length > 20 ? ', ...' : ''})`
            : '')
      );
    } else {
      expect
        .soft(now.entries, `${where}: row count should not drop below ${baseline.label}`)
        .toBeGreaterThanOrEqual(before.entries);
      console.log(`[BLR-977] ${key}: ids not available in both runs — compared row count only`);
    }
  }
}

// ==============================================================================
// EXPORT CSV (BLR-977 — filtering and exporting by Date Range)
// ==============================================================================
//
// Confirmed live 2026-11-13 (admin, Nov 1-7): the CSV has one row per list
// entry (72 = 72), unique Transaction References, and its Total Amount and
// Bill Amount columns add up exactly to the totals call's totalAmount and
// billAmount. Those are what an export that skips or repeats rows between
// chunks would break.

export const EXPORT_SNAPSHOT_DIR = path.resolve(
  process.cwd(),
  'benchmarks',
  'transaction-export',
  'snapshots'
);

// RFC 4180 CSV: quoted fields, "" escapes, commas/newlines inside quotes,
// CRLF or LF, optional UTF-8 BOM. Blank lines are dropped.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  row.push(field);
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

export type ExportCsv = {
  header: string[];
  rows: string[][];
  column(name: string): string[];
};

export function readExportCsv(filePath: string): ExportCsv {
  const [header = [], ...rows] = parseCsv(fs.readFileSync(filePath, 'utf8'));
  return {
    header,
    rows,
    column(name: string): string[] {
      const index = header.indexOf(name);
      if (index < 0)
        throw new Error(`Export CSV has no "${name}" column (columns: ${header.join(', ')})`);
      return rows.map((r) => r[index] ?? '');
    },
  };
}

// Sum of an amount column, to the cent. Accepts "1,200.00" and "1200.00".
export function sumAmounts(values: string[]): number {
  const cents = values.reduce(
    (acc, v) => acc + Math.round(Number(v.replace(/,/g, '') || 0) * 100),
    0
  );
  return cents / 100;
}

// The totals call body: {"totalAmount":"192141.85","billAmount":"204411.75"}.
// Null fields when the call wasn't seen or a field is missing.
export async function readTotals(
  response: Response | null
): Promise<{ totalAmount: number | null; billAmount: number | null }> {
  const body = (response ? await readJson(response) : undefined) as
    | Record<string, unknown>
    | undefined;
  const num = (v: unknown): number | null =>
    v === undefined || v === null || v === ''
      ? null
      : Math.round(Number(String(v).replace(/,/g, '')) * 100) / 100;
  return { totalAmount: num(body?.totalAmount), billAmount: num(body?.billAmount) };
}

// One key per exported transaction: its Transaction Reference, or — for the
// old rows that have none (27 on admin, mostly 2024-2025 failed test
// transactions, confirmed 2026-11-13) — "BR:" + its Business Reference.
// Business Reference alone isn't unique (248 repeats), but this pair is: all
// 19,034 admin rows got distinct keys.
export function exportRowKeys(csv: ExportCsv): string[] {
  const transactionRefs = csv.column('Transaction Reference');
  const businessRefs = csv.column('Business Reference');
  return transactionRefs.map((ref, i) => (ref.trim() ? ref : `BR:${businessRefs[i]}`));
}

// Values that appear more than once, with how many times.
export function duplicates(values: string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Object.fromEntries([...counts].filter(([, n]) => n > 1));
}

export type ExportTiming = { responseMs: number; downloadMs: number };

export type TimingStats = { avg: number; median: number; min: number; max: number };

function timingStats(values: number[]): TimingStats {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    avg: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted[sorted.length - 1],
  };
}

export function summarizeTimings(runs: ExportTiming[]): {
  response: TimingStats;
  download: TimingStats;
} {
  return {
    response: timingStats(runs.map((r) => r.responseMs)),
    download: timingStats(runs.map((r) => r.downloadMs)),
  };
}

export type ExportSnapshot = {
  label: string;
  account: string;
  timezone: string;
  measuredAt: string;
  from: string;
  to: string;
  rows: number;
  totalAmount: number;
  billAmount: number;
  // Averages over `runs` (click -> response, click -> file saved).
  responseMs: number;
  downloadMs: number;
  timing: { response: TimingStats; download: TimingStats };
  runs: ExportTiming[];
  bytes: number;
  // Sorted row keys (see exportRowKeys) in the export.
  references: string[];
};

export function exportSnapshotFile(label: string, account: string, timezoneId: string): string {
  return path.join(
    EXPORT_SNAPSHOT_DIR,
    `${label}-${account}-${timezoneId.replace(/[^A-Za-z0-9]+/g, '_')}.json`
  );
}

export function writeExportSnapshot(snapshot: ExportSnapshot): string {
  fs.mkdirSync(EXPORT_SNAPSHOT_DIR, { recursive: true });
  const file = exportSnapshotFile(snapshot.label, snapshot.account, snapshot.timezone);
  fs.writeFileSync(file, JSON.stringify(snapshot, null, 2));
  return file;
}

export function readExportSnapshot(
  label: string,
  account: string,
  timezoneId: string
): ExportSnapshot | null {
  const file = exportSnapshotFile(label, account, timezoneId);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as ExportSnapshot) : null;
}

// V2 export vs V1 for the same range. The range is open to year end, so
// transactions made in between legitimately appear in V2: every V1
// reference must still be exported, and V2 rows = V1 rows + the new ones.
export function assertExportMatchesBaseline(now: ExportSnapshot, before: ExportSnapshot): void {
  const where = `Export ${now.from} to ${now.to} ${now.label} vs ${before.label}`;
  const nowRefs = new Set(now.references);
  const beforeRefs = new Set(before.references);
  const missing = before.references.filter((r) => !nowRefs.has(r));
  const added = now.references.filter((r) => !beforeRefs.has(r));
  expect
    .soft(missing, `${where}: ${before.label} transactions missing from the export`)
    .toEqual([]);
  expect
    .soft(now.rows, `${where}: rows = ${before.label} rows + new transactions`)
    .toBe(before.rows + added.length);
  if (added.length === 0) {
    expect.soft(now.totalAmount, `${where}: Total Amount sum`).toBe(before.totalAmount);
  }
  console.log(
    `[BLR-977 export] ${where}: ${missing.length} missing, ${added.length} new; ` +
      `export avg ${before.responseMs}ms -> ${now.responseMs}ms (saved avg ${before.downloadMs}ms -> ${now.downloadMs}ms)`
  );
}

// ==============================================================================
// FILTER REGRESSION — sample data (transaction-list-filters.spec.ts)
// ==============================================================================

// One transaction as the list search returns it (only the fields the filter
// regression reads; confirmed live 2026-11-19).
export type TransactionRow = {
  transactionReference: string | null;
  merchantReference: string | null;
  processorReference: string | null;
  transactionDate: string; // UTC, e.g. "2026-11-19T07:17:03"
  datePosted: string | null; // PHT, e.g. "2026-08-13T18:51:12"
  merchantName: string | null;
  agentName: string | null;
  paymentLinkName: string | null;
  paymentOption: string | null;
  identifier: string | null;
  totalAmount: number | null;
  processorCode: string | null;
  serviceProviderName: string | null;
  statusCode: string | null;
};

// The rows of a search response (what the table is showing).
export async function searchRows(response: Response): Promise<TransactionRow[]> {
  const body = (await readJson(response)) as { content?: TransactionRow[] } | undefined;
  return body?.content ?? [];
}

// A list search the page sent, kept as plain data (URL + auth headers) so it
// can be re-run with another query or page size from any test.
export type CapturedSearch = { url: string; headers: Record<string, string> };

export async function captureSearch(searchResponse: Response): Promise<CapturedSearch> {
  const headers = Object.fromEntries(
    Object.entries(await searchResponse.request().allHeaders()).filter(
      ([k]) => !k.startsWith(':') && !['host', 'content-length', 'cookie'].includes(k.toLowerCase())
    )
  );
  return { url: searchResponse.url(), headers };
}

// Re-runs the captured search as page 0 with `size` rows, optionally with a
// different `query`. Returns the rows and the total entry count. Used to
// sample real transactions (so the regression never depends on hard-coded
// data) and to check a dropdown option has transactions before using it.
export async function runSearch(
  request: APIRequestContext,
  search: CapturedSearch,
  opts: { size: number; query?: string }
): Promise<{ rows: TransactionRow[]; total: number }> {
  const url = new URL(search.url);
  for (const [k, v] of [
    ['page', '0'],
    ['start', '0'],
    ['size', String(opts.size)],
    ['length', String(opts.size)],
  ]) {
    url.searchParams.set(k, v);
  }
  if (opts.query !== undefined) url.searchParams.set('query', opts.query);
  const response = await request.get(url.toString(), { headers: search.headers, timeout: 180_000 });
  if (!response.ok()) throw new Error(`Search failed: HTTP ${response.status()}`);
  const body = (await response.json()) as { content?: TransactionRow[]; totalElements?: number };
  return { rows: body.content ?? [], total: body.totalElements ?? (body.content ?? []).length };
}

// A real value: not null/empty and not the "-" the API uses for "none".
export function hasValue(v: unknown): boolean {
  return v !== null && v !== undefined && String(v).trim() !== '' && String(v).trim() !== '-';
}

// The most common real value of `field` in the sample, with a row that has
// it (so a dependent filter can first pick that row's Business). Null when
// no row has the field.
export function mostCommon<K extends keyof TransactionRow>(
  rows: TransactionRow[],
  field: K
): { value: string; row: TransactionRow } | null {
  const counts = new Map<string, { n: number; row: TransactionRow }>();
  for (const row of rows) {
    if (!hasValue(row[field])) continue;
    const key = String(row[field]).trim();
    const entry = counts.get(key) ?? { n: 0, row };
    entry.n++;
    counts.set(key, entry);
  }
  const best = [...counts.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  return best ? { value: best[0], row: best[1].row } : null;
}

// Calendar day (YYYY-MM-DD) of a UTC timestamp at a +HH:MM offset.
export function dayAtOffset(utc: string, offset: string): string {
  const m = offset.match(/^([+-])(\d{2}):(\d{2})$/);
  const minutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return new Date(new Date(`${utc}Z`).getTime() + minutes * 60_000).toISOString().slice(0, 10);
}
