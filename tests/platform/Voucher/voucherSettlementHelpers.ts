// tests/platform/Voucher/voucherSettlementHelpers.ts
//
// ==============================================================================
// VOUCHER SETTLEMENT — SHARED CHECKS (BLR-1039)
// ==============================================================================
//
// Reads Settlement exports into { header -> value } rows like the table, and
// checks the two new columns (ticket as revised 2026-11-27):
//   Voucher Denomination = the amount saved on each redeemed voucher, NOT the
//                          value currently in Voucher Maintenance. So a
//                          Maintenance mismatch is only a note (the amount may
//                          have changed since those vouchers were made).
//   Transaction Amount   = Voucher Denomination x Voucher Count x Redeem Count
//   One row per Date + Merchant + Voucher Count + Voucher Denomination
//                          (different amounts on one date = separate rows)
// Amounts are compared in centavos so "60", "60.00", "PHP 60.00" and
// "₱1,200.00" all compare as numbers. Merchant names are compared trimmed
// (some end in a space, e.g. "Quanby Legal ").
//
// ==============================================================================
import fs from 'fs';
import path from 'path';
import { parseCsv } from '../Transaction/transactionHelpers';
import { readXlsx } from './voucherPaymentHelpers';
import type { BrowserContext, Page } from '@playwright/test';
import { VoucherMaintenancePage } from '../../../pages/PLATFORM(SUPERADMIN)/voucherMaintenancePage';

export { attachTestCaseCard, expect } from '../Transaction/transactionHelpers';

export type SettlementRow = Record<string, string>;
export type SettlementFile = { header: string[]; rows: SettlementRow[] };

// "₱1,234.50" / "PHP 60.00" / "60" -> 123450 / 6000 / 6000. NaN when the cell
// has no number (e.g. "-").
export function toCentavos(value: string): number {
  const cleaned = value.replace(/[^\d.-]/g, '');
  if (!/\d/.test(cleaned)) return NaN;
  return Math.round(Number(cleaned) * 100);
}

export function merchantKey(name: string): string {
  return name.trim();
}

