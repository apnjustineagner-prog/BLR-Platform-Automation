// tests/platform/Settlement/collection-file-blr-1051.spec.ts
//
// ==============================================================================
// SETTLEMENT — COLLECTION FILE — PER-PROCESSOR SFTP ROUTING (BLR-1051)
// ==============================================================================
//
// BLR-1051 "[Platform] (Settlement): Route collection file SFTP upload and
// delete to a per-processor URL". What the website can show:
//
//   AC 1  SSS upload       — platform side only: the dev's SSS file is
//                            UPLOADED and its UPLOAD history lists the
//                            collection file and the remit report.
//   AC 2  PAG-IBIG upload  — platform side only: both dev PAG-IBIG files are
//                            UPLOADED with an UPLOAD history entry ("both
//                            files" read as Individual + Employer).
//   AC 6  No regression    — filters (processor, status, date range, combined,
//                            Clear Search) list exactly what the API returns,
//                            and the create / approve / reject history of the
//                            dev's POT files is intact.
//
// Not here (need server logs, config or forced failures — dev evidence):
//   AC 1/2 server side (URL, token, no `processor` param), AC 3 config
//   change, AC 4 rollback delete, AC 5 missing URL/token.
//
// Read-only by default. The one exception is the opt-in live upload test
// (POT_UPLOAD=1): it creates and approves an SSS collection file for
// LIVE_UPLOAD.collectionDate, which uploads the collection file and remit
// report to the real SSS file collection server on test:
//   POT_UPLOAD=1 npx playwright test "collection-file-blr-1051" -g "live upload" --project=chromium-admin
//
// Run:
//   npx playwright test "tests/platform/Settlement/collection-file-blr-1051" --project=chromium-admin
//
// Findings (first run 2026-12-14):
//   - AC 2 "both files": PAG-IBIG files have no remit report, now or before,
//     so it's read as the Individual + Employer pair (both UPLOADED). Ask the
//     PO to confirm the wording.
//   - Clear Search empties the filter fields but does not reload the list
//     (31 SSS + UPLOADED files stay listed instead of all 76). Soft check:
//     confirm with dev whether that is how it behaved before.
//   - The REJECT history note is only "Collection file rejected"; the
//     remarks entered are not shown.
//
// ==============================================================================
import fs from 'fs';
import { test, expect } from '@playwright/test';
import adminCredentials from '../../../utils/decrypt';
import {
  CollectionFilePage,
  type CollectionFile,
  type CollectionLog,
} from '../../../pages/PLATFORM(SUPERADMIN)/collectionFilePage';
import {
  FILTER_PROCESSORS,
  FILTER_RANGE,
  FILTER_STATUSES,
  LIVE_UPLOAD,
  LIVE_UPLOAD_PAGIBIG,
  LIVE_REJECT,
  REJECTED_FILE,
  UPLOADED_FILES,
} from '../../../utils/collectionFileData';
import { accountKeyFromProjectName } from '../../../utils/accounts';
import { potShot } from '../../../utils/potEvidence';
import { attachTestCaseCard } from '../Transaction/transactionHelpers';
import {
  clearCaption,
  clearMarks,
  markElement,
  showCaption,
  showPanel,
} from '../../../utils/videoCaption';

const TICKET = 'BLR-1051';
const ACCOUNT = 'Super Admin (chromium-admin)';

test.describe.configure({ retries: 0 });
// Full-size video so the on-screen captions are readable in the POT.
test.use({ video: { mode: 'on', size: { width: 1920, height: 1080 } } });

test.beforeEach(async ({}, testInfo) => {
  test.skip(accountKeyFromProjectName(testInfo.project.name) !== 'admin', 'admin only');
  testInfo.setTimeout(300_000);
});

const base = (title: string): string =>
  `${TICKET}-${title
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)}`;

// Log fields vary by name; read the common ones.
const field = (log: CollectionLog, ...names: string[]): string => {
  for (const n of names) if (log[n] != null) return String(log[n]);
  return '';
};
const actionOf = (l: CollectionLog): string =>
  field(l, 'action', 'actionType', 'type').toUpperCase();
const notesOf = (l: CollectionLog): string =>
  field(l, 'notes', 'note', 'remarks', 'message', 'description');
const statusName = (s: string): string => s.replace(/ /g, '_');

async function findFile(
  cf: CollectionFilePage,
  query: URLSearchParams,
  name: string,
  status?: string
): Promise<CollectionFile> {
  const all = await cf.searchAll(query);
  const f = all.find((x) => x.collectionFileName === name && (!status || x.status === status));
  expect(f, `${name}${status ? ` (${status})` : ''} should be listed`).toBeDefined();
  return f!;
}

