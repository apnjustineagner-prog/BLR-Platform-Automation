// tests/api/Biller/SSS/sss-individual-generate-validate.api.spec.ts
//
// ==============================================================================
// API — SSS (Individual) — GENERATE PRN + VALIDATE (HAPPY PATH + NEGATIVE)
// ==============================================================================
//
// TESTS:
//   Happy path  Generate OFW PRN, validate on v2 and v1, alpha-3 country code
//   Negative    Wrong amount, invalid country, blank PRN / no fields, short PRN,
//               special-character PRN, already paid, cancelled, unknown PRN,
//               PRN of another SSS biller, generate for a paid month,
//               generate with a blank field
//
// One PRN is generated per run (beforeAll) and reused; nothing is paid, so no
// PRN is used up. Known backend bugs are marked test.fail() — they show as
// expected failures and flag when the bug is fixed.
//
// Validate fields (GET /v2/validate/{code}):
//   1 PRN (14) / BRN (22)   2 Amount   3 Country Code (alpha-2 or alpha-3)
//
// Run: npx playwright test --project=api tests/api/Biller/SSS/sss-individual-generate-validate.api.spec.ts
//
// ==============================================================================
import { test, expect } from '@playwright/test';
import { toFields } from '../../../../utils/billerooApi';
import { sssIndividualNegativePrns as prns } from '../../../../utils/paymentConsoleData';
import { SssIndividualApi, type GeneratedPrn } from '../../../../pages/API/sssIndividualApi';

