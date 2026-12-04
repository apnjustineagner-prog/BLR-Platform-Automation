// utils/billerooApi.ts
//
// ==============================================================================
// BILLEROO INTEGRATION API — CLIENT (test-api.billeroo.com)
// ==============================================================================
//
// Swagger: https://test-api.billeroo.com/swagger-ui.html
// Spec:    /v2/api-docs?group=Integration   (Swagger 2.0, "Billeroo API" v1.20.0)
//
// Auth is a single Authorization header (no "Bearer" prefix), kept in .env:
//   BILLEROO_API_AUTH
// Missing or wrong -> 401 { status, error: "Unauthorized", path }.
//
// Response envelope on success:
//   { timestamp, status: 200, message: "OK", path, data }
// On error (Spring default):
//   { timestamp, status, error, message?, path }
//
// Behaviour confirmed live 2026-12-03 for GET /biller:
//   - category filters by category CODE (WATER, TELECOM, ...) as returned by
//     GET /biller/biller-category; the display name ("Water Utility") or an
//     unknown code returns 200 with an empty list.
//   - Each biller "code" is a JWT (HS256). Claims: iss TLPE, aud Billeroo,
//     bnm = biller name, bid = biller id, pid = processor id, iat, jti.
//     expirable=true (the default) adds "exp"; expirable=false leaves it out.
//   - detailed=true adds "fields" [{field, description, format, size}] and
//     "notes" [{note, description, value}] (null/absent for some billers).
//   - A non-boolean flag (detailed=maybe) -> 400 "request contains invalid parameters".
//   - Accept-Language is optional (defaults to en).
//   - The code's signature is checked: a tampered, re-signed or junk code on
//     /biller/{code}, /v2/biller/{code}, /v2/validate/{code} -> 405
//     "Invalid Biller Code" (odd status for bad input, but that's what it returns).
//   - With expirable=true the code expires 30 min after it was issued — never
//     hardcode one; fetch it from GET /biller in the test.
//
// Only read-only endpoints live here so far. Do not add /pay, /top-up or
// /cash-in calls without a guard — they spend real test balance.
//
// ==============================================================================
import 'dotenv/config';
import { APIRequestContext, APIResponse } from '@playwright/test';

export const BILLEROO_API_BASE = 'https://test-api.billeroo.com';

export function billerooApiAuth(): string {
  const auth = process.env.BILLEROO_API_AUTH;
  if (!auth) throw new Error('Set BILLEROO_API_AUTH in .env');
  return auth;
}

export type ApiEnvelope<T> = {
  timestamp: string;
  status: number;
  message: string;
  path: string;
  data: T;
};

export type ApiError = {
  timestamp: string;
  status: number;
  error: string;
  message?: string;
  path: string;
};

export type BillerField = { field: string; description: string; format: string; size: string };
export type BillerNote = { note: string; description: string; value: string };

export type Biller = {
  code: string; // JWT — pass back as {code} to the other biller endpoints
  value: string; // biller display name
  categoryName: string;
  imageUrl: string;
  fields?: BillerField[]; // detailed=true only
  notes?: BillerNote[] | null; // detailed=true only
};

export type BillerCategory = { code: string; value: string; imageUrl: string };

export type BillerCodeClaims = {
  iss: string;
  sub: string;
  aud: string;
  iat: number;
  exp?: number;
  jti: string;
  bnm: string;
  bid: string;
  pid: string;
};

export type FieldValue = { field: string; value: string };

// Positional values -> [{field:"1", value}, {field:"2", value}, ...]
export function toFields(...values: string[]): FieldValue[] {
  return values.map((value, i) => ({ field: String(i + 1), value }));
}

export type GenerateResult = { reference?: string; message: string };

export type ValidateResult = {
  valid: boolean;
  message?: string;
  reference?: string; // v2 only — validation reference
  fields?: { field: string; message: string }[]; // per-field errors
};

export type PayRequest = {
  merchantReference: string; // unique per payment
  transactionReference: string; // data.reference from POST /v2/validate
  timeOffset: string; // e.g. "+08:00"
  biller: string; // biller code (JWT)
  paymentDate: string; // "YYYY-MM-DD HH:mm:ss +00:00" (UTC)
  fields: FieldValue[];
  notify?: { customer?: string[]; merchant?: string[] };
  customParameters?: Record<string, string>;
};