test.describe('BLR-1051 Collection File — per-processor upload (platform side) and no regression', () => {
  for (const file of UPLOADED_FILES) {
    const ac = file.processor === 'SSS' ? 'AC1' : 'AC2';
    const title = `${file.label} is UPLOADED and its history shows create, approve and upload`;
    test(`${ac}: ${title}`, { tag: ['@regression'] }, async ({ page }, testInfo) => {
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac,
          ticket: TICKET,
          account: ACCOUNT,
          testData: `${file.collectionFileName} (${file.collectionDate}), uploaded by dev for the POT on 2026-12-14`,
          preconditions: [
            'Server-side routing (URL, token, no processor param) is dev evidence, not checked here',
          ],
          steps: [
            `Filter Processor ${file.processor}, Status UPLOADED`,
            `Open the action history of ${file.collectionFileName}`,
          ],
          expected: [
            'The file is listed as UPLOADED',
            'History: CREATE (FOR_APPROVAL), APPROVE (to APPROVED), UPLOAD (APPROVED to UPLOADED)',
            `The UPLOAD entry lists ${file.expectedUploadFiles.join(' and ')}`,
          ],
        },
        base(title)
      );
      const head = `${TICKET} ${ac} · ${file.label} upload (platform side)`;
      const cf = new CollectionFilePage(page);
      await cf.goTo();
      await showCaption(page, head, '1. Settlement > Collection File, logged in as Super Admin');
      await cf.selectProcessor(file.processor);
      await cf.selectStatus('UPLOADED');
      await markElement(page, cf.filters, `Processor: ${file.processor} · Status: UPLOADED`);
      await clearMarks(page);
      await showCaption(
        page,
        head,
        `2. Filter Processor ${file.processor}, Status UPLOADED, then Apply Filter`,
        500
      );
      const res = await cf.clickApplyFilter();
      const row = await findFile(cf, res.query, file.collectionFileName, 'UPLOADED');
      const rowLocator = cf.table.locator('tbody tr', { hasText: file.collectionFileName }).first();
      await showCaption(
        page,
        head,
        `3. ${file.collectionFileName} (${file.collectionDate}) is listed as UPLOADED`,
        300
      );
      await markElement(page, rowLocator, `${file.collectionFileName}: UPLOADED`);
      await potShot(page, testInfo, base(title), 'listed', {
        mark: rowLocator,
        note: `${file.collectionFileName}: UPLOADED`,
      });
      await clearMarks(page);
      const logs = await cf.getLogs(row.uuid);
      console.log(
        `[${ac}] history: ${logs.map((l) => `${actionOf(l)} "${notesOf(l)}"`).join(' | ')}`
      );
      const actions = logs.map(actionOf);
      for (const a of ['CREATE', 'APPROVE', 'UPLOAD'])
        expect(actions, `history has ${a}`).toContain(a);
      expect(actions.indexOf('CREATE'), 'CREATE before APPROVE').toBeLessThan(
        actions.indexOf('APPROVE')
      );
      expect(actions.indexOf('APPROVE'), 'APPROVE before UPLOAD').toBeLessThan(
        actions.lastIndexOf('UPLOAD')
      );
      const upload = logs[actions.lastIndexOf('UPLOAD')];
      expect(notesOf(upload), 'UPLOAD note').toMatch(/uploaded to SFTP successfully/i);
      for (const f of file.expectedUploadFiles)
        expect(notesOf(upload), `UPLOAD lists ${f}`).toContain(f);
      await showCaption(page, head, '4. Action history: CREATE → APPROVE → UPLOAD', 300);
      await showPanel(
        page,
        `Action history: ${file.label} (${file.collectionFileName})`,
        `Source: GET test-web-api.billeroo.com/collection/select/${row.uuid}/logs`,
        ['Date (UTC)', 'Action', 'Previous status', 'New status', 'Notes'],
        logs.map((l) => [
          field(l, 'createdDate').replace('T', ' ').slice(0, 19),
          actionOf(l),
          field(l, 'previousStatus'),
          field(l, 'newStatus'),
          notesOf(l),
        ]),
        actions.lastIndexOf('UPLOAD')
      );
      await potShot(page, testInfo, base(title), 'history', { note: `UPLOAD: ${notesOf(upload)}` });
      await showCaption(
        page,
        head,
        `✔ PASS: uploaded to SFTP (${file.expectedUploadFiles.join(' + ')}). URL / token routing: see dev's server log.`,
        4000
      );
      await clearCaption(page);
      if (file.processor !== 'SSS') {
        // AC 2 "sends both files": PAG-IBIG files have never had a remit
        // report (older PAG-IBIG rows show none either), so this is read as
        // the Individual + Employer pair, both checked by this loop. The
        // routing itself (PAG-IBIG URL and token) needs the server log.
        testInfo.annotations.push({
          type: 'AC2 note',
          description: `Remit report: ${row.remitReportName ?? 'none (as for all PAG-IBIG files)'}. URL/token routing is dev evidence (server log).`,
        });
      }
    });
  }

  for (const processor of FILTER_PROCESSORS) {
    const title = `Filtering by Processor ${processor} lists only that processor's files`;
    test(`AC6: ${title}`, { tag: ['@regression'] }, async ({ page }, testInfo) => {
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          preconditions: [],
          steps: [`Select Processor ${processor}`, 'Click Apply Filter'],
          expected: [`Every file is ${processor}`, 'The table count equals the matching files'],
        },
        base(title)
      );
      const cf = new CollectionFilePage(page);
      await cf.goTo();
      await cf.selectProcessor(processor);
      const res = await cf.clickApplyFilter();
      const all = await cf.searchAll(res.query);
      console.log(`[AC6] ${processor}: ${all.length} files`);
      expect(all.length, `${processor} files exist`).toBeGreaterThan(0);
      expect(
        all.filter((f) => f.processor.name !== processor).map((f) => f.collectionFileName),
        'other processors'
      ).toEqual([]);
      expect(await cf.getShownTotal(), 'table count').toBe(res.total);
      for (const r of await cf.getTableRows())
        expect(r['Processor'], 'row processor').toBe(processor);
      await potShot(page, testInfo, base(title), 'filtered', {
        mark: cf.table,
        note: `Processor ${processor}: ${res.total} files`,
      });
    });
  }

  for (const status of FILTER_STATUSES) {
    const title = `Filtering by Status ${status} lists only files with that status`;
    test(`AC6: ${title}`, { tag: ['@regression'] }, async ({ page }, testInfo) => {
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          preconditions: [],
          steps: [`Select Status ${status}`, 'Click Apply Filter'],
          expected: [
            `Every file has status ${status}`,
            'The table count equals the matching files',
          ],
        },
        base(title)
      );
      const cf = new CollectionFilePage(page);
      await cf.goTo();
      await cf.selectStatus(status);
      const res = await cf.clickApplyFilter();
      const all = await cf.searchAll(res.query);
      console.log(`[AC6] ${status}: ${all.length} files`);
      test.skip(!all.length, `No files with status ${status} on test`);
      expect(
        all
          .filter((f) => f.status !== statusName(status))
          .map((f) => `${f.collectionFileName}: ${f.status}`),
        'other statuses'
      ).toEqual([]);
      expect(await cf.getShownTotal(), 'table count').toBe(res.total);
      await potShot(page, testInfo, base(title), 'filtered', {
        mark: cf.table,
        note: `Status ${status}: ${res.total} files`,
      });
    });
  }

  test(
    'AC6: Filtering by Date Range lists only files collected in that range',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const title = `Filtering by Date Range ${FILTER_RANGE.from} to ${FILTER_RANGE.to} lists only files collected in that range`;
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          preconditions: [],
          steps: [
            `Set Date Range ${FILTER_RANGE.from} to ${FILTER_RANGE.to}`,
            'Click Apply Filter',
          ],
          expected: [
            'Every Collection Date is inside the range',
            'The table count equals the matching files',
          ],
        },
        base(title)
      );
      const cf = new CollectionFilePage(page);
      await cf.goTo();
      await cf.setDateRange(FILTER_RANGE.from, FILTER_RANGE.to);
      const res = await cf.clickApplyFilter();
      const all = await cf.searchAll(res.query);
      console.log(`[AC6] ${FILTER_RANGE.from}..${FILTER_RANGE.to}: ${all.length} files`);
      expect(all.length, 'files in the range').toBeGreaterThan(0);
      const outside = all.filter(
        (f) => f.collectionDate < FILTER_RANGE.from || f.collectionDate > FILTER_RANGE.to
      );
      expect(
        outside.map((f) => `${f.collectionFileName}: ${f.collectionDate}`),
        'files outside the range'
      ).toEqual([]);
      expect(await cf.getShownTotal(), 'table count').toBe(res.total);
      await potShot(page, testInfo, base(title), 'filtered', {
        mark: cf.table,
        note: `${res.total} files in range`,
      });
    }
  );

  test(
    'AC6: Processor and Status filters work together and Clear Search resets them',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const title = 'Processor and Status filters work together and Clear Search resets them';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          preconditions: [],
          steps: [
            'Select Processor SSS and Status UPLOADED, click Apply Filter',
            'Click Clear Search',
          ],
          expected: [
            'Only SSS UPLOADED files are listed',
            'Clear Search empties the filters and lists every file again',
          ],
        },
        base(title)
      );
      const cf = new CollectionFilePage(page);
      const unfiltered = await cf.goTo();
      await cf.selectProcessor('SSS');
      await cf.selectStatus('UPLOADED');
      const res = await cf.clickApplyFilter();
      const all = await cf.searchAll(res.query);
      expect(
        all
          .filter((f) => f.processor.name !== 'SSS' || f.status !== 'UPLOADED')
          .map((f) => f.collectionFileName),
        'not SSS + UPLOADED'
      ).toEqual([]);
      expect(await cf.getShownTotal(), 'table count').toBe(res.total);
      await potShot(page, testInfo, base(title), 'combined', {
        mark: cf.table,
        note: `SSS + UPLOADED: ${res.total}`,
      });
      await test.step('Clear Search empties the filters and lists every file again', async () => {
        const cleared = await cf.clickClearSearch();
        const filters = await cf.getFilterValues();
        const shown = await cf.getShownTotal();
        console.log(
          `[AC6] unfiltered ${unfiltered.total}, SSS+UPLOADED ${res.total}, after Clear Search: reloaded=${!!cleared}, shown ${shown}, filters ${JSON.stringify(filters)}`
        );
        await potShot(page, testInfo, base(title), 'cleared', {
          mark: cf.table,
          note: `After Clear Search: ${shown} entries`,
        });
        expect(filters.processor, 'Processor cleared').toMatch(/^Select/);
        expect(filters.status, 'Status cleared').toMatch(/^Select/);
        expect(filters.dateRange, 'Date Range cleared').toBe('');
        // Seen 2026-12-14: the list is not reloaded. Confirm with dev whether
        // that is how it behaved before (AC 6 is "behaves as before").
        expect.soft(shown, 'Clear Search lists every file again').toBe(unfiltered.total);
      });
    }
  );

  test(
    'AC6: A rejected collection file stays REJECTED with a CREATE then REJECT history',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      const title = 'A rejected collection file stays REJECTED with a CREATE then REJECT history';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          testData: `${REJECTED_FILE.collectionFileName} (${REJECTED_FILE.collectionDate}), rejected by dev for the POT`,
          preconditions: [],
          steps: [
            'Filter Processor SSS, Status REJECTED',
            `Open the history of ${REJECTED_FILE.collectionFileName}`,
          ],
          expected: [
            'The file is REJECTED',
            'History: CREATE, then REJECT (FOR_APPROVAL to REJECTED), with no UPLOAD',
          ],
        },
        base(title)
      );
      const cf = new CollectionFilePage(page);
      await cf.goTo();
      await cf.selectProcessor(REJECTED_FILE.processor);
      await cf.selectStatus('REJECTED');
      const res = await cf.clickApplyFilter();
      const copies = (await cf.searchAll(res.query)).filter(
        (f) => f.collectionFileName === REJECTED_FILE.collectionFileName
      );
      expect(copies.length, `${REJECTED_FILE.collectionFileName} rejected`).toBeGreaterThan(0);
      let checked = 0;
      for (const f of copies) {
        expect(f.status, 'status').toBe('REJECTED');
        const logs = await cf.getLogs(f.uuid);
        const actions = logs.map(actionOf);
        console.log(
          `[AC6 reject] ${f.uuid}: ${logs.map((l) => `${actionOf(l)} "${notesOf(l)}"`).join(' | ')}`
        );
        if (!actions.includes('REJECT')) continue;
        expect(actions.indexOf('CREATE'), 'CREATE before REJECT').toBeLessThan(
          actions.indexOf('REJECT')
        );
        const reject = logs[actions.indexOf('REJECT')];
        expect(field(reject, 'previousStatus'), 'REJECT from').toBe('FOR_APPROVAL');
        expect(field(reject, 'newStatus'), 'REJECT to').toBe('REJECTED');
        expect(actions, 'no UPLOAD after a reject').not.toContain('UPLOAD');
        checked++;
      }
      expect(checked, 'copies with a REJECT history').toBeGreaterThan(0);
      await potShot(page, testInfo, base(title), 'rejected', {
        mark: cf.table.locator('tbody tr', { hasText: REJECTED_FILE.collectionFileName }).first(),
        note: `${REJECTED_FILE.collectionFileName}: REJECTED`,
      });
    }
  );

  test(
    'AC1 (live upload): Approving a new SSS collection file uploads the collection file and remit report',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        process.env.POT_UPLOAD !== '1',
        'Live upload: set POT_UPLOAD=1 (sends files to the SSS server on test)'
      );
      const L = LIVE_UPLOAD;
      const title =
        'Approving a new SSS collection file uploads the collection file and remit report';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC1',
          ticket: TICKET,
          account: ACCOUNT,
          testData: `SSS, Date of Collection ${L.collectionDate}; Proof of Deposit ${L.proofOfDepositName}`,
          preconditions: [
            'Server-side routing (SSS URL, SSS token, no processor param) is dev evidence (SSS server log)',
          ],
          steps: [
            `Add Collection File: Date ${L.collectionDate}, Processor SSS`,
            'Approve it with a Proof of Deposit',
            'Check the status and the action history',
          ],
          expected: [
            'The new file is created FOR APPROVAL',
            'After Approve it becomes UPLOADED',
            `History: CREATE → APPROVE → UPLOAD, listing ${L.collectionFileName} and ${L.remitReportName}`,
          ],
        },
        base(title)
      );
      const head = `${TICKET} AC1 · SSS live upload (${L.collectionDate})`;
      const proof = testInfo.outputPath(L.proofOfDepositName);
      fs.writeFileSync(
        proof,
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
      );

      const cf = new CollectionFilePage(page);
      const start = await cf.goTo();
      const before = new Set((await cf.searchAll(start.query)).map((f) => f.uuid));
      await showCaption(page, head, '1. Settlement > Collection File, logged in as Super Admin');

      // A FOR APPROVAL file for the date left by an interrupted run is reused,
      // so a re-run never creates a second file for the same date.
      const pending = (await cf.searchAll(start.query)).find(
        (f) =>
          f.processor.code === 'SSS' &&
          f.collectionDate === L.collectionDate &&
          f.status === 'FOR_APPROVAL'
      );
      let created!: CollectionFile;
      if (pending) {
        created = pending;
        testInfo.annotations.push({
          type: 'note',
          description: `Reused FOR APPROVAL file ${pending.uuid} created by an earlier run`,
        });
        await showCaption(
          page,
          head,
          `2. ${L.collectionFileName} was already created (FOR APPROVAL) by the earlier run, so it is reused`,
          3000
        );
      } else
        await test.step(`Add Collection File: SSS, ${L.collectionDate}`, async () => {
          await showCaption(
            page,
            head,
            `2. Add Collection File: Date of Collection ${L.collectionDate}, Processor SSS`,
            300
          );
          await cf.openAddCollectionFile();
          await cf.fillAddCollectionFile(L.collectionDate, L.processor);
          await markElement(
            page,
            cf.addModal.locator('.modal-content'),
            `Date ${L.collectionDate} · Processor SSS`
          );
          await clearMarks(page);
          const r = await cf.submitAddCollectionFile();
          console.log(`[AC1 live] create: HTTP ${r.status} ${r.body.slice(0, 200)}`);
          expect(r.status, 'create collection file').toBeLessThan(300);
          await expect(cf.addModal).toBeHidden({ timeout: 30_000 });
          await expect
            .poll(
              async () =>
                (await cf.searchAll(start.query)).filter(
                  (f) =>
                    !before.has(f.uuid) &&
                    f.collectionDate === L.collectionDate &&
                    f.processor.code === 'SSS'
                ).length,
              {
                message: 'new SSS file listed',
                timeout: 60_000,
              }
            )
            .toBeGreaterThan(0);
          created = (await cf.searchAll(start.query)).find(
            (f) =>
              !before.has(f.uuid) &&
              f.collectionDate === L.collectionDate &&
              f.processor.code === 'SSS'
          )!;
        });
      expect(created.status, 'new file status').toBe('FOR_APPROVAL');
      expect(created.collectionFileName).toBe(L.collectionFileName);
      expect(created.remitReportName).toBe(L.remitReportName);

      await test.step('New file is FOR APPROVAL', async () => {
        await cf.selectProcessor('SSS');
        await cf.selectStatus('FOR APPROVAL');
        await cf.clickApplyFilter();
        const row = cf.row(L.collectionFileName).first();
        await showCaption(
          page,
          head,
          `3. ${L.collectionFileName} is created: FOR APPROVAL (${created.transactionCount} txns, ${created.depositAmount.toFixed(2)})`,
          300
        );
        await markElement(page, row, `New: ${L.collectionFileName} · FOR APPROVAL`);
        await potShot(page, testInfo, base(title), '1-for-approval', {
          mark: row,
          note: 'Created: FOR APPROVAL',
        });
        await clearMarks(page);
      });

      await test.step('Approve with Proof of Deposit', async () => {
        await showCaption(
          page,
          head,
          '4. Approve: the page asks for the admin password first (Password Verification)',
          300
        );
        await cf.openApprove(cf.row(L.collectionFileName).first(), adminCredentials.password);
        await showCaption(
          page,
          head,
          `5. Approve with Proof of Deposit (${L.proofOfDepositName})`,
          300
        );
        await cf.attachProofOfDeposit(proof);
        await markElement(
          page,
          cf.approveModal.locator('.modal-content'),
          'Proof of Deposit attached → Approve'
        );
        await potShot(page, testInfo, base(title), '2-approve', {
          mark: cf.approveModal.locator('.modal-content'),
          note: 'Approve',
        });
        await clearMarks(page);
        await cf.confirmApprove();
        await expect(cf.approveModal).toBeHidden({ timeout: 60_000 });
      });

      let done!: CollectionFile;
      await test.step('Status becomes UPLOADED', async () => {
        await showCaption(
          page,
          head,
          '6. Approved → the platform uploads the files to the SSS file collection server…',
          300
        );
        done = await cf.waitForStatus(created.uuid, start.query, ['UPLOADED', 'UPLOAD_FAILED']);
        await cf.selectProcessor('SSS');
        await cf.selectStatus(done.status === 'UPLOADED' ? 'UPLOADED' : 'UPLOAD FAILED');
        await cf.clickApplyFilter();
        const row = cf.row(L.collectionFileName).first();
        await showCaption(page, head, `7. ${L.collectionFileName} is now ${done.status}`, 300);
        await markElement(page, row, `${L.collectionFileName} · ${done.status}`);
        await potShot(page, testInfo, base(title), '3-uploaded', { mark: row, note: done.status });
        await clearMarks(page);
        expect(done.status, 'status after approve').toBe('UPLOADED');
      });

      await test.step('History: CREATE → APPROVE → UPLOAD', async () => {
        const logs = await cf.getLogs(created.uuid);
        const actions = logs.map(actionOf);
        console.log(
          `[AC1 live] history: ${logs.map((l) => `${actionOf(l)} "${notesOf(l)}"`).join(' | ')}`
        );
        await showCaption(page, head, '8. Action history: CREATE → APPROVE → UPLOAD', 300);
        await showPanel(
          page,
          `Action history: SSS ${L.collectionDate} (${L.collectionFileName})`,
          `Source: GET test-web-api.billeroo.com/collection/select/${created.uuid}/logs`,
          ['Date (UTC)', 'Action', 'Previous status', 'New status', 'Notes'],
          logs.map((l) => [
            field(l, 'createdDate').replace('T', ' ').slice(0, 19),
            actionOf(l),
            field(l, 'previousStatus'),
            field(l, 'newStatus'),
            notesOf(l),
          ]),
          actions.lastIndexOf('UPLOAD')
        );
        await potShot(page, testInfo, base(title), '4-history', { note: 'History' });
        expect(actions, 'history order').toEqual(['CREATE', 'APPROVE', 'UPLOAD']);
        const upload = logs[2];
        expect(notesOf(upload), 'UPLOAD note').toMatch(/uploaded to SFTP successfully/i);
        expect(notesOf(upload), 'collection file uploaded').toContain(L.collectionFileName);
        expect(notesOf(upload), 'remit report uploaded').toContain(L.remitReportName);
        await showCaption(
          page,
          head,
          `✔ PASS: ${L.collectionFileName} + ${L.remitReportName} uploaded to SFTP. URL / token routing: see dev's SSS server log.`,
          4000
        );
        await clearCaption(page);
      });
    }
  );

  test(
    'AC2 (live upload): Approving new PAG-IBIG collection files uploads them',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        process.env.POT_UPLOAD !== '1',
        'Live upload: set POT_UPLOAD=1 (sends files to the PAG-IBIG server on test)'
      );
      testInfo.setTimeout(600_000);
      const L = LIVE_UPLOAD_PAGIBIG;
      const title = 'Approving new PAG-IBIG collection files uploads them';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC2',
          ticket: TICKET,
          account: ACCOUNT,
          testData: `Pag-IBIG Fund, Date of Collection ${L.collectionDate}`,
          preconditions: [
            'Server-side routing (PAG-IBIG URL and token) is dev evidence (PAG-IBIG server log)',
          ],
          steps: [
            `Add Collection File: Date ${L.collectionDate}, Processor Pag-IBIG Fund`,
            'Approve each new file',
            'Check status and action history',
          ],
          expected: [
            'New files are created FOR APPROVAL',
            'After Approve each becomes UPLOADED',
            'Each history: CREATE → APPROVE → UPLOAD listing its .MCL file',
          ],
        },
        base(title)
      );
      const head = `${TICKET} AC2 · PAG-IBIG live upload (${L.collectionDate})`;
      const proof = testInfo.outputPath('BLR-1051-qa-proof.pdf');
      fs.writeFileSync(
        proof,
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
      );
      const isMine = (f: CollectionFile): boolean =>
        f.processor.code === 'PAGIBIG' && f.collectionDate === L.collectionDate;

      const cf = new CollectionFilePage(page);
      const start = await cf.goTo();
      const before = await cf.searchAll(start.query);
      const beforeIds = new Set(before.map((f) => f.uuid));
      await showCaption(page, head, '1. Settlement > Collection File, logged in as Super Admin');

      let files = before.filter((f) => isMine(f) && f.status === 'FOR_APPROVAL');
      if (files.length) {
        await showCaption(
          page,
          head,
          `2. ${files.length} PAG-IBIG file(s) for ${L.collectionDate} already created (FOR APPROVAL) by an earlier run, reused`,
          3000
        );
      } else {
        await test.step(`Add Collection File: Pag-IBIG Fund, ${L.collectionDate}`, async () => {
          await showCaption(
            page,
            head,
            `2. Add Collection File: Date of Collection ${L.collectionDate}, Processor Pag-IBIG Fund`,
            300
          );
          await cf.openAddCollectionFile();
          await cf.fillAddCollectionFile(L.collectionDate, L.processor);
          await markElement(
            page,
            cf.addModal.locator('.modal-content'),
            `Date ${L.collectionDate} · Processor Pag-IBIG Fund`
          );
          await clearMarks(page);
          const r = await cf.submitAddCollectionFile();
          console.log(`[AC2 live] create: HTTP ${r.status} ${r.body.slice(0, 200)}`);
          expect(r.status, 'create collection file').toBeLessThan(300);
          await expect(cf.addModal).toBeHidden({ timeout: 30_000 });
          await expect
            .poll(
              async () =>
                (await cf.searchAll(start.query)).filter((f) => !beforeIds.has(f.uuid) && isMine(f))
                  .length,
              { message: 'new PAG-IBIG files listed', timeout: 60_000 }
            )
            .toBeGreaterThan(0);
          files = (await cf.searchAll(start.query)).filter(
            (f) => !beforeIds.has(f.uuid) && isMine(f)
          );
        });
      }
      for (const f of files)
        expect(f.status, `${f.collectionFileName} status`).toBe('FOR_APPROVAL');
      console.log(
        `[AC2 live] files: ${files.map((f) => `${f.collectionFileName} (${f.uuid})`).join(', ')}`
      );

      await cf.selectProcessor(L.processor);
      await cf.selectStatus('FOR APPROVAL');
      await cf.clickApplyFilter();
      await showCaption(
        page,
        head,
        `3. Created: ${files.map((f) => f.collectionFileName).join(' and ')} (FOR APPROVAL)`,
        300
      );
      for (const f of files)
        await markElement(
          page,
          cf.row(f.collectionFileName!).first(),
          `${f.collectionFileName} · FOR APPROVAL`,
          1500
        );
      await potShot(page, testInfo, base(title), '1-for-approval', {
        mark: cf.table,
        note: 'Created: FOR APPROVAL',
      });
      await clearMarks(page);

      let n = 4;
      for (const f of files) {
        await test.step(`Approve ${f.collectionFileName}`, async () => {
          await showCaption(
            page,
            head,
            `${n++}. Approve ${f.collectionFileName}: the page asks for the admin password first`,
            300
          );
          await cf.openApprove(cf.row(f.collectionFileName!).first(), adminCredentials.password);
          if (
            await page
              .locator('#proofOfDeposit')
              .isVisible()
              .catch(() => false)
          )
            await cf.attachProofOfDeposit(proof);
          await showCaption(page, head, `${n++}. Approve ${f.collectionFileName}`, 300);
          await markElement(page, cf.approveModal.locator('.modal-content'), 'Approve');
          await clearMarks(page);
          await cf.confirmApprove();
          await expect(cf.approveModal).toBeHidden({ timeout: 120_000 });
          await cf.waitForStatus(f.uuid, start.query, ['UPLOADED', 'UPLOAD_FAILED']);
          if (files.indexOf(f) < files.length - 1) {
            await cf.selectProcessor(L.processor);
            await cf.selectStatus('FOR APPROVAL');
            await cf.clickApplyFilter();
          }
        });
      }

      await test.step('Files are UPLOADED', async () => {
        await showCaption(
          page,
          head,
          `${n++}. Approved → the platform uploaded the files to the PAG-IBIG file collection server`,
          300
        );
        await cf.selectProcessor(L.processor);
        await cf.selectStatus('UPLOADED');
        await cf.clickApplyFilter();
        const now = (await cf.searchAll(start.query)).filter((x) =>
          files.some((f) => f.uuid === x.uuid)
        );
        for (const f of now)
          await markElement(
            page,
            cf.row(f.collectionFileName!).first(),
            `${f.collectionFileName} · ${f.status}`,
            1500
          );
        await potShot(page, testInfo, base(title), '2-uploaded', {
          mark: cf.table,
          note: 'UPLOADED',
        });
        await clearMarks(page);
        for (const f of now)
          expect(f.status, `${f.collectionFileName} after approve`).toBe('UPLOADED');
      });

      for (const f of files) {
        await test.step(`History of ${f.collectionFileName}`, async () => {
          const logs = await cf.getLogs(f.uuid);
          const actions = logs.map(actionOf);
          console.log(
            `[AC2 live] ${f.collectionFileName}: ${logs.map((l) => `${actionOf(l)} "${notesOf(l)}"`).join(' | ')}`
          );
          await showCaption(
            page,
            head,
            `${n++}. Action history of ${f.collectionFileName}: CREATE → APPROVE → UPLOAD`,
            300
          );
          await showPanel(
            page,
            `Action history: Pag-IBIG ${L.collectionDate} (${f.collectionFileName})`,
            `Source: GET test-web-api.billeroo.com/collection/select/${f.uuid}/logs`,
            ['Date (UTC)', 'Action', 'Previous status', 'New status', 'Notes'],
            logs.map((l) => [
              field(l, 'createdDate').replace('T', ' ').slice(0, 19),
              actionOf(l),
              field(l, 'previousStatus'),
              field(l, 'newStatus'),
              notesOf(l),
            ]),
            actions.lastIndexOf('UPLOAD')
          );
          await potShot(page, testInfo, base(title), `3-history-${f.collectionFileName}`, {
            note: 'History',
          });
          await clearMarks(page);
          expect(actions, 'history order').toEqual(['CREATE', 'APPROVE', 'UPLOAD']);
          expect(notesOf(logs[2]), 'UPLOAD note').toMatch(/uploaded to SFTP successfully/i);
          expect(notesOf(logs[2]), 'file uploaded').toContain(f.collectionFileName!);
        });
      }
      await showCaption(
        page,
        head,
        `✔ PASS: ${files.map((f) => f.collectionFileName).join(' + ')} uploaded to SFTP. URL / token routing: see dev's PAG-IBIG server log.`,
        4000
      );
      await clearCaption(page);
    }
  );

  test(
    'AC6 (POT video): Create, approve, reject and filter behave as before',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(process.env.POT_VIDEO !== '1', 'Captioned POT video: set POT_VIDEO=1 (read-only)');
      testInfo.setTimeout(600_000);
      const title = 'Create, approve, reject and filter behave as before';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          testData:
            'Collection files on test; live uploads SSS 2026-09-17 and Pag-IBIG 2026-12-03 (AC 1 / AC 2 POT)',
          preconditions: ['Read-only: nothing is created, approved or rejected in this recording'],
          steps: [
            'Filter by Processor, Status, Date Range, and Processor + Status',
            'Clear Search',
            'Check a rejected file and the live-created files',
          ],
          expected: [
            'Each filter lists only matching files and the count matches',
            'Clear Search resets the filters and the list',
            'Reject: CREATE → REJECT; Create + Approve: CREATE → APPROVE → UPLOAD',
          ],
        },
        base(title)
      );
      const head = `${TICKET} AC6 · No regression: create, approve, reject, filter`;
      const cf = new CollectionFilePage(page);
      const start = await cf.goTo();
      let n = 1;
      const cap = (text: string, hold = 300): Promise<void> =>
        showCaption(page, head, `${n++}. ${text}`, hold);
      await cap(`Settlement > Collection File: ${start.total} files, no filter`, 2500);

      const check = async (
        label: string,
        ok: (f: CollectionFile) => boolean,
        apply: () => Promise<void>
      ): Promise<void> => {
        await apply();
        const res = await cf.clickApplyFilter();
        const all = await cf.searchAll(res.query);
        const bad = all.filter((f) => !ok(f));
        const shown = await cf.getShownTotal();
        await cap(
          `Filter ${label}: ${res.total} files, ${bad.length ? `${bad.length} NOT matching` : 'all match'}`
        );
        await markElement(
          page,
          cf.table,
          `${label}: ${shown} entries${bad.length ? ` (${bad.length} NOT matching)` : ', all match'}`
        );
        await potShot(
          page,
          testInfo,
          base(title),
          `filter-${label.replace(/[^A-Za-z0-9]+/g, '-')}`,
          { mark: cf.table, note: `${label}: ${shown}` }
        );
        await clearMarks(page);
        expect(
          bad.map((f) => f.collectionFileName),
          `${label}: non-matching files`
        ).toEqual([]);
        expect(shown, `${label}: table count`).toBe(res.total);
      };
      const reset = async (): Promise<void> => {
        await cf.goTo();
      };

      await test.step('Filters', async () => {
        await check(
          'Processor SSS',
          (f) => f.processor.code === 'SSS',
          () => cf.selectProcessor('SSS')
        );
        await reset();
        await check(
          'Processor Pag-IBIG Fund',
          (f) => f.processor.code === 'PAGIBIG',
          () => cf.selectProcessor('Pag-IBIG Fund')
        );
        await reset();
        for (const st of ['UPLOADED', 'REJECTED', 'APPROVED']) {
          await check(
            `Status ${st}`,
            (f) => f.status === st,
            () => cf.selectStatus(st)
          );
          await reset();
        }
        await check(
          `Date Range ${FILTER_RANGE.from} to ${FILTER_RANGE.to}`,
          (f) => f.collectionDate >= FILTER_RANGE.from && f.collectionDate <= FILTER_RANGE.to,
          () => cf.setDateRange(FILTER_RANGE.from, FILTER_RANGE.to)
        );
        await reset();
        await check(
          'SSS + UPLOADED',
          (f) => f.processor.code === 'SSS' && f.status === 'UPLOADED',
          async () => {
            await cf.selectProcessor('SSS');
            await cf.selectStatus('UPLOADED');
          }
        );
      });

      let clearOk = false;
      await test.step('Clear Search', async () => {
        const filtered = await cf.getShownTotal();
        const reloaded = await cf.clickClearSearch();
        const filters = await cf.getFilterValues();
        const shown = await cf.getShownTotal();
        const ok = shown === start.total;
        clearOk = ok;
        await cap(
          ok
            ? `Clear Search: filters cleared, all ${shown} files listed again`
            : `Clear Search: filters cleared, but the list still shows ${shown} (not all ${start.total}): list not reloaded`
        );
        await markElement(
          page,
          cf.tableInfo,
          ok ? `${shown} entries` : `Still ${shown} of ${start.total} after Clear Search`
        );
        await potShot(page, testInfo, base(title), 'clear-search', {
          mark: cf.tableInfo,
          note: `After Clear Search: ${shown}`,
        });
        await clearMarks(page);
        testInfo.annotations.push({
          type: 'Clear Search',
          description: `before ${filtered}, after ${shown}, all ${start.total}, reloaded=${!!reloaded}, filters=${JSON.stringify(filters)}`,
        });
        expect(filters.processor, 'Processor cleared').toMatch(/^Select/);
        expect(filters.status, 'Status cleared').toMatch(/^Select/);
        expect.soft(shown, 'Clear Search lists every file again').toBe(start.total);
      });

      const history = async (
        f: CollectionFile,
        label: string,
        expected: string[]
      ): Promise<void> => {
        const logs = await cf.getLogs(f.uuid);
        const actions = logs.map(actionOf);
        await showPanel(
          page,
          `Action history: ${label} (${f.collectionFileName})`,
          `Source: GET test-web-api.billeroo.com/collection/select/${f.uuid}/logs`,
          ['Date (UTC)', 'Action', 'Previous status', 'New status', 'Notes'],
          logs.map((l) => [
            field(l, 'createdDate').replace('T', ' ').slice(0, 19),
            actionOf(l),
            field(l, 'previousStatus'),
            field(l, 'newStatus'),
            notesOf(l),
          ]),
          actions.length - 1
        );
        await potShot(page, testInfo, base(title), `history-${f.collectionFileName}`, {
          note: label,
        });
        await clearMarks(page);
        expect(actions, `${label} history`).toEqual(expected);
      };

      await test.step('Reject', async () => {
        await reset();
        await cf.selectProcessor(REJECTED_FILE.processor);
        await cf.selectStatus('REJECTED');
        const res = await cf.clickApplyFilter();
        const f = (await cf.searchAll(res.query)).find(
          (x) => x.collectionFileName === REJECTED_FILE.collectionFileName
        )!;
        await cap(
          `Reject: ${REJECTED_FILE.collectionFileName} (${REJECTED_FILE.collectionDate}) is REJECTED`
        );
        await markElement(
          page,
          cf.row(REJECTED_FILE.collectionFileName).first(),
          `${REJECTED_FILE.collectionFileName} · REJECTED`
        );
        await clearMarks(page);
        await cap('Reject history: CREATE → REJECT (FOR_APPROVAL → REJECTED), nothing uploaded');
        await history(f, `SSS ${REJECTED_FILE.collectionDate}`, ['CREATE', 'REJECT']);
      });

      await test.step('Create and approve (live uploads from the AC 1 / AC 2 POT)', async () => {
        await reset();
        const all = await cf.searchAll(start.query);
        const sss = all.find(
          (x) =>
            x.processor.code === 'SSS' &&
            x.collectionDate === LIVE_UPLOAD.collectionDate &&
            x.status === 'UPLOADED'
        )!;
        const pag = all.find(
          (x) =>
            x.processor.code === 'PAGIBIG' &&
            x.collectionDate === LIVE_UPLOAD_PAGIBIG.collectionDate &&
            x.status === 'UPLOADED'
        )!;
        expect(sss, 'SSS live-created file').toBeDefined();
        expect(pag, 'Pag-IBIG live-created file').toBeDefined();
        await cap(
          'Create + Approve: the files created and approved live for AC 1 / AC 2 (2026-12-15)'
        );
        await history(sss, `SSS ${LIVE_UPLOAD.collectionDate} (live)`, [
          'CREATE',
          'APPROVE',
          'UPLOAD',
        ]);
        await history(pag, `Pag-IBIG ${LIVE_UPLOAD_PAGIBIG.collectionDate} (live)`, [
          'CREATE',
          'APPROVE',
          'UPLOAD',
        ]);
      });

      await showCaption(
        page,
        head,
        clearOk
          ? '✔ Create, approve, reject, all filters and Clear Search work.'
          : '✔ Create, approve, reject and all filters work. ⚠ Clear Search does not reload the list (confirm with dev if that is as before).',
        5000
      );
      await clearCaption(page);
    }
  );

  test(
    'AC6 (live reject): A new collection file can be created, listed FOR APPROVAL and rejected',
    { tag: ['@regression'] },
    async ({ page }, testInfo) => {
      test.skip(
        process.env.POT_UPLOAD !== '1',
        'Live create + reject: set POT_UPLOAD=1 (adds a rejected record on test)'
      );
      testInfo.setTimeout(600_000);
      const L = LIVE_REJECT;
      const title = 'A new collection file can be created, listed FOR APPROVAL and rejected';
      await attachTestCaseCard(
        testInfo,
        page,
        {
          title,
          ac: 'AC6',
          ticket: TICKET,
          account: ACCOUNT,
          testData: `SSS, Date of Collection ${L.collectionDate}; remarks "${L.remarks}"`,
          preconditions: ['Rejecting uploads nothing'],
          steps: [
            `Add Collection File: ${L.collectionDate}, SSS`,
            'Filter Status FOR APPROVAL',
            'Reject it with remarks',
            'Filter Status REJECTED and check the history',
          ],
          expected: [
            'The file is created FOR APPROVAL and listed by the FOR APPROVAL filter',
            'After Reject it is REJECTED',
            'History: CREATE → REJECT, no UPLOAD',
          ],
        },
        base(title)
      );
      const head = `${TICKET} AC6 · Live create → reject (SSS ${L.collectionDate})`;
      const isMine = (f: CollectionFile): boolean =>
        f.processor.code === 'SSS' && f.collectionDate === L.collectionDate;
      const cf = new CollectionFilePage(page);
      const start = await cf.goTo();
      const before = await cf.searchAll(start.query);
      let n = 1;
      const cap = (text: string, hold = 300): Promise<void> =>
        showCaption(page, head, `${n++}. ${text}`, hold);
      await cap('Settlement > Collection File, logged in as Super Admin', 2500);

      let file = before.find((f) => isMine(f) && f.status === 'FOR_APPROVAL');
      if (file) {
        await cap(
          `${file.collectionFileName} was already created (FOR APPROVAL) by an earlier run, reused`,
          3000
        );
      } else {
        await test.step('Create', async () => {
          await cap(`Add Collection File: Date of Collection ${L.collectionDate}, Processor SSS`);
          await cf.openAddCollectionFile();
          await cf.fillAddCollectionFile(L.collectionDate, L.processor);
          await markElement(
            page,
            cf.addModal.locator('.modal-content'),
            `Date ${L.collectionDate} · Processor SSS`
          );
          await clearMarks(page);
          const r = await cf.submitAddCollectionFile();
          console.log(`[AC6 reject] create: HTTP ${r.status} ${r.body.slice(0, 200)}`);
          expect(r.status, 'create collection file').toBeLessThan(300);
          await expect(cf.addModal).toBeHidden({ timeout: 30_000 });
          const ids = new Set(before.map((f) => f.uuid));
          await expect
            .poll(
              async () =>
                (await cf.searchAll(start.query)).filter((f) => !ids.has(f.uuid) && isMine(f))
                  .length,
              { message: 'new file listed', timeout: 60_000 }
            )
            .toBeGreaterThan(0);
          file = (await cf.searchAll(start.query)).find((f) => !ids.has(f.uuid) && isMine(f))!;
        });
      }
      const f = file!;
      expect(f.status, 'new file status').toBe('FOR_APPROVAL');

      await test.step('Filter FOR APPROVAL', async () => {
        await cf.selectProcessor('SSS');
        await cf.selectStatus('FOR APPROVAL');
        const res = await cf.clickApplyFilter();
        const all = await cf.searchAll(res.query);
        expect(
          all.filter((x) => x.status !== 'FOR_APPROVAL').map((x) => x.collectionFileName),
          'FOR APPROVAL filter'
        ).toEqual([]);
        expect(
          all.some((x) => x.uuid === f.uuid),
          'new file listed under FOR APPROVAL'
        ).toBe(true);
        await cap(
          `Filter Status FOR APPROVAL: ${res.total} file(s), including the new ${f.collectionFileName}`
        );
        await markElement(
          page,
          cf.row(f.collectionFileName!).first(),
          `${f.collectionFileName} · FOR APPROVAL`
        );
        await potShot(page, testInfo, base(title), '1-for-approval', {
          mark: cf.row(f.collectionFileName!).first(),
          note: 'FOR APPROVAL',
        });
        await clearMarks(page);
      });

      await test.step('Reject', async () => {
        await cap('Reject: the page asks for the admin password first');
        await cf.openReject(cf.row(f.collectionFileName!).first(), adminCredentials.password);
        await cf.fillRejectRemarks(L.remarks);
        await cap(`Reject with remarks: "${L.remarks}"`);
        await markElement(
          page,
          cf.rejectModal.locator('.modal-content'),
          'Remarks entered → Reject'
        );
        await potShot(page, testInfo, base(title), '2-reject', {
          mark: cf.rejectModal.locator('.modal-content'),
          note: 'Reject',
        });
        await clearMarks(page);
        await cf.confirmReject();
        await expect(cf.rejectModal).toBeHidden({ timeout: 60_000 });
        await cf.waitForStatus(f.uuid, start.query, ['REJECTED'], 60_000);
      });

      await test.step('REJECTED with CREATE → REJECT history', async () => {
        await cf.selectProcessor('SSS');
        await cf.selectStatus('REJECTED');
        await cf.clickApplyFilter();
        await cap(`${f.collectionFileName} is now REJECTED`);
        await markElement(
          page,
          cf.row(f.collectionFileName!).first(),
          `${f.collectionFileName} · REJECTED`
        );
        await potShot(page, testInfo, base(title), '3-rejected', {
          mark: cf.row(f.collectionFileName!).first(),
          note: 'REJECTED',
        });
        await clearMarks(page);
        const logs = await cf.getLogs(f.uuid);
        const actions = logs.map(actionOf);
        console.log(
          `[AC6 reject] history: ${logs.map((l) => `${actionOf(l)} "${notesOf(l)}"`).join(' | ')}`
        );
        await cap('Action history: CREATE → REJECT, nothing uploaded');
        await showPanel(
          page,
          `Action history: SSS ${L.collectionDate} (${f.collectionFileName})`,
          `Source: GET test-web-api.billeroo.com/collection/select/${f.uuid}/logs`,
          ['Date (UTC)', 'Action', 'Previous status', 'New status', 'Notes'],
          logs.map((l) => [
            field(l, 'createdDate').replace('T', ' ').slice(0, 19),
            actionOf(l),
            field(l, 'previousStatus'),
            field(l, 'newStatus'),
            notesOf(l),
          ]),
          actions.length - 1
        );
        await potShot(page, testInfo, base(title), '4-history', { note: 'History' });
        await clearMarks(page);
        expect(actions, 'history').toEqual(['CREATE', 'REJECT']);
        const reject = logs[1];
        expect(field(reject, 'previousStatus')).toBe('FOR_APPROVAL');
        expect(field(reject, 'newStatus')).toBe('REJECTED');
        const remarksShown = notesOf(reject).includes(L.remarks);
        testInfo.annotations.push({
          type: 'Reject remarks',
          description: remarksShown ? 'shown in history' : `not in history ("${notesOf(reject)}")`,
        });
        await showCaption(
          page,
          head,
          `✔ PASS: created → FOR APPROVAL → rejected, nothing uploaded.${remarksShown ? '' : ' Note: the remarks are not shown in the history.'}`,
          4000
        );
        await clearCaption(page);
      });
    }
  );
});
