// pages/API/sssIndividualApi.ts
//
// ==============================================================================
// SSS - INDIVIDUAL — INTEGRATION API FLOW (test-api.billeroo.com)
// ==============================================================================
//
// The API counterpart of a page object: one class that knows the SSS -
// Individual flow, built on the generic BillerooApi client. Specs call its
// methods, never raw endpoints.
//
// V2 ONLY: every endpoint that has a v2 version is called on v2. /generate,
// /status and /transaction/details have no v2 version.
//
//   GET  /v2/biller                 -> fresh biller codes (JWT, expire in 30 min)
//   POST /generate                  -> PRN            (SSS - Individual code)
//   POST /v2/validate               -> validation ref (SSS - Individual code)
//   POST /v2/pay?passThrough=true   -> payment        (SSS - Individual code)
//   POST /status, GET /transaction/details/{ref}
//
// GENERATE fields (GET /biller/{code}/generate):
//   1 Member Type (5 = OFW)  2 SS Number  3 Amount  4 Pension Booster Amount
//   5 Start Month MMYYYY     6 End Month  7 Pension Booster Flag (0 = none)
//   No blank values allowed. A month can be generated again (new PRN each
//   time) until a PRN for it is PAID; then SSS answers "Applicable month
//   MMYYYY is already paid." and we move to the next month. HTTP is always
//   200 — success is data.reference.
//
// Biller code, inquire, validate and pay live in SssApi (pages/API/sssApi.ts).
// PAY recipe and constants: utils/sssApiData.ts (SSS_INDIVIDUAL_PAY).
//
// ==============================================================================
import { APIRequestContext } from '@playwright/test';
import { toFields, type FieldValue } from '../../utils/billerooApi';
import type { SssPayPrn } from '../../utils/sssApiData';
import { sssIndividualGeneratePrn } from '../../utils/paymentConsoleData';
import { SssApi } from './sssApi';

export { SSS_API_VERSION } from './sssApi';

export const OFW_MEMBER_TYPE = '5';

// WHEN A PRN IS PAID, SSS CANCELS EVERY OTHER UNPAID PRN FOR THE SAME
// SS NUMBER + MONTH, and that month is closed for good (confirmed 2026-12-03).
// So each consumer gets its own SS Number / month range, or a payment in one
// spec cancels the PRN another spec (or the Payment Console UI spec, which
// pays SS 3484444471 in 2030–2031) is still using.
export type GenerateSlot = {
  ssNumber: string;
  start: { month: number; year: number };
  maxMonths: number;
};

export const SSS_GENERATE_SLOTS = {
  // Never pays -> the first month stays open and is reused every run.
  validate: {
    ssNumber: sssIndividualGeneratePrn.ssNumbers[0],
    start: { month: 1, year: 2033 },
    maxMonths: 24,
  },
  // Pays one month per run -> wide window; scans forward past closed months.
  pay: {
    ssNumber: sssIndividualGeneratePrn.ssNumbers[1],
    start: { month: 1, year: 2032 },
    maxMonths: 120,
  },
} satisfies Record<string, GenerateSlot>;

export type GeneratedPrn = { prn: string; ssNumber: string; amount: string; month: string };

// SSS - Individual: everything from SssApi plus PRN generation.
export class SssIndividualApi extends SssApi {
  constructor(request: APIRequestContext) {
    super(request, 'individual');
  }

  // ── generate ──────────────────────────────────────────────────────────────

  generateFields(ssNumber: string, amount: string, month: string): FieldValue[] {
    return toFields(OFW_MEMBER_TYPE, ssNumber, amount, '0', month, month, '0');
  }

  async generate(fields: FieldValue[]) {
    return this.api.generate(await this.billerCode(), fields);
  }

  // Generates an OFW PRN for the slot, scanning forward past paid (closed) months.
  async generatePrn(slot: GenerateSlot = SSS_GENERATE_SLOTS.validate): Promise<GeneratedPrn> {
    const code = await this.billerCode();
    const { ssNumber, start, maxMonths } = slot;
    const amount = sssIndividualGeneratePrn.amount;
    const tried: string[] = [];

    for (let i = 0; i < maxMonths; i++) {
      const d = new Date(start.year, start.month - 1 + i, 1);
      const month = `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;

      // One retry on the generic upstream error ("An error was encountered!")
      // or a 5xx ("no suitable HttpMessageConverter"), both seen on 2026-12-03
      // and gone on the next call. Generating is safe to repeat.
      for (let attempt = 0; attempt < 2; attempt++) {
        const { status, body } = await this.api.generate(
          code,
          this.generateFields(ssNumber, amount, month)
        );
        if (status >= 500 && attempt === 0) continue;
        if (status !== 200)
          throw new Error(`POST /generate HTTP ${status}: ${JSON.stringify(body)}`);
        const { reference, message } = body.data;
        if (reference) return { prn: reference, ssNumber, amount, month };
        tried.push(`${month}: ${message}`);
        if (/already paid/i.test(message)) break;
        if (!/error was encountered/i.test(message))
          throw new Error(
            `POST /generate failed for SS ${ssNumber} month ${month}: ${message}\nEarlier months:\n${tried.join('\n')}`
          );
      }
    }
    throw new Error(`No unpaid month found for SS ${ssNumber}:\n${tried.join('\n')}`);
  }

  // ── validate (list first, then generate) ──────────────────────────────────

  // First valid PRN from the list; if none is left, generates a new OFW PRN
  // (pay slot) and validates that. Returns which source was used.
  async validateOrGenerate(
    prns: readonly string[]
  ): Promise<SssPayPrn & { reference: string; source: 'list' | 'generated'; listError?: string }> {
    try {
      return { ...(await this.validateFirstValid(prns)), source: 'list' };
    } catch (e) {
      const listError = (e as Error).message;
      const gen = await this.generatePrn(SSS_GENERATE_SLOTS.pay);
      const { status, body } = await this.validate(gen.prn, gen.amount);
      if (status !== 200 || !body.data?.valid || !body.data.reference)
        throw new Error(
          `Generated PRN ${gen.prn} did not validate: HTTP ${status} ${JSON.stringify(body.data ?? body)}`
        );
      return {
        prn: gen.prn,
        amount: gen.amount,
        reference: body.data.reference,
        source: 'generated',
        listError,
      };
    }
  }
}
