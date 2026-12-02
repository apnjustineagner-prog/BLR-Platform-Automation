// pages/PLATFORM(SUPERADMIN)/dwbPagibigPage.ts
//
// ==============================================================================
// PAYMENT LINK — DWB — PAG-IBIG FUND — PAGE OBJECT
// ==============================================================================
//
// "STABLE DWB LINK - ECPAY PAGIBIG": https://test-pay.billeroo.com/<linkId>/payment
//
// FORM (/payment):
//   Payor Type (Individual / Employer)
//     Individual -> reveals Payment Type (1 Pagibig Contribution, 2 Housing
//                   Loan, 3 MP2 Savings, 4 Short Term Loan) — required
//     Employer   -> Employer Name (not covered yet)
//   12 Digit Account Number, Area Code, Contact Number,
//   Payment Period Covered From / To (<input type="month">, YYYY-MM;
//   use the current month or later), Bill Amount (min 1), Email(Optional)
//   + Add-on Fee 7.00 and a live Total Amount -> Next
// The Payment Summary, Consent, TLPE hand-off and receipt are the shared DWB
// ones in DwbPaymentPage. The summary shows periods as "MM YYYY".
//
// NOTE (2026-10-16): until a fix that day, Payment Type stayed hidden for
// Individual while the server still required it ("Payment Type must not be
// empty if Payor Type is 'Individual'"). The page also throws "Cannot read
// properties of null (reading 'addEventListener')" on load (the shared DWB
// script expects a Manila-Water-only field) — harmless to the flow.
//
// ==============================================================================

import { Locator, expect } from '@playwright/test';
import { DwbPaymentPage } from './dwbPaymentPage';

export type DwbPagibigForm = {
  payorType: 'Individual';
  paymentType: string;   // option label, e.g. '3 - MP2 Savings'
  accountNumber: string; // 12 digits
  areaCode: string;
  contactNumber: string;
  periodFrom: string;    // YYYY-MM
  periodTo: string;      // YYYY-MM
  amount: string;
  email?: string;
};

// '2026-10' -> '10 2026' (how the Payment Summary shows a period)
export const summaryPeriod = (yyyyMm: string) => `${yyyyMm.slice(5, 7)} ${yyyyMm.slice(0, 4)}`;

export class DwbPagibigPage extends DwbPaymentPage {
  readonly payorTypeSelect: Locator;
  readonly paymentTypeSelect: Locator;
  readonly pagibigAccountInput: Locator;
  readonly areaCodeInput: Locator;
  readonly contactNumberInput: Locator;
  readonly periodFromInput: Locator;
  readonly periodToInput: Locator;
  readonly billAmountInput: Locator;
  readonly pagibigEmailInput: Locator;

  constructor(page: DwbPaymentPage['page']) {
    super(page);
    this.payorTypeSelect     = page.locator('#payorType');
    this.paymentTypeSelect   = page.locator('#paymentType');
    this.pagibigAccountInput = page.locator('#accountNumber');
    this.areaCodeInput       = page.locator('#areaCode');
    this.contactNumberInput  = page.locator('#contactNumber');
    this.periodFromInput     = page.locator('#percov1');
    this.periodToInput       = page.locator('#percov2');
    this.billAmountInput     = page.locator('#amount');
    this.pagibigEmailInput   = page.locator('#email');
  }

  protected get firstField(): Locator {
    return this.payorTypeSelect;
  }

  async fillPagibigForm(f: DwbPagibigForm) {
    await this.payorTypeSelect.selectOption({ label: f.payorType });
    await expect(this.paymentTypeSelect, 'Individual should reveal Payment Type').toBeVisible();
    await this.paymentTypeSelect.selectOption({ label: f.paymentType });
    await this.pagibigAccountInput.fill(f.accountNumber);
    await this.areaCodeInput.fill(f.areaCode);
    await this.contactNumberInput.fill(f.contactNumber);
    await this.periodFromInput.fill(f.periodFrom);
    await this.periodToInput.fill(f.periodTo);
    await this.billAmountInput.fill(f.amount);
    if (f.email !== undefined) await this.pagibigEmailInput.fill(f.email);
  }

  async assertPagibigSummary(f: DwbPagibigForm, addOnFee: string, totalAmount: string) {
    await expect(this.page, 'Next should open the Payment Summary').toHaveURL(/\/payment\/details$/);
    await expect(this.summaryHeading).toBeVisible();
    const rows: Record<string, string> = {
      '12 Digit Account Number': f.accountNumber,
      'Payment Type': f.paymentType,
      'Payor Type': f.payorType,
      'Area Code': f.areaCode,
      'Contact Number': f.contactNumber,
      'Payment Period Covered From': summaryPeriod(f.periodFrom),
      'Payment Period Covered To': summaryPeriod(f.periodTo),
      'Bill Amount': Number(f.amount).toFixed(2),
      'Add-on Fee': addOnFee,
    };
    if (f.email !== undefined) rows['Email(Optional)'] = f.email;
    for (const [label, value] of Object.entries(rows)) {
      await expect(this.detailValue(label), `Summary "${label}"`).toHaveText(value);
    }
    await expect(this.totalAmount, 'Summary total').toHaveText(`${totalAmount} PHP`);
    await expect(this.goToPaymentButton).toBeVisible();
    console.log(`[DwbPagibigPage] Payment Summary verified (total ${totalAmount} PHP)`);
  }
}
