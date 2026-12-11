// pages/PLATFORM(SUPERADMIN)/paymentLinkStepperPage.ts
//
// ==============================================================================
// PAYMENT LINK — ADD PAYMENT LINK 4-STEPPER — PAGE OBJECT (BLR-1032)
// ==============================================================================
//
// Payment Link > Dynamic Web Biller (/dwb-payment-link) > "Add Payment Link"
// opens #addPaymentLinkModal:
//
//   #addStepper a[data-step=1..4]   headers. Classes: "reached", "current".
//                                   Not-reached headers have pointer-events:
//                                   none, so they can't be clicked.
//   Step 1  #addMerchantSelect, #addAccountCredentialSelect, #addAgentSelect
//           (select2), #addName, #toggleExpiration, #addHostUrl (read-only),
//           #addAsset. Next enables once Business, Account Credential, Name
//           and Asset are filled.
//   Step 2  #addProcessorItems .processor-check (label = processor name),
//           #selectAllProcessors, #addProcessorSearch, #addProcessorEmpty
//   Step 3  #addBillerGroups, #selectAllBillers, #addBillerSearch, #addBillerEmpty
//   Step 4  #addUrl, #addToken, #addSecret
//   Footer  #addCancelButton (Step 1 only), #addBackButton, #addNextButton,
//           #addPaymentLinkButton ("Add", Step 4 only), header X #addCloseButton
//
// Lookups (test-web-api): /lookup/operator-biller-merchants when the modal
// opens, /lookup/merchant-credentials?merchantId= on Business,
// /lookup/merchant-processors?accountCredentialId= on Account Credential,
// /lookup/processor-billers?accountCredentialId= on leaving Step 2. They
// took from under a second to several minutes on 2026-12-11.
//
// Prompts are native window.confirm() dialogs, handled with withDialog().
//
// Seen live 2026-12-11: Steps 1 to 3 (Step 3 once /lookup/processor-billers
// was deployed, second run that day). NOT seen yet: the success and error
// messages after Add and the create request's URL (marked UNVERIFIED).
//
// ==============================================================================
import { expect, type Dialog, type Locator, type Page, type Response } from '@playwright/test';
import { selectSelect2Option } from './transactionRequestPage';
import {
  PAYMENT_LINK_LIST_PATH,
  type BasicInfo,
  type EplDetails,
} from '../../utils/paymentLinkStepperData';

const BASE_URL = 'https://test-web-admin.billeroo.com';
// The lookups are slow on test; this is how long a list may take to fill.
export const LOOKUP_TIMEOUT_MS = 180_000;

export type DialogSeen = { type: string; message: string };

export class PaymentLinkStepperPage {
  private readonly addPaymentLinkButton: Locator;
  readonly modal: Locator;
  readonly stepper: Locator;
  private readonly nameInput: Locator;
  private readonly assetInput: Locator;
  private readonly hostUrlInput: Locator;
  private readonly expirationToggle: Locator;
  readonly processorList: Locator;
  private readonly processorItems: Locator;
  private readonly selectAllProcessorsInput: Locator;
  readonly processorEmpty: Locator;
  readonly billerList: Locator;
  readonly billerGroups: Locator;
  private readonly selectAllBillersInput: Locator;
  readonly billerEmpty: Locator;
  private readonly urlInput: Locator;
  private readonly tokenInput: Locator;
  private readonly secretInput: Locator;
  readonly cancelButton: Locator;
  readonly backButton: Locator;
  readonly nextButton: Locator;
  readonly addButton: Locator;
  readonly closeButton: Locator;
  private readonly listSearch: Locator;
  readonly listTable: Locator;

