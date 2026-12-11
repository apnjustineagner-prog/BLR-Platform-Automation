// pages/API/pagibigApi.ts
//
// ==============================================================================
// PAG-IBIG (Individual / Employer) — INTEGRATION API, V2 VALIDATE
// ==============================================================================
//
//   GET  /v2/biller                -> fresh biller code (JWT, 30 min)
//   GET  /inquire/{code}           -> field requirements (unchanged)
//   POST /inquire                  -> legacy member lookup (unchanged, read-only)
//   POST /v2/validate              -> validates with Pag-IBIG, saves an ONGOING
//                                     transaction, returns transactionReference
//
// Each successful /v2/validate leaves an ongoing transaction row (ticket risk:
// "validations that are never paid leave ongoing rows behind").
//
// ==============================================================================
import { APIRequestContext } from '@playwright/test';
import { BillerooApi, toFields, type ApiEnvelope, type ApiError, type FieldValue } from '../../utils/billerooApi';
import {
  PAGIBIG_BILLERS,
  PAGIBIG_VALIDATE_DEFAULTS,
  currentPeriodYyyymm,
  type PagibigBillerKey,
} from '../../utils/pagibigApiData';

// Field value may be null (PAGIBIGIP field 2 for non-HL pay types).
export type NullableField = { field: string; value: string | null };

export type PagibigMemberInfo = {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  [k: string]: unknown;
};

export type PagibigValidateResult = {
  statusCode?: string; // "OK.01.00" on success
  transactionReference?: string; // "B261109101500A1B2C3"
  memberInfo?: PagibigMemberInfo | null; // PAGIBIGIP
  pinDetails?: { employerName?: string; [k: string]: unknown } | null; // PAGIBIGEmployer
  valid?: boolean;
  message?: string;
  fields?: { field: string; message: string }[];
};

export type PagibigInquireResult = {
  success: boolean;
  responseCode: string;
  responseMessage: string;
  memberInfo: PagibigMemberInfo | null;
  pinDetails: { employerName?: string; [k: string]: unknown } | null;
};

export class PagibigApi {
  readonly api: BillerooApi;

  constructor(
    request: APIRequestContext,
    readonly biller: PagibigBillerKey
  ) {
    this.api = new BillerooApi(request);
  }

  get billerName(): string {
    return PAGIBIG_BILLERS[this.biller].name;
  }

  async billerCode(): Promise<string> {
    return (await this.api.findBiller(this.billerName, { category: 'GOVERNMENT' }, 'v2')).code;
  }

  // POST /v2/validate with raw fields.
  async validateFields(fields: (FieldValue | NullableField)[], code?: string) {
    return this.api.post<ApiEnvelope<PagibigValidateResult> & Partial<ApiError>>('/v2/validate', {
      biller: code ?? (await this.billerCode()),
      fields,
    });
  }

  // PAGIBIGIP: 1 pay type, 2 pay option (HL only), 3 member ID, 4/5 period
  // from/to (default: this month), 6 amount, 7 country, 8 email.
  async validateIndividual(o: {
    paymentType: string;
    memberId: string;
    amount: string;
    payOption?: string | null;
    periodFrom?: string;
    periodTo?: string;
  }) {
    const period = currentPeriodYyyymm();
    const d = PAGIBIG_VALIDATE_DEFAULTS;
    return this.validateFields([
      { field: '1', value: o.paymentType },
      { field: '2', value: o.payOption ?? null },
      { field: '3', value: o.memberId },
      { field: '4', value: o.periodFrom ?? period },
      { field: '5', value: o.periodTo ?? period },
      { field: '6', value: o.amount },
      { field: '7', value: d.countryCode },
      { field: '8', value: d.email },
    ]);
  }

  // PAGIBIGEmployer: 1 PIN, 2 amount, 3 country, 4 email.
  async validateEmployer(pin: string, amount: string) {
    const d = PAGIBIG_VALIDATE_DEFAULTS;
    return this.validateFields(toFields(pin, amount, d.countryCode, d.email));
  }

  // Legacy POST /inquire — what Pag-IBIG returns for the reference (read-only).
  async inquire(...values: string[]) {
    return this.api.post<ApiEnvelope<PagibigInquireResult>>('/inquire', {
      biller: await this.billerCode(),
      fields: toFields(...values),
    });
  }
}
