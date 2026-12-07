// utils/transactionRequestData.ts
//
// ==============================================================================
// TRANSACTION REQUEST — ONE PAGE FOR EVERY ROLE — TEST DATA
// ==============================================================================
//
// Which businesses each merchant test account owns. The results and Business
// filter checks compare against these, so they're written down here rather
// than read from the page under test.
//
//   ownBusiness   the account's own business, as the Business column shows it
//   subMerchants  sub-merchants under it (main merchant only)
//
// Read from the Transaction page's Business filter for each account
// (MAIN MERCHANTS / SUB MERCHANTS) — see the date on each entry.
//
// ==============================================================================

import { ALL_TRANSACTIONS_FROM, ALL_TRANSACTIONS_TO } from './transactionData';

export type MerchantScope = {
  ownBusiness: string;
  subMerchants: string[];
};

export const merchantScopes: Record<'mainMerchant' | 'subMerchant', MerchantScope> = {
  // Read 2026-12-07 from the Business filter (same on the Transaction page).
  mainMerchant: {
    ownBusiness: 'Main Level 2',
    subMerchants: ['Sublevel 1'],
  },
  // Sub-merchant under Main Level 2 (account "Sublevel"); confirm on its first run.
  subMerchant: {
    ownBusiness: 'Sublevel 1',
    subMerchants: [],
  },
};

// Every business a merchant account may see transaction requests for.
export function allowedBusinesses(scope: MerchantScope): string[] {
  return [scope.ownBusiness, ...scope.subMerchants];
}

// Results checks run over the whole history, so every request the account can
// see is included.
export const TR_FROM = ALL_TRANSACTIONS_FROM;
export const TR_TO = ALL_TRANSACTIONS_TO;

// Most rows pulled in one call to check every listed request's business.
export const TR_MAX_ROWS = 5_000;

// Group headings the grouped dropdowns show (as the Transaction page shows them).
export const BUSINESS_GROUPS = ['MAIN MERCHANTS', 'SUB MERCHANTS'];
export const AGENT_GROUPS = ['MAIN AGENTS', 'SUB AGENTS'];
