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

// ─── SSS - Individual PAY (POST /pay?passThrough=true) ───────────────────────
// Recipe confirmed live 2026-12-03 (Payment Posted, OK.00.05):
//   endpoint             POST /pay?passThrough=true  (NOT /v2/pay, NOT /pay/v2)
//   biller               the plain "SSS" biller code (bid SSS) — the
//                        "SSS - Individual" (SSSI) code is rejected by pay with
//                        "Invalid Biller Code"
//   transactionReference data.reference from POST /v2/validate, validated with
//                        the "SSS - Individual" code
//   merchantReference    30 random chars, unique
//   fields               1 PRN, 2 amount (same as generated), 3 PH, 4 email
// Passthrough: the wallet balance is NOT debited (money is collected outside).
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
