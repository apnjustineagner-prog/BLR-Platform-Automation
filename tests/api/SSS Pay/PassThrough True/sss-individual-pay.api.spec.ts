// tests/api/SSS Pay/PassThrough True/sss-individual-pay.api.spec.ts
//
// ==============================================================================
// API — SSS (Individual) — GET BILLER > VALIDATE > PAY (V2, passThrough=true)
// ==============================================================================
//
//   1. Get biller     GET  /v2/biller                    -> SSS - Individual code
//   2. Validate PRN   POST /v2/validate                  -> transactionReference
//                     (first unpaid PRN in SSS_PAY_PRNS.individual; if none is
//                     left, generates a new OFW PRN and validates it)
//   3. Pay            POST /v2/pay?passThrough=true  -> OK.00.05 Payment Posted
//
// passThrough=true: money is collected outside — the wallet is NOT debited.
// EACH RUN PAYS ONE PRN. Feed SSS_PAY_PRNS.individual (utils/sssApiData.ts) when
// step 2 says none is left — PRN only, the amount is looked up.
// No retries: a retry would pay another one.
//
// Run: npx playwright test --project=api "tests/api/SSS Pay/PassThrough True/sss-individual-pay.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../../utils/apiTest';
import { SssApi } from '../../../../pages/API/sssApi';
import { SssIndividualApi } from '../../../../pages/API/sssIndividualApi';
import { SSS_PAY_PRNS, type SssPayPrn } from '../../../../utils/sssApiData';

const PASS_THROUGH = true;

test.describe('API — SSS - Individual — Get biller > Validate > Pay (passThrough=true)', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@smoke', '@regression'] };
  let valid: SssPayPrn & { reference: string };

  test('1. Get biller (SSS - Individual)', TAGS, async ({ request }) => {
    expect(await new SssApi(request, 'individual').billerCode()).toMatch(/^eyJ/); // JWT
  });

  test('2. Validate PRN', TAGS, async ({ request }) => {
    const r = await new SssIndividualApi(request).validateOrGenerate(SSS_PAY_PRNS.individual);
    valid = r;
    if (r.source === 'generated')
      console.log(`[sss-pay individual] list empty -> generated ${r.prn}\n${r.listError}`);
    test.info().annotations.push({ type: 'PRN', description: `${r.prn} (${r.amount}, ${r.source})` });
    expect(valid.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
  });

  test('3. Pay PRN (passThrough=true) -> "Payment Posted"', TAGS, async ({ request }) => {
    const sss = new SssApi(request, 'individual');
    const req = await sss.buildPayRequest(valid.prn, valid.amount, valid.reference);
    // Always PHP / PH — checked before anything is paid.
    expect(req.customParameters?.amountPaidCurrency, 'currency').toBe('PHP');
    expect(req.fields.find((f) => f.field === '3')?.value, 'country code').toBe('PH');
    const { status, body } = await sss.pay(req, PASS_THROUGH);
    console.log(
      `[sss-pay individual passThrough=${PASS_THROUGH}] ${valid.prn} ${valid.amount} -> ${JSON.stringify(body.data ?? body)}`
    );

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    test.info().annotations.push({ type: 'transactionReference', description: body.data.reference! });
  });
});
