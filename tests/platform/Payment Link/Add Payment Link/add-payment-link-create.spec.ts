// tests/platform/Payment Link/Add Payment Link/add-payment-link-create.spec.ts
//
// ==============================================================================
// ADD PAYMENT LINK — EPL DETAILS AND ADD (BLR-1032)
// ==============================================================================
//
// BLR-1032 "[Platform] Dynamic Web Biller Creation", Stepper 4 ACs. One test
// per row of the ticket's Test Cases table:
//
//   Stepper 4 - 1  Field validations same as the current Add Payment Link
//   Stepper 4 - 2  Add in place of Next; Add creates the entry from Steppers 1–4
//   Stepper 4 - 3  Add disabled while processing, no duplicate entry (E)
//   Stepper 4 - 4  Success message, list shows the new entry
//   Stepper 4 - 5  Failed Add: error message, stays on Stepper 4, inputs kept (N)
//                  (the failure is forced by answering the create call with 500)
//
// BLR-1032 is still in development (In Progress on 2026-12-11). Cases that
// fail on unbuilt parts are expected to fail until dev hands it over.
//
// Run:
//   npx playwright test "tests/platform/Payment Link/Add Payment Link/add-payment-link-create" --project=chromium-admin
//
// CREATES payment links on test (Stepper 4 - 2, 3 and 4), named
// "AUTO BLR-1032 <random>". They are left ACTIVE (the list can't delete an
// active link); deactivate and delete them from the list when needed.
//
// Not run yet. The success and error message locators and the create
// request match in the page object are UNVERIFIED until the first run.
//
// ==============================================================================
import { test, expect, type Request } from '@playwright/test';
import {
  attachCase,
  reachStepFour,
  registerAddPaymentLinkHooks,
  shot,
} from './addPaymentLinkHelpers';
import { eplDetails } from '../../../../utils/paymentLinkStepperData';

registerAddPaymentLinkHooks();

const DATA = 'Admin account with Payment Link access';