  constructor(private readonly page: Page) {
    this.addPaymentLinkButton = page.getByRole('button', { name: 'Add Payment Link' });
    this.modal = page.locator('#addPaymentLinkModal');
    this.stepper = page.locator('#addStepper');
    this.nameInput = page.locator('#addName');
    this.assetInput = page.locator('#addAsset');
    this.hostUrlInput = page.locator('#addHostUrl');
    this.expirationToggle = page.locator('#toggleExpiration');
    this.processorList = page.locator('#addProcessorList');
    this.processorItems = page.locator('#addProcessorItems .processor-check');
    this.selectAllProcessorsInput = page.locator('#selectAllProcessors');
    this.processorEmpty = page.locator('#addProcessorEmpty:not(.d-none)');
    this.billerList = page.locator('#addBillerList');
    this.billerGroups = page.locator('#addBillerGroups');
    this.selectAllBillersInput = page.locator('#selectAllBillers');
    this.billerEmpty = page.locator('#addBillerEmpty:not(.d-none)');
    this.urlInput = page.locator('#addUrl');
    this.tokenInput = page.locator('#addToken');
    this.secretInput = page.locator('#addSecret');
    this.cancelButton = page.locator('#addCancelButton');
    this.backButton = page.locator('#addBackButton');
    this.nextButton = page.locator('#addNextButton');
    this.addButton = page.locator('#addPaymentLinkButton');
    this.closeButton = page.locator('#addCloseButton');
    this.listSearch = page.locator('.dataTables_filter input');
    this.listTable = page.locator('table.dataTable').first();
  }

  // --- Navigation --------------------------------------------------------------

  async goTo(): Promise<void> {
    const list = this.page.waitForResponse((r) => /\/payment-link\/list\/dynamic/.test(r.url()), {
      timeout: LOOKUP_TIMEOUT_MS,
    });
    await this.page.goto(`${BASE_URL}${PAYMENT_LINK_LIST_PATH}`, { waitUntil: 'domcontentloaded' });
    await list;
    await this.addPaymentLinkButton.waitFor({ state: 'visible' });
  }

  // Opens the module and waits for the Business list to fill.
  async clickAddPaymentLink(): Promise<void> {
    const merchants = this.waitForLookup(/\/lookup\/operator-biller-merchants/);
    await this.addPaymentLinkButton.click();
    await this.modal.waitFor({ state: 'visible' });
    await merchants;
  }

  async clickNext(): Promise<void> {
    await this.nextButton.click();
  }

  async clickBack(): Promise<void> {
    await this.backButton.click();
  }

  async clickStepHeader(step: number): Promise<void> {
    await this.stepHeader(step).click();
  }

  // Tries to click a header that should be locked. Its pointer-events: none
  // makes a normal click wait forever, so this forces it.
  async clickLockedStepHeader(step: number): Promise<void> {
    await this.stepHeader(step).click({ force: true });
  }

  stepHeader(step: number): Locator {
    return this.stepper.locator(`[data-step="${step}"]`);
  }

  async getCurrentStep(): Promise<number> {
    return Number(await this.stepper.locator('.current').getAttribute('data-step'));
  }

  async isStepReached(step: number): Promise<boolean> {
    return (await this.stepHeader(step).getAttribute('class'))?.includes('reached') ?? false;
  }

  async isStepClickable(step: number): Promise<boolean> {
    return this.stepHeader(step).evaluate(
      (el: any) => (globalThis as any).getComputedStyle(el).pointerEvents !== 'none'
    );
  }

  // --- Dialogs -------------------------------------------------------------------

  // Runs `action`, accepts or dismisses the native dialog it opens, and
  // returns what it showed (null when no dialog opened within `waitMs`).
  async withDialog(
    action: () => Promise<unknown>,
    accept: boolean,
    waitMs = 5_000
  ): Promise<DialogSeen | null> {
    let seen: DialogSeen | null = null;
    const handler = async (d: Dialog): Promise<void> => {
      seen = { type: d.type(), message: d.message() };
      console.log(
        `[PaymentLinkStepper] ${d.type()} dialog: "${d.message()}" -> ${accept ? 'accept' : 'dismiss'}`
      );
      if (accept) await d.accept();
      else await d.dismiss();
    };
    this.page.once('dialog', handler);
    await action();
    for (const end = Date.now() + waitMs; !seen && Date.now() < end; )
      await this.page.waitForTimeout(200);
    if (!seen) this.page.off('dialog', handler);
    return seen;
  }

  // --- Step 1: Basic Info ----------------------------------------------------------

  async selectBusiness(name: string): Promise<void> {
    await this.waitForOption('addMerchantSelect', name);
    await selectSelect2Option(this.page, 'addMerchantSelect', name);
  }

  // Picks the credential and returns the processor names the lookup returned
  // (the Stepper 2 list should show exactly these).
  async selectCredential(name: string): Promise<string[]> {
    await this.waitForOption('addAccountCredentialSelect', name);
    const processors = this.waitForLookup(/\/lookup\/merchant-processors/);
    await selectSelect2Option(this.page, 'addAccountCredentialSelect', name);
    return this.lookupNames(await processors);
  }

