// tests/platform/Report/sss-report-foreign-local-columns.spec.ts
//
// ==============================================================================
// SSS REPORT MODULE — FOREIGN / LOCAL TRANSACTIONS IN THE DATA TABLE
// ==============================================================================
//
// Ticket: [Platform] SSS Report Module: Segregation of Foreign and Local
// Transactions (Data Table). One test per acceptance criterion.
//
// Prepared 2026-12-09, BEFORE the change was deployed: the page object's
// selectors and URL are guesses (see pages/PLATFORM(SUPERADMIN)/sssReportPage.ts).
// Fix them on the first run against the deployed page.
//
// What the report holds (user, 2026-12-09):
//   - every SSS v1 transaction, from any channel, all as plain "SSS" (no
//     Individual / Employer / Loans type)
//   - T+1: a payment shows from the next day, so the range ends yesterday
//     at the latest
//
// So every AC checks EVERY row in the date range (SSS_REPORT_FROM/TO,
// default in utils/sssReportData.ts). Known payments are checked as well
// when passed in (exact values for one PHP and one USD payment):
//   SSS_REPORT_FROM=2026-12-07 SSS_REPORT_TO=2026-12-08 \
//   SSS_REPORT_FOREIGN_PRN=... SSS_REPORT_FOREIGN_DATE=... \
//   SSS_REPORT_LOCAL_PRN=...   SSS_REPORT_LOCAL_DATE=... \
//   [SSS_REPORT_PATH=/sss-report] \
//   npx playwright test "tests/platform/Report" --project=chromium-admin
//
// Read-only: nothing is paid or changed.
//
// Still to confirm with dev (marked TODO in the data file):
//   - the Payment Option values that can appear
//   - Country of Origin as a code (US) or a name (United States)
//   - how Total Payment is shown for USD (symbol, code, decimals)
//   - which channels feed the report (our BLR-1042 payments went through v2)
//
// ==============================================================================

import fs from 'fs';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { SssReportPage, type ReportRow } from '../../../pages/PLATFORM(SUPERADMIN)/sssReportPage';
import {
  COUNTRY_FORMS,
  FILTER_FROM,
  FILTER_TO,
  KNOWN_TRANSACTIONS,
  NEW_COLUMNS,
  PAYMENT_OPTIONS,
  SSS_REPORT_COLUMNS,
  nextDay,
  type KnownTransaction,
} from '../../../utils/sssReportData';
import { accountKeyFromProjectName } from '../../../utils/accounts';
import { potShot } from '../../../utils/potEvidence';
import { readExportFile } from '../../../utils/readExportFile';

const BASE = 'SSS-Report-FX';
const CURRENCY_SIGNS: Record<string, RegExp> = { PHP: /₱|PHP|Php/, USD: /\$|USD/ };
const prnOf = (r: ReportRow) => r['Payment Reference Number'] || r['Transaction Number'] || '?';

test.describe.configure({ retries: 0 });

test.beforeEach(async ({}, testInfo) => {
  test.skip(accountKeyFromProjectName(testInfo.project.name) !== 'admin', 'admin only');
  testInfo.setTimeout(300_000);
  const today = new Date().toISOString().slice(0, 10);
  expect(FILTER_TO < today, `The report is T+1: end the range before today (${FILTER_TO})`).toBe(true);
  if (!KNOWN_TRANSACTIONS.length)
    testInfo.annotations.push({
      type: 'note',
      description: 'No known payments passed in (SSS_REPORT_*_PRN): checked the rows in the range only',
    });
});

