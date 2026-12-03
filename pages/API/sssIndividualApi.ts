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
//   POST /v2/pay?passThrough=true   -> payment        (plain "SSS" code!)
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
// PAY recipe and constants: utils/sssApiData.ts (SSS_INDIVIDUAL_PAY).
//
// ==============================================================================
import { APIRequestContext } from '@playwright/test';
import {
  BillerooApi,
  type ApiVersion,
  randomReference,
  toFields,
  utcPaymentDate,
  type FieldValue,
  type PayRequest,
} from '../../utils/billerooApi';
import { sssIndividualGeneratePrn } from '../../utils/paymentConsoleData';
import { SSS_BILLERS, SSS_INDIVIDUAL_PAY, SSS_PAY_BILLER_NAME } from '../../utils/sssApiData';

export const OFW_MEMBER_TYPE = '5';

// The SSS API suite covers V2 only.
export const SSS_API_VERSION: ApiVersion = 'v2';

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

export class SssIndividualApi {
  readonly api: BillerooApi;

  constructor(request: APIRequestContext) {
    this.api = new BillerooApi(request);
  }

  // ── biller codes ──────────────────────────────────────────────────────────

  // SSS - Individual code: used for generate and validate.
  async billerCode(): Promise<string> {
    return (
      await this.api.findBiller(
        SSS_BILLERS.individual.name,
        { category: 'GOVERNMENT' },
        SSS_API_VERSION
      )
    ).code;
  }

  // Plain "SSS" code: the only code /pay accepts for an Individual PRN.
  async payBillerCode(): Promise<string> {
    return (
      await this.api.findBiller(SSS_PAY_BILLER_NAME, { category: 'GOVERNMENT' }, SSS_API_VERSION)
    ).code;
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

      // One retry on the generic upstream error ("An error was encountered!"),
      // seen once on 2026-12-03 and gone on the next call.
      for (let attempt = 0; attempt < 2; attempt++) {
        const { status, body } = await this.api.generate(
          code,
          this.generateFields(ssNumber, amount, month)
        );
        if (status !== 200)
          throw new Error(`POST /generate HTTP ${status}: ${JSON.stringify(body)}`);
        const { reference, message } = body.data;
        if (reference) return { prn: reference, ssNumber, amount, month };
        tried.push(`${month}: ${message}`);
        if (/already paid/i.test(message)) break;
        if (!/error was encountered/i.test(message))
          throw new Error(`POST /generate failed: ${message}`);
      }
    }
    throw new Error(`No unpaid month found for SS ${ssNumber}:\n${tried.join('\n')}`);
  }

  // ── validate ──────────────────────────────────────────────────────────────

  // Fields: 1 PRN, 2 Amount, 3 Country Code.
  async validate(
    prn: string,
    amount: string,
    countryCode: string = SSS_INDIVIDUAL_PAY.countryCode
  ) {
    return this.api.validate(
      await this.billerCode(),
      toFields(prn, amount, countryCode),
      SSS_API_VERSION
    );
  }

  // Raw fields, for blank/missing-field cases.
  async validateFields(fields: FieldValue[]) {
    return this.api.validate(await this.billerCode(), fields, SSS_API_VERSION);
  }

  // ── pay ───────────────────────────────────────────────────────────────────

  // Builds the pay body from the recipe in SSS_INDIVIDUAL_PAY.
  async buildPayRequest(
    prn: string,
    amount: string,
    transactionReference: string
  ): Promise<PayRequest> {
    const p = SSS_INDIVIDUAL_PAY;
    return {
      merchantReference: randomReference(30),
      transactionReference,
      timeOffset: p.timeOffset,
      biller: await this.payBillerCode(),
      paymentDate: utcPaymentDate(),
      fields: toFields(prn, amount, p.countryCode, p.email),
      notify: p.notify,
      customParameters: {
        ...p.customParameters,
        transaction_id: String(Math.floor(10_000_000 + Math.random() * 90_000_000)),
        amountPaid: amount,
      },
    };
  }

  async pay(req: PayRequest) {
    return this.api.pay(req, true, SSS_API_VERSION);
  }

  async status(reference: string) {
    return this.api.status(reference);
  }

  async transactionDetails(reference: string) {
    return this.api.transactionDetails(reference);
  }

  async walletBalance(): Promise<number> {
    const { body } = await this.api.get<{ data: { balance: number } }>('/wallet/balance');
    return body.data.balance;
  }
}
