// utils/sssApiData.ts
//
// Expected Biller Service responses for the three SSS billers on the Billeroo
// Integration API (test-api.billeroo.com). Values exactly as the API returned
// them on 2026-12-03. If SSS changes its requirements, update here.
//
// The biller "code" is NOT stored here: it's a signed JWT that expires 30 min
// after GET /biller issues it (expirable=true, the default), so specs always
// fetch a fresh one.
import type { BillerField, BillerNote } from './billerooApi';

export type SssBillerKey = 'individual' | 'employer' | 'loans';

export type SssBillerExpectation = {
  name: string; // GET /biller "value"
  bid: string; // biller id claim in the code
  categoryName: string;
  categoryCode: string;
  prnLabel: string; // field 1 description
  prnNote: string; // note 2 value
  // GET /biller/{code}/generate — only Individual can generate a PRN through the API
  generate: { fields: BillerField[]; notes: BillerNote[] } | null;
};

const COUNTRY_CODE_NOTE = '2-String / 3-String ISO Country Code. Alpha-2 Code or Alpha-3 Code';

export const SSS_BILLERS: Record<SssBillerKey, SssBillerExpectation> = {
  individual: {
    name: 'SSS - Individual',
    bid: 'SSSI',
    categoryName: 'Government',
    categoryCode: 'GOVERNMENT',
    prnLabel: '14 Digit Individual PRN / 22 Digit BRN',
    prnNote: 'Use a PRN generated for an SSS individual member.',
    generate: {
      fields: [
        { field: '1', description: 'Member Type[1/2/4/5]', format: 'Numeric', size: '1' },
        { field: '2', description: 'SS Number', format: 'Numeric', size: '10' },
        { field: '3', description: 'Amount', format: 'Numeric', size: '12,2' },
        { field: '4', description: 'Pension Booster Amount', format: 'Numeric', size: '12,2' },
        { field: '5', description: 'Applicable Start Month(MMYYYY)', format: 'Numeric', size: '6' },
        { field: '6', description: 'Applicable End Month(MMYYYY)', format: 'Numeric', size: '6' },
        { field: '7', description: 'Pension Booster Flag', format: 'Numeric', size: '1' },
      ],
      notes: [
        { note: '1', description: 'Member Type Codes', value: '1 - SE, 2 - VM, 4 - NWS, 5 - OFW' },
        {
          note: '2',
          description: 'Pension Booster Flag Codes',
          // leading space is in the API response
          value:
            ' 0 - Regular Contri No Pension Booster, 1 - Regular Contri with Pension Booster, 2 - Pension Booster Only',
        },
      ],
    },
  },
  employer: {
    name: 'SSS - Employer',
    bid: 'SSSE',
    categoryName: 'Government',
    categoryCode: 'GOVERNMENT',
    prnLabel: '14 Digit Employer PRN / 22 Digit BRN',
    prnNote: 'Use a PRN generated for an SSS employer.',
    generate: null,
  },
  loans: {
    name: 'SSS - Loans',
    bid: 'SSSL',
    categoryName: 'Government',
    categoryCode: 'GOVERNMENT',
    prnLabel: '14 Digit Loan PRN / 22 Digit BRN',
    prnNote: 'Use a PRN generated for an SSS loan.',
    generate: null,
  },
};

// ─── SSS PAY (POST /v2/pay?passThrough=true) — Individual, Employer, Loans ───
// Recipe (Payment Posted, OK.00.05 on 2026-12-03):
//   biller               the biller's own code (SSSI / SSSE / SSSL). /v2/pay
//                        rejects the plain "SSS" code; v1 /pay only took that one.
//   transactionReference data.reference from POST /v2/validate
//   merchantReference    30 random chars, unique
//   fields               1 PRN, 2 amount (generated / Bill Amount), 3 PH, 4 email
// Passthrough: the wallet balance is NOT debited (money is collected outside).
// /v2/pay answered 500 "503 Service Unavailable" for long stretches on
// 2026-12-02/03 — a backend outage, the PRN stays unpaid.
// v1 only: plain "SSS" biller name used by /pay.
export const SSS_PAY_BILLER_NAME = 'SSS';

