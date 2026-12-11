// utils/pagibigApiData.ts
//
// ==============================================================================
// PAG-IBIG (Individual / Employer) — INTEGRATION API TEST DATA
// ==============================================================================
//
// Billers (GET /v2/biller?category=GOVERNMENT, bid in the code JWT):
//   Pag-IBIG Fund Individual Payments  -> PAGIBIGIP
//   Pag-IBIG Fund ESRS                 -> PAGIBIGEmployer
//
// POST /v2/validate fields (dev's "PAG-IBIG Integration API" Postman collection,
// 06 Validate V2 — same fields as the legacy /pay):
//   PAGIBIGIP        1 pay type [MC/M2/HL/ST/CL/HF], 2 pay option (HL only: E/R/F,
//                    else null), 3 member ID (12), 4 period from (YYYYMM),
//                    5 period to (YYYYMM), 6 amount, 7 country, 8 email
//   PAGIBIGEmployer  1 PIN (12), 2 amount, 3 country, 4 email
// GET /inquire/{code} lists only the inquire fields (IP 1-2, Employer 1).
// There is no /v2/validate/{code} for Pag-IBIG (404 by design).
//
// ==============================================================================
import { SSS_INDIVIDUAL_PAY } from './sssApiData';

export const PAGIBIG_BILLERS = {
  individual: { name: 'Pag-IBIG Fund Individual Payments', bid: 'PAGIBIGIP' },
  employer: { name: 'Pag-IBIG Fund ESRS', bid: 'PAGIBIGEmployer' },
} as const;

export type PagibigBillerKey = keyof typeof PAGIBIG_BILLERS;

// AC1 test member: first MC account in Pag-IBIG's test list (see PAGIBIG_IP_ACCOUNTS).
// The expected name is read live from legacy POST /inquire, not hardcoded.
export const PAGIBIG_IP_MEMBER = {
  paymentType: 'MC',
  memberId: '149001030300', // MERCIALES, JULIO FLORES on 2026-12-07
  amount: '400.00',
} as const;

// Pag-IBIG's own test accounts ("Pag-IBIG Test Accounts IP 26-1014.pdf"),
// checked with legacy POST /inquire on 2026-12-07 — all returned a name, and
// every one has a middle name (none covers the "no middle name" AC).
// Reusable: validate never uses them up; each validate gives a new reference.
export const PAGIBIG_IP_ACCOUNTS = {
  // MC / ST / CL — Pag-IBIG Membership ID (MID)
  MC: [
    '149001030300', // MERCIALES, JULIO FLORES (Postman collection default)
    '121324305166', // TAMPOS, ERRA SOGUILON
    '106001353660', // DUNCANO, VINCENT LOUIS PLAZA
    '121324036089', // PAPAURAN, AARON JOHN REQUIRON
    '134000576948', // MANALO, CHERRY LAGGUI
    '134000574417', // MANIBUG, MARITES MANSIBANG
    '152000354775', // ABION, SCHULE MARK BARNUEVO
    '103002022754', // RELI, WILMA VILLAMOR
    '183000031992', // TALISAYSAY, CHRISTINE AMOGUIS
  ],
  // M2 — Modified Pag-IBIG II Savings account number
  M2: [
    '525002054035', // AZURA, MARISSA RAMOS
    '525002054046', // BERNABE, JOSIE GIL
    '525002054057', // FILAMO, MARY ANN MAQUILING
    '524001000014', // LAO, CHARLES CATULAY
    '524001000025', // VICENTE, ARTHUR WILLIAM JUMAMIL
    '523001000024', // KABIGTING, KAREN KRISTINE BAUTISTA
    '523001000035', // REYES, SAUDIA PADUA
    '522001000012', // MAGA, LARRY VALENZONA
  ],
  // HL — Housing Loan Account Number (pay option E/R/F in field 2); RC006 "may pay any amount"
  HL: ['359002152415', '370001036913'],
  // HF — Payment Instruction Number, 1,000.00 each; PDF says expired 13-nov-2026
  // but /inquire still returned VELASQUEZ, CRISTY LIM on 2026-12-07.
  HF: ['725192F09463'],
} as const;

// Listed in the PDF, but Pag-IBIG answers RC003 "Unable to locate the record"
// (2026-12-07) — real invalid references for the Errors AC.
export const PAGIBIG_IP_NOT_FOUND = [
  { paymentType: 'M2', memberId: '524001000036' },
  { paymentType: 'M2', memberId: '523001000013' },
] as const;

// Reference Pag-IBIG rejects (format-valid, no such member).
export const PAGIBIG_IP_INVALID_MEMBER_ID = '000000000000';

// The ticket's collated name: "lastName, firstName middleName", no trailing
// space when there is no middle name.
export function collatedIpName(m: { firstName: string; middleName?: string | null; lastName: string }): string {
  return `${m.lastName}, ${[m.firstName, m.middleName].filter(Boolean).join(' ')}`;
}

// Same country/email as the SSS recipe (always PH).
export const PAGIBIG_VALIDATE_DEFAULTS = { countryCode: 'PH', email: SSS_INDIVIDUAL_PAY.email } as const;

// Current local month as YYYYMM (period from/to).
export function currentPeriodYyyymm(d = new Date()): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const TXN_STATUS_ONGOING = 'Transaction Ongoing';
