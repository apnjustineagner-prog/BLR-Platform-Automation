// pages/API/sssApi.ts
//
// ==============================================================================
// SSS (Individual / Employer / Loans) — INTEGRATION API FLOW, V2
// ==============================================================================
//
// One class for all three SSS billers; pass the biller key. SssIndividualApi
// extends it with PRN generation (only Individual can generate via the API).
//
//   GET  /v2/biller                     -> fresh biller code (JWT, 30 min)
//   GET  /v2/inquire/{code}/{prn}       -> PRN status + Bill Amount
//   POST /v2/validate                   -> transactionReference
//   POST /v2/pay?passThrough=true       -> OK.00.05 Payment Posted
//
// Every call uses the biller's own code (SSSI / SSSE / SSSL). /v2/pay rejects
// the plain "SSS" code with 405 "Invalid Biller Code" (2026-12-03).
//
// Employer and Loans PRNs can't be generated, so they come from QA's pools in
// utils/paymentConsoleData.ts (shared with the Payment Console UI specs). The
// amount is fixed by the PRN: /v2/inquire returns it as "Bill Amount", and
// validate needs it exactly ("Incorrect amount for PRN" otherwise).
//
// ==============================================================================
import { APIRequestContext } from '@playwright/test';
import {
  BillerooApi,
  randomReference,
  toFields,
  utcPaymentDate,
  type ApiVersion,
  type FieldValue,
  type PayRequest,
} from '../../utils/billerooApi';
import {
  SSS_BILLERS,
  SSS_INDIVIDUAL_PAY,
  SSS_PAY_BILLER_NAME,
  type SssBillerKey,
  type SssPayPrn,
} from '../../utils/sssApiData';

// The SSS API suite covers V2 only.
export const SSS_API_VERSION: ApiVersion = 'v2';

export type InquiredPrn = {
  prn: string;
  paid: boolean;
  status?: string; // e.g. "PRN is already paid."
  amount?: string; // "58961.71" (commas removed)
  details: Record<string, string>; // description -> value
};

export class SssApi {
  readonly api: BillerooApi;

  constructor(
    request: APIRequestContext,
    readonly biller: SssBillerKey
  ) {
    this.api = new BillerooApi(request);
  }

  get billerName(): string {
    return SSS_BILLERS[this.biller].name;
  }

  // ── biller codes ──────────────────────────────────────────────────────────

  async billerCode(): Promise<string> {
    return (await this.api.findBiller(this.billerName, { category: 'GOVERNMENT' }, SSS_API_VERSION))
      .code;
  }

  // v1 /pay only takes the plain "SSS" code; /v2/pay takes the biller's own code.
  async payBillerCode(): Promise<string> {
    if (SSS_API_VERSION === 'v2') return this.billerCode();
    return (
      await this.api.findBiller(SSS_PAY_BILLER_NAME, { category: 'GOVERNMENT' }, SSS_API_VERSION)
    ).code;
  }

  // ── inquire ───────────────────────────────────────────────────────────────

  // Unpaid PRN -> details incl. "Bill Amount"; paid -> "PRN Status".
  async inquire(prn: string, code?: string): Promise<InquiredPrn> {
    const { status, body } = await this.api.inquire(code ?? (await this.billerCode()), prn);
    if (status !== 200) throw new Error(`GET /v2/inquire ${prn}: HTTP ${status} ${JSON.stringify(body)}`);
    const details = Object.fromEntries(
      (body.data?.details ?? []).map((d) => [d.description, String(d.value)])
    );
    const prnStatus = details['PRN Status'];
    const bill = details['Bill Amount'];
    return {
      prn,
      paid: /paid/i.test(prnStatus ?? ''),
      status: prnStatus,
      amount: bill ? bill.replace(/,/g, '') : undefined,
      details,
    };
  }

