// utils/transactionData.ts
//
// ==============================================================================
// TRANSACTION LIST — DATE RANGE FILTER DATA (BLR-977)
// ==============================================================================
//
// The Date Range filter is checked over January 1, 2020 to December 31 of the
// current year, so every transaction the account can see is in the result.
//
// Dates are YYYY-MM-DD and inclusive on both ends, as picked in the UI.
//
// splitAt: the boundary check filters [from, splitAt - 1] and [splitAt, to]
// separately; their counts and totals must add up to the full range. Split
// at today, so the boundary sits on a day that actually has transactions
// (December 31 of the current year is still in the future).
//
// Browser timezones the filter is checked under — the offsets BLR-977's
// acceptance criteria name (+08:00 and +00:00).
//
// ==============================================================================

export type DateRangeCase = {
  // Short slug used in step titles and snapshot keys.
  key: string;
  label: string;
  from: string;
  to: string;
  splitAt: string;
};

// Calendar date (YYYY-MM-DD) in Manila, the platform's home timezone.
function manilaDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(date);
}

export const CURRENT_YEAR = Number(manilaDate().slice(0, 4));
export const ALL_TRANSACTIONS_FROM = '2020-01-01';
export const ALL_TRANSACTIONS_TO = `${CURRENT_YEAR}-12-31`;

export const dateRangeCases: DateRangeCase[] = [
  {
    key: 'all-transactions',
    label: `All transactions (2020 to ${CURRENT_YEAR})`,
    from: ALL_TRANSACTIONS_FROM,
    to: ALL_TRANSACTIONS_TO,
    splitAt: manilaDate(),
  },
];

export type FilterTimezone = {
  // Playwright timezoneId for the browser context.
  id: string;
  // The UTC offset that zone is at (no DST in either).
  offset: string;
};

export const filterTimezones: FilterTimezone[] = [
  { id: 'Asia/Manila', offset: '+08:00' },
  { id: 'UTC', offset: '+00:00' },
];

// Export CSV header, in order (confirmed live 2026-11-13, admin). The CSV
// columns and format must stay unchanged, so the export must still match.
export const exportCsvColumns: string[] = [
  'Date Created',
  'Date Posted',
  'Business',
  'Business Hierarchy',
  'Agent',
  'Agent Hierarchy',
  'Processor',
  'Service Provider',
  'Type',
  'Payment Link',
  'Transaction Reference',
  'Business Reference',
  'Processor Reference',
  'Identifier',
  'Bill Amount',
  'Add-on Fee',
  'Service Fee',
  'Total Amount',
  'Currency',
  'Payment Option',
  'Status',
  'Integrator Message',
];

// Filter regression (transaction-list-filters.spec.ts): every test applies
// this Date Range first (the list shows nothing without one), then one
// filter. The last 30 days in Manila, ending today.
export const FILTER_BASE_TO = manilaDate();
export const FILTER_BASE_FROM = manilaDate(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000));
// Rows sampled from the base range to pick real filter values from.
export const FILTER_SAMPLE_SIZE = 1000;
