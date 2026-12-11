// tests/api/PAGIBIG Validate/pagibig-individual-validate.api.spec.ts
//
// ==============================================================================
// API — PAG-IBIG FUND INDIVIDUAL PAYMENTS (PAGIBIGIP) — POST /v2/validate
// ==============================================================================
//
// AC 1: a valid PAGIBIGIP reference on POST /v2/validate returns a
//       transactionReference, and the row has status "Transaction Ongoing".
//
//   1. GET  /v2/biller        -> Pag-IBIG Fund Individual Payments code
//   2. POST /v2/validate      { biller, fields: 1 pay type, 2 pay option (null),
//                               3 member ID, 4/5 period (this month), 6 amount,
//                               7 PH, 8 email }
//                             -> 200, statusCode OK.01.00, transactionReference,
//                                memberInfo = the name Pag-IBIG returns
//
// The expected name is read from the legacy POST /inquire (unchanged, read-only)
// so the check doesn't depend on a hardcoded name.
//
// DB part of AC 1 (status "Transaction Ongoing"): not automated yet — no DB
// access in this repo. The transactionReference is annotated on the test so
// the row can be looked up.
//
// Each run saves one ongoing transaction (nothing is paid).
//
// Run: npx playwright test --project=api "tests/api/PAGIBIG Validate/pagibig-individual-validate.api.spec.ts"
//
// ==============================================================================
import { test, expect } from '../../../utils/apiTest';
import { PagibigApi } from '../../../pages/API/pagibigApi';
import { PAGIBIG_IP_MEMBER, collatedIpName } from '../../../utils/pagibigApiData';

test.describe('API — Pag-IBIG Fund Individual Payments — POST /v2/validate', () => {
  test.describe.configure({ retries: 0 });

  test(
    'AC1: transactionReference is returned when a valid PAGIBIGIP reference is validated on POST /v2/validate',
    { tag: ['@regression'] },
    async ({ request }) => {
      const pagibig = new PagibigApi(request, 'individual');
      const m = PAGIBIG_IP_MEMBER;

      // What Pag-IBIG returns for this member (legacy inquire, no row saved).
      const inq = await pagibig.inquire(m.paymentType, m.memberId);
      expect(inq.body.data?.success, `legacy /inquire ${JSON.stringify(inq.body)}`).toBe(true);
      const expected = inq.body.data.memberInfo!;

      const { status, body } = await pagibig.validateIndividual(m);
      console.log(`[pagibig-ip validate] ${m.paymentType}/${m.memberId} -> HTTP ${status} ${JSON.stringify(body.data ?? body)}`);

      expect(status, JSON.stringify(body)).toBe(200);
      expect(body.data.statusCode).toBe('OK.01.00');
      expect(body.data.transactionReference).toMatch(/^B\d{12}[A-Z0-9]+$/);
      expect(body.data.memberInfo).toEqual(
        expect.objectContaining({
          firstName: expected.firstName,
          middleName: expected.middleName,
          lastName: expected.lastName,
        })
      );

      test.info().annotations.push(
        { type: 'transactionReference', description: body.data.transactionReference! },
        { type: 'expected txn_name', description: collatedIpName(expected) },
        { type: 'DB check (manual)', description: 'status = "Transaction Ongoing"' }
      );
    }
  );
});
