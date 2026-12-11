// utils/paymentLinkStepperData.ts
//
// ==============================================================================
// ADD PAYMENT LINK — 4-STEPPER SETUP — TEST DATA (BLR-1032)
// ==============================================================================
//
// BLR-1032 "[Platform] Dynamic Web Biller Creation". Values seen on
// test-web-admin on 2026-12-11 as the Super Admin.
//
// ==============================================================================
import { faker } from '@faker-js/faker';

// Payment Link > Dynamic Web Biller.
export const PAYMENT_LINK_LIST_PATH = '/dwb-payment-link';

// The prompts are native window.confirm() dialogs (seen 2026-12-11). The
// design shows custom modals with other wording; the discard text matches
// the AC exactly.
export const DISCARD_PROMPT = 'Discard changes? Your payment link setup will not be saved.';
// The AC only says "a confirmation appears". Design: "Changing the payment
// link configuration may clear your selected processors and billers."
// Live: "Changing this will clear your selected processors and billers. Continue?"
export const CREDENTIAL_CHANGE_PROMPT = /clear your selected processors and billers/i;

export const PROCESSOR_REQUIRED = 'Select at least one processor to proceed.';
export const BILLER_REQUIRED = 'Select at least one biller to proceed.';
export const NO_PROCESSORS = 'No processors are available for the selected account credential.';
export const NO_BILLERS = 'No billers are available for the selected processors.';

// Business with two Account Credentials linked to different processors.
export const BUSINESS = 'AltPayNet Corp. III';
// 13 processors (BAYAD, BRN, ECPAY - Bills Payment, ... SSS).
export const CREDENTIAL_A = 'AltPayNet Test Credential';
// Second credential of the same business, for the "credential decides the
// processors" and "credential change" cases.
export const CREDENTIAL_B = 'BREWED BAYAD DEMO';

// Two processors picked on Stepper 2 by default. Both have to have billers.
export const PROCESSOR_1 = 'BAYAD';
export const PROCESSOR_2 = 'ECPAY - Bills Payment';

// Empty states: a credential with no linked processors, and one whose
// processors have no billers. TODO: none found yet. Set these (or the env
// vars) once known; the cases are skipped until then.
export const NO_PROCESSOR_BUSINESS = process.env.PL_NO_PROCESSOR_BUSINESS ?? '';
export const NO_PROCESSOR_CREDENTIAL = process.env.PL_NO_PROCESSOR_CREDENTIAL ?? '';
export const NO_BILLER_PROCESSOR = process.env.PL_NO_BILLER_PROCESSOR ?? '';

export type BasicInfo = { business: string; credential: string; name: string; asset: string };
export type EplDetails = { url: string; token: string; secret: string };

// Payment links created by the tests start with this, so they're easy to find
// (and remove) in the list. They can't be deleted while ACTIVE.
export const LINK_NAME_PREFIX = 'AUTO BLR-1032';

export function basicInfo(credential = CREDENTIAL_A): BasicInfo {
  return {
    business: BUSINESS,
    credential,
    name: `${LINK_NAME_PREFIX} ${faker.string.alphanumeric(6).toUpperCase()}`,
    asset: 'Asset',
  };
}

// TODO: confirm the EPL Details validation rules with dev (URL format,
// token and secret length). These follow the current Add Payment Link.
export function eplDetails(): EplDetails {
  return {
    url: `https://example.com/epl/${faker.string.alphanumeric(8).toLowerCase()}`,
    token: faker.string.alphanumeric(24),
    secret: faker.string.alphanumeric(32),
  };
}
