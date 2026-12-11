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

// ─── BLR-1042 FOREIGN-CURRENCY PAY (amountPaidCurrency != PHP) ───────────────
// A non-PHP (or non-blank) amountPaidCurrency makes /v2/pay re-inquire the PRN
// with AltPayNet's FOREIGN SSS account and tag it paid with that same account.
// Peso (PHP / blank) stays one ssPrnTagAsPaid with the LOCAL account.
//
// amountPaid is in the foreign currency. The backend checks it against the PHP
// bill (isUnderpaidInPeso), so it must cover the bill at the backend's rate.
// usdPerPhp = the rate the TLPE checkout showed in dev's BLR-1042 POT
// (2026-12-04): "1.00 PHP = 0.0174 USD", 750.00 PHP -> 13.05 USD. amountPaid
// = bill x rate, rounded UP to the cent so it never underpays. If the rate
// changes, update it here (null makes the foreign spec stop before paying).
export const SSS_FOREIGN_PAY = {
  currency: 'USD',
  usdPerPhp: 0.0174 as number | null,
};

// USD amount that covers a PHP bill at the given rate, rounded up to the cent.
export function foreignAmountPaid(phpAmount: string, usdPerPhp: number): string {
  const cents = Math.ceil(Number(phpAmount) * usdPerPhp * 100 - 1e-6);
  return (cents / 100).toFixed(2);
}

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
// HOW TO FEED: paste unpaid PRNs from SSS into the right list — PRN only, the
// exact amount is looked up automatically (GET /v2/inquire "Bill Amount").
// Each run pays the first PRN that is still unpaid and skips paid / cancelled
// ones, so every run uses one up. Order doesn't matter; leaving paid ones in
// is harmless.
//
// Employer and Loans PRNs can't be generated by the team — SSS provides them.
// Individual: when the list has no valid PRN, the spec generates one
// (POST /generate) — down since 2026-12-04 morning, so feed this list too.
// Employer/Loans are the same QA PRNs as the Payment Console UI pools
// (utils/paymentConsoleData.ts), which pay from them too.
export type SssPayPrn = { prn: string; amount: string };

export const SSS_PAY_PRNS: Record<SssBillerKey, string[]> = {
  individual: [
    'OL260000100366', // paid 2026-12-04
    'VL260000525608', // paid 2026-12-07 10:10 (BLR-1042 AC2 peso, SWB)
    'VL260000525640', // paid 2026-12-07 11:00 (BLR-1042 AC1 USD, SWB)
    'VL260000525721', // paid 2026-12-07 11:10 (BLR-1042 AC4 part 1 USD, SWB)
    'VL260000525734', // paid 2026-12-07 11:15 (BLR-1042 AC4 part 2 PHP, API)
    'VL260000525747', // paid 2026-12-07 11:20 (BLR-1042 AC2 absent currency, API)
    'VL260000525750', // paid 2026-12-07 11:36 (BLR-1042 AC3: PHP via API, then USD not posted)
    'VL260000525776', // paid 2026-12-07 11:54 (BLR-1042 AC5 regression, API PHP)
    'VL260000525802', // paid 2026-12-07 13:25 (BLR-1042 email fix check, USD via SWB)
  ],
  employer: [
    '5I26U000033297', '5I26U000033307',
    'HI26U000028338', 'HI26U000028341', 'HI26U000028354', 'HI26U000028370',
    'HI26U000028396', 'HI26U000028406',
  ],
  loans: [
    'IF260001363131', 'IF260001363144', 'IF260001363157', 'IF260001363160', 'IF260001363173',
    'RG260001420184', 'RG260001420207', 'RG260001420210', 'RG260001420223', 'RG260001420236',
    'RG260001420249',
  ],
};