export const SSS_INDIVIDUAL_PAY = {
  countryCode: 'PH',
  email: 'apn.justineagner@gmail.com',
  timeOffset: '+08:00',
  notify: { customer: ['EMAIL'], merchant: ['EMAIL'] },
  customParameters: {
    // Required for passThrough (without it: 405 "Invalid Custom Parameter Value").
    paymentLinkId: 'bbe46069-8fa0-4d37-8a85-de74a5aebeb7',
    paymentOption: 'Visa',
    payorName: 'John Doe',
    amountPaidCurrency: 'PHP',
    serviceFee: '0',
    addOnFee: '0',
    // amountPaid = the PRN amount, transaction_id = random — set per payment
  },
};

// GET /biller/{code} and GET /v2/biller/{code} — payment requirements (same for both)
export function sssBillerRequirements(e: SssBillerExpectation) {
  return {
    fields: [
      { field: '1', description: e.prnLabel, format: 'Alphanumeric', size: '14 / 22' },
      { field: '2', description: 'Amount', format: 'Numeric', size: '9' },
      { field: '3', description: 'Country Code', format: 'Alphabetic', size: '2/3' },
      { field: '4', description: 'Email (Optional)', format: 'Email Address Format', size: 'N/A' },
    ],
    notes: [
      { note: '1', description: 'Reminder', value: COUNTRY_CODE_NOTE },
      { note: '2', description: 'PRN', value: e.prnNote },
      { note: '3', description: 'Convenience Fee', value: '0.00' },
    ],
  };
}

// GET /v2/validate/{code} — validate requirements (no Email, no fee note)
export function sssValidateRequirements(e: SssBillerExpectation) {
  const req = sssBillerRequirements(e);
  return { fields: req.fields.slice(0, 3), notes: req.notes.slice(0, 2) };
}

// ─── SSS PAY PRNs (API happy path: Get biller > Validate > Pay) ──────────────
// PRN + exact amount (validate rejects any other amount). Each run pays the
// first PRN that validates, and skips the paid / cancelled ones, so each run
// uses one up — add more PRNs here when a list runs out.
// Amounts from GET /v2/inquire on 2026-12-04; paid ones already left out.
// Employer/Loans are the same QA PRNs as the Payment Console UI pools
// (utils/paymentConsoleData.ts), which pay from them too.
export type SssPayPrn = { prn: string; amount: string };

export const SSS_PAY_PRNS: Record<SssBillerKey, SssPayPrn[]> = {
  individual: [
    // Generated 2026-12-03 (SS 0666666668, MARCH 2032). Paying it closes
    // that month. Generating a new PRN for the same SS + month cancels it.
    { prn: 'OL260000100366', amount: '1200.00' },
  ],
  employer: [
    { prn: '5I26U000033297', amount: '58961.71' },
    { prn: '5I26U000033307', amount: '54567.64' },
    { prn: 'HI26U000028338', amount: '47087.66' },
    { prn: 'HI26U000028341', amount: '49296.65' },
    { prn: 'HI26U000028354', amount: '46923.68' },
    { prn: 'HI26U000028370', amount: '63489.41' },
    { prn: 'HI26U000028396', amount: '14634.17' },
    { prn: 'HI26U000028406', amount: '50676.24' },
  ],
  loans: [
    { prn: 'IF260001363131', amount: '26947.16' },
    { prn: 'IF260001363144', amount: '28079.88' },
    { prn: 'IF260001363157', amount: '37128.13' },
    { prn: 'IF260001363160', amount: '7655.07' },
    { prn: 'IF260001363173', amount: '14137.76' },
    { prn: 'RG260001420184', amount: '15280.25' },
    { prn: 'RG260001420207', amount: '56108.16' },
    { prn: 'RG260001420210', amount: '13819.24' },
    { prn: 'RG260001420223', amount: '27872.50' },
    { prn: 'RG260001420236', amount: '41908.13' },
    { prn: 'RG260001420249', amount: '47063.42' },
  ],
};
