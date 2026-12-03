// tests/api/Biller/get-billers.api.spec.ts
//
// GET /biller — "Get available billers" (01 Biller Service)
// https://test-api.billeroo.com/swagger-ui.html#/
//
// Read-only: safe to run on every build. Biller counts change as billers are
// added/removed, so nothing here pins an exact number.
//
// Run: npx playwright test --project=api
import { test, expect } from '../../../utils/apiTest';
import { BillerooApi, Biller, decodeBillerCode } from '../../../utils/billerooApi';

function expectOkEnvelope(body: { status: number; message: string; path: string; data: unknown }) {
  expect(body.status).toBe(200);
  expect(body.message).toBe('OK');
  expect(body.path).toBe('/biller');
  expect(Array.isArray(body.data)).toBe(true);
}

function expectBillerShape(b: Biller) {
  expect(typeof b.code).toBe('string');
  expect(b.code.split('.')).toHaveLength(3);
  expect(b.value, `biller name for ${b.code.slice(-12)}`).toBeTruthy();
  expect(b.categoryName, `category for ${b.value}`).toBeTruthy();
  expect(b.imageUrl, `imageUrl for ${b.value}`).toMatch(/^https:\/\//);
}

test.describe('GET /biller', () => {
  test('default call returns a non-empty list of billers with the base fields', async ({
    request,
  }) => {
    const api = new BillerooApi(request);
    const body = await api.getBillers();

    expectOkEnvelope(body);
    expect(body.data.length).toBeGreaterThan(0);
    for (const b of body.data) {
      expectBillerShape(b);
      // Base call does not include requirements
      expect(b.fields).toBeUndefined();
      expect(b.notes).toBeUndefined();
    }
    test.info().annotations.push({ type: 'billers', description: String(body.data.length) });
  });

  test('biller code is a JWT whose claims match the biller', async ({ request }) => {
    const api = new BillerooApi(request);
    const { data } = await api.getBillers();

    for (const b of data) {
      const c = decodeBillerCode(b.code);
      expect(c.iss, b.value).toBe('TLPE');
      expect(c.aud, b.value).toBe('Billeroo');
      expect(c.bnm, `bnm claim vs name`).toBe(b.value);
      expect(c.bid, `bid for ${b.value}`).toBeTruthy();
      expect(c.pid, `pid for ${b.value}`).toBeTruthy();
      expect(c.jti, `jti for ${b.value}`).toBeTruthy();
    }
  });

  test('expirable=true (default) adds an exp claim after iat; expirable=false omits it', async ({
    request,
  }) => {
    const api = new BillerooApi(request);
    const [byDefault, expirable, nonExpirable] = await Promise.all([
      api.getBillers(),
      api.getBillers({ expirable: true }),
      api.getBillers({ expirable: false }),
    ]);

    for (const b of [...byDefault.data, ...expirable.data]) {
      const c = decodeBillerCode(b.code);
      expect(c.exp, `exp for ${b.value}`).toBeDefined();
      expect(c.exp!, `exp > iat for ${b.value}`).toBeGreaterThan(c.iat);
    }
    for (const b of nonExpirable.data) {
      expect(decodeBillerCode(b.code).exp, `exp for ${b.value}`).toBeUndefined();
    }
    // Same billers either way
    expect(nonExpirable.data.map((b) => b.value).sort()).toEqual(
      expirable.data.map((b) => b.value).sort()
    );
  });

  test('detailed=true adds fields and notes with the documented shape', async ({ request }) => {
    const api = new BillerooApi(request);
    const [base, detailed] = await Promise.all([
      api.getBillers(),
      api.getBillers({ detailed: true }),
    ]);

    expectOkEnvelope(detailed);
    expect(detailed.data.map((b) => b.value).sort()).toEqual(base.data.map((b) => b.value).sort());

    const withFields = detailed.data.filter((b) => b.fields);
    expect(withFields.length, 'billers with fields').toBeGreaterThan(0);
    for (const b of withFields) {
      expectBillerShape(b);
      expect(Array.isArray(b.fields)).toBe(true);
      for (const f of b.fields!) {
        expect(f, `field of ${b.value}`).toEqual(
          expect.objectContaining({
            field: expect.any(String),
            description: expect.any(String),
            format: expect.any(String),
            size: expect.any(String),
          })
        );
      }
      for (const n of b.notes ?? []) {
        expect(n, `note of ${b.value}`).toEqual(
          expect.objectContaining({
            note: expect.any(String),
            description: expect.any(String),
            value: expect.any(String),
          })
        );
      }
    }
  });

  test('passThrough=true returns the same billers as passThrough=false', async ({ request }) => {
    const api = new BillerooApi(request);
    const [off, on] = await Promise.all([
      api.getBillers({ passThrough: false }),
      api.getBillers({ passThrough: true }),
    ]);

    expectOkEnvelope(on);
    on.data.forEach(expectBillerShape);
    expect(on.data.map((b) => b.value).sort()).toEqual(off.data.map((b) => b.value).sort());
  });

  async function filterByEveryCategory(api: BillerooApi) {
    const [all, categories] = await Promise.all([api.getBillers(), api.getBillerCategories()]);
    expect(categories.data.length).toBeGreaterThan(0);
    const results = await Promise.all(
      categories.data.map(async (cat) => ({
        cat,
        billers: (await api.getBillers({ category: cat.code })).data,
      }))
    );
    return { all: all.data, results };
  }

  test('category filter (by category code) returns only billers of that category', async ({
    request,
  }) => {
    const api = new BillerooApi(request);
    const { all, results } = await filterByEveryCategory(api);
    const allNames = new Set(all.map((b) => b.value));

    for (const { cat, billers } of results) {
      for (const b of billers) {
        expect(b.categoryName, `${b.value} under ${cat.code}`).toBe(cat.value);
        expect(
          allNames.has(b.value),
          `${b.value} under ${cat.code} is in the unfiltered list`
        ).toBe(true);
        expectBillerShape(b);
      }
    }
    // The filter actually narrows (WATER is a large, stable category)
    const water = results.find((r) => r.cat.code === 'WATER');
    expect(water?.billers.length ?? 0).toBeGreaterThan(0);
    expect(water!.billers.length).toBeLessThan(all.length);
  });

  test('category filter returns every biller of that category', async ({ request }) => {
    // Fails today: the filter drops some billers that the unfiltered list puts
    // in that category. Seen 2026-12-03: CABLE_INTERNET misses CIGNAL and
    // CONVERGE, EDUCATION misses ADAMSON UNIVERSITY, ELECTRONIC_CASH misses
    // EASYTRIP RFID, FUND_TRANSFER misses LAZADA. Remove the fail() once fixed.
    test.fail(
      true,
      'category filter omits some billers (CIGNAL, CONVERGE, ADAMSON, EASYTRIP RFID, LAZADA)'
    );
    const api = new BillerooApi(request);
    const { all, results } = await filterByEveryCategory(api);

    const missing: string[] = [];
    for (const { cat, billers } of results) {
      const got = new Set(billers.map((b) => b.value));
      for (const b of all.filter((x) => x.categoryName === cat.value && !got.has(x.value))) {
        missing.push(`${cat.code}: ${b.value}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test('every biller category is listed in /biller/biller-category', async ({ request }) => {
    // Fails today: BPI has categoryName "Bank", which the category list does
    // not include, so ?category=BANK returns nothing. Remove the fail() once fixed.
    test.fail(
      true,
      'BPI is under "Bank", which /biller/biller-category does not list (seen 2026-12-03)'
    );
    const api = new BillerooApi(request);
    const [all, categories] = await Promise.all([api.getBillers(), api.getBillerCategories()]);
    const listed = new Set(categories.data.map((c) => c.value));
    const unlisted = [...new Set(all.data.map((b) => b.categoryName))].filter(
      (c) => !listed.has(c)
    );
    expect(unlisted).toEqual([]);
  });

  test('unknown category, or the category display name, returns 200 with an empty list', async ({
    request,
  }) => {
    const api = new BillerooApi(request);
    for (const category of ['NO_SUCH_CATEGORY', 'Water Utility']) {
      const body = await api.getBillers({ category });
      expectOkEnvelope(body);
      expect(body.data, `category=${category}`).toEqual([]);
    }
  });

  test('works without an Accept-Language header', async ({ request }) => {
    const r = await request.get('https://test-api.billeroo.com/biller', {
      headers: { Authorization: process.env.BILLEROO_API_AUTH! },
    });
    expect(r.status()).toBe(200);
    expectOkEnvelope(await r.json());
  });

  test('non-boolean flag returns 400 with an invalid-parameters message', async ({ request }) => {
    const api = new BillerooApi(request);
    const r = await api.getBillersRaw({ detailed: 'maybe' });
    expect(r.status()).toBe(400);
    const body = await r.json();
    expect(body).toEqual(
      expect.objectContaining({
        status: 400,
        error: 'Bad Request',
        message: 'request contains invalid parameters',
        path: '/biller',
      })
    );
  });

  for (const [label, auth] of [
    ['missing', null],
    ['invalid', 'not-a-real-key'],
    ['empty', ''],
  ] as const) {
    test(`${label} Authorization header returns 401`, async ({ request }) => {
      const api = new BillerooApi(request, auth);
      const r = await api.getBillersRaw();
      expect(r.status()).toBe(401);
      const body = await r.json();
      expect(body).toEqual(
        expect.objectContaining({ status: 401, error: 'Unauthorized', path: '/biller' })
      );
      expect(body.data).toBeUndefined();
    });
  }
});