  // Picks the credential when processors are already selected: the change
  // opens a confirm, accepted or dismissed here. Returns the dialog seen.
  async changeCredential(name: string, accept: boolean): Promise<DialogSeen | null> {
    await this.waitForOption('addAccountCredentialSelect', name);
    return this.withDialog(
      () => this.pickSelect2(this.page, 'addAccountCredentialSelect', name),
      accept
    );
  }

  async getSelectedCredential(): Promise<string> {
    return this.page
      .locator('#addAccountCredentialSelect')
      .evaluate((s: any) => (s.options[s.selectedIndex]?.text ?? '').trim());
  }

  async getSelectedBusiness(): Promise<string> {
    return this.page
      .locator('#addMerchantSelect')
      .evaluate((s: any) => (s.options[s.selectedIndex]?.text ?? '').trim());
  }

  async fillName(name: string): Promise<void> {
    await this.nameInput.fill(name);
    await this.nameInput.blur();
  }

  async fillAsset(asset: string): Promise<void> {
    await this.assetInput.fill(asset);
    await this.assetInput.blur();
  }

  async getName(): Promise<string> {
    return this.nameInput.inputValue();
  }

  async getAsset(): Promise<string> {
    return this.assetInput.inputValue();
  }

  async getHostUrl(): Promise<string> {
    return this.hostUrlInput.inputValue();
  }

  async isExpirationOn(): Promise<boolean> {
    return this.expirationToggle.isChecked();
  }

  // Fills Step 1 and returns the processors the credential's lookup returned.
  async fillBasicInfo(info: BasicInfo): Promise<string[]> {
    await this.selectBusiness(info.business);
    const processors = await this.selectCredential(info.credential);
    await this.fillName(info.name);
    await this.fillAsset(info.asset);
    return processors;
  }

  // Visible validation messages in the current step. Seen 2026-12-11: "This
  // field is required." in an element right after the input; matched by text
  // (jQuery Validate wording) since its class isn't known.
  validationMessages(): Locator {
    return this.modal
      .locator('.add-step:not(.d-none)')
      .getByText(/field is required|please enter|valid (url|value)|is invalid/i)
      .locator('visible=true');
  }

  // --- Step 2: Processor ------------------------------------------------------------

  async waitForProcessors(): Promise<void> {
    await expect(this.processorItems.first().or(this.processorEmpty)).toBeAttached({
      timeout: LOOKUP_TIMEOUT_MS,
    });
  }

  async getProcessorNames(): Promise<string[]> {
    return (
      await this.page.locator('#addProcessorItems .processor-check + label').allInnerTexts()
    ).map((t) => t.trim());
  }

  async getCheckedProcessors(): Promise<string[]> {
    return this.page
      .locator('#addProcessorItems .processor-check:checked + label')
      .allInnerTexts()
      .then((ts) => ts.map((t) => t.trim()));
  }

  // nth: which one when a name is listed twice (e.g. "Pag-IBIG Fund").
  processorLabel(name: string, nth = 0): Locator {
    return this.page
      .locator('#addProcessorItems .processor-check + label')
      .filter({ hasText: exact(name) })
      .nth(nth);
  }

  async toggleProcessor(name: string, nth = 0): Promise<void> {
    await this.processorLabel(name, nth).click();
  }

  // The visible "Select All Processors" control (label text), as a user sees it.
  selectAllProcessorsLabel(): Locator {
    return this.processorList.getByText(/select all processors/i);
  }

  async isSelectAllProcessorsChecked(): Promise<boolean> {
    return this.selectAllProcessorsInput.isChecked();
  }

  async isSelectAllProcessorsDisabled(): Promise<boolean> {
    return this.selectAllProcessorsInput.isDisabled();
  }

  // The processor's id: the value of its Stepper 2 checkbox.
  async getProcessorId(name: string, nth = 0): Promise<string> {
    return this.page
      .locator('#addProcessorItems .processor-check')
      .evaluateAll(
        (inputs: any[], [n, i]) =>
          inputs.filter((x) => (x.nextElementSibling?.textContent ?? '').trim() === n)[i as number]
            ?.value ?? '',
        [name, nth] as const
      );
  }

