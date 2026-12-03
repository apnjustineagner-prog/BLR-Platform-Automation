// tests/api/Biller/SSS/sss-biller-service.api.spec.ts
//
// "01 Biller Service" endpoints for the three SSS billers:
//   SSS - Individual (SSSI), SSS - Employer (SSSE), SSS - Loans (SSSL)
// https://test-api.billeroo.com/swagger-ui.html#/01%20Biller%20Service
//
// V2 only: GET /v2/biller, /v2/biller/{code}, /v2/validate/{code}.
// GET /biller/{code}/generate is kept because PRN generation has no v2 version.
//
// Read-only — no PRN is validated, generated or paid, so no SSS test data is used.
// Each test gets a fresh biller code from GET /v2/biller, because codes expire
// 30 min after they're issued.
//
// Run: npx playwright test --project=api tests/api/Biller/SSS
import { test, expect } from '../../../../utils/apiTest';
import { BillerooApi, decodeBillerCode, type ApiEnvelope } from '../../../../utils/billerooApi';
import {
  SSS_BILLERS,
  sssBillerRequirements,
  sssValidateRequirements,
  type SssBillerKey,
} from '../../../../utils/sssApiData';

type Requirements = { fields?: unknown[]; notes?: unknown[] };

const V2 = 'v2' as const;

async function freshCode(api: BillerooApi, name: string, expirable = true): Promise<string> {
  return (await api.findBiller(name, { category: 'GOVERNMENT', expirable }, V2)).code;
}

async function getOk<T>(
  api: BillerooApi,
  path: string,
  params: Record<string, string> = {}
): Promise<T> {
  const { status, body } = await api.get<ApiEnvelope<T>>(path, params);
  expect(status, `GET ${path.replace(/eyJ[\w.-]+/, '{code}')}`).toBe(200);
  expect(body.status).toBe(200);
  expect(body.message).toBe('OK');
  return body.data;
}

for (const key of Object.keys(SSS_BILLERS) as SssBillerKey[]) {
  const e = SSS_BILLERS[key];

  test.describe(`${e.name} — Biller Service`, () => {
    test('GET /v2/biller lists it under Government with a valid code', async ({ request }) => {
      const api = new BillerooApi(request);
      const [all, government] = await Promise.all([
        api.getBillers({}, V2),
        api.getBillers({ category: e.categoryCode }, V2),
      ]);

      const b = all.data.find((x) => x.value === e.name);
      expect(b, `${e.name} in GET /v2/biller`).toBeDefined();
      expect(b!.categoryName).toBe(e.categoryName);
      expect(
        government.data.map((x) => x.value),
        `in ?category=${e.categoryCode}`
      ).toContain(e.name);

      const claims = decodeBillerCode(b!.code);
      expect(claims.bid).toBe(e.bid);
      expect(claims.bnm).toBe(e.name);
      expect(claims.exp! - claims.iat, 'code lifetime (s)').toBe(1800);
    });

    test('GET /v2/biller?detailed=true has no inline requirements', async ({ request }) => {
      const api = new BillerooApi(request);
      const b = await api.findBiller(e.name, { detailed: true }, V2);
      // SSS billers come from a separate processor and carry no inline requirements
      // in the list — they are only returned by GET /v2/biller/{code}.
      expect(b.fields, 'inline fields').toBeUndefined();
    });

    test('GET /v2/biller/{code} returns the payment requirements', async ({ request }) => {
      const api = new BillerooApi(request);
      const code = await freshCode(api, e.name);
      expect(await getOk(api, `/v2/biller/${code}`)).toEqual(sssBillerRequirements(e));
    });

    test('GET /v2/validate/{code} returns the validate requirements', async ({ request }) => {
      const api = new BillerooApi(request);
      const code = await freshCode(api, e.name);
      expect(await getOk(api, `/v2/validate/${code}`)).toEqual(sssValidateRequirements(e));
    });

    test('GET /biller/{code}/generate returns PRN-generation requirements (Individual only)', async ({
      request,
    }) => {
      const api = new BillerooApi(request);
      const code = await freshCode(api, e.name);
      const data = await getOk<Requirements>(api, `/biller/${code}/generate`, {
        customerReference: '0000000000',
      });
      expect(data).toEqual(e.generate ?? {});
    });

    test('a non-expirable code (expirable=false) works the same as an expirable one', async ({
      request,
    }) => {
      const api = new BillerooApi(request);
      const code = await freshCode(api, e.name, false);
      expect(decodeBillerCode(code).exp, 'no exp claim').toBeUndefined();
      expect(await getOk(api, `/v2/biller/${code}`)).toEqual(sssBillerRequirements(e));
      expect(await getOk(api, `/v2/validate/${code}`)).toEqual(sssValidateRequirements(e));
    });

    test('biller logo (imageUrl) loads', async ({ request }) => {
      // Fails today: imageUrl is a bare folder ".../static/img/" which returns 403.
      // Remove the fail() once SSS has a real logo URL.
      test.fail(
        true,
        'SSS imageUrl is "https://dzv00tuelpzbp.cloudfront.net/static/img/" -> 403 (seen 2026-12-03)'
      );
      const api = new BillerooApi(request);
      const b = await api.findBiller(e.name, { category: 'GOVERNMENT' }, V2);
      const r = await request.get(b.imageUrl);
      expect(r.status(), b.imageUrl).toBe(200);
      expect(r.headers()['content-type']).toMatch(/^image\//);
    });
  });
}

test.describe('SSS Biller Service — invalid codes and auth', () => {
  const PATHS = ['/v2/biller/{code}', '/v2/validate/{code}'];

  // Builds codes the server must reject from a real SSS - Individual code.
  function badCodes(real: string): Record<string, string> {
    const [header, payload, signature] = real.split('.');
    const claims = decodeBillerCode(real);
    const reencode = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return {
      'claims edited to SSSE (signature kept)': `${header}.${reencode({ ...claims, bid: 'SSSE' })}.${signature}`,
      'exp moved into the past (signature kept)': `${header}.${reencode({ ...claims, exp: claims.iat + 1 })}.${signature}`,
      'signature replaced': `${header}.${payload}.AAAA`,
      'plain biller id': 'SSSI',
      'random string': 'not-a-biller-code',
    };
  }

  test('tampered or made-up codes are rejected with 405 "Invalid Biller Code"', async ({
    request,
  }) => {
    const api = new BillerooApi(request);
    const real = await freshCode(api, SSS_BILLERS.individual.name);

    for (const [label, code] of Object.entries(badCodes(real))) {
      for (const path of PATHS) {
        const { status, body } = await api.get<{ error: string; message: string }>(
          path.replace('{code}', code)
        );
        expect(status, `${label} on ${path}`).toBe(405);
        expect(body.message, `${label} on ${path}`).toBe('Invalid Biller Code');
      }
    }
  });

  test('no Authorization header returns 401 on the SSS requirement endpoints', async ({
    request,
  }) => {
    const code = await freshCode(new BillerooApi(request), SSS_BILLERS.individual.name);
    const anon = new BillerooApi(request, null);
    for (const path of PATHS) {
      const { status } = await anon.get(path.replace('{code}', code));
      expect(status, path).toBe(401);
    }
  });
});