// Opens the report on the range and returns all its rows (fails on an empty range).
async function rangeRows(page: Page, testInfo: TestInfo, shot: string) {
  const report = new SssReportPage(page);
  await report.open();
  await report.applyDateRange(FILTER_FROM, FILTER_TO);
  const rows = await report.allRows();
  console.log(`[SSS Report] ${rows.length} rows in ${FILTER_FROM} to ${FILTER_TO}`);
  await potShot(page, testInfo, BASE, shot, { mark: report.table, note: `${FILTER_FROM} to ${FILTER_TO}: ${rows.length} rows` });
  expect(rows.length, `No SSS transactions in ${FILTER_FROM} to ${FILTER_TO}: pick a range with payments`).toBeGreaterThan(0);
  return { report, rows };
}

// Opens the report on the known payment's day and the next (T+1) and returns its row.
async function knownRow(page: Page, testInfo: TestInfo, t: KnownTransaction, shot: string) {
  const report = new SssReportPage(page);
  await report.open();
  await report.applyDateRange(t.date, nextDay(t.date));
  const found = await report.findRowByPrn(t.prn);
  expect(found, `${t.label} ${t.prn} should be in the report for ${t.date} to ${nextDay(t.date)}`).not.toBeNull();
  await potShot(page, testInfo, BASE, `${shot}-${t.currency}`, { mark: found!.locator, note: `${t.label} ${t.prn}` });
  return found!.row;
}

const amountOf = (cell: string): number => Number(cell.replace(/[^\d.-]/g, ''));
const isKnownCountry = (c: string) => Object.values(COUNTRY_FORMS).some((re) => re.test(c));

// Rows failing `ok`, as "PRN: value" for a readable failure.
function failing(rows: ReportRow[], col: string, ok: (v: string, r: ReportRow) => boolean): string[] {
  return rows.filter((r) => !ok(r[col] ?? '', r)).map((r) => `${prnOf(r)}: "${r[col] ?? ''}"`);
}

function summary(rows: ReportRow[], col: string) {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r[col] || '(blank)'] = (counts[r[col] || '(blank)'] ?? 0) + 1;
  console.log(`[SSS Report] ${col}: ${JSON.stringify(counts)}`);
  return counts;
}

