// tests/platform/Payment Link/Add Payment Link/add-payment-link-navigation.spec.ts
//
// ==============================================================================
// ADD PAYMENT LINK — STEPPER NAVIGATION, CANCEL / X, DISCARD PROMPT (BLR-1032)
// ==============================================================================
//
// BLR-1032 "[Platform] Dynamic Web Biller Creation", General / Navigation
// ACs. One test per row of the ticket's Test Cases table:
//
//   General 1   Add Payment Link opens on Stepper 1 with blank or default fields
//   General 2   Next disabled while a required field is empty or invalid (N)
//               Invalid fields show validation messages (N)
//   General 3   Back keeps inputs; header click keeps inputs;
//               steppers not yet reached are locked (N)
//   General 4   Editing a completed stepper requires completing it again (E);
//               an edit that clears later data locks those steppers again (E)
//   General 5   Cancel on Stepper 1 only; X on every stepper
//   General 6   Cancel / X / menu / browser back / refresh with data prompt;
//               Discard discards and returns to the list; Cancel keeps the stepper
//   General 7   Closing with nothing entered doesn't prompt (E)
//
// BLR-1032 is still in development (In Progress on 2026-12-11). Cases that
// fail on unbuilt parts are expected to fail until dev hands it over.
//
// Run:
//   npx playwright test "tests/platform/Payment Link/Add Payment Link/add-payment-link-navigation" --project=chromium-admin
//
// Read-only: no payment link is created.
//
// Seen 2026-12-11:
//   - The discard prompt is a native confirm() with the AC text. The design's
//     custom "Discard Changes?" modal (Cancel / Discard) isn't used.
//   - Browser back and refresh show the browser's own "Leave site?" dialog
//     (beforeunload): a page can't put its own text there.
//   - The modal's static backdrop covers the sidebar, so the menu can't be
//     clicked while it's open (General 6, menu case).
//
// ==============================================================================
import { test, expect } from '@playwright/test';
import {
  attachCase,
  openAddPaymentLink,
  reachStepFour,
  reachStepThree,
  reachStepTwo,
  registerAddPaymentLinkHooks,
  shot,
} from './addPaymentLinkHelpers';
import {
  BUSINESS,
  CREDENTIAL_A,
  CREDENTIAL_B,
  DISCARD_PROMPT,
  PROCESSOR_1,
  basicInfo,
} from '../../../../utils/paymentLinkStepperData';

registerAddPaymentLinkHooks();

const DATA = 'Admin account with Payment Link access';

