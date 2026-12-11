// tests/api/PAGIBIG Validate/pagibig-employer-validate.api.spec.ts
//
// ==============================================================================
// API — PAG-IBIG FUND ESRS (PAGIBIGEmployer) — POST /v2/validate
// ==============================================================================
//
// AC 2: a valid PAGIBIGEmployer PIN on POST /v2/validate returns a
//       transactionReference, and TransactionMisc has employerName from Pag-IBIG.
//
//   1. GET  /v2/biller        -> Pag-IBIG Fund ESRS code
//   2. POST /inquire          -> employerName Pag-IBIG returns (legacy, read-only)
//   3. POST /v2/validate      { biller, fields: 1 PIN, 2 amount, 3 PH, 4 email }
//                             -> 200, statusCode OK.01.00, transactionReference,
//                                pinDetails.employerName = step 2's name
//
// No Employer PIN in the repo yet (Pag-IBIG's test PDF has Individual accounts
// only). Pass one per run:
//   PAGIBIG_EMPLOYER_PIN=<12-char PIN> npx playwright test --project=api "tests/api/PAGIBIG Validate/pagibig-employer-validate.api.spec.ts"
//
// DB part of AC 2 (TransactionMisc employerName): not automated yet — no DB
// access in this repo. The transactionReference is annotated for a manual lookup.
//
// ==============================================================================
import { test, expect } from '../../../utils/apiTest';
import { PagibigApi } from '../../../pages/API/pagibigApi';

const PIN = process.env.PAGIBIG_EMPLOYER_PIN ?? '';
const AMOUNT = '1000.00';

test.describe('API — Pag-IBIG Fund ESRS — POST /v2/validate', () => {
  test.describe.configure({ retries: 0 });

  test(
    'AC2: transactionReference is returned and employerName comes from Pag-IBIG when a valid PAGIBIGEmployer PIN is validated',
    { tag: ['@regression'] },
    async ({ request }) => {
      test.skip(!PIN, 'Set PAGIBIG_EMPLOYER_PIN to a valid 12-character Employer PIN');
      const pagibig = new PagibigApi(request, 'employer');

      const inq = await pagibig.inquire(PIN);
      expect(inq.body.data?.success, `legacy /inquire ${JSON.stringify(inq.body)}`).toBe(true);
      const employerName = inq.body.data.pinDetails?.employerName;
      expect(employerName, 'employerName from Pag-IBIG').toBeTruthy();

      const { status, body } = await pagibig.validateEmployer(PIN, AMOUNT);
      console.log(`[pagibig-employer validate] ${PIN} -> HTTP ${status} ${JSON.stringify(body.data ?? body)}`);

      expect(status, JSON.stringify(body)).toBe(200);
      expect(body.data.statusCode).toBe('OK.01.00');
      expect(body.data.transactionReference).toMatch(/^B\d{12}[A-Z0-9]+$/);
      expect(body.data.pinDetails?.employerName).toBe(employerName);

      test.info().annotations.push(
        { type: 'transactionReference', description: body.data.transactionReference! },
        { type: 'DB check (manual)', description: `TransactionMisc employerName = "${employerName}"; txn_name = "${employerName}"` }
      );
    }
  );
});
