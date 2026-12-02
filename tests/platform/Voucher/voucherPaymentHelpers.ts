// tests/platform/Voucher/voucherPaymentHelpers.ts
//
// ==============================================================================
// VOUCHER PAYMENT — SHARED FLOW (BLR-1031)
// ==============================================================================
//
// Applies one filter case on the Voucher Payment list and reads the exported
// file. Both export formats are read into the same shape (header + rows):
//   CSV    parsed with the Transaction helpers' RFC 4180 parser
//   Excel  .xlsx is a zip of XML; read here with Node's zlib (no extra
//          dependency). Handles inline strings (what the server writes, seen
//          2026-11-24), shared strings and plain numbers.
// Duplicate counting, day keys and the test-case card come from the
// Transaction helpers so both modules' exports are checked the same way.
//
// ==============================================================================
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  VoucherPaymentPage,
  type VoucherSelectId,
} from '../../../pages/PLATFORM(SUPERADMIN)/voucherPaymentPage';
import type { VoucherFilterCase } from '../../../utils/voucherPaymentData';
import { parseCsv } from '../Transaction/transactionHelpers';

export {
  attachTestCaseCard,
  duplicates,
  expect,
  toDayKey,
} from '../Transaction/transactionHelpers';

export type VoucherExport = {
  header: string[];
  rows: string[][];
  // Every value in the named column, in row order.
  column: (name: string) => string[];
};

function toExport(table: string[][]): VoucherExport {
  const [header = [], ...rows] = table;
  return {
    header,
    rows,
    column: (name: string): string[] => {
      const i = header.indexOf(name);
      if (i < 0) throw new Error(`Export has no "${name}" column (columns: ${header.join(', ')})`);
      return rows.map((r) => r[i] ?? '');
    },
  };
}

// --- .xlsx reading ---------------------------------------------------------

// Entries of a zip file by name (stored or deflated; what .xlsx uses).
function unzip(buf: Buffer): Record<string, Buffer> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a zip file (no end-of-central-directory record)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files: Record<string, Buffer> = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files[name] = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

// All <t> text inside an XML fragment, joined (rich text has several runs).
function textOf(xml: string): string {
  return unescapeXml(
    [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join('')
  );
}

// "C12" -> 2 (0-based column index).
function columnIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// First worksheet of an .xlsx as rows of cell text. Cells are placed by their
// column letter, so a missing (empty) cell stays an empty string.
export function readXlsx(filePath: string): string[][] {
  const files = unzip(fs.readFileSync(filePath));
  const shared = files['xl/sharedStrings.xml']
    ? [...files['xl/sharedStrings.xml'].toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(
        (m) => textOf(m[1])
      )
    : [];
  const sheetName = Object.keys(files)
    .filter((n) => /^xl\/worksheets\/sheet\d*\.xml$/.test(n))
    .sort()[0];
  if (!sheetName) throw new Error(`No worksheet in ${filePath}`);
  const sheet = files[sheetName].toString('utf8');
  const rows: string[][] = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const c of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const body = c[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 'inlineStr') value = textOf(body);
      else if (type === 's' && v !== undefined) value = shared[Number(v)] ?? '';
      else if (v !== undefined) value = unescapeXml(v);
      const i = ref ? columnIndex(ref) : row.length;
      while (row.length < i) row.push('');
      row[i] = value;
    }
    rows.push(row);
  }
  // Drop trailing blank rows, like the CSV parser drops blank lines.
  while (rows.length && rows[rows.length - 1].every((v) => v === '')) rows.pop();
  return rows;
}

// Reads a CSV or .xlsx export (by file extension) into header + rows.
export function readVoucherExport(filePath: string): VoucherExport {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.xlsx') return toExport(readXlsx(filePath));
  return toExport(parseCsv(fs.readFileSync(filePath, 'utf8')));
}

// One key per voucher payment: Date Created + Payment Order Reference +
// Reference Number. The two references alone aren't unique: older test data
// reuses them across separate payments created minutes apart (e.g.
// 250921130847EYF8451 / LR250921JEE5V374TQIG three times, Sep 21 2025; seen
// 2026-11-24). Adding Date Created makes every exported row unique.
export function voucherRowKeys(file: VoucherExport): string[] {
  const created = file.column('Date Created');
  const po = file.column('Payment Order Reference');
  const ref = file.column('Reference Number');
  return po.map((p, i) => `${created[i]} | ${p} | ${ref[i]}`);
}

// --- Filters -----------------------------------------------------------------

// Human-readable list of what a case filters on, for titles and steps.
export function describeFilters(c: VoucherFilterCase): string[] {
  const labels: Record<VoucherSelectId, string> = {
    accountCredentialName: 'Merchant',
    companyCode: 'Agent',
    voucherPaymentStatus: 'Voucher Payment Status',
  };
  const out: string[] = [];
  if (c.dateRange) out.push(`Date Range ${c.dateRange.from} to ${c.dateRange.to}`);
  for (const [id, text] of Object.entries(c.selects ?? {})) {
    out.push(`${labels[id as VoucherSelectId]} = ${text}`);
  }
  return out.length ? out : ['No filter (all data)'];
}

// Sets the case's filters and clicks Apply Filter. Returns the entry count.
export async function applyFilterCase(
  voucher: VoucherPaymentPage,
  c: VoucherFilterCase
): Promise<number> {
  if (c.dateRange) await voucher.selectDateRange(c.dateRange.from, c.dateRange.to);
  for (const [id, text] of Object.entries(c.selects ?? {})) {
    await voucher.selectFilterOption(id as VoucherSelectId, text);
  }
  const { entries } = await voucher.clickApplyFilter();
  return entries;
}
