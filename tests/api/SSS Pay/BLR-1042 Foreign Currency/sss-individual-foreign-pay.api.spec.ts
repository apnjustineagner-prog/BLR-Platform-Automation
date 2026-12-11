// tests/api/SSS Pay/BLR-1042 Foreign Currency/sss-individual-foreign-pay.api.spec.ts
//
// ==============================================================================
// BLR-1042 — AC 1 — FOREIGN PRN IS RE-INQUIRED, THEN TAGGED PAID WITH THE
// FOREIGN ACCOUNT WHEN /v2/pay IS SENT WITH amountPaidCurrency = USD
// ==============================================================================
//
//   1. Get biller     GET  /v2/biller                    -> SSS - Individual code
//   2. Validate PRN   POST /v2/validate                  -> transactionReference
//                     (first unpaid PRN in SSS_PAY_PRNS.individual; if none is
//                     left, generates a new OFW PRN and validates it)
//   3. Pay in USD     POST /v2/pay?passThrough=true, amountPaidCurrency = USD
//                     -> OK.00.05 Payment Posted
//   4. Inquire        GET  /v2/inquire/{code}/{prn}      -> "PRN is already paid"
//                     (= tagged paid on SSS test)
//
// MANUAL (server logs, not visible to the API): under the transaction reference
// that step 3 annotates, the logs show ssPrnInquire then ssPrnTagAsPaid, both
// FOREIGN. Mark the Qase case passed only once that's checked too.
//
// EACH RUN PAYS ONE PRN. No retries: a retry would pay another one.
// USD amount = PHP bill x SSS_FOREIGN_PAY.usdPerPhp (0.0174, from dev's POT),
// rounded up. Step 1 stops the run (nothing paid) if the rate is null.
//
// Run: npx playwright test --project=api "tests/api/SSS Pay/BLR-1042 Foreign Currency/sss-individual-foreign-pay.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../../utils/apiTest';
import { SssApi } from '../../../../pages/API/sssApi';
import { SssIndividualApi } from '../../../../pages/API/sssIndividualApi';
import {
  SSS_FOREIGN_PAY,
  SSS_PAY_PRNS,
  foreignAmountPaid,
  type SssPayPrn,
} from '../../../../utils/sssApiData';

const PASS_THROUGH = true;

test.describe('BLR-1042 — SSS - Individual — Foreign (USD) pay is re-inquired and tagged paid with the foreign account', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@regression', '@BLR-1042'] };
  let valid: SssPayPrn & { reference: string };

  test('1. Get biller (SSS - Individual)', TAGS, async ({ request }) => {
    expect(
      SSS_FOREIGN_PAY.usdPerPhp,
      'Set SSS_FOREIGN_PAY.usdPerPhp in utils/sssApiData.ts (USD per 1 PHP) before running — nothing was paid'
    ).not.toBeNull();
    expect(await new SssApi(request, 'individual').billerCode()).toMatch(/^eyJ/); // JWT
  });

  test('2. Validate PRN', TAGS, async ({ request }) => {
    const r = await new SssIndividualApi(request).validateOrGenerate(SSS_PAY_PRNS.individual);
    valid = r;
    if (r.source === 'generated')
      console.log(`[sss-foreign-pay individual] list empty -> generated ${r.prn}\n${r.listError}`);
    test.info().annotations.push({ type: 'PRN', description: `${r.prn} (PHP ${r.amount}, ${r.source})` });
    expect(valid.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
  });

  test('3. Pay PRN in USD (passThrough=true) -> "Payment Posted"', TAGS, async ({ request }) => {
    const sss = new SssApi(request, 'individual');
    const usd = foreignAmountPaid(valid.amount, SSS_FOREIGN_PAY.usdPerPhp!);
    const req = await sss.buildPayRequest(valid.prn, valid.amount, valid.reference, {
      currency: SSS_FOREIGN_PAY.currency,
      amountPaid: usd,
    });
    // Checked before anything is paid.
    expect(req.customParameters?.amountPaidCurrency, 'currency').toBe('USD');
    expect(req.customParameters?.amountPaid, 'amountPaid (USD)').toBe(usd);

    const { status, body } = await sss.pay(req, PASS_THROUGH);
    console.log(
      `[sss-foreign-pay individual] ${valid.prn} PHP ${valid.amount} = USD ${usd} -> ${JSON.stringify(body.data ?? body)}`
    );

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    test.info().annotations.push(
      { type: 'transactionReference', description: body.data.reference! },
      {
        type: 'MANUAL',
        description: `Server logs for ${body.data.reference}: ssPrnInquire then ssPrnTagAsPaid, both FOREIGN`,
      }
    );
  });

  test('4. PRN is tagged paid on SSS test', TAGS, async ({ request }) => {
    const r = await new SssApi(request, 'individual').inquire(valid.prn);
    console.log(`[sss-foreign-pay individual] inquire ${valid.prn} -> ${JSON.stringify(r.details)}`);
    expect(r.paid, `PRN Status: ${r.status ?? JSON.stringify(r.details)}`).toBe(true);
  });
});