test.describe('BLR-1032 Add Payment Link — EPL Details and Add', () => {
  test(
    'Stepper 4 - 1: Stepper 4 field validations are the same as the current Add Payment Link',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Stepper 4 field validations are the same as the current Add Payment Link',
        ac: 'Stepper 4 - 1',
        testData: DATA,
        preconditions: [
          'Current EPL Details: URL, Token and Secret required (confirm the URL format rule with dev)',
        ],
        steps: [
          'Reach Stepper 4',
          'Click Add with URL, Token and Secret empty',
          'Enter "not a url" as URL and click Add',
        ],
        expected: [
          'No payment link is created',
          'Each empty or invalid field shows a validation message',
        ],
      });
      const { pl } = await reachStepFour(page);
      const creates: Request[] = [];
      page.on('request', (r) => pl.isCreateRequest(r.url(), r.method()) && creates.push(r));
      await test.step('Add with every field empty', async () => {
        await pl.addButton.click().catch(() => {}); // may be disabled
        await page.waitForTimeout(1_500);
        await pl.assertOnStep(4);
        await shot(page, testInfo, base, 'empty', pl, 'Add with empty EPL Details');
        expect(
          await pl.validationMessages().count(),
          'validation messages for empty fields'
        ).toBeGreaterThanOrEqual(3);
      });
      await test.step('Add with an invalid URL', async () => {
        await pl.fillEplDetails({ ...eplDetails(), url: 'not a url' });
        await pl.addButton.click().catch(() => {});
        await page.waitForTimeout(1_500);
        await pl.assertOnStep(4);
        expect(await pl.validationMessages().allInnerTexts(), 'invalid URL message').not.toEqual(
          []
        );
        await shot(page, testInfo, base, 'invalid-url', pl, 'Invalid URL');
      });
      expect(creates.length, 'no create request for invalid input').toBe(0);
    }
  );

  test(
    'Stepper 4 - 2: Stepper 4 shows Add in place of Next',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Stepper 4 shows Add in place of Next',
        ac: 'Stepper 4 - 2',
        testData: `${DATA}; Steppers 1 to 3 completed`,
        preconditions: [],
        steps: ['Reach Stepper 4'],
        expected: ['Add is shown and Next is not'],
      });
      const { pl } = await reachStepFour(page);
      await expect(pl.addButton, 'Add on Stepper 4').toBeVisible();
      await expect(pl.addButton).toHaveText(/^\s*Add\s*$/);
      await expect(pl.nextButton, 'Next on Stepper 4').toBeHidden();
      await shot(
        page,
        testInfo,
        base,
        'add',
        pl,
        'Add in place of Next',
        page.locator('#addPaymentLinkModal .modal-footer')
      );
    }
  );

  test(
    'Stepper 4 - 2: Clicking Add with valid input creates a Payment Link entry from the setup in Steppers 1 to 4',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Clicking Add with valid input creates a Payment Link entry from the setup in Steppers 1 to 4',
        ac: 'Stepper 4 - 2',
        testData: `${DATA}; Steppers 1 to 4 completed with valid input`,
        preconditions: [],
        steps: ['Complete Steppers 1 to 4', 'Click Add', 'Open the new entry with View'],
        expected: [
          'The saved Basic Info, processors, billers and EPL Details match what was entered',
        ],
      });
      const four = await reachStepFour(page);
      const { pl, info } = four;
      const epl = eplDetails();
      await pl.fillEplDetails(epl);
      let body = '';
      await test.step('Click Add', async () => {
        const create = page.waitForRequest((r) => pl.isCreateRequest(r.url(), r.method()));
        await pl.addButton.click();
        body = (await create).postData() ?? '';
        console.log(`[Stepper 4 - 2] create request: ${body.slice(0, 1_000)}`);
        await pl.assertModalClosed();
      });
      await test.step('The request carries the setup', async () => {
        for (const v of [info.name, info.asset, epl.url, epl.token, epl.secret])
          expect(body, `request has "${v}"`).toContain(v);
      });
      await test.step('View shows what was entered', async () => {
        await pl.searchList(info.name);
        const row = pl.listRows(info.name);
        await expect(row, 'new entry in the list').toHaveCount(1);
        await row.locator('.fa-eye').first().click();
        const view = page
          .locator('#viewPaymentLinkModal, .modal.show')
          .filter({ has: page.locator('#viewName') });
        await expect(page.locator('#viewName')).toHaveValue(info.name);
        await expect(page.locator('#viewMerchant')).toHaveValue(info.business);
        await expect(page.locator('#viewAccountCredential')).toHaveValue(info.credential);
        await expect(page.locator('#viewUrl')).toHaveValue(epl.url);
        const processors = await page.locator('#viewProcessorCredential').inputValue();
        for (const p of four.selectedProcessors)
          expect(processors, 'saved processors').toContain(p);
        await shot(page, testInfo, base, 'view', pl, `Saved: ${info.name}`, view);
      });
    }
  );

  test(
    'Stepper 4 - 4: A successful Add shows a success message and the Payment Link list shows the new entry',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'A successful Add shows a success message and the Payment Link list shows the new entry',
        ac: 'Stepper 4 - 4',
        testData: `${DATA}; Steppers 1 to 4 completed with valid input`,
        preconditions: [],
        steps: ['Complete Steppers 1 to 4', 'Click Add'],
        expected: [
          'A success message appears',
          'The user is back on the Payment Link list, which shows the new entry',
        ],
      });
      const { pl, info } = await reachStepFour(page);
      await pl.fillEplDetails(eplDetails());
      await test.step('Add shows a success message', async () => {
        await pl.addButton.click();
        await expect(pl.message('success'), 'success message').toBeVisible({ timeout: 60_000 });
        await shot(page, testInfo, base, 'success', pl, 'Success message', pl.message('success'));
      });
      await test.step('Back on the list with the new entry', async () => {
        await pl.assertModalClosed();
        await pl.searchList(info.name);
        await expect(pl.listRows(info.name), 'new entry in the list').toHaveCount(1);
        await shot(page, testInfo, base, 'list', pl, info.name, pl.listRows(info.name));
      });
    }
  );

  test(
    'Stepper 4 - 5: A failed Add shows an error message and keeps the user on Stepper 4 with all inputs kept',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'A failed Add shows an error message and keeps the user on Stepper 4 with all inputs kept',
        ac: 'Stepper 4 - 5',
        testData: `${DATA}; Steppers 1 to 4 completed; the create request answered with HTTP 500`,
        preconditions: [
          'The AC does not say how to force a failure: the test answers the create call with 500 itself',
        ],
        steps: ['Complete Steppers 1 to 4', 'Click Add while the create call fails'],
        expected: [
          'An error message appears',
          'The module stays on Stepper 4 with every input kept',
        ],
      });
      const { pl, info, selectedProcessors, selectedBillers } = await reachStepFour(page);
      const epl = eplDetails();
      await pl.fillEplDetails(epl);
      await page.route(
        (url) => /test-web-api/.test(url.toString()) && /\/payment-link/.test(url.toString()),
        (route) =>
          pl.isCreateRequest(route.request().url(), route.request().method())
            ? route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({ message: 'Forced failure (test)' }),
              })
            : route.continue()
      );
      await test.step('Add fails', async () => {
        await pl.addButton.click();
        await expect(pl.message('error'), 'error message').toBeVisible({ timeout: 60_000 });
        await shot(page, testInfo, base, 'error', pl, 'Error message after a failed Add');
      });
      await test.step('Stays on Stepper 4 with every input kept', async () => {
        await page.keyboard.press('Escape'); // close the message if it's a popup
        await pl.assertOnStep(4);
        expect(await pl.getEplDetails()).toEqual(epl);
        await pl.clickStepHeader(3);
        expect([...(await pl.getCheckedBillers())].sort()).toEqual([...selectedBillers].sort());
        await pl.clickStepHeader(2);
        expect([...(await pl.getCheckedProcessors())].sort()).toEqual(
          [...selectedProcessors].sort()
        );
        await pl.clickStepHeader(1);
        expect(await pl.getName()).toBe(info.name);
        expect(await pl.getSelectedCredential()).toBe(info.credential);
      });
    }
  );

  test(
    'Stepper 4 - 3: Add is disabled while the request is processing, so the entry is not created twice',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Add is disabled while the request is processing, so the entry is not created twice',
        ac: 'Stepper 4 - 3',
        testData: `${DATA}; Steppers 1 to 4 completed with valid input`,
        preconditions: [],
        steps: ['Complete Steppers 1 to 4', 'Double-click Add', 'Search the list for the name'],
        expected: [
          'Add is disabled while the request runs',
          'Only one create request is sent and the list has one new entry',
        ],
      });
      const { pl, info } = await reachStepFour(page);
      await pl.fillEplDetails(eplDetails());
      const creates: Request[] = [];
      page.on('request', (r) => pl.isCreateRequest(r.url(), r.method()) && creates.push(r));
      // Hold the create call for 3s so the disabled state can be seen.
      await page.route(
        (url) => /test-web-api/.test(url.toString()) && /\/payment-link/.test(url.toString()),
        async (route) => {
          if (pl.isCreateRequest(route.request().url(), route.request().method()))
            await new Promise((r) => setTimeout(r, 3_000));
          await route.continue();
        }
      );
      await test.step('Double-click Add', async () => {
        await pl.addButton.dblclick();
        await expect(pl.addButton, 'Add disabled while processing').toBeDisabled({
          timeout: 2_000,
        });
        await shot(
          page,
          testInfo,
          base,
          'processing',
          pl,
          'Add disabled while processing',
          pl.addButton
        );
      });
      await test.step('One request, one entry', async () => {
        await pl.assertModalClosed();
        expect(creates.length, 'create requests sent').toBe(1);
        await pl.searchList(info.name);
        await expect(pl.listRows(info.name), 'entries with this name').toHaveCount(1);
      });
    }
  );
});
