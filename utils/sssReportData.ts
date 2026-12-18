// utils/sssReportData.ts
//
// ==============================================================================
// SSS REPORT MODULE — FOREIGN / LOCAL COLUMNS — TEST DATA
// ==============================================================================
//
// Ticket: [Platform] SSS Report Module: Segregation of Foreign and Local
// Transactions (Data Table). Not deployed yet (prepared 2026-12-09).
//
// The known transactions are the comparison data: each spec looks for these
// rows in the report and checks the new columns against what we know about
// the payment. Use payments that already exist. Don't pay new PRNs just for
// this ticket: the SWB PRN pool is limited and a pay can't be reused.
//
// ==============================================================================

// AC 1: the columns, in this order.
export const SSS_REPORT_COLUMNS = [
  'Date Collected',
  'SS / ER ID Number',
  'Name of Member',
  'Transaction Number',
  'From',
  'To',
  'Total Payment',
  'Currency',
  'Payment Option',
  'Country of Origin',
  'Payment Reference Number',
] as const;

export type SssReportColumn = (typeof SSS_REPORT_COLUMNS)[number];

// The new columns this ticket adds.
export const NEW_COLUMNS: SssReportColumn[] = ['Currency', 'Payment Option', 'Country of Origin'];

// Payment Option values the report may show. The ticket doesn't list them:
// TODO confirm with dev (spelling and case), then tighten the check in the spec.
export const PAYMENT_OPTIONS: RegExp[] = [
  /card|visa|mastercard|credit|debit/i,
  /e-?wallet|gcash|maya/i,
  /bank|online/i,
  /otc|over the counter|cash/i,
];

// Country of Origin may come as a code (US) or a full name (United States).
// TODO confirm the format with dev.
export const COUNTRY_FORMS: Record<string, RegExp> = {
  US: /^(US|USA|United States( of America)?)$/i,
  PH: /^(PH|PHL|Philippines)$/i,
};

// The range every check runs on. The report is T+1, so it must end
// yesterday at the latest (today's payments aren't in it yet). Pick one that
// holds both PHP and USD payments.
export const FILTER_FROM = process.env.SSS_REPORT_FROM ?? '2026-12-07';
export const FILTER_TO = process.env.SSS_REPORT_TO ?? '2026-12-08';

// The report day a payment made on `date` falls under (T+1) may be the next
// day, so a known payment is searched over its day and the next.
export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export type KnownTransaction = {
  label: string;
  // Payment Reference Number: the PRN. Used to find the row.
  prn: string;
  // Transaction Number, if known (the receipt's Transaction Reference).
  transactionNumber?: string;
  // Day it was collected, YYYY-MM-DD: the date range filter uses it.
  date: string;
  currency: 'PHP' | 'USD';
  country: keyof typeof COUNTRY_FORMS;
  // Payment Option text expected, if known.
  paymentOption?: RegExp;
  // Total Payment in the transaction's currency, if known.
  totalPayment?: number;
};

// The report lists every SSS v1 transaction (any channel), all under plain
// "SSS" with no Individual / Employer / Loans type, and it's T+1: a payment
// shows from the next day. So the checks run on every row in the date range,
// and a known transaction is only checked when its PRN is passed in:
//   SSS_REPORT_LOCAL_PRN=...   SSS_REPORT_LOCAL_DATE=YYYY-MM-DD   [SSS_REPORT_LOCAL_TXN=...]
//   SSS_REPORT_FOREIGN_PRN=... SSS_REPORT_FOREIGN_DATE=YYYY-MM-DD [SSS_REPORT_FOREIGN_TXN=...]
// Candidates we have: VL260000525608 / B261207020917POSDLLT (PHP, 2026-12-07,
// BLR-1042 AC2), BUT it was paid through SWB v2 (/v2/pay), so it may not be
// in a v1 report. TODO: confirm with dev which channels feed the report.
function knownFromEnv(prefix: 'LOCAL' | 'FOREIGN'): KnownTransaction | null {
  const prn = process.env[`SSS_REPORT_${prefix}_PRN`];
  if (!prn) return null;
  const foreign = prefix === 'FOREIGN';
  return {
    label: foreign ? 'foreign (USD)' : 'local (PHP)',
    prn,
    transactionNumber: process.env[`SSS_REPORT_${prefix}_TXN`] || undefined,
    date: process.env[`SSS_REPORT_${prefix}_DATE`] ?? FILTER_FROM,
    currency: foreign ? 'USD' : 'PHP',
    country: foreign ? 'US' : 'PH',
  };
}

export const LOCAL_TRANSACTION = knownFromEnv('LOCAL');
export const FOREIGN_TRANSACTION = knownFromEnv('FOREIGN');

export const KNOWN_TRANSACTIONS: KnownTransaction[] = [
  LOCAL_TRANSACTION,
  FOREIGN_TRANSACTION,
].filter((t): t is KnownTransaction => t !== null);

// BLR-1045: a transaction is Local only when its Country of Origin is the
// Philippines AND its Currency is PHP; everything else is Foreign.
export function isLocalRow(row: Record<string, string>): boolean {
  return COUNTRY_FORMS.PH.test(row['Country of Origin'] ?? '') && (row['Currency'] ?? '') === 'PHP';
}
