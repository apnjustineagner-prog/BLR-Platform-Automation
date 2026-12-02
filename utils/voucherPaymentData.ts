// utils/voucherPaymentData.ts
//
// ==============================================================================
// VOUCHER PAYMENT — TEST DATA (BLR-1031)
// ==============================================================================
//
// Filter cases for the Voucher Payment list export, matching the dev's proof
// of testing on BLR-1031: all data, by Merchant, by Status, by Date, by Agent.
// Option labels are matched exactly against the dropdowns (confirmed live on
// test, 2026-11-24, admin). Change them here when the test data moves.
//
// ==============================================================================

// Export CSV header, in order (confirmed live 2026-11-24).
export const voucherPaymentCsvColumns = [
  'Date Created',
  'Date Generated',
  'Merchant',
  'Code',
  'Agent',
  'Payment Order Reference',
  'Reference Number',
  'Payment Order Amount',
  'Voucher Count',
  'Status',
];

// The ticket's old cap: the table allowed at most this many rows to be
// viewed, downloaded or exported at a time.
export const OLD_EXPORT_CAP = 10_000;

export type VoucherFilterCase = {
  // Short name used in titles and file names.
  name: string;
  // Dropdown filters to set, by <select> id, as the option text shown.
  selects?: Partial<
    Record<'accountCredentialName' | 'companyCode' | 'voucherPaymentStatus', string>
  >;
  // Date Range filter (Date Created), YYYY-MM-DD.
  dateRange?: { from: string; to: string };
  // What every exported row must show for this filter: CSV column -> value.
  expectColumn?: Record<string, string>;
};

export const voucherFilterCases: VoucherFilterCase[] = [
  { name: 'All data' },
  {
    name: 'Merchant',
    selects: { accountCredentialName: 'Internal voucher test' },
    expectColumn: { Merchant: 'Internal voucher test' },
  },
  {
    name: 'Status PROCESSING',
    selects: { voucherPaymentStatus: 'PROCESSING' },
    expectColumn: { Status: 'PROCESSING' },
  },
  {
    name: 'Date Range',
    dateRange: { from: '2026-11-01', to: '2026-11-30' },
  },
  {
    name: 'Agent',
    selects: { companyCode: 'AP2 - AP2A test 1' },
    expectColumn: { Code: 'AP2' },
  },
];