test.describe('API — SSS — Individual — Generate PRN and Validate', () => {
  test.describe.configure({ mode: 'serial' });

  const SMOKE = { tag: ['@smoke', '@regression'] };
  const REGRESSION = { tag: ['@regression'] };
  let gen: GeneratedPrn;

  test.beforeAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext();
    gen = await new SssIndividualApi(ctx).generatePrn();
    await ctx.dispose();
    console.log(
      `[sss-individual] generated PRN ${gen.prn} (SS ${gen.ssNumber}, ${gen.month}, ${gen.amount})`
    );
  });

  // ── happy path ────────────────────────────────────────────────────────────

  test('Generate returns a 14-character OFW PRN', SMOKE, async () => {
    test.info().annotations.push({ type: 'PRN', description: `${gen.prn} (${gen.month})` });
    expect(gen.prn).toMatch(/^O[A-Z0-9]{13}$/); // OFW PRNs start with "O"
  });

  test('Validate v2 accepts the generated PRN', SMOKE, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(gen.prn, gen.amount);
    expect(status).toBe(200);
    expect(body.path).toBe('/v2/validate');
    expect(body.data.valid).toBe(true);
    expect(body.data.message).toBe('PRN is valid.');
    expect(body.data.reference).toMatch(/^B\d{12}[A-Z0-9]+$/); // e.g. B261203081421Q1073I8
  });

  test('Validate v1 accepts the generated PRN', REGRESSION, async ({ request }) => {
    const sss = new SssIndividualApi(request);
    const { status, body } = await sss.validate(gen.prn, gen.amount, 'PH', 'v1');
    expect(status).toBe(200);
    expect(body.data).toEqual({ valid: true, message: 'Payment Reference No. is valid' });
  });

  test('Alpha-3 country code (PHL) is accepted', REGRESSION, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(
      gen.prn,
      gen.amount,
      'PHL'
    );
    expect(status).toBe(200);
    expect(body.data.valid).toBe(true);
  });

  // ── negative: validate ────────────────────────────────────────────────────

  test('Wrong amount -> "Incorrect amount for PRN"', REGRESSION, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(gen.prn, '500.00');
    expect(status).toBe(422);
    expect(body.data.valid).toBe(false);
    expect(body.data.fields?.map((f) => f.message)).toEqual([
      `Incorrect amount for PRN: ${gen.prn}.`,
    ]);
  });

  test(
    'Wrong-amount error points at the Amount field (field 2)',
    REGRESSION,
    async ({ request }) => {
      // Known bug: reported on field "3" (Country Code). Remove the fail() once fixed.
      test.fail(true, 'amount error is returned on field 3 instead of field 2 (seen 2026-12-03)');
      const { body } = await new SssIndividualApi(request).validate(gen.prn, '500.00');
      expect(body.data.fields?.[0]?.field).toBe('2');
    }
  );

  test(
    'Invalid country code -> field 3 "Invalid value or format."',
    REGRESSION,
    async ({ request }) => {
      const { status, body } = await new SssIndividualApi(request).validate(
        gen.prn,
        gen.amount,
        'ZZ'
      );
      expect(status).toBe(422);
      expect(body.data).toEqual({
        valid: false,
        fields: [{ field: '3', message: 'Invalid value or format.' }],
      });
    }
  );

  test(
    'Blank PRN or no fields -> field 1 "This field is required."',
    REGRESSION,
    async ({ request }) => {
      const sss = new SssIndividualApi(request);
      for (const fields of [toFields('', gen.amount, 'PH'), []]) {
        const { status, body } = await sss.validateFields(fields);
        expect(status, JSON.stringify(fields)).toBe(422);
        expect(body.data).toEqual({
          valid: false,
          fields: [{ field: '1', message: 'This field is required.' }],
        });
      }
    }
  );

  test('Too-short PRN -> field 1 "Invalid value or format."', REGRESSION, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate('OL2600', gen.amount);
    expect(status).toBe(422);
    expect(body.data).toEqual({
      valid: false,
      fields: [{ field: '1', message: 'Invalid value or format.' }],
    });
  });

  test('Special-character PRN -> format error on field 1', REGRESSION, async ({ request }) => {
    // Known bug: "OH26000009288!" skips the format check -> 404 "No data found".
    // The Payment Console UI says "Invalid PRN format." Remove the fail() once fixed.
    test.fail(
      true,
      'special-character PRN returns 404 not-found instead of a format error (seen 2026-12-03)'
    );
    const { status, body } = await new SssIndividualApi(request).validate(
      prns.invalidFormat,
      gen.amount
    );
    expect(status, prns.invalidFormat).toBe(422);
    expect(body.data?.fields?.[0]?.field).toBe('1');
  });

  test('Already-paid and cancelled PRNs are rejected', REGRESSION, async ({ request }) => {
    const sss = new SssIndividualApi(request);
    const cases = [
      [prns.alreadyPaid, 'PRN is already paid.'],
      [prns.cancelled, 'PRN is already cancelled.'],
    ] as const;
    for (const [prn, message] of cases) {
      const { status, body } = await sss.validate(prn, gen.amount);
      expect(status, prn).toBe(422);
      expect(body.data, prn).toEqual({ valid: false, message });
    }
  });

  test(
    'Unknown PRN -> 404 "No data found for the provided PRN."',
    REGRESSION,
    async ({ request }) => {
      const { status, body } = await new SssIndividualApi(request).validate(
        'OL999999999999',
        gen.amount
      );
      expect(status).toBe(404);
      expect(body.message).toBe('No data found for the provided PRN.');
    }
  );

  test('PRN of another SSS biller -> redirect message', REGRESSION, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(
      prns.wrongMemberType,
      gen.amount
    );
    expect(status).toBe(422);
    expect(body.data).toEqual({
      valid: false,
      fields: [
        {
          field: '1',
          message: 'This PRN belongs to SSS - Loans. Please pay it under the SSS - Loans biller.',
        },
      ],
    });
  });

  // ── negative: generate ────────────────────────────────────────────────────

  test(
    'Generate for a paid month -> "already paid" (HTTP 200, no reference)',
    REGRESSION,
    async ({ request }) => {
      const sss = new SssIndividualApi(request);
      const { status, body } = await sss.generate(
        sss.generateFields(gen.ssNumber, gen.amount, '012026')
      );
      expect(status).toBe(200);
      expect(body.data.reference).toBeUndefined();
      expect(body.data.message).toBe(
        'Unsuccessful generation of reference. Applicable month 012026 is already paid.'
      );
    }
  );

  test('Generate with a blank field is rejected', REGRESSION, async ({ request }) => {
    const sss = new SssIndividualApi(request);
    const fields = sss.generateFields(gen.ssNumber, gen.amount, gen.month);
    fields[3].value = ''; // Pension Booster Amount
    const { status, body } = await sss.generate(fields);
    expect(status).toBe(200);
    expect(body.data.reference).toBeUndefined();
    expect(body.data.message).toBe(
      'Invalid Request. Make sure that field values are not blank/null'
    );
  });
});