  // Next from Step 2 to Step 3. The biller lookup runs on the first visit;
  // later visits may reuse it, so this waits for either the lookup or the
  // Stepper 3 content. Fails with the lookup's status when it isn't 200.
  // Returns the biller names the lookup returned ([] when it was reused).
  async clickNextToBillers(): Promise<string[]> {
    const lookup = this.waitForLookup(/\/lookup\/processor-billers/).catch(() => null);
    await this.clickNext();
    const step3 = this.modal
      .locator('.add-step[data-step="3"]:not(.d-none)')
      .waitFor({ state: 'visible', timeout: LOOKUP_TIMEOUT_MS })
      .then(() => this.page.waitForTimeout(1_500))
      .then(() => null);
    const response = await Promise.race([lookup, step3]);
    if (!response) return [];
    expect(
      response.status(),
      `GET ${new URL(response.url()).pathname} should load the billers (answered ${response.status()})`
    ).toBe(200);
    return this.lookupNames(response);
  }

  // --- Step 3: Biller ----------------------------------------------------------------
  //
  // Seen 2026-12-11 (second run):
  //   #addBillerGroups > .biller-group                one per selected processor
  //     .processor-billers-all + label                "<Processor> Billers" (group select all)
  //     a.biller-toggle[data-toggle=collapse]         collapse / expand
  //     .collapse(.show) > .biller-items              the group's billers
  //       input.biller-check + label                  biller name; value is a JWT
  //                                                   whose payload has pid = processor id

  async waitForBillers(): Promise<void> {
    await expect(this.billerCheckboxes().first().or(this.billerEmpty)).toBeAttached({
      timeout: LOOKUP_TIMEOUT_MS,
    });
  }

  billerGroup(processor: string): Locator {
    return this.billerGroups
      .locator('.biller-group')
      .filter({
        has: this.page
          .locator('.processor-billers-all + label')
          .filter({ hasText: exact(`${processor} Billers`) }),
      })
      .first();
  }

  billerCheckboxes(processor?: string): Locator {
    const root = processor ? this.billerGroup(processor) : this.billerGroups;
    return root.locator('input[type="checkbox"].biller-check');
  }

  async getBillerNames(processor?: string): Promise<string[]> {
    const root = processor ? this.billerGroup(processor) : this.billerGroups;
    return (await root.locator('input.biller-check + label').allTextContents()).map((t) =>
      t.trim()
    );
  }

  async getCheckedBillers(processor?: string): Promise<string[]> {
    const root = processor ? this.billerGroup(processor) : this.billerGroups;
    return (await root.locator('input.biller-check:checked + label').allTextContents()).map((t) =>
      t.trim()
    );
  }

  // Group headings without the " Billers" suffix, i.e. the processor names.
  async getBillerGroupNames(): Promise<string[]> {
    return (
      await this.billerGroups
        .locator('.biller-group .processor-billers-all + label')
        .allTextContents()
    ).map((t) => t.trim().replace(/\s+Billers$/, ''));
  }

  // Each biller in the group with the processor id its value carries.
  async getBillerProcessorIds(processor: string): Promise<Array<{ name: string; pid: string }>> {
    return this.billerCheckboxes(processor).evaluateAll((inputs: any[]) =>
      inputs.map((i) => {
        let pid = '';
        try {
          const part = String(i.value).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
          pid = JSON.parse((globalThis as any).atob(part)).pid ?? '';
        } catch {
          pid = '';
        }
        return { name: (i.nextElementSibling?.textContent ?? '').trim(), pid };
      })
    );
  }

  async toggleBiller(name: string, processor?: string): Promise<void> {
    const root = processor ? this.billerGroup(processor) : this.billerGroups;
    await root
      .locator('input.biller-check + label')
      .filter({ hasText: exact(name) })
      .first()
      .click();
  }

  groupSelectAll(processor: string): Locator {
    return this.billerGroup(processor).locator('.processor-billers-all + label');
  }

  groupCollapse(processor: string): Locator {
    return this.billerGroup(processor).locator('a.biller-toggle');
  }