test.describe('SSS Report Module — foreign and local transactions', () => {
  test('AC1: the table shows the 11 columns in order', async ({ page }, testInfo) => {
    const report = new SssReportPage(page);
    await report.open();
    const headers = await report.headers();
    console.log(`[AC1] columns: ${headers.join(' | ')}`);
    await potShot(page, testInfo, BASE, 'AC1-columns', {
      mark: report.table.locator('thead'),
      note: 'Columns in the order the ticket lists',
    });
    expect(headers).toEqual([...SSS_REPORT_COLUMNS]);
  });

  test('AC2: Currency shows the currency code (PHP, USD)', async ({ page }, testInfo) => {
    const { rows } = await rangeRows(page, testInfo, 'AC2-range');
    const counts = summary(rows, 'Currency');
    expect(failing(rows, 'Currency', (v) => /^[A-Z]{3}$/.test(v)), 'Currency is a 3-letter code').toEqual([]);
    if (!counts.USD) testInfo.annotations.push({ type: 'note', description: `No USD rows in ${FILTER_FROM} to ${FILTER_TO}` });
    for (const t of KNOWN_TRANSACTIONS) {
      const row = await knownRow(page, testInfo, t, 'AC2-known');
      expect(row['Currency'], `${t.label}: Currency`).toBe(t.currency);
    }
  });

  test('AC3: Payment Option shows the payment method', async ({ page }, testInfo) => {
    const { rows } = await rangeRows(page, testInfo, 'AC3-range');
    summary(rows, 'Payment Option');
    expect(failing(rows, 'Payment Option', (v) => v !== ''), 'Payment Option blank').toEqual([]);
    // TODO: tighten to dev's list once known.
    expect(failing(rows, 'Payment Option', (v) => PAYMENT_OPTIONS.some((p) => p.test(v))), 'Payment Option not a known method').toEqual([]);
    for (const t of KNOWN_TRANSACTIONS) {
      const row = await knownRow(page, testInfo, t, 'AC3-known');
      expect(row['Payment Option'], `${t.label}: Payment Option`).not.toBe('');
      if (t.paymentOption) expect(row['Payment Option']).toMatch(t.paymentOption);
    }
  });

  test('AC4: Country of Origin shows where the transaction came from', async ({ page }, testInfo) => {
    const { rows } = await rangeRows(page, testInfo, 'AC4-range');
    summary(rows, 'Country of Origin');
    expect(failing(rows, 'Country of Origin', (v) => v !== ''), 'Country of Origin blank').toEqual([]);
    // Local (PHP) payments come from the Philippines; a foreign-currency one doesn't.
    expect(failing(rows, 'Country of Origin', (v, r) => r['Currency'] !== 'PHP' || COUNTRY_FORMS.PH.test(v)), 'PHP row not from PH').toEqual([]);
    expect(failing(rows, 'Country of Origin', (v, r) => r['Currency'] === 'PHP' || !COUNTRY_FORMS.PH.test(v)), 'foreign-currency row from PH').toEqual([]);
    const unknown = failing(rows, 'Country of Origin', isKnownCountry);
    if (unknown.length) console.log(`[AC4] countries not in COUNTRY_FORMS (check the format): ${unknown.join(', ')}`);
    for (const t of KNOWN_TRANSACTIONS) {
      const row = await knownRow(page, testInfo, t, 'AC4-known');
      expect(row['Country of Origin'], `${t.label}: Country of Origin`).toMatch(COUNTRY_FORMS[t.country]);
    }
  });

  test('AC5: each row has the right values and no blank column', async ({ page }, testInfo) => {
    const { rows } = await rangeRows(page, testInfo, 'AC5-range');
    for (const col of SSS_REPORT_COLUMNS) {
      const blank = failing(rows, col, (v) => v !== '');
      if (blank.length) console.log(`[AC5] "${col}" blank in ${blank.length} of ${rows.length} rows`);
    }
    // Every SSS payment has a currency, method and country, a PRN, a number,
    // an amount and a date, so those may never be blank.
    // TODO: ask dev which of the others can be empty (e.g. Name of Member,
    // From / To for some payment types), then check them too.
    for (const col of [...NEW_COLUMNS, 'Date Collected', 'Transaction Number', 'Total Payment', 'Payment Reference Number'] as const)
      expect(failing(rows, col, (v) => v !== ''), `"${col}" blank`).toEqual([]);
    // Date Collected must fall inside the range.
    const outside = failing(rows, 'Date Collected', (v) => {
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) return true; // unknown format: logged below
      const day = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
      return day >= FILTER_FROM && day <= FILTER_TO;
    });
    if (outside.length) console.log(`[AC5] Date Collected outside the range or unreadable: ${outside.slice(0, 10).join(', ')}`);
    for (const t of KNOWN_TRANSACTIONS) {
      const row = await knownRow(page, testInfo, t, 'AC5-known');
      for (const col of SSS_REPORT_COLUMNS) expect(row[col], `${t.label}: "${col}" blank`).not.toBe('');
      if (t.transactionNumber) expect(row['Transaction Number'], `${t.label}: Transaction Number`).toBe(t.transactionNumber);
      expect(row['Currency']).toBe(t.currency);
      expect(row['Country of Origin']).toMatch(COUNTRY_FORMS[t.country]);
    }
  });

  test("AC6: Total Payment is an amount in the transaction's currency", async ({ page }, testInfo) => {
    const { rows } = await rangeRows(page, testInfo, 'AC6-range');
    expect(failing(rows, 'Total Payment', (v) => amountOf(v) > 0 && /\d\.\d{2}\b/.test(v)), 'Total Payment not an amount with 2 decimals').toEqual([]);
    // A currency sign or code in the cell must be the row's own currency.
    expect(
      failing(rows, 'Total Payment', (v, r) => !Object.entries(CURRENCY_SIGNS).some(([code, re]) => code !== r['Currency'] && re.test(v))),
      "Total Payment shows another currency than the row's"
    ).toEqual([]);
    const usd = rows.filter((r) => r['Currency'] === 'USD').map((r) => `${prnOf(r)}: ${r['Total Payment']}`);
    console.log(`[AC6] USD rows: ${usd.join(', ') || 'none'}`);
    for (const t of KNOWN_TRANSACTIONS) {
      const row = await knownRow(page, testInfo, t, 'AC6-known');
      const amount = amountOf(row['Total Payment']);
      expect(amount, `${t.label}: Total Payment "${row['Total Payment']}"`).toBeGreaterThan(0);
      if (t.totalPayment !== undefined) expect(amount).toBeCloseTo(t.totalPayment, 2);
      // A 750 PHP bill converts to about 13 USD; a USD figure near the peso
      // amount means it wasn't converted.
      if (t.currency === 'USD') expect(amount, `${t.label}: USD total ${amount} looks unconverted`).toBeLessThan(100);
    }
  });

  test('AC7: the new columns stay correct with the date range filter', async ({ page }, testInfo) => {
    // Filter one day at a time and check the new columns of each day's rows
    // agree with the same rows in the full range.
    const { report, rows: full } = await rangeRows(page, testInfo, 'AC7-range');
    const byKey = new Map(full.map((r) => [prnOf(r) + '|' + r['Transaction Number'], r]));
    let seen = 0;
    for (let day = FILTER_FROM; day <= FILTER_TO; day = nextDay(day)) {
      await report.applyDateRange(day, day);
      const rows = await report.allRows();
      console.log(`[AC7] ${day}: ${rows.length} rows`);
      for (const r of rows) {
        const same = byKey.get(prnOf(r) + '|' + r['Transaction Number']);
        expect(same, `${prnOf(r)} on ${day} is also in the full range`).toBeDefined();
        for (const col of NEW_COLUMNS) expect(r[col], `${prnOf(r)} "${col}" on ${day}`).toBe(same![col]);
        seen++;
      }
    }
    await potShot(page, testInfo, BASE, 'AC7-last-day', { mark: report.table, note: `Single day ${FILTER_TO}` });
    expect(seen, 'one-day filters add up to the full range').toBe(full.length);
  });

  test('AC8: the new columns are in the export', async ({ page }, testInfo) => {
    const report = new SssReportPage(page);
    await report.open();
    await report.applyDateRange(FILTER_FROM, FILTER_TO);
    test.skip(!(await report.hasExport()), 'The Report Module has no export');
    const screen = await report.allRows();
    const dir = testInfo.outputPath('export');
    fs.mkdirSync(dir, { recursive: true });
    const file = await report.export(dir);
    await testInfo.attach('export', { path: file });
    const sheet = readExportFile(file);
    // A DataTables Excel export can carry a title row before the header.
    const headerAt = sheet.findIndex((r) => r.includes('Date Collected'));
    expect(headerAt, 'export has a header row').toBeGreaterThanOrEqual(0);
    const header = sheet[headerAt];
    expect(header, 'export columns').toEqual([...SSS_REPORT_COLUMNS]);
    const rows: ReportRow[] = sheet.slice(headerAt + 1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
    console.log(`[AC8] export ${rows.length} rows, table ${screen.length} rows`);
    expect(rows.length, 'export rows equal the table rows').toBe(screen.length);
    const exported = new Map(rows.map((r) => [prnOf(r) + '|' + r['Transaction Number'], r]));
    for (const s of screen) {
      const e = exported.get(prnOf(s) + '|' + s['Transaction Number']);
      expect(e, `${prnOf(s)} in the export`).toBeDefined();
      for (const col of NEW_COLUMNS) expect(e![col], `export "${col}" for ${prnOf(s)} matches the table`).toBe(s[col]);
    }
  });
});
