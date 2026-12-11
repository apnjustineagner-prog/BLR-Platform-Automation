// tests/api/SSS Pay/BLR-1042 Foreign Currency/sss-individual-absent-currency-pay.api.spec.ts
//
// ==============================================================================
// BLR-1042 — AC 2 — ONE LOCAL ssPrnTagAsPaid, NO RE-INQUIRE, WHEN
// amountPaidCurrency IS ABSENT
// ==============================================================================
//
//   1. Validate PRN   POST /v2/validate                  -> transactionReference
//   2. Pay            POST /v2/pay?passThrough=true, customParameters WITHOUT
//                     amountPaidCurrency               -> OK.00.05 Payment Posted
//
// Only possible through the API: the SWB page / TLPE always send a currency.
//
// MANUAL (server logs, ask dev): for the transaction reference that step 2
// annotates — one [TAGGING PRN AS PAID] ... account=LOCAL, no [RE-INQUIRING PRN].
//
// !! PAYS ONE PRN !!  No retries.
//
// Run:
//   BLR1042_PRN=VL26000052xxxx BLR1042_AMOUNT=750.00 npx playwright test --project=api \
//     "tests/api/SSS Pay/BLR-1042 Foreign Currency/sss-individual-absent-currency-pay.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../../utils/apiTest';
import { SssApi } from '../../../../pages/API/sssApi';

const PRN = process.env.BLR1042_PRN ?? '';
const AMOUNT = process.env.BLR1042_AMOUNT ?? '750.00';
// Default: amountPaidCurrency absent (AC2). BLR1042_CURRENCY=PHP sends it as PHP
// (used for AC4's peso pay right after a USD pay).
const CURRENCY = process.env.BLR1042_CURRENCY || null;
const LABEL = CURRENCY ? `amountPaidCurrency=${CURRENCY}` : 'amountPaidCurrency absent';
const PASS_THROUGH = true;

test.describe(`BLR-1042 — SSS - Individual — ${LABEL} -> one LOCAL tag-as-paid`, () => {
  test.describe.configure({ mode: 'serial', retries: 0 });

  const TAGS = { tag: ['@regression', '@BLR-1042'] };
  let reference = '';

  test('1. Validate PRN', TAGS, async ({ request }) => {
    expect(PRN, 'set BLR1042_PRN to a fresh unpaid PRN').toMatch(/^\w{14}$/);
    const { status, body } = await new SssApi(request, 'individual').validate(PRN, AMOUNT);
    console.log(`[blr-1042 absent] validate ${PRN} ${AMOUNT} -> HTTP ${status} ${JSON.stringify(body.data ?? body)}`);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data?.valid, JSON.stringify(body.data)).toBe(true);
    reference = body.data!.reference!;
    test.info().annotations.push({ type: 'PRN', description: `${PRN} (PHP ${AMOUNT})` });
    expect(reference).toMatch(/^B\d{12}[A-Z0-9]+$/);
  });

  test(`2. Pay PRN with ${LABEL} (passThrough=true) -> "Payment Posted"`, TAGS, async ({ request }) => {
    const sss = new SssApi(request, 'individual');
    const req = await sss.buildPayRequest(PRN, AMOUNT, reference, { currency: CURRENCY });
    // Checked before anything is paid.
    if (CURRENCY) expect(req.customParameters?.amountPaidCurrency, 'currency').toBe(CURRENCY);
    else expect(req.customParameters, 'amountPaidCurrency must be absent').not.toHaveProperty('amountPaidCurrency');

    const { status, body } = await sss.pay(req, PASS_THROUGH);
    console.log(`[blr-1042 absent] pay ${PRN} ${AMOUNT} (${LABEL}) -> ${JSON.stringify(body.data ?? body)}`);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual(
      expect.objectContaining({ statusCode: 'OK.00.05', statusDescription: 'Payment Posted' })
    );
    test.info().annotations.push(
      { type: 'transactionReference', description: body.data.reference! },
      {
        type: 'MANUAL',
        description: `Server log for ${body.data.reference}: one [TAGGING PRN AS PAID] account=LOCAL, no [RE-INQUIRING PRN]`,
      }
    );
  });
});