  // First PRN in the pool that is unpaid and has a Bill Amount.
  async findUnpaidPrn(pool: readonly string[]): Promise<{ prn: string; amount: string }> {
    const code = await this.billerCode();
    const skipped: string[] = [];
    for (const prn of pool) {
      const r = await this.inquire(prn, code);
      if (!r.paid && r.amount) return { prn, amount: r.amount };
      skipped.push(`${prn}: ${r.status ?? JSON.stringify(r.details)}`);
    }
    throw new Error(
      `No unpaid ${this.billerName} PRN left in the pool — refill it in utils/paymentConsoleData.ts:\n${skipped.join('\n')}`
    );
  }

  // ── validate ──────────────────────────────────────────────────────────────

  // Fields: 1 PRN, 2 Amount, 3 Country Code.
  async validate(prn: string, amount: string, countryCode: string = SSS_INDIVIDUAL_PAY.countryCode) {
    return this.api.validate(
      await this.billerCode(),
      toFields(prn, amount, countryCode),
      SSS_API_VERSION
    );
  }

  // Goes through the PRNs in order and returns the first valid one with its
  // amount and transactionReference. The amount comes from GET /v2/inquire
  // ("Bill Amount"); paid / cancelled PRNs (no Bill Amount) are skipped.
  async validateFirstValid(prns: readonly string[]): Promise<SssPayPrn & { reference: string }> {
    const code = await this.billerCode();
    const skipped: string[] = [];
    for (const prn of prns) {
      const info = await this.inquire(prn, code);
      if (!info.amount) {
        skipped.push(`${prn}: ${info.status ?? JSON.stringify(info.details)}`);
        continue;
      }
      const { status, body } = await this.api.validate(
        code,
        toFields(prn, info.amount, SSS_INDIVIDUAL_PAY.countryCode),
        SSS_API_VERSION
      );
      if (status === 200 && body.data?.valid && body.data.reference)
        return { prn, amount: info.amount, reference: body.data.reference };
      const why =
        body.data?.message ?? body.data?.fields?.map((f) => f.message).join('; ') ?? body.message;
      skipped.push(`${prn}: HTTP ${status} ${why}`);
    }
    throw new Error(
      `No valid ${this.billerName} PRN left — paste new PRNs from SSS into SSS_PAY_PRNS.${this.biller} (utils/sssApiData.ts):\n${skipped.join('\n')}`
    );
  }

  // Raw fields, for blank/missing-field cases.
  async validateFields(fields: FieldValue[]) {
    return this.api.validate(await this.billerCode(), fields, SSS_API_VERSION);
  }

  // ── pay ───────────────────────────────────────────────────────────────────

  // Builds the pay body from the recipe in SSS_INDIVIDUAL_PAY (same for all SSS).
  //
  // opts (BLR-1042):
  //   currency    amountPaidCurrency. Default 'PHP'; null leaves it out
  //               (blank currency = peso path).
  //   amountPaid  amount in that currency. Default = the PRN amount (PHP).
  async buildPayRequest(
    prn: string,
    amount: string,
    transactionReference: string,
    opts: { currency?: string | null; amountPaid?: string } = {}
  ): Promise<PayRequest> {
    const p = SSS_INDIVIDUAL_PAY;
    const customParameters: Record<string, string> = {
      ...p.customParameters,
      transaction_id: String(Math.floor(10_000_000 + Math.random() * 90_000_000)),
      amountPaid: opts.amountPaid ?? amount,
    };
    if (opts.currency === null) delete customParameters.amountPaidCurrency;
    else if (opts.currency !== undefined) customParameters.amountPaidCurrency = opts.currency;
    return {
      merchantReference: randomReference(30),
      transactionReference,
      timeOffset: p.timeOffset,
      biller: await this.payBillerCode(),
      paymentDate: utcPaymentDate(),
      fields: toFields(prn, amount, p.countryCode, p.email),
      notify: p.notify,
      customParameters,
    };
  }

  // passThrough=true: money is collected outside, the wallet is NOT debited.
  // passThrough=false: a normal payment — debits /wallet/balance.
  async pay(req: PayRequest, passThrough = true) {
    return this.api.pay(req, passThrough, SSS_API_VERSION);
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