  // Waits for the Bootstrap collapse animation to finish, then reads the state.
  async isGroupCollapsed(processor: string): Promise<boolean> {
    const body = this.billerGroup(processor).locator('.collapse, .collapsing').first();
    await expect(body).not.toHaveClass(/collapsing/, { timeout: 5_000 });
    return !(await body.evaluate((e: any) => e.classList.contains('show')));
  }

  selectAllBillersLabel(): Locator {
    return this.billerList.getByText(/select all billers/i);
  }

  // --- Step 4: EPL Details ------------------------------------------------------------

  async fillEplDetails(epl: EplDetails): Promise<void> {
    await this.urlInput.fill(epl.url);
    await this.tokenInput.fill(epl.token);
    await this.secretInput.fill(epl.secret);
    await this.secretInput.blur();
  }

  async getEplDetails(): Promise<EplDetails> {
    return {
      url: await this.urlInput.inputValue(),
      token: await this.tokenInput.inputValue(),
      secret: await this.secretInput.inputValue(),
    };
  }

  // UNVERIFIED: the create call. Matches any POST/PUT to a payment-link path.
  isCreateRequest(url: string, method: string): boolean {
    return /test-web-api/.test(url) && /\/payment-link/.test(url) && /POST|PUT/.test(method);
  }

  // UNVERIFIED: success / error message after Add (SweetAlert, toastr or alert).
  message(kind: 'success' | 'error'): Locator {
    return this.page
      .locator('.swal2-popup, .toast, .alert')
      .filter({ hasText: kind === 'success' ? /success/i : /error|fail|unable/i })
      .first();
  }

  // --- Payment Link list ------------------------------------------------------------------

  async searchList(text: string): Promise<void> {
    await this.listSearch.fill(text);
    await this.page.waitForTimeout(800); // DataTables search debounce
  }

  listRows(text: string): Locator {
    return this.listTable.locator('tbody tr').filter({ hasText: text });
  }

  // --- Assertions -------------------------------------------------------------------------

  async assertOnStep(step: number): Promise<void> {
    await expect
      .poll(() => this.getCurrentStep(), { message: `should be on Stepper ${step}` })
      .toBe(step);
    await expect(
      this.modal.locator(`.add-step[data-step="${step}"]`),
      `Stepper ${step} content shown`
    ).toBeVisible();
  }

  async assertModalClosed(): Promise<void> {
    await expect(this.modal, 'Add Payment Link should be closed').toBeHidden();
  }

  async assertStepOneBlank(): Promise<void> {
    expect(await this.getSelectedBusiness(), 'Business is back to Select').toMatch(/^(Select)?$/);
    expect(await this.getSelectedCredential(), 'Account Credential is back to Select').toMatch(
      /^(Select)?$/
    );
    expect(await this.getName(), 'Payment Link Name blank').toBe('');
    expect(await this.getAsset(), 'Asset blank').toBe('');
    expect(await this.isExpirationOn(), 'Add Expiration Date off').toBe(false);
  }

  // --- Internals -----------------------------------------------------------------------------

  private async waitForOption(selectId: string, name: string): Promise<void> {
    await expect
      .poll(
        () =>
          this.page
            .locator(`#${selectId} option`)
            .evaluateAll((os, n) => os.some((o) => (o.textContent ?? '').trim() === n), name),
        { message: `"${name}" should load into #${selectId}`, timeout: LOOKUP_TIMEOUT_MS }
      )
      .toBe(true);
  }

  // A select2 pick without selectSelect2Option's "selected" check, for picks a
  // dismissed confirm may undo.
  private async pickSelect2(page: Page, selectId: string, name: string): Promise<void> {
    await page.locator(`#select2-${selectId}-container`).click();
    await page
      .locator('.select2-container--open .select2-results__option--selectable')
      .filter({ hasText: exact(name) })
      .first()
      .click();
  }

  private waitForLookup(path: RegExp): Promise<Response> {
    return this.page.waitForResponse((r) => path.test(r.url()) && r.request().method() === 'GET', {
      timeout: LOOKUP_TIMEOUT_MS,
    });
  }

  private async lookupNames(response: Response): Promise<string[]> {
    if (!response.ok()) return [];
    const body = (await response.json().catch(() => [])) as Array<{ name?: string }>;
    return Array.isArray(body) ? body.map((x) => (x.name ?? '').trim()) : [];
  }
}

function exact(text: string): RegExp {
  return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
}

export default PaymentLinkStepperPage;