// Excel serial day (e.g. "46350") -> "2026-11-24". Other values unchanged.
function excelSerialToDay(value: string): string {
  if (!/^\d{5}(\.\d+)?$/.test(value)) return value;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(Number(value)) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

// Reads a CSV or Excel Settlement export. The Excel file has a one-cell title
// row ("Billeroo - Voucher Settlement List") above the header; it is dropped.
export function readSettlementExport(filePath: string): SettlementFile {
  const isXlsx = path.extname(filePath).toLowerCase() === '.xlsx';
  let table = isXlsx ? readXlsx(filePath) : parseCsv(fs.readFileSync(filePath, 'utf8'));
  if (table.length && table[0].filter((v) => v !== '').length === 1 && /settlement/i.test(table[0][0])) {
    table = table.slice(1);
  }
  const [header = [], ...data] = table;
  const rows = data.map((r) => {
    const row = Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']));
    if (isXlsx && 'Date' in row) row['Date'] = excelSerialToDay(row['Date']);
    return row;
  });
  return { header, rows };
}

// --- Current Maintenance denominations (reference only) ---------------------
//
// Revised ticket (2026-11-27): Voucher Denomination is "based on the amount
// saved on each redeemed voucher, not on the value currently configured in
// the maintenance module". Current Maintenance values are still useful: a row
// that differs from them is logged so it can be checked by hand, and the E2E
// (vouchers redeemed just now) expects them. A Set per merchant leaves room
// for a merchant with more than one configuration.

export type KnownDenominations = Map<string, Set<number>>; // merchant -> centavos

// Read once per worker: the answer doesn't change between tests of a run.
let knownCache: Promise<KnownDenominations> | undefined;

export function knownDenominations(page: Page): Promise<KnownDenominations> {
  if (!knownCache) {
    knownCache = readKnownDenominations(page).catch((e) => {
      knownCache = undefined;
      throw e;
    });
  }
  return knownCache;
}

async function readKnownDenominations(page: Page): Promise<KnownDenominations> {
  const known: KnownDenominations = new Map();
  const tab = await page.context().newPage();
  try {
    const maintenance = new VoucherMaintenancePage(tab);
    await maintenance.goToVoucherMaintenance();
    for (const c of await maintenance.configs()) {
      const centavos = toCentavos(c.denomination);
      if (!Number.isFinite(centavos)) continue;
      const k = merchantKey(c.merchant);
      if (!known.has(k)) known.set(k, new Set());
      known.get(k)!.add(centavos);
    }
  } finally {
    await tab.close();
  }
  console.log(
    `[BLR-1039] Maintenance denominations: ${[...known]
      .map(([m, s]) => `${m}={${[...s].map((c) => (c / 100).toFixed(2)).join(', ')}}`)
      .join('; ')}`
  );
  return known;
}

export const centavosText = (c: number): string => (c / 100).toFixed(2);
const count = (v: string | undefined): number => Number((v ?? '').replace(/,/g, '').trim() || NaN);
const rowLabel = (where: string, r: SettlementRow, i: number): string =>
  `${where} row ${i + 1} (${r['Date']} | ${r['Merchant']} | VC ${r['Voucher Count']})`;

// One problem per row that breaks a rule, as readable text. Empty = all good.
//   - Denomination, Voucher Count, Redeem Count, Transaction Amount are numbers
//   - Denomination > 0
//   - Transaction Amount = Denomination x Voucher Count x Redeem Count
export function denominationProblems(rows: SettlementRow[], where: string): string[] {
  const problems: string[] = [];
  rows.forEach((r, i) => {
    const at = rowLabel(where, r, i);
    const denom = toCentavos(r['Voucher Denomination'] ?? '');
    const vc = count(r['Voucher Count']);
    const redeem = count(r['Redeem Count']);
    const amount = toCentavos(r['Transaction Amount'] ?? '');
    if ([denom, vc, redeem, amount].some(Number.isNaN)) {
      problems.push(
        `${at}: not a number (Denomination "${r['Voucher Denomination']}", Voucher Count "${r['Voucher Count']}", Redeem Count "${r['Redeem Count']}", Transaction Amount "${r['Transaction Amount']}")`
      );
      return;
    }
    if (denom <= 0) problems.push(`${at}: Voucher Denomination "${r['Voucher Denomination']}" should be more than 0`);
    const want = denom * vc * redeem;
    if (amount !== want) {
      problems.push(
        `${at}: Transaction Amount "${r['Transaction Amount']}" but ${r['Voucher Denomination']} x ${vc} x ${redeem} = ${centavosText(want)}`
      );
    }
  });
  return problems;
}

// Rows sharing Date + Merchant + Voucher Count + Denomination. The revised
// ticket wants one row per amount per date, so each such group should be one
// row (repeats mean the grouping is wrong). Empty = all good.
export function duplicateGroupProblems(rows: SettlementRow[], where: string): string[] {
  const seen = new Map<string, number>();
  for (const r of rows) {
    const k = [r['Date'], merchantKey(r['Merchant'] ?? ''), count(r['Voucher Count']), toCentavos(r['Voucher Denomination'] ?? '')].join(' | ');
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen]
    .filter(([, n]) => n > 1)
    .map(([k, n]) => `${where}: ${n} rows for ${k} (expected one row per Date + Merchant + Voucher Count + Denomination)`);
}

// Rows whose denomination is not the merchant's current Maintenance value.
// NOT a failure under the revised ticket (the saved voucher amount wins), but
// worth a look: logged and attached as a note.
export function maintenanceMismatchNotes(rows: SettlementRow[], known: KnownDenominations, where: string): string[] {
  const notes: string[] = [];
  rows.forEach((r, i) => {
    const allowed = known.get(merchantKey(r['Merchant'] ?? ''));
    const denom = toCentavos(r['Voucher Denomination'] ?? '');
    if (!allowed) notes.push(`${rowLabel(where, r, i)}: merchant has no Voucher Maintenance configuration`);
    else if (!allowed.has(denom)) {
      notes.push(
        `${rowLabel(where, r, i)}: Voucher Denomination "${r['Voucher Denomination']}", Maintenance now ${[...allowed].map(centavosText).join(', ')}`
      );
    }
  });
  return notes;
}

// One comparable string per row, from the given columns. Amounts are
// normalised to centavos so number formatting differences don't count.
export function rowSignatures(rows: SettlementRow[], columns: string[]): string[] {
  const money = new Set(['Voucher Denomination', 'Transaction Amount']);
  return rows.map((r) =>
    columns
      .map((c) => {
        const v = r[c] ?? '';
        if (money.has(c)) return String(toCentavos(v));
        if (c === 'Merchant') return merchantKey(v);
        if (c === 'Redeem Count' || c === 'Voucher Count') return v.replace(/,/g, '');
        return v;
      })
      .join(' | ')
  );
}

// Signatures in `a` that `b` lacks (counting repeats: Date + Merchant can
// repeat on Settlement, so rows are compared as a multiset).
export function missingFrom(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const s of b) left.set(s, (left.get(s) ?? 0) + 1);
  const missing: string[] = [];
  for (const s of a) {
    const n = left.get(s) ?? 0;
    if (n > 0) left.set(s, n - 1);
    else missing.push(s);
  }
  return missing;
}

// --- Evidence pages ------------------------------------------------------------
//
// An exported file isn't on screen, so for screenshots we open a plain page
// that shows it as a table (one section per file). Tables get ids sec0,
// sec1, ... so utils/highlight.ts can box their columns.

export type EvidenceSection = { title: string; header: string[]; rows: SettlementRow[]; note?: string };

const esc = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function openEvidencePage(
  context: BrowserContext,
  banner: string,
  sections: EvidenceSection[],
  layout: 'stack' | 'side' = 'stack'
): Promise<Page> {
  const tab = await context.newPage();
  const body = sections
    .map(
      (sec, i) => `
      <section>
        <h2>${esc(sec.title)}</h2>
        ${sec.note ? `<p class="note">${esc(sec.note)}</p>` : ''}
        <table id="sec${i}">
          <thead><tr>${sec.header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${sec.rows
            .map((r) => `<tr>${sec.header.map((h) => `<td>${esc(r[h] ?? '')}</td>`).join('')}</tr>`)
            .join('')}</tbody>
        </table>
      </section>`
    )
    .join('');
  await tab.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    body { font: 15px/1.4 system-ui, sans-serif; margin: 24px 32px; color: #1f2937; background: #fff; }
    .banner { font-weight: 700; font-size: 18px; padding: 10px 14px; background: #ecfdf5; border-left: 6px solid #059669; margin-bottom: 18px; }
    .wrap { display: ${layout === 'side' ? 'grid' : 'block'}; grid-template-columns: 1fr 1fr; gap: 40px; }
    section { margin-bottom: 64px; }
    h2 { font-size: 16px; margin: 0 0 4px; }
    .note { margin: 0 0 8px; color: #6b7280; font-size: 13px; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border: 1px solid #d1d5db; padding: 7px 10px; text-align: left; white-space: nowrap; }
    th { background: #f3f4f6; }
    tbody tr:nth-child(even) { background: #fafafa; }
  </style></head><body><div class="banner">${esc(banner)}</div><div class="wrap">${body}</div></body></html>`);
  return tab;
}
