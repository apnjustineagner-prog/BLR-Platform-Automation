// tests/api/SSS Pay/PassThrough False/sss-employer-pay.api.spec.ts
//
// ==============================================================================
// API — SSS (Employer) — GET BILLER > VALIDATE > PAY (V2, passThrough=false)
// ==============================================================================
//
//   1. Get biller     GET  /v2/biller                    -> SSS - Employer code
//   2. Validate PRN   POST /v2/validate                  -> transactionReference
//                     (first unpaid PRN in SSS_PAY_PRNS.employer)
//   3. Pay            POST /v2/pay?passThrough=false -> OK.00.05 Payment Posted
//
// passThrough=false: a normal payment — DEBITS THE WALLET (/wallet/balance)
// by the PRN amount.
// EACH RUN PAYS ONE PRN. Feed SSS_PAY_PRNS.employer (utils/sssApiData.ts) when
// step 2 says none is left — PRN only, the amount is looked up.
// No retries: a retry would pay another one.
//
// Run: npx playwright test --project=api "tests/api/SSS Pay/PassThrough False/sss-employer-pay.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../../utils/apiTest';
import { SssApi } from '../../../../pages/API/sssApi';
import { SSS_PAY_PRNS, type SssPayPrn } from '../../../../utils/sssApiData';

const PASS_THROUGH = false;

test.describe('API — SSS - Employer — Get biller > Validate > Pay (passThrough=false)', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@smoke', '@regression'] };
  let valid: SssPayPrn & { reference: string };

  test('1. Get biller (SSS - Employer)', TAGS, async ({ request }) => {
    expect(await new SssApi(request, 'employer').billerCode()).toMatch(/^eyJ/); // JWT
  });

  test('2. Validate PRN', TAGS, async ({ request }) => {
    valid = await new SssApi(request, 'employer').validateFirstValid(SSS_PAY_PRNS.employer);
    test.info().annotations.push({ type: 'PRN', description: `${valid.prn} (${valid.amount})` });
    expect(valid.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
  });

  test('3. Pay PRN (passThrough=false) -> "Payment Posted"', TAGS, async ({ request }) => {
    const sss = new SssApi(request, 'employer');
    const balanceBefore = await sss.walletBalance();
    const req = await sss.buildPayRequest(valid.prn, valid.amount, valid.reference);
    // Always PHP / PH — checked before anything is paid.
    expect(req.customParameters?.amountPaidCurrency, 'currency').toBe('PHP');
    expect(req.fields.find((f) => f.field === '3')?.value, 'country code').toBe('PH');
    const { status, body } = await sss.pay(req, PASS_THROUGH);
    console.log(
      `[sss-pay employer passThrough=${PASS_THROUGH}] ${valid.prn} ${valid.amount} -> ${JSON.stringify(body.data ?? body)}`
    );

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    test.info().annotations.push({ type: 'transactionReference', description: body.data.reference! });
    const balanceAfter = await sss.walletBalance();
    console.log(`[sss-pay employer] wallet ${balanceBefore} -> ${balanceAfter}`);
  });
});