test.describe('BLR-1032 Add Payment Link — navigation', () => {
  test(
    'General 1: Add Payment Link opens the module on Stepper 1 with blank or default fields',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Add Payment Link opens the module on Stepper 1 with blank or default fields',
        ac: 'General 1',
        testData: DATA,
        preconditions: [],
        steps: ['Open Payment Link > Dynamic Web Biller', 'Click Add Payment Link'],
        expected: [
          'The module opens on Stepper 1 (Basic Info)',
          'Business, Account Credential and Agent show Select; Name and Asset are blank; Add Expiration Date is off',
          'Host URL shows its default; Steppers 2 to 4 are not reached',
        ],
      });
      const pl = await openAddPaymentLink(page);
      await test.step('Stepper 1 fields are blank or default', async () => {
        await pl.assertStepOneBlank();
        expect(await pl.getHostUrl(), 'Host URL default').toMatch(/^https:\/\//);
        for (const s of [2, 3, 4])
          expect(await pl.isStepReached(s), `Stepper ${s} not reached`).toBe(false);
        await shot(
          page,
          testInfo,
          base,
          'stepper-1',
          pl,
          'Opens on Stepper 1, fields blank / default'
        );
      });
    }
  );

  test(
    'General 2: Next stays disabled while a required field on the current stepper is empty or invalid',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Next stays disabled while a required field on the current stepper is empty or invalid',
        ac: 'General 2',
        testData: DATA,
        preconditions: [],
        steps: [
          'Open Add Payment Link',
          'Fill the Stepper 1 required fields one at a time, checking Next after each',
          'Clear Payment Link Name again',
          'On Stepper 2, leave every processor unticked',
        ],
        expected: [
          'Next stays disabled until every required field is valid',
          'Next disables again when a field is cleared',
          'Next is disabled on Stepper 2 with no processor',
        ],
      });
      const pl = await openAddPaymentLink(page);
      const info = basicInfo();
      await test.step('Next disabled until Business, Account Credential, Name and Asset are filled', async () => {
        await expect(pl.nextButton, 'nothing filled').toBeDisabled();
        await pl.selectBusiness(info.business);
        await expect(pl.nextButton, 'Business only').toBeDisabled();
        await pl.selectCredential(info.credential);
        await expect(pl.nextButton, 'Business + Account Credential').toBeDisabled();
        await pl.fillName(info.name);
        await expect(pl.nextButton, 'no Asset').toBeDisabled();
        await pl.fillAsset(info.asset);
        await expect(pl.nextButton, 'all required filled').toBeEnabled();
      });
      await test.step('Clearing Payment Link Name disables Next again', async () => {
        await pl.fillName('');
        await expect(pl.nextButton, 'Name cleared').toBeDisabled();
        await shot(
          page,
          testInfo,
          base,
          'name-cleared',
          pl,
          'Name cleared: Next disabled',
          pl.nextButton
        );
        await pl.fillName(info.name);
      });
      await test.step('Stepper 2: Next disabled with no processor', async () => {
        await pl.clickNext();
        await pl.assertOnStep(2);
        await pl.waitForProcessors();
        await expect(pl.nextButton, 'no processor selected').toBeDisabled();
        await shot(
          page,
          testInfo,
          base,
          'stepper-2-none',
          pl,
          'No processor: Next disabled',
          pl.nextButton
        );
      });
    }
  );

  test(
    'General 2: Invalid fields show validation messages',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Invalid fields show validation messages',
        ac: 'General 2',
        testData: `${DATA}; invalid values for Stepper 1 fields`,
        preconditions: [],
        steps: [
          'Open Add Payment Link',
          'Type in Payment Link Name and Asset, then clear them and leave the fields',
        ],
        expected: ['Each cleared required field shows a validation message'],
      });
      const pl = await openAddPaymentLink(page);
      await test.step('Clear Name and Asset after typing', async () => {
        await pl.fillName('x');
        await pl.fillName('');
        await pl.fillAsset('x');
        await pl.fillAsset('');
      });
      await test.step('Validation messages are shown', async () => {
        await shot(page, testInfo, base, 'messages', pl, 'Cleared Name and Asset');
        const messages = await pl.validationMessages().allInnerTexts();
        console.log(`[General 2] validation messages: ${JSON.stringify(messages)}`);
        expect(
          messages.length,
          'cleared required fields show a validation message'
        ).toBeGreaterThanOrEqual(2);
      });
    }
  );

  test(
    'General 3: A completed stepper can be revisited with Back and its inputs are kept',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'A completed stepper can be revisited with Back and its inputs are kept',
        ac: 'General 3',
        testData: `${DATA}; Stepper 1 and 2 completed`,
        preconditions: [],
        steps: [
          'Complete Stepper 1, go to Stepper 2 and tick a processor',
          'Click Back',
          'Click Next',
        ],
        expected: [
          'Back returns to Stepper 1 with every input kept',
          'Next returns to Stepper 2 with the processor still ticked',
        ],
      });
      const { pl, info } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      await test.step('Back to Stepper 1 keeps the inputs', async () => {
        await pl.clickBack();
        await pl.assertOnStep(1);
        expect(await pl.getSelectedBusiness()).toBe(info.business);
        expect(await pl.getSelectedCredential()).toBe(info.credential);
        expect(await pl.getName()).toBe(info.name);
        expect(await pl.getAsset()).toBe(info.asset);
        await shot(page, testInfo, base, 'back-stepper-1', pl, 'Back: Stepper 1 inputs kept');
      });
      await test.step('Next to Stepper 2 keeps the processor', async () => {
        await pl.clickNext();
        await pl.assertOnStep(2);
        expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_1]);
        await shot(page, testInfo, base, 'next-stepper-2', pl, `${PROCESSOR_1} still ticked`);
      });
    }
  );

  test(
    'General 3: A completed stepper can be revisited by clicking its header and its inputs are kept',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'A completed stepper can be revisited by clicking its header and its inputs are kept',
        ac: 'General 3',
        testData: `${DATA}; Stepper 1 and 2 completed`,
        preconditions: [],
        steps: [
          'Complete Stepper 1, go to Stepper 2 and tick a processor',
          'Click the Basic Info header',
          'Click the Processor header',
        ],
        expected: ['Each header click opens that stepper with its inputs kept'],
      });
      const { pl, info } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      await test.step('Basic Info header opens Stepper 1 with inputs kept', async () => {
        await pl.clickStepHeader(1);
        await pl.assertOnStep(1);
        expect(await pl.getName()).toBe(info.name);
        expect(await pl.getSelectedCredential()).toBe(info.credential);
        await shot(
          page,
          testInfo,
          base,
          'header-1',
          pl,
          'Header click: Stepper 1 inputs kept',
          pl.stepHeader(1)
        );
      });
      await test.step('Processor header opens Stepper 2 with the processor kept', async () => {
        await pl.clickStepHeader(2);
        await pl.assertOnStep(2);
        expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_1]);
        await shot(
          page,
          testInfo,
          base,
          'header-2',
          pl,
          `Header click: ${PROCESSOR_1} still ticked`,
          pl.stepHeader(2)
        );
      });
    }
  );

  test(
    'General 3: Steppers not yet reached are locked',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Steppers not yet reached are locked',
        ac: 'General 3',
        testData: `${DATA}; on Stepper 1`,
        preconditions: [],
        steps: ['Open Add Payment Link', 'Click the Stepper 2, 3 and 4 headers'],
        expected: ['The headers are not clickable and the module stays on Stepper 1'],
      });
      const pl = await openAddPaymentLink(page);
      for (const s of [2, 3, 4]) {
        await test.step(`Stepper ${s} header is locked`, async () => {
          expect(await pl.isStepClickable(s), `Stepper ${s} header clickable`).toBe(false);
          await pl.clickLockedStepHeader(s);
          await pl.assertOnStep(1);
        });
      }
      await shot(page, testInfo, base, 'locked', pl, 'Steppers 2 to 4 locked', pl.stepper);
    }
  );

  test(
    'General 4: Editing a completed stepper requires completing it again before moving forward',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Editing a completed stepper requires completing it again before moving forward',
        ac: 'General 4',
        testData: `${DATA}; Steppers 1 to 3 completed`,
        preconditions: [],
        steps: ['Complete Steppers 1 and 2', 'Go back to Stepper 1 and clear Payment Link Name'],
        expected: [
          'Next is disabled and the later stepper headers cannot be clicked until Name is filled again',
        ],
      });
      const { pl, info } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      await test.step('Clear Name on Stepper 1', async () => {
        await pl.clickStepHeader(1);
        await pl.fillName('');
      });
      await test.step('Stepper 1 must be completed again', async () => {
        await expect(pl.nextButton, 'Next with Name cleared').toBeDisabled();
        expect(await pl.isStepClickable(2), 'Stepper 2 header with Stepper 1 invalid').toBe(false);
        await shot(page, testInfo, base, 'name-cleared', pl, 'Name cleared: cannot move forward');
      });
      await test.step('Filling Name again lets the user continue', async () => {
        await pl.fillName(info.name);
        await expect(pl.nextButton).toBeEnabled();
      });
    }
  );

  test(
    'General 4: An edit that clears data on later steppers locks those steppers again',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'An edit that clears data on later steppers locks those steppers again',
        ac: 'General 4',
        testData: `${DATA}; Steppers 1 to 3 completed`,
        preconditions: [],
        steps: [
          'Complete Steppers 1 to 3',
          'Go back to Stepper 1, change the Account Credential and confirm',
        ],
        expected: [
          'Processor and biller selections are cleared',
          'Steppers 3 and 4 are locked again',
        ],
      });
      const { pl } = await reachStepThree(page);
      await test.step('Change the Account Credential on Stepper 1 and confirm', async () => {
        await pl.clickStepHeader(1);
        const prompt = await pl.changeCredential(CREDENTIAL_B, true);
        expect(prompt, 'a confirmation appears').not.toBeNull();
      });
      await test.step('Later steppers are locked again', async () => {
        for (const s of [3, 4])
          expect(await pl.isStepClickable(s), `Stepper ${s} locked`).toBe(false);
        await shot(
          page,
          testInfo,
          base,
          'locked-again',
          pl,
          'Credential changed: Steppers 3-4 locked',
          pl.stepper
        );
      });
    }
  );

  test(
    'General 5: Cancel appears on Stepper 1 only',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Cancel appears on Stepper 1 only',
        ac: 'General 5',
        testData: DATA,
        preconditions: [],
        steps: ['Open Add Payment Link', 'Move through Steppers 2, 3 and 4'],
        expected: ['Cancel shows on Stepper 1', 'Steppers 2, 3 and 4 have no Cancel'],
      });
      const { pl } = await reachStepTwo(page);
      await test.step('Stepper 2 has no Cancel', async () => {
        await expect(pl.cancelButton, 'Cancel on Stepper 2').toBeHidden();
        await shot(
          page,
          testInfo,
          base,
          'stepper-2',
          pl,
          'Stepper 2: no Cancel',
          page.locator('#addPaymentLinkModal .modal-footer')
        );
      });
      await test.step('Stepper 1 has Cancel', async () => {
        await pl.clickBack();
        await expect(pl.cancelButton, 'Cancel on Stepper 1').toBeVisible();
      });
      await test.step('Steppers 3 and 4 have no Cancel', async () => {
        await pl.clickNext();
        await pl.toggleProcessor(PROCESSOR_1);
        await pl.clickNextToBillers();
        await pl.assertOnStep(3);
        await expect(pl.cancelButton, 'Cancel on Stepper 3').toBeHidden();
        await pl.waitForBillers();
        const [first] = await pl.getBillerNames(PROCESSOR_1);
        await pl.toggleBiller(first, PROCESSOR_1);
        await pl.clickNext();
        await pl.assertOnStep(4);
        await expect(pl.cancelButton, 'Cancel on Stepper 4').toBeHidden();
      });
    }
  );

  test(
    'General 5: The X button is available on every stepper',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'The X button is available on every stepper',
        ac: 'General 5',
        testData: DATA,
        preconditions: [],
        steps: ['Open Add Payment Link and move through Steppers 1 to 4'],
        expected: ['X shows on every stepper'],
      });
      const { pl: pl4 } = await reachStepFour(page);
      for (const s of [3, 2, 1, 4]) {
        await test.step(`X on Stepper ${s}`, async () => {
          await pl4.clickStepHeader(s);
          await pl4.assertOnStep(s);
          await expect(pl4.closeButton, `X on Stepper ${s}`).toBeVisible();
        });
      }
      await shot(page, testInfo, base, 'stepper-4', pl4, 'X on Stepper 4', pl4.closeButton);
    }
  );

  for (const via of ['Cancel', 'X'] as const) {
    const title =
      via === 'Cancel'
        ? 'Clicking Cancel with entered data shows the Discard Changes? prompt'
        : 'Clicking X with entered data shows the discard prompt';
    test(`General 6: ${title}`, { tag: ['@regression'] }, async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title,
        ac: 'General 6',
        testData: `${DATA}; data entered on ${via === 'Cancel' ? 'Stepper 1' : 'Stepper 2'}`,
        preconditions: [],
        steps: [
          via === 'Cancel' ? 'Fill Stepper 1' : 'Fill Stepper 1 and go to Stepper 2',
          `Click ${via}`,
        ],
        expected: [`The prompt shows "${DISCARD_PROMPT}"`],
      });
      const pl = via === 'Cancel' ? await openAddPaymentLink(page) : (await reachStepTwo(page)).pl;
      if (via === 'Cancel') await pl.fillBasicInfo(basicInfo());
      await test.step(`Click ${via} and check the prompt`, async () => {
        await shot(
          page,
          testInfo,
          base,
          'before',
          pl,
          `Data entered, clicking ${via}`,
          via === 'Cancel' ? pl.cancelButton : pl.closeButton
        );
        const prompt = await pl.withDialog(
          () => (via === 'Cancel' ? pl.cancelButton : pl.closeButton).click(),
          false
        );
        expect(prompt?.message, 'discard prompt').toBe(DISCARD_PROMPT);
        testInfo.annotations.push({
          type: 'prompt',
          description: `${prompt?.type}: ${prompt?.message}`,
        });
        await expect(pl.modal, 'dismissed: module stays open').toBeVisible();
      });
    });
  }

  test(
    'General 6: Leaving through the menu with entered data shows the discard prompt',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Leaving through the menu with entered data shows the discard prompt',
        ac: 'General 6',
        testData: `${DATA}; data entered on any stepper`,
        preconditions: [],
        steps: ['Fill Stepper 1', 'Click Dashboard in the sidebar'],
        expected: [
          'The discard prompt shows before leaving, or the menu cannot be used while the module is open',
        ],
      });
      const pl = await openAddPaymentLink(page);
      const info = basicInfo();
      await pl.fillBasicInfo(info);
      await test.step('Click Dashboard in the sidebar', async () => {
        const menu = page.getByRole('link', { name: 'Dashboard', exact: true }).first();
        const reachable = await menu.click({ trial: true, timeout: 5_000 }).then(
          () => true,
          () => false
        );
        if (!reachable) {
          // The modal's static backdrop covers the sidebar.
          testInfo.annotations.push({
            type: 'note',
            description:
              'The open module covers the sidebar: the menu cannot be clicked, so no data can be lost this way',
          });
          await shot(page, testInfo, base, 'menu-covered', pl, 'Sidebar covered by the module');
          expect(await pl.getName(), 'inputs kept').toBe(info.name);
          return;
        }
        const prompt = await pl.withDialog(() => menu.click(), false);
        expect(prompt, 'a prompt before leaving through the menu').not.toBeNull();
        if (prompt?.type === 'confirm') expect(prompt.message).toBe(DISCARD_PROMPT);
        testInfo.annotations.push({
          type: 'prompt',
          description: `${prompt?.type}: ${prompt?.message}`,
        });
      });
    }
  );

  for (const how of ['browser back', 'refresh'] as const) {
    const title =
      how === 'refresh'
        ? 'Refreshing the page with entered data shows the discard prompt'
        : 'Leaving with browser back with entered data shows the discard prompt';
    test(`General 6: ${title}`, { tag: ['@regression'] }, async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title,
        ac: 'General 6',
        testData: `${DATA}; data entered on any stepper`,
        preconditions: [],
        steps: [
          'Open the Dashboard, then the Payment Link list',
          'Fill Stepper 1',
          how === 'refresh' ? 'Refresh the page' : 'Click browser back',
          'Stay on the page',
        ],
        expected: [
          'A leave prompt shows (the browser shows its own "Leave site?" text; confirm with dev)',
          'Choosing to stay keeps the module open with its inputs',
        ],
      });
      await page.goto('https://test-web-admin.billeroo.com/dashboard', {
        waitUntil: 'domcontentloaded',
      });
      const pl = await openAddPaymentLink(page);
      const info = basicInfo();
      await pl.fillBasicInfo(info);
      await test.step(`${how} shows a leave prompt`, async () => {
        const leave = () =>
          (how === 'refresh'
            ? page.reload({ timeout: 5_000 })
            : page.goBack({ timeout: 5_000 })
          ).catch(() => null);
        const prompt = await pl.withDialog(leave, false);
        testInfo.annotations.push({
          type: 'prompt',
          description: prompt ? `${prompt.type}: "${prompt.message}"` : 'none',
        });
        expect(prompt, `a prompt on ${how}`).not.toBeNull();
        await expect(pl.modal, 'stayed: module open').toBeVisible();
        expect(await pl.getName(), 'inputs kept').toBe(info.name);
        await shot(page, testInfo, base, 'stayed', pl, `${how}: prompt dismissed, inputs kept`);
      });
    });
  }

  test(
    'General 6: Clicking Discard on the Discard Changes? prompt discards everything and returns to the Payment Link list',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Clicking Discard on the Discard Changes? prompt discards everything and returns to the Payment Link list',
        ac: 'General 6',
        testData: `${DATA}; data entered on any stepper`,
        preconditions: [],
        steps: [
          'Fill Stepper 1 and tick a processor on Stepper 2',
          'Click X and confirm the prompt',
          'Open Add Payment Link again',
        ],
        expected: [
          'The module closes to the Payment Link list',
          'Reopening shows Stepper 1 blank with nothing kept',
        ],
      });
      const { pl } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      await test.step('X and confirm', async () => {
        const prompt = await pl.withDialog(() => pl.closeButton.click(), true);
        expect(prompt?.message).toBe(DISCARD_PROMPT);
        await pl.assertModalClosed();
        await expect(pl.listTable, 'Payment Link list shown').toBeVisible();
      });
      await test.step('Reopen: nothing kept', async () => {
        await pl.clickAddPaymentLink();
        await pl.assertOnStep(1);
        await pl.assertStepOneBlank();
        expect(await pl.isStepReached(2), 'Stepper 2 not reached').toBe(false);
        await shot(page, testInfo, base, 'reopened', pl, 'Reopened: blank Stepper 1');
      });
    }
  );

  test(
    'General 6: Clicking Cancel on the Discard Changes? prompt keeps the user on the current stepper with inputs kept',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Clicking Cancel on the Discard Changes? prompt keeps the user on the current stepper with inputs kept',
        ac: 'General 6',
        testData: `${DATA}; data entered on Stepper 2 or 3`,
        preconditions: [],
        steps: [
          'Fill Stepper 1 and tick a processor on Stepper 2',
          'Click X and cancel the prompt',
        ],
        expected: [
          'The module stays on Stepper 2 with the processor still ticked and Stepper 1 inputs kept',
        ],
      });
      const { pl, info } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      await test.step('X and cancel', async () => {
        const prompt = await pl.withDialog(() => pl.closeButton.click(), false);
        expect(prompt?.message).toBe(DISCARD_PROMPT);
      });
      await test.step('Still on Stepper 2 with inputs kept', async () => {
        await pl.assertOnStep(2);
        expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_1]);
        await shot(page, testInfo, base, 'kept', pl, `Still on Stepper 2, ${PROCESSOR_1} ticked`);
        await pl.clickStepHeader(1);
        expect(await pl.getName()).toBe(info.name);
        expect(await pl.getSelectedBusiness()).toBe(BUSINESS);
        expect(await pl.getSelectedCredential()).toBe(CREDENTIAL_A);
      });
    }
  );

  test(
    'General 7: Closing the module with nothing entered does not show a prompt',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Closing the module with nothing entered does not show a prompt',
        ac: 'General 7',
        testData: `${DATA}; no data entered`,
        preconditions: [],
        steps: ['Open Add Payment Link and click X', 'Open it again and click Cancel'],
        expected: ['The module closes each time with no prompt'],
      });
      const pl = await openAddPaymentLink(page);
      for (const via of ['X', 'Cancel'] as const) {
        await test.step(`${via} with nothing entered`, async () => {
          if (via === 'Cancel') await pl.clickAddPaymentLink();
          const prompt = await pl.withDialog(
            () => (via === 'X' ? pl.closeButton : pl.cancelButton).click(),
            true,
            2_000
          );
          expect(prompt, `no prompt on ${via}`).toBeNull();
          await pl.assertModalClosed();
        });
      }
      await shot(page, testInfo, base, 'closed', pl, 'Closed without a prompt', pl.listTable);
    }
  );
});
