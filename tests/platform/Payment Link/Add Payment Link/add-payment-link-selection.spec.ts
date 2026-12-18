// tests/platform/Payment Link/Add Payment Link/add-payment-link-selection.spec.ts
//
// ==============================================================================
// ADD PAYMENT LINK — BASIC INFO, PROCESSOR AND BILLER STEPPERS (BLR-1032)
// ==============================================================================
//
// BLR-1032 "[Platform] Dynamic Web Biller Creation", Stepper 1 to 3 ACs. One
// test per row of the ticket's Test Cases table:
//
//   Stepper 1 - 1  Field validations same as the current Add Payment Link
//   Stepper 1 - 2  The Account Credential decides the Stepper 2 processors
//   Stepper 1 - 3  Changing the credential prompts; Confirm clears Steppers 2-3 (E)
//   Stepper 2 - 1  Only the credential's processors, each with a checkbox
//   Stepper 2 - 2  One by one; Select All Processors; unmarking one unmarks Select All (E)
//   Stepper 2 - 3  Next with no processor: "Select at least one processor to proceed." (N)
//   Stepper 2 - 4  Deselecting a processor removes its billers from Stepper 3 (E)
//   Stepper 2 - 5  Empty state for a credential with no processors (E)
//   Stepper 3 - 1  Billers of the selected processors only, grouped, with collapse
//   Stepper 3 - 2  One by one; processor-specific select all; Select All Billers;
//                  selecting while collapsed (E)
//   Stepper 3 - 3  Next with no biller: "Select at least one biller to proceed." (N)
//   Stepper 3 - 4  Empty state for processors with no billers (E)
//
// The processor and biller lists are compared with the lookup responses the
// page loads them from (/lookup/merchant-processors, /lookup/processor-billers).
//
// Run:
//   npx playwright test "tests/platform/Payment Link/Add Payment Link/add-payment-link-selection" --project=chromium-admin
//
// Read-only: no payment link is created.
//
// BLR-1032 is still in development (In Progress on 2026-12-11). Cases that
// fail on unbuilt parts are expected to fail until dev hands it over.
//
// Not built yet / open points (2026-12-11):
//   - "Select All Processors" has no label yet: #selectAllProcessors is a hidden
//     Bootstrap custom-control input with nothing to click, so users can't
//     see or use it. The Select All Processors cases fail on that.
//   - "Select All Billers" has no label yet either (#selectAllBillers).
//   - Wrong billers per processor, from the API (re-checked 2026-12-11, 3rd
//     run): GET /lookup/processor-billers returns one entry per processor,
//     but BAYAD and the 4 Recharge 360 entries each hold ECPAY's 417 billers
//     and none of their own (BAYAD's 22 are missing); the ECPAY entry holds 6
//     billers of other processors. The page shows what the API returns.
//     Stepper 3 - 1 fails on it (each biller's pid vs the group's processor).
//   - Fixed by dev (passes on the 3rd run): confirming an Account Credential
//     change now clears the Stepper 3 ticks (Stepper 1 - 3).
//   (Stepper 3 loaded from the second run on 2026-12-11, once
//   /lookup/processor-billers was deployed.)
//   - "Select at least one processor/biller to proceed." is shown from the
//     start as helper text and Next stays disabled; there is no message on
//     clicking Next.
//   - The credential-change prompt is a native confirm, "Changing this will
//     clear your selected processors and billers. Continue?" (design: a
//     "Warning" modal with other text). What Cancel does is not in the AC;
//     BLR-1033 says it restores the original credential (ask the PO).
//   - Empty states need a credential with no processors and processors with
//     no billers: set PL_NO_PROCESSOR_BUSINESS / PL_NO_PROCESSOR_CREDENTIAL /
//     PL_NO_BILLER_PROCESSOR (utils/paymentLinkStepperData.ts). Skipped until then.
//
// ==============================================================================
import { test, expect } from '@playwright/test';
import {
  attachCase,
  openAddPaymentLink,
  reachStepThree,
  reachStepTwo,
  registerAddPaymentLinkHooks,
  shot,
} from './addPaymentLinkHelpers';
import {
  BILLER_REQUIRED,
  CREDENTIAL_A,
  CREDENTIAL_B,
  CREDENTIAL_CHANGE_PROMPT,
  NO_BILLERS,
  NO_BILLER_PROCESSOR,
  NO_PROCESSORS,
  NO_PROCESSOR_BUSINESS,
  NO_PROCESSOR_CREDENTIAL,
  PROCESSOR_1,
  PROCESSOR_2,
  PROCESSOR_REQUIRED,
  basicInfo,
} from '../../../../utils/paymentLinkStepperData';

