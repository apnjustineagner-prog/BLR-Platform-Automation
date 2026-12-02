// utils/voucherApi.ts
//
// ==============================================================================
// VOUCHER EDC API — CLIENT (test-edc-api.billeroo.com)
// ==============================================================================
//
// The agent-facing voucher API, as in the "Internal Testing Voucher API"
// Postman collection. Auth is one Authorization header per agent (company
// code), kept in .env, never in code:
//   VOUCHER_API_AUTH_AP2   agent AP2 (merchant "Internal voucher test")
// Confirmed live 2026-11-25: the AP2 value works for /voucher/count and
// /voucher/redeem; the other values in the collection return 401.
//
//   GET   /voucher/count?companyCode=AP2
//         -> data { available, redeemed, cancelled, total }
//   PATCH /voucher/redeem  { transactionReference, companyCode, voucherCount }
//         -> data { statusCode "OK.00.00", statusDescription
//                   "Redeemed Successfully", voucherReference: [codes] }
//         One call redeems voucherCount vouchers (e.g. 45 -> 45 codes).
//
// /voucher/redeem uses up real vouchers on test.
//
// ==============================================================================
import 'dotenv/config';
import { APIRequestContext } from '@playwright/test';

export const VOUCHER_API_BASE = 'https://test-edc-api.billeroo.com';

export type VoucherCounts = {
  available: number;
  redeemed: number;
  cancelled: number;
  total: number;
};

export type RedeemResult = {
  httpStatus: number;
  timestamp: string;
  statusCode: string;
  statusDescription: string;
  voucherReferences: string[];
  raw: unknown;
};

// Authorization value for an agent's company code, from .env.
export function voucherApiAuth(companyCode: string): string | undefined {
  return process.env[`VOUCHER_API_AUTH_${companyCode}`];
}

export class VoucherApi {
  constructor(
    private readonly request: APIRequestContext,
    private readonly companyCode: string
  ) {}

  private headers(): Record<string, string> {
    const auth = voucherApiAuth(this.companyCode);
    if (!auth) throw new Error(`Set VOUCHER_API_AUTH_${this.companyCode} in .env`);
    return { Authorization: auth, 'Content-Type': 'application/json' };
  }

  async count(): Promise<VoucherCounts> {
    const r = await this.request.get(
      `${VOUCHER_API_BASE}/voucher/count?companyCode=${encodeURIComponent(this.companyCode)}`,
      { headers: this.headers() }
    );
    const body = await r.json().catch(() => ({}));
    if (!r.ok()) throw new Error(`GET /voucher/count ${this.companyCode}: HTTP ${r.status()} ${JSON.stringify(body)}`);
    const d = body.data ?? {};
    return {
      available: Number(d.available),
      redeemed: Number(d.redeemed),
      cancelled: Number(d.cancelled),
      total: Number(d.total),
    };
  }

  // Redeems `voucherCount` vouchers in one call.
  async redeem(transactionReference: string, voucherCount: number): Promise<RedeemResult> {
    const r = await this.request.patch(`${VOUCHER_API_BASE}/voucher/redeem`, {
      headers: this.headers(),
      data: { transactionReference, companyCode: this.companyCode, voucherCount: String(voucherCount) },
    });
    const body = await r.json().catch(() => ({}));
    const d = body.data ?? {};
    const refs = d.voucherReference;
    return {
      httpStatus: r.status(),
      timestamp: String(body.timestamp ?? ''),
      statusCode: String(d.statusCode ?? ''),
      statusDescription: String(d.statusDescription ?? ''),
      voucherReferences: Array.isArray(refs) ? refs.map(String) : refs ? [String(refs)] : [],
      raw: body,
    };
  }
}
