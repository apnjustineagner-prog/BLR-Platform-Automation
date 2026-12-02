// utils/voucherSettlementData.ts
//
// ==============================================================================
// VOUCHER — VOUCHER SETTLEMENT — TEST DATA (BLR-1039)
// ==============================================================================
//
// Expected columns and filter cases for the Voucher Settlement denomination
// ticket. Merchant names are as the Merchant dropdown shows them (confirmed
// live on test, admin, 2026-11-25). Change them here when the test data moves.
//
// Test data on test, 2026-11-25 (before the feature was deployed):
//   Settlement: 110 rows, 6 merchants, 2026-05-30 to 2026-11-24.
//   Maintenance denominations for those merchants: 60.00, except
//   Quanby Legal = 50.00. That makes Quanby the case that catches a
//   hard-coded 60.
//
// ==============================================================================

// Columns shown by default, left to right (ticket AC "Column Display",
// revised ticket 2026-11-27: Voucher Count stays visible).
export const settlementDefaultColumns = [
  'Date',
  'Merchant',
  'Voucher Denomination',
  'Voucher Count',
  'Redeem Count',
  'Transaction Amount',
];

// Columns that still exist but are hidden by default (none since the
// 2026-11-27 revision; kept so a future hidden column is one line).
export const settlementHiddenColumns: string[] = [];

// The old default columns (before the ticket), for reference in logs.
export const settlementLegacyColumns = ['Date', 'Merchant', 'Voucher Count', 'Redeem Count'];

// Page length used to put every row on one page. Export is built in the
// browser from the rows loaded on the page, so this also sets what Export
// holds. Options offered: 10, 100, 1,000, 10,000.
export const SETTLEMENT_PAGE_LENGTH = '1,000';

export type SettlementFilterCase = {
  // Short name used in titles and file names.
  name: string;
  // Merchant dropdown option text (trimmed).
  merchant?: string;
  // Date Range, YYYY-MM-DD.
  dateRange?: { from: string; to: string };
};

// The page refuses Apply Filter with no filter, so every case sets one.
export const settlementFilterCases: SettlementFilterCase[] = [
  // Denomination 50.00: the case where a hard-coded 60 would show.
  { name: 'Merchant Quanby Legal', merchant: 'Quanby Legal' },
  // The merchant with the most rows (41 on 2026-11-25).
  { name: 'Merchant Internal voucher test', merchant: 'Internal voucher test' },
  // Several merchants in one month (14 rows on 2026-11-25).
  { name: 'Date Range Oct 2026', dateRange: { from: '2026-10-01', to: '2026-10-31' } },
  // Date Range AND Merchant together (AC 5.1).
  {
    name: 'Date Range Nov 2026 + Merchant Internal voucher test',
    merchant: 'Internal voucher test',
    dateRange: { from: '2026-11-01', to: '2026-11-30' },
  },
];