export type PayResult = { reference?: string; statusCode: string; statusDescription: string };

export type TransactionDetails = {
  transaction: {
    billerCode: string;
    billerName: string;
    merchantReference: string;
    processorReference: string;
    transactionReference: string;
  };
  payment: {
    billAmount: string;
    addOnFee: string;
    serviceFee: string;
    totalAmount: string;
    currency: string;
    timestamp: string;
    paymentOption: string;
    payorName: string;
    email: string;
  };
  result: { statusCode: string; message: string; timestamp: string };
};

// "2026-12-03 08:40:51 +00:00"
export function utcPaymentDate(d = new Date()): string {
  return `${d.toISOString().slice(0, 19).replace('T', ' ')} +00:00`;
}

// Random A-Z0-9 string (merchantReference is 30 chars and must be unique).
export function randomReference(length = 30): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

export type ApiVersion = 'v1' | 'v2';

export type GetBillersParams = {
  detailed?: boolean;
  expirable?: boolean;
  category?: string;
  passThrough?: boolean;
};

// Decodes the payload of a biller code JWT (no signature check — that's the server's job).
export function decodeBillerCode(code: string): BillerCodeClaims {
  const parts = code.split('.');
  if (parts.length !== 3) throw new Error(`Biller code is not a JWT: ${code.slice(0, 40)}...`);
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

// ── call recorder (evidence) ────────────────────────────────────────────────
// Every request made through BillerooApi is appended here. The api test
// fixture (utils/apiTest.ts) renders a test's calls as a screenshot and then
// clears the log. The Authorization value is never recorded.
export type ApiCall = {
  method: 'GET' | 'POST';
  path: string;
  query: Record<string, string>;
  requestBody?: unknown;
  authorized: boolean;
  status: number;
  responseBody: unknown;
  durationMs: number;
  at: string;
};

export const apiCallLog: ApiCall[] = [];

export class BillerooApi {
  constructor(
    private readonly request: APIRequestContext,
    // Override to test auth failures; null = send no Authorization header.
    private readonly auth: string | null = billerooApiAuth()
  ) {}

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Accept-Language': 'en' };
    if (this.auth !== null) h.Authorization = this.auth;
    return h;
  }

  // Single exit point for HTTP: sends the request and records it in apiCallLog.
  private async send(
    method: 'GET' | 'POST',
    path: string,
    query: Record<string, string> = {},
    data?: unknown
  ): Promise<APIResponse> {
    const started = Date.now();
    const url = `${BILLEROO_API_BASE}${path}`;
    const r =
      method === 'GET'
        ? await this.request.get(url, { headers: this.headers(), params: query })
        : await this.request.post(url, {
            headers: { ...this.headers(), 'Content-Type': 'application/json' },
            data,
            params: query,
          });
    const text = await r.text().catch(() => '');
    let responseBody: unknown = text;
    try {
      responseBody = JSON.parse(text);
    } catch {
      // non-JSON (e.g. the HTML 404 page) — keep the text
    }
    apiCallLog.push({
      method,
      path,
      query,
      requestBody: data,
      authorized: this.auth !== null,
      status: r.status(),
      responseBody,
      durationMs: Date.now() - started,
      at: new Date(started).toISOString(),
    });
    return r;
  }

  // GET /biller — raw response, for status/error assertions.
  // GET /biller (v1) or /v2/biller — same query params and response shape.
  async getBillersRaw(
    params: GetBillersParams | Record<string, string> = {},
    version: ApiVersion = 'v1'
  ): Promise<APIResponse> {
    const query: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) if (v !== undefined) query[k] = String(v);
    return this.send('GET', `${version === 'v2' ? '/v2' : ''}/biller`, query);
  }

  // GET /biller — parsed envelope; throws on non-2xx.
  async getBillers(
    params: GetBillersParams = {},
    version: ApiVersion = 'v1'
  ): Promise<ApiEnvelope<Biller[]>> {
    const r = await this.getBillersRaw(params, version);
    const body = await r.json().catch(() => ({}));
    if (!r.ok())
      throw new Error(
        `GET ${version === 'v2' ? '/v2' : ''}/biller ${JSON.stringify(params)}: HTTP ${r.status()} ${JSON.stringify(body)}`
      );
    return body;
  }

  // Any GET on the API (path relative to the base, e.g. `/biller/${code}/v2`).
  // Returns status + parsed body without throwing, for status assertions.
  async get<T = unknown>(
    path: string,
    params: Record<string, string> = {}
  ): Promise<{ status: number; body: T }> {
    const r = await this.send('GET', path, params);
    const body = (await r.json().catch(() => ({}))) as T;
    return { status: r.status(), body };
  }

  // Finds one biller by display name in GET /biller (fresh code every call).
  async findBiller(
    name: string,
    params: GetBillersParams = {},
    version: ApiVersion = 'v1'
  ): Promise<Biller> {
    const { data } = await this.getBillers(params, version);
    const b = data.find((x) => x.value === name);
    if (!b) throw new Error(`Biller "${name}" not in GET /biller (${version}) ${JSON.stringify(params)}`);
    return b;
  }

  // Any POST with a JSON body. Returns status + parsed body without throwing.
  async post<T = unknown>(
    path: string,
    data: unknown,
    params: Record<string, string> = {}
  ): Promise<{ status: number; body: T }> {
    const r = await this.send('POST', path, params, data);
    const body = (await r.json().catch(() => ({}))) as T;
    return { status: r.status(), body };
  }

  // POST /generate — { biller: code, fields: [{field, value}] }.
  // NOTE: HTTP 200 even when generation fails; check data.reference.
  async generate(biller: string, fields: FieldValue[]) {
    return this.post<ApiEnvelope<GenerateResult>>('/generate', { biller, fields });
  }

  // POST /validate (v1) or /v2/validate — { biller: code, fields: [{field, value}] }.
  // Invalid input -> 422 with data { valid: false, message? | fields: [{field, message}] }.
  async validate(biller: string, fields: FieldValue[], version: ApiVersion = 'v2') {
    return this.post<ApiEnvelope<ValidateResult> & Partial<ApiError>>(
      version === 'v2' ? '/v2/validate' : '/validate',
      { biller, fields }
    );
  }

  // POST /pay (v1) or /v2/pay ?passThrough=... — see PayRequest (PayRequestV2
  // has the same fields). Business failures come back HTTP 200 with
  // data.statusCode "ER.xx.xx"; success is "OK.00.05".
  async pay(req: PayRequest, passThrough = true, version: ApiVersion = 'v1') {
    return this.post<ApiEnvelope<PayResult> & Partial<ApiError>>(version === 'v2' ? '/v2/pay' : '/pay', req, {
      passThrough: String(passThrough),
    });
  }

  // GET /v2/inquire/{code}/{reference} — reference details. For SSS: unpaid
  // PRN -> Payee Name, months, "Bill Amount" ("58,961.71"); paid -> "PRN Status".
  async inquire(biller: string, reference: string) {
    return this.get<ApiEnvelope<{ details: { detail: number; description: string; value: string }[] }>>(
      `/v2/inquire/${biller}/${encodeURIComponent(reference)}`
    );
  }

  // POST /status { reference } — reference = data.reference from pay.
  async status(reference: string) {
    return this.post<ApiEnvelope<{ statusCode: string | null; statusDescription: string | null }>>(
      '/status',
      { reference }
    );
  }

  // GET /transaction/details/{transactionReference} — NOTE: not wrapped in the usual envelope.
  async transactionDetails(transactionReference: string) {
    return this.get<TransactionDetails>(
      `/transaction/details/${encodeURIComponent(transactionReference)}`
    );
  }

  // GET /biller/biller-category
  async getBillerCategories(passThrough = false): Promise<ApiEnvelope<BillerCategory[]>> {
    const r = await this.send('GET', '/biller/biller-category', {
      passThrough: String(passThrough),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok())
      throw new Error(`GET /biller/biller-category: HTTP ${r.status()} ${JSON.stringify(body)}`);
    return body;
  }
}