registerAddPaymentLinkHooks();

const DATA = 'Admin account with Payment Link access';
const sorted = (xs: string[]): string[] => [...xs].sort();

test.describe('BLR-1032 Add Payment Link — Basic Info, Processor, Biller', () => {
  // --- Stepper 1 -----------------------------------------------------------------

  test(
    'Stepper 1 - 1: Stepper 1 field validations are the same as the current Add Payment Link',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Stepper 1 field validations are the same as the current Add Payment Link',
        ac: 'Stepper 1 - 1',
        testData: DATA,
        preconditions: [
          'Current Add Payment Link: Business, Account Credential, Payment Link Name and Asset required; Agent optional; Host URL read-only',
        ],
        steps: [
          'Open Add Payment Link',
          'Fill every required field, leaving Agent empty',
          'Leave out each required field in turn',
        ],
        expected: [
          'Next enables with Agent empty',
          'Next is disabled whenever a required field is empty',
          'Host URL cannot be edited',
        ],
      });
      const pl = await openAddPaymentLink(page);
      const info = basicInfo();
      await test.step('All required filled, Agent empty: Next enabled', async () => {
        await pl.fillBasicInfo(info);
        await expect(pl.nextButton).toBeEnabled();
        await expect(page.locator('#addHostUrl'), 'Host URL read-only').toHaveAttribute(
          'readonly',
          ''
        );
      });
      for (const field of ['Payment Link Name', 'Asset'] as const) {
        await test.step(`${field} empty: Next disabled`, async () => {
          if (field === 'Asset') await pl.fillAsset('');
          else await pl.fillName('');
          await expect(pl.nextButton, `${field} empty`).toBeDisabled();
          await shot(page, testInfo, base, `${field}-empty`, pl, `${field} empty: Next disabled`);
          if (field === 'Asset') await pl.fillAsset(info.asset);
          else await pl.fillName(info.name);
          await expect(pl.nextButton).toBeEnabled();
        });
      }
    }
  );

  test(
    'Stepper 1 - 2: The selected Account Credential decides which processors appear on Stepper 2',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'The selected Account Credential decides which processors appear on Stepper 2',
        ac: 'Stepper 1 - 2',
        testData: `${DATA}; two Account Credentials linked to different processors (${CREDENTIAL_A}, ${CREDENTIAL_B})`,
        preconditions: [],
        steps: [
          `Fill Stepper 1 with ${CREDENTIAL_A} and go to Stepper 2`,
          `Go back, pick ${CREDENTIAL_B} and go to Stepper 2`,
        ],
        expected: [
          'Each time Stepper 2 lists exactly the processors linked to the chosen credential',
        ],
      });
      const { pl, processors: aProcessors } = await reachStepTwo(page, basicInfo(CREDENTIAL_A));
      const aShown = await pl.getProcessorNames();
      await shot(
        page,
        testInfo,
        base,
        'credential-a',
        pl,
        `${CREDENTIAL_A}: ${aShown.length} processors`
      );
      expect(sorted(aShown), `${CREDENTIAL_A} processors`).toEqual(sorted(aProcessors));
      let bProcessors: string[] = [];
      await test.step(`Switch to ${CREDENTIAL_B}`, async () => {
        await pl.clickBack();
        bProcessors = await pl.selectCredential(CREDENTIAL_B);
        await pl.clickNext();
        await pl.waitForProcessors();
      });
      const bShown = await pl.getProcessorNames();
      await shot(
        page,
        testInfo,
        base,
        'credential-b',
        pl,
        `${CREDENTIAL_B}: ${bShown.length} processors`
      );
      expect(sorted(bShown), `${CREDENTIAL_B} processors`).toEqual(sorted(bProcessors));
      expect(
        sorted(bShown),
        'the two credentials should list different processors (pick another pair if not)'
      ).not.toEqual(sorted(aShown));
    }
  );

  test(
    'Stepper 1 - 3: Changing the Account Credential after selecting processors or billers shows the Warning prompt, and Confirm clears the Stepper 2 and 3 selections',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Changing the Account Credential after selecting processors or billers shows the Warning prompt, and Confirm clears the Stepper 2 and 3 selections',
        ac: 'Stepper 1 - 3',
        testData: `${DATA}; processors and billers selected; a second Account Credential`,
        preconditions: [],
        steps: [
          'Complete Steppers 1 and 2 and tick a biller on Stepper 3',
          'Go back to Stepper 1 and pick another Account Credential',
          'Confirm the prompt',
          'Open Stepper 2, tick a processor and open Stepper 3',
        ],
        expected: [
          'A confirmation about clearing processors and billers appears',
          "After Confirm, no processor or biller is selected and Stepper 2 lists the new credential's processors",
        ],
      });
      const { pl } = await reachStepThree(page, [PROCESSOR_1]);
      await test.step('Tick a biller', async () => {
        const [first] = await pl.getBillerNames(PROCESSOR_1);
        await pl.toggleBiller(first, PROCESSOR_1);
      });
      await test.step(`Change to ${CREDENTIAL_B} and confirm`, async () => {
        await pl.clickStepHeader(1);
        const prompt = await pl.changeCredential(CREDENTIAL_B, true);
        testInfo.annotations.push({
          type: 'prompt',
          description: `${prompt?.type}: ${prompt?.message}`,
        });
        expect(prompt?.message, 'credential-change confirmation').toMatch(CREDENTIAL_CHANGE_PROMPT);
        expect(await pl.getSelectedCredential()).toBe(CREDENTIAL_B);
      });
      await test.step('Stepper 2 and 3 selections are cleared', async () => {
        expect(await pl.isStepClickable(3), 'Stepper 3 locked again').toBe(false);
        await pl.clickNext();
        await pl.waitForProcessors();
        expect(await pl.getCheckedProcessors(), 'processors cleared').toEqual([]);
        await shot(page, testInfo, base, 'processors-cleared', pl, 'After Confirm: no processor');
        // Open Stepper 3 with one of the new credential's processors: no
        // biller may still be ticked from before. (The hidden Stepper 3 list
        // keeps the old ticks until it is rebuilt, so it's checked here, as
        // the user sees it.)
        await expect
          .poll(async () => (await pl.getProcessorNames()).length, {
            message: `${CREDENTIAL_B}'s processors should load`,
            timeout: 120_000,
          })
          .toBeGreaterThan(0);
        const [first] = await pl.getProcessorNames();
        await pl.toggleProcessor(first);
        await pl.clickNextToBillers();
        await pl.waitForBillers();
        expect(await pl.getCheckedBillers(), 'billers cleared').toEqual([]);
        await shot(page, testInfo, base, 'billers-cleared', pl, 'Stepper 3: no biller ticked');
      });
    }
  );

  // --- Stepper 2 -----------------------------------------------------------------

  test(
    'Stepper 2 - 1: Stepper 2 lists only processors linked to the selected Account Credential, each with a checkbox',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Stepper 2 lists only processors linked to the selected Account Credential, each with a checkbox',
        ac: 'Stepper 2 - 1',
        testData: `${DATA}; Account Credential with linked processors (${CREDENTIAL_A})`,
        preconditions: [],
        steps: ['Fill Stepper 1 and go to Stepper 2'],
        expected: [
          "The list matches the credential's linked processors, nothing more",
          'Every processor has a checkbox',
        ],
      });
      const { pl, processors } = await reachStepTwo(page);
      const shown = await pl.getProcessorNames();
      await shot(page, testInfo, base, 'processors', pl, `${shown.length} processors listed`);
      expect(sorted(shown), 'processors listed').toEqual(sorted(processors));
      const boxes = page.locator('#addProcessorItems input[type="checkbox"]');
      expect(await boxes.count(), 'one checkbox per processor').toBe(shown.length);
    }
  );

  test(
    'Stepper 2 - 2: Processors can be selected one by one',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Processors can be selected one by one',
        ac: 'Stepper 2 - 2',
        testData: `${DATA}; Account Credential with 2 or more processors`,
        preconditions: [],
        steps: [`Tick ${PROCESSOR_1}`, `Tick ${PROCESSOR_2}`, `Untick ${PROCESSOR_1}`],
        expected: [
          'Only the ticked processors are selected each time',
          'Next enables once one is selected',
        ],
      });
      const { pl } = await reachStepTwo(page);
      await pl.toggleProcessor(PROCESSOR_1);
      expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_1]);
      await expect(pl.nextButton).toBeEnabled();
      await pl.toggleProcessor(PROCESSOR_2);
      expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_1, PROCESSOR_2]);
      await shot(
        page,
        testInfo,
        base,
        'two-selected',
        pl,
        `${PROCESSOR_1} and ${PROCESSOR_2} ticked`
      );
      await pl.toggleProcessor(PROCESSOR_1);
      expect(await pl.getCheckedProcessors()).toEqual([PROCESSOR_2]);
    }
  );

  test(
    'Stepper 2 - 2: Select All Processors selects every listed processor',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Select All Processors selects every listed processor',
        ac: 'Stepper 2 - 2',
        testData: `${DATA}; Account Credential with 2 or more processors`,
        preconditions: [],
        steps: ['Go to Stepper 2', 'Click Select All Processors'],
        expected: ['Every listed processor is ticked'],
      });
      const { pl } = await reachStepTwo(page);
      await shot(
        page,
        testInfo,
        base,
        'select-all',
        pl,
        'Select All Processors control',
        page.locator('#selectAllProcessors').locator('..')
      );
      await expect(
        pl.selectAllProcessorsLabel(),
        'a visible "Select All Processors" control'
      ).toBeVisible();
      await pl.selectAllProcessorsLabel().click();
      expect(sorted(await pl.getCheckedProcessors()), 'all ticked').toEqual(
        sorted(await pl.getProcessorNames())
      );
      await shot(page, testInfo, base, 'all-ticked', pl, 'All processors ticked');
    }
  );

  test(
    'Stepper 2 - 2: Unmarking a processor unmarks Select All Processors',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Unmarking a processor unmarks Select All Processors',
        ac: 'Stepper 2 - 2',
        testData: `${DATA}; all processors selected with Select All Processors`,
        preconditions: [],
        steps: ['Click Select All Processors', `Untick ${PROCESSOR_1}`],
        expected: ['Select All Processors is unticked', 'The other processors stay ticked'],
      });
      const { pl } = await reachStepTwo(page);
      await expect(
        pl.selectAllProcessorsLabel(),
        'a visible "Select All Processors" control'
      ).toBeVisible();
      await pl.selectAllProcessorsLabel().click();
      expect(await pl.isSelectAllProcessorsChecked()).toBe(true);
      await pl.toggleProcessor(PROCESSOR_1);
      expect(await pl.isSelectAllProcessorsChecked(), 'Select All unticked').toBe(false);
      const all = await pl.getProcessorNames();
      expect((await pl.getCheckedProcessors()).length, 'others still ticked').toBe(all.length - 1);
      await shot(
        page,
        testInfo,
        base,
        'unmarked',
        pl,
        `${PROCESSOR_1} unticked: Select All unticked`
      );
    }
  );

  test(
    'Stepper 2 - 3: Next with no processor selected shows Select at least one processor to proceed.',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Next with no processor selected shows Select at least one processor to proceed.',
        ac: 'Stepper 2 - 3',
        testData: `${DATA}; Account Credential with processors; none selected`,
        preconditions: [],
        steps: [
          'Go to Stepper 2 with no processor ticked',
          'Try Next',
          'Tick and untick a processor',
        ],
        expected: [
          `"${PROCESSOR_REQUIRED}" is shown`,
          'Next does not move on while nothing is ticked',
        ],
      });
      const { pl } = await reachStepTwo(page);
      await expect(
        pl.processorList.getByText(PROCESSOR_REQUIRED),
        'required message'
      ).toBeVisible();
      await expect(pl.nextButton, 'Next with no processor').toBeDisabled();
      await pl.toggleProcessor(PROCESSOR_1);
      await pl.toggleProcessor(PROCESSOR_1);
      await expect(pl.nextButton, 'Next after unticking the only processor').toBeDisabled();
      await pl.assertOnStep(2);
      await shot(page, testInfo, base, 'none-selected', pl, PROCESSOR_REQUIRED);
    }
  );

  test(
    'Stepper 2 - 4: Deselecting a processor removes its billers, including selected ones, from Stepper 3',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Deselecting a processor removes its billers, including selected ones, from Stepper 3',
        ac: 'Stepper 2 - 4',
        testData: `${DATA}; 2 processors and billers under both selected`,
        preconditions: [],
        steps: [
          `Select ${PROCESSOR_1} and ${PROCESSOR_2}, tick a biller under each`,
          `Back to Stepper 2, untick ${PROCESSOR_2}`,
          'Go to Stepper 3',
        ],
        expected: [
          `${PROCESSOR_2} and its billers are gone, its ticked biller too`,
          `${PROCESSOR_1}'s ticked biller is kept`,
        ],
      });
      const { pl } = await reachStepThree(page);
      const [b1] = await pl.getBillerNames(PROCESSOR_1);
      const [b2] = await pl.getBillerNames(PROCESSOR_2);
      await pl.toggleBiller(b1, PROCESSOR_1);
      await pl.toggleBiller(b2, PROCESSOR_2);
      await test.step(`Untick ${PROCESSOR_2}`, async () => {
        await pl.clickBack();
        await pl.toggleProcessor(PROCESSOR_2);
        await pl.clickNextToBillers();
        await pl.waitForBillers();
      });
      await test.step('Its billers are removed', async () => {
        expect(await pl.getBillerGroupNames(), 'groups').not.toContain(PROCESSOR_2);
        expect(await pl.getCheckedBillers(), 'ticked billers').toEqual([b1]);
        await shot(page, testInfo, base, 'removed', pl, `${PROCESSOR_2} billers removed`);
      });
    }
  );

  test(
    'Stepper 2 - 5: An Account Credential with no processors shows the empty state with Select All and Next disabled and Back available',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        !NO_PROCESSOR_CREDENTIAL || !NO_PROCESSOR_BUSINESS,
        'Needs a credential with no processors: set PL_NO_PROCESSOR_BUSINESS and PL_NO_PROCESSOR_CREDENTIAL'
      );
      const base = await attachCase(page, testInfo, {
        title:
          'An Account Credential with no processors shows No processors are available for the selected account credential. with Select All and Next disabled and Back available',
        ac: 'Stepper 2 - 5',
        testData: `${DATA}; Account Credential with no linked processors (${NO_PROCESSOR_CREDENTIAL})`,
        preconditions: [],
        steps: ['Fill Stepper 1 with the credential and go to Stepper 2'],
        expected: [
          `"${NO_PROCESSORS}" is shown`,
          'Select All and Next are disabled',
          'Back is available',
        ],
      });
      const { pl } = await reachStepTwo(page, {
        ...basicInfo(NO_PROCESSOR_CREDENTIAL),
        business: NO_PROCESSOR_BUSINESS,
      });
      await expect(pl.processorEmpty).toHaveText(NO_PROCESSORS);
      expect(await pl.isSelectAllProcessorsDisabled(), 'Select All disabled').toBe(true);
      await expect(pl.nextButton).toBeDisabled();
      await expect(pl.backButton).toBeEnabled();
      await shot(page, testInfo, base, 'empty', pl, NO_PROCESSORS);
    }
  );

  // --- Stepper 3 -----------------------------------------------------------------

  test(
    'Stepper 3 - 1: Stepper 3 lists only billers under the selected processors, grouped by processor, each with a checkbox and a collapse function',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title:
          'Stepper 3 lists only billers under the selected processors, grouped by processor, each with a checkbox, and a collapse function',
        ac: 'Stepper 3 - 1',
        testData: `${DATA}; 2 processors with billers, one of them not selected`,
        preconditions: [],
        steps: [
          `Select ${PROCESSOR_1} only (leave ${PROCESSOR_2}) and go to Stepper 3`,
          'Collapse and expand the group',
        ],
        expected: [
          `Only ${PROCESSOR_1}'s group and billers show, matching its billers`,
          'Each biller has a checkbox',
          'The group collapses and expands',
        ],
      });
      const { pl, billers } = await reachStepThree(page, [PROCESSOR_1]);
      const processorId = await pl.getProcessorId(PROCESSOR_1);
      await test.step(`Only ${PROCESSOR_1}'s group is shown`, async () => {
        expect(await pl.getBillerGroupNames(), 'groups').toEqual([PROCESSOR_1]);
        const shown = await pl.getBillerNames(PROCESSOR_1);
        if (billers.length)
          expect(sorted(shown), 'billers match the lookup').toEqual(sorted(billers));
        expect(await pl.billerCheckboxes(PROCESSOR_1).count(), 'one checkbox per biller').toBe(
          shown.length
        );
        await shot(page, testInfo, base, 'grouped', pl, `${PROCESSOR_1}: ${shown.length} billers`);
      });
      await test.step(`Every biller in the group belongs to ${PROCESSOR_1}`, async () => {
        // Each biller's value is a token whose payload names its processor (pid).
        const all = await pl.getBillerProcessorIds(PROCESSOR_1);
        const others = all.filter((b) => b.pid !== processorId);
        console.log(
          `[Stepper 3 - 1] ${PROCESSOR_1} (${processorId}): ${all.length} billers, ${others.length} from other processors`
        );
        expect
          .soft(
            others.length,
            `billers in the ${PROCESSOR_1} group from another processor, e.g. ${others
              .slice(0, 5)
              .map((b) => b.name)
              .join(', ')}`
          )
          .toBe(0);
      });
      await test.step('The group collapses and expands', async () => {
        await pl.groupCollapse(PROCESSOR_1).click();
        expect(await pl.isGroupCollapsed(PROCESSOR_1), 'collapsed').toBe(true);
        await shot(page, testInfo, base, 'collapsed', pl, `${PROCESSOR_1} collapsed`);
        await pl.groupCollapse(PROCESSOR_1).click();
        expect(await pl.isGroupCollapsed(PROCESSOR_1), 'expanded').toBe(false);
      });
    }
  );

  test(
    'Stepper 3 - 2: Billers can be selected one by one',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Billers can be selected one by one',
        ac: 'Stepper 3 - 2',
        testData: `${DATA}; processor with 2 or more billers`,
        preconditions: [],
        steps: ['Go to Stepper 3', 'Tick two billers, then untick the first'],
        expected: ['Only the ticked billers are selected each time'],
      });
      const { pl } = await reachStepThree(page, [PROCESSOR_1]);
      const [b1, b2] = await pl.getBillerNames(PROCESSOR_1);
      expect(b2, `${PROCESSOR_1} needs 2 billers`).toBeTruthy();
      await pl.toggleBiller(b1, PROCESSOR_1);
      await pl.toggleBiller(b2, PROCESSOR_1);
      expect(sorted(await pl.getCheckedBillers())).toEqual(sorted([b1, b2]));
      await shot(page, testInfo, base, 'two', pl, `${b1} and ${b2} ticked`);
      await pl.toggleBiller(b1, PROCESSOR_1);
      expect(await pl.getCheckedBillers()).toEqual([b2]);
    }
  );

  test(
    'Stepper 3 - 2: The processor-specific select all selects every biller under that processor only',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'The processor-specific select all selects every biller under that processor only',
        ac: 'Stepper 3 - 2',
        testData: `${DATA}; 2 selected processors with billers`,
        preconditions: [],
        steps: [
          `Go to Stepper 3 with ${PROCESSOR_1} and ${PROCESSOR_2}`,
          `Click ${PROCESSOR_1}'s select all`,
        ],
        expected: [`Every ${PROCESSOR_1} biller is ticked`, `No ${PROCESSOR_2} biller is ticked`],
      });
      const { pl } = await reachStepThree(page);
      await pl.groupSelectAll(PROCESSOR_1).click();
      expect(sorted(await pl.getCheckedBillers(PROCESSOR_1))).toEqual(
        sorted(await pl.getBillerNames(PROCESSOR_1))
      );
      expect(await pl.getCheckedBillers(PROCESSOR_2)).toEqual([]);
      await shot(page, testInfo, base, 'group-all', pl, `${PROCESSOR_1} select all`);
    }
  );

  test(
    'Stepper 3 - 2: Select All Billers selects every biller under every selected processor',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Select All Billers selects every biller under every selected processor',
        ac: 'Stepper 3 - 2',
        testData: `${DATA}; 2 selected processors with billers`,
        preconditions: [
          'AC says it selects "all Billers and all Processors": confirm with the PO what all processors means here',
        ],
        steps: [
          `Go to Stepper 3 with ${PROCESSOR_1} and ${PROCESSOR_2}`,
          'Click Select All Billers',
        ],
        expected: ['Every biller in both groups is ticked'],
      });
      const { pl } = await reachStepThree(page);
      await expect(
        pl.selectAllBillersLabel(),
        'a visible "Select All Billers" control'
      ).toBeVisible();
      await pl.selectAllBillersLabel().click();
      expect(sorted(await pl.getCheckedBillers())).toEqual(sorted(await pl.getBillerNames()));
      await shot(page, testInfo, base, 'all', pl, 'Select All Billers');
    }
  );

  test(
    'Stepper 3 - 2: Billers can be selected while their processor group is collapsed',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Billers can be selected while their processor group is collapsed',
        ac: 'Stepper 3 - 2',
        testData: `${DATA}; processor with billers, group collapsed`,
        preconditions: [],
        steps: [
          `Collapse ${PROCESSOR_1}'s group`,
          'Click its select all',
          'Untick it, then click Select All Billers while still collapsed',
        ],
        expected: ["The collapsed group's billers are all ticked each time"],
      });
      const { pl } = await reachStepThree(page, [PROCESSOR_1]);
      await pl.groupCollapse(PROCESSOR_1).click();
      expect(await pl.isGroupCollapsed(PROCESSOR_1)).toBe(true);
      await pl.groupSelectAll(PROCESSOR_1).click();
      const names = await pl.getBillerNames(PROCESSOR_1);
      expect(
        sorted(await pl.getCheckedBillers(PROCESSOR_1)),
        'group select all while collapsed'
      ).toEqual(sorted(names));
      await shot(page, testInfo, base, 'collapsed-group-all', pl, 'Collapsed: group select all');
      await pl.groupSelectAll(PROCESSOR_1).click(); // untick
      await pl.selectAllBillersLabel().click();
      expect(
        sorted(await pl.getCheckedBillers(PROCESSOR_1)),
        'Select All Billers while collapsed'
      ).toEqual(sorted(names));
    }
  );

  test(
    'Stepper 3 - 3: Next with no biller selected shows Select at least one biller to proceed.',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const base = await attachCase(page, testInfo, {
        title: 'Next with no biller selected shows Select at least one biller to proceed.',
        ac: 'Stepper 3 - 3',
        testData: `${DATA}; selected processors with billers; none selected`,
        preconditions: [],
        steps: ['Go to Stepper 3 with no biller ticked', 'Try Next'],
        expected: [`"${BILLER_REQUIRED}" is shown`, 'Next does not move on'],
      });
      const { pl } = await reachStepThree(page, [PROCESSOR_1]);
      await expect(pl.billerList.getByText(BILLER_REQUIRED)).toBeVisible();
      await expect(pl.nextButton).toBeDisabled();
      await pl.assertOnStep(3);
      await shot(page, testInfo, base, 'none', pl, BILLER_REQUIRED);
    }
  );

  test(
    'Stepper 3 - 4: Processors with no billers show the empty state with Select All and Next disabled and Back available',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        !NO_BILLER_PROCESSOR,
        `Needs a processor of ${CREDENTIAL_A} with no billers: set PL_NO_BILLER_PROCESSOR`
      );
      const base = await attachCase(page, testInfo, {
        title:
          'Processors with no billers show No billers are available for the selected processors. with Select All and Next disabled and Back available',
        ac: 'Stepper 3 - 4',
        testData: `${DATA}; selected processors with no billers (${NO_BILLER_PROCESSOR})`,
        preconditions: [],
        steps: [`Select ${NO_BILLER_PROCESSOR} only and go to Stepper 3`],
        expected: [
          `"${NO_BILLERS}" is shown`,
          'Select All and Next are disabled',
          'Back is available',
        ],
      });
      const { pl } = await reachStepThree(page, [NO_BILLER_PROCESSOR]);
      await expect(pl.billerEmpty).toHaveText(NO_BILLERS);
      await expect(page.locator('#selectAllBillers')).toBeDisabled();
      await expect(pl.nextButton).toBeDisabled();
      await expect(pl.backButton).toBeEnabled();
      await shot(page, testInfo, base, 'empty', pl, NO_BILLERS);
    }
  );
});
