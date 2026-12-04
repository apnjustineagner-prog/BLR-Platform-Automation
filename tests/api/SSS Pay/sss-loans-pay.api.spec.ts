// tests/api/SSS Pay/sss-loans-pay.api.spec.ts
//
// ==============================================================================
// API — SSS (Loans) — HAPPY PATH: GET BILLER > VALIDATE > PAY (V2)
// ==============================================================================
//
//   1. Get biller     GET  /v2/biller                 -> SSS - Loans code
//   2. Validate PRN   POST /v2/validate               -> transactionReference
//                     (first PRN in SSS_PAY_PRNS.loans that is still valid)
//   3. Pay            POST /v2/pay?passThrough=true   -> OK.00.05 Payment Posted
//
// EACH RUN PAYS ONE PRN. Add more to SSS_PAY_PRNS.loans (utils/sssApiData.ts)
// when step 2 says none is left. No retries: a retry would pay another one.
//
// Run: npx playwright test --project=api-sss-pay "tests/api/SSS Pay/sss-loans-pay.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../utils/apiTest';
import { SssApi } from '../../../pages/API/sssApi';
import { SSS_PAY_PRNS, type SssPayPrn } from '../../../utils/sssApiData';

test.describe('API — SSS - Loans — Get biller > Validate > Pay', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@smoke', '@regression'] };
  let valid: SssPayPrn & { reference: string };

  test('1. Get biller (SSS - Loans)', TAGS, async ({ request }) => {
    expect(await new SssApi(request, 'loans').billerCode()).toMatch(/^eyJ/); // JWT
  });

  test('2. Validate PRN', TAGS, async ({ request }) => {
    valid = await new SssApi(request, 'loans').validateFirstValid(SSS_PAY_PRNS.loans);
    test.info().annotations.push({ type: 'PRN', description: `${valid.prn} (${valid.amount})` });
    expect(valid.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
  });

  test('3. Pay PRN -> "Payment Posted"', TAGS, async ({ request }) => {
    const sss = new SssApi(request, 'loans');
    const req = await sss.buildPayRequest(valid.prn, valid.amount, valid.reference);
    const { status, body } = await sss.pay(req);
    console.log(`[sss-pay loans] ${valid.prn} ${valid.amount} -> ${JSON.stringify(body.data ?? body)}`);

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    test.info().annotations.push({ type: 'transactionReference', description: body.data.reference! });
  });
});
