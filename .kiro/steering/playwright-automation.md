---
inclusion: fileMatch
fileMatchPattern: ["tests/**", "pages/**", "utils/**", "playwright.config.ts"]
---

# Playwright Automation Conventions

Project: Billeroo platform E2E suite. TypeScript + Playwright (`@playwright/test`).

## Reporting
- Test results are NOT reported to Qase. Do not create or update Qase test runs, results, or cases from the automation.
- Do not add `qase(...)` wrappers to new tests. Existing `qase(...)` titles may stay as they are unless the user asks to change them.
- Evidence is local: Playwright video, screenshots, and the run log in `logs/`.

## Recording and evidence
- Every run is recorded on video. `playwright.config.ts` sets `video: 'on'`.
- Each test attaches a screenshot of its written test case (title, preconditions, steps, and expected results) at the start of the test, so the recorded case text is visible in the report.
- Screenshots of key checkpoints use `attachScreenshot(testInfo, {...})` and are named with `baseName` (e.g. `BLR-3674-payment-summary.png`).
- For ticket proof-of-test screenshots, use `potShot(page, testInfo, baseName, label, { mark, note })` from `utils/potEvidence.ts`. It outlines the element under test in red, adds a note beside it, takes the screenshot, and removes both.
- API specs have no page. `utils/apiTest.ts` renders each test's validate/pay/generate calls (request and response, never the Authorization value) as a screenshot. Import `test`/`expect` from it instead of `@playwright/test`.
- Keep `test.step(...)` titles readable. They appear in the report and the run log.

## Project structure
- `tests/platform/` holds UI specs, grouped by area and processor, e.g. `tests/platform/Payment Console/Bayad/`.
- `tests/api/` holds Billeroo API specs (`*.api.spec.ts`). Their request classes live in `pages/API/` (e.g. `sssApi.ts`, `pagibigApi.ts`), written like page objects. Don't put API code under platform folders.
- Each folder with shared flow logic has a `<name>Helpers.ts` file next to its specs. Specs import from it and do not duplicate the flow.
- `pages/<Area>/` holds page object classes, e.g. `pages/PLATFORM(SUPERADMIN)/paymentConsolePage.ts`.
- `utils/` holds shared helpers and data. Main ones: `accounts.ts`, `attachScreenshot.ts`, `potEvidence.ts`, `apiTest.ts`, `billerooApi.ts`, `fetchOtp.ts`, `decrypt.ts`/`encrypt.ts`, `readExportFile.ts`, `runLogReporter.ts`, and one `*Data.ts` file per area (`paymentConsoleData.ts`, `sssApiData.ts`, `pagibigApiData.ts`, `transactionData.ts`, `voucherSettlementData.ts`, and so on).
- `benchmarks/` and `*.benchmark.spec.ts` were one-off ticket work (BLR-927, BLR-948). They are not regression coverage: leave them out of coverage reports.
- `tests/auth.setup.ts` performs login. Do not put login logic in specs.

## Projects and accounts
- `playwright.config.ts` creates one `setup-<key>` project and one `chromium-<key>` project per account in `utils/accounts.ts`. Browser projects depend on their setup project and load `storageState.<key>.json`.
- Run one account at a time: `npx playwright test <path> --project=chromium-<key>`.
- Use `activeAccount()`, `accountForProject()`, and `projectSupports()` from `utils/accounts.ts` for account-specific behavior.
- Skip processor suites an account can't run with `test.skip(!projectSupports(testInfo.project.name, '<Processor>'), reason)`, as `bayadHelpers.ts` does.
- Running all accounts at once can cause concurrent OTP logins to race for codes in the shared inbox. Serialize them with `--workers=1`.
- If `setup-<key>` fails once (e.g. "OTP page never appeared"), stop and tell the user. Do not re-run it: each run tries the password 3 times and locks the account. After the user confirms the credentials are fixed, re-run with `--retries=0`.

## API project
- The `api` project runs `tests/api/**/*.api.spec.ts` against test-api.billeroo.com. It has no login and no browser, and uses `retries: 0`. Auth comes from `BILLEROO_API_AUTH` in `.env`.
- Run: `npx playwright test --project=api` (or one spec path).
- SSS API tests are V2 only (`/v2/biller`, `/v2/validate`, `/v2/pay`).
- The happy path is Get biller > Validate > Pay. Don't add inquire or generate steps, and don't use inquire as a health check: use validate.
- Pay uses up test data: each PRN can be paid once, and paying closes that SS Number's month. PRN lists live in `utils/sssApiData.ts`. When exploring, probe one PRN at a time and never pay. Ask before using more PRNs.

## Page objects
- Export the class as a named export and as the default export.
- Declare locators as `private readonly` and assign them in the constructor.
- Prefer `getByRole` with an accessible name. Use `#id` or `[id="..."]` only when no role or name works.
- When the admin and merchant consoles render different markup, use `.or()` to match both. Comment which role each fallback covers.
- Name methods with verbs: `goTo…`, `fill…`, `click…`, `select…`, `assert…`, `get…`.
- Put assertions in `assert*` methods that use `expect` with a failure message.
- Wait on the specific network response or visible element that signals readiness. Do not use `networkidle` alone, because it is unreliable on this SPA.

## Specs
- Tag tests with `{ tag: ['@smoke'] }` or `{ tag: ['@regression'] }`.
- Wrap each checkpoint in `test.step('…', async () => {...})`.
- Call `testInfo.setTimeout()` for flows that need more than the 120s default.
- Keep the file header comment: ticket IDs covered, the run command, and any known product defects.

## Timeouts and retries
- Config values: action 45s, navigation 45s, expect 15s, per-test 120s, retries 2, workers 3, maxFailures 5. The `api` project overrides retries to 0.
- Change these only in `playwright.config.ts`, not in individual specs.
- Use `retries: 2` in `describe.configure` only for flows known to hit backend flakes, and document why.

## Credentials and secrets
- Never hardcode credentials in specs, page objects, or helpers.
- Read the admin login from `utils/credentials.enc`. Decryption uses `CREDENTIAL_KEY` and `CREDENTIAL_IV` from `.env`.
- Gmail access uses `GMAIL_USER` and `GMAIL_APP_PASSWORD` from `.env`.
- The Billeroo API uses `BILLEROO_API_AUTH`. Jira attachment downloads use `JIRA_EMAIL` and `JIRA_API_TOKEN`.
- Do not print secrets in logs or screenshots.

## Test data
- Put biller and account data in `utils/paymentConsoleData.ts` (or a sibling `*Data.ts` file), not in specs.
- Generate amounts and names randomly so repeat runs don't hit duplicate-transaction checks. Keep the account number pool in data files.
- Compute expected totals with a helper such as `computeTotalAmount()`. Do not hardcode them.

## Known product behavior
- Bayad validates account numbers up front, and has no duplicate-transaction protection (by design, per dev).
- ECPay rejects duplicates by account number plus amount.
- The receipt zero-pads account numbers to 10 digits, while the Payment Summary does not. Assert the submitted value and let the defect show.

## Style
- Run `npm run format` (Prettier) before finishing changes.
- Use TypeScript types for all function parameters and return values.
- Keep existing comment banners. Update them when behavior changes.
- Don't add tests unless the user asks for them.
- Don't refactor unrelated code while writing a new spec.
