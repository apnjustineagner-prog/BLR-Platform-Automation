// tests/api/Biller/SSS/sss-individual-pay.api.spec.ts
//
// ==============================================================================
// API — SSS (Individual) — GENERATE, VALIDATE AND PAY E2E
// ==============================================================================
//
// TESTS (serial, one PRN per run):
//   1. Generate PRN               POST /generate (OFW, scan months until unpaid)
//   2. Validate PRN               POST /v2/validate -> transactionReference
//   3. Pay                        POST /v2/pay?passThrough=true -> OK.00.05 Payment Posted
//   4. Status                     POST /status -> Post Payment Successful
//   5. Transaction details        GET /transaction/details/{ref} matches the payment
//   6. Validate again             -> "PRN is already paid."
//   7. Wallet unchanged           passThrough does not debit /wallet/balance
//
// V2 only: /v2/validate and /v2/pay (/generate, /status and
// /transaction/details have no v2 version).
//
// Pays a freshly generated PRN — never the limited PRN pools. Like the SSS
// Payment Console spec, SSS does not deduct the wallet, so this runs in
// regular regression. No retries: a retry would pay a second PRN.
//
// Uses its own SS Number + months (SSS_GENERATE_SLOTS.pay): paying a PRN
// cancels every other unpaid PRN for that SS Number + month.
//
// Run: npx playwright test --project=api tests/api/Biller/SSS/sss-individual-pay.api.spec.ts
//
// ==============================================================================
import { test, expect } from '../../../../utils/apiTest';
import type { PayRequest, PayResult } from '../../../../utils/billerooApi';
import { SSS_INDIVIDUAL_PAY as PAY } from '../../../../utils/sssApiData';
import {
  SssIndividualApi,
  SSS_GENERATE_SLOTS,
  type GeneratedPrn,
} from '../../../../pages/API/sssIndividualApi';

test.describe('API — SSS — Individual — Generate, Validate and Pay e2e', () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@smoke', '@regression'] };
  let gen: GeneratedPrn;
  let validateRef: string;
  let payReq: PayRequest;
  let payResult: PayResult;
  let balanceBefore: number;

  test('Generate PRN', TAGS, async ({ request }) => {
    const sss = new SssIndividualApi(request);
    balanceBefore = await sss.walletBalance();
    gen = await sss.generatePrn(SSS_GENERATE_SLOTS.pay);
    test
      .info()
      .annotations.push({ type: 'PRN', description: `${gen.prn} (${gen.month}, ${gen.amount})` });
    expect(gen.prn).toMatch(/^O[A-Z0-9]{13}$/);
  });

  test('Validate PRN (gives the transactionReference)', TAGS, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(gen.prn, gen.amount);
    expect(status).toBe(200);
    expect(body.data.valid).toBe(true);
    expect(body.data.message).toBe('PRN is valid.');
    expect(body.data.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
    validateRef = body.data.reference!;
  });

  test('Pay PRN -> "Payment Posted" (OK.00.05)', TAGS, async ({ request }) => {
    const sss = new SssIndividualApi(request);
    payReq = await sss.buildPayRequest(gen.prn, gen.amount, validateRef);
    const { status, body } = await sss.pay(payReq);
    console.log(
      `[sss-pay] ${gen.prn} merchantRef=${payReq.merchantReference} -> ${JSON.stringify(body.data ?? body)}`
    );

    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    expect(body.data.reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
    payResult = body.data;
    test
      .info()
      .annotations.push({ type: 'transactionReference', description: payResult.reference! });
  });

  test('Status -> "Post Payment Successful"', TAGS, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).status(payResult.reference!);
    expect(status).toBe(200);
    expect(body.data).toEqual({
      statusCode: 'OK.00.05',
      statusDescription: 'Post Payment Successful',
    });
  });

  test('Transaction details match the payment', TAGS, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).transactionDetails(
      payResult.reference!
    );
    expect(status).toBe(200);

    // Recorded under "SSS" because pay only accepts the plain SSS biller code.
    expect(body.transaction).toEqual({
      billerCode: 'SSS',
      billerName: 'SSS',
      merchantReference: payReq.merchantReference,
      processorReference: gen.prn,
      transactionReference: payResult.reference,
    });
    const amount = Number(gen.amount).toFixed(2);
    expect(body.payment).toEqual(
      expect.objectContaining({
        billAmount: amount,
        addOnFee: '0.00',
        serviceFee: '0.00',
        totalAmount: amount,
        currency: PAY.customParameters.amountPaidCurrency,
        paymentOption: PAY.customParameters.paymentOption,
        payorName: PAY.customParameters.payorName,
        email: PAY.email,
      })
    );
    expect(body.result).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', message: 'Payment Posted' })
    );
  });

  test('Validate again -> "PRN is already paid."', TAGS, async ({ request }) => {
    const { status, body } = await new SssIndividualApi(request).validate(gen.prn, gen.amount);
    expect(status).toBe(422);
    expect(body.data).toEqual({ valid: false, message: 'PRN is already paid.' });
  });

  test('passThrough payment does not debit the wallet', TAGS, async ({ request }) => {
    expect(await new SssIndividualApi(request).walletBalance()).toBe(balanceBefore);
  });
});
