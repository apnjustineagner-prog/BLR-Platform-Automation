# Implementation Plan: Deployment Announcement Automation

## Overview

Implementation language: TypeScript (ts-node, Node 20+ global `fetch`). Pure logic goes in `scripts/announceLib.ts`, the CLI entry in `scripts/announce.ts`, and the agent workflow in `.kiro/skills/deployment-announcement/SKILL.md`.

Safety rules that apply to every task:
- Jira is read-only. No task may edit, comment on, transition, link, or log work on any Jira issue.
- No task may call the real webhook (`ANNOUNCE_WEBHOOK_URL`) or the test webhook. Tests use a mocked `fetch` and fake URLs such as `https://example.invalid/webhook-real`. The real URL is never written to any file, log, or message.
- `.env` receives placeholder values only. Never print the contents of `.env`.
- The Postman collection is not copied into the workspace.
- No task runs the Announcement_Script with `--send`, outside of mocked tests.

## Tasks

- [x] 1. Read BLR-1025 (read-only) and confirm how the release scope is stored
  - Use only read tools of the Atlassian MCP (for example `getJiraIssue`, `searchJiraIssuesUsingJql`, `getJiraIssueRemoteIssueLinks`). Do not call any create, edit, comment, transition, worklog, or link tool.
  - Record how "Pre: Define Release Scope - PM" is stored (checklist field, linked issue group, or child issues) and the field or relation name, in `.kiro/specs/deployment-announcement-automation/scope-storage-notes.md`. Include the BLR-1025 summary and the ordered list of scope issue summaries needed by Task 10. Do not include any webhook URL.
  - Confirm the BLR-1025 summary matches `Platform Deployment vX.Y.Z` and gives the application string.
  - If the storage of the group or the application string is unclear, STOP and ask the user with the `user_input` tool. Do not start any later task until the user answers.
  - Make no call to either webhook URL.
  - _Requirements: 1.1, 1.2, 9.1, 9.2, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

- [x] 2. Project setup and secrets hygiene
  - [x] 2.1 Add webhook placeholders to `.env` and verify it is git-ignored
    - Append `ANNOUNCE_WEBHOOK_URL=<YOUR_WEBHOOK_URL_HERE>` and `ANNOUNCE_TEST_WEBHOOK_URL=<YOUR_TEST_WEBHOOK_URL_HERE>` only if those keys are absent. Do not change or print other entries.
    - Run `git check-ignore -q .env` and confirm exit code 0. If `.env` is not ignored, add `.env` to `.gitignore` and re-check.
    - Confirm no real webhook URL appears in any tracked file (search for the placeholders only, never for the real value).
    - _Requirements: 8.3, 8.7, 8.9_

  - [x] 2.2 Add the `announce` npm script and the `fast-check` devDependency
    - In `package.json` add `"announce": "ts-node scripts/announce.ts"` to `scripts`.
    - Install `fast-check` as a devDependency (used only by the optional property tests).
    - Check the Playwright config so that specs under `tests/unit/` run without a browser (for example with the existing `api` project or a new `unit` project). Make only the minimal config change needed.
    - _Requirements: 10.6, 11.1_

- [x] 3. Implement validation and formatting in `scripts/announceLib.ts`
  - [x] 3.1 Create `scripts/announceLib.ts` with the pure functions
    - Implement `parseTicketKey` (`/^[A-Z][A-Z0-9]*-\d+$/`), `validateApplication` (`/^Platform Deployment v\d+\.\d+\.\d+$/`), `stripIssueKey` (idempotent, handles `:` and ` - ` separators), `formatDetails` (error on empty list, otherwise `"- "` prefix and `"\n"` join), and `validateManualInputs` (reports missing fields in order date, time, duration, impact).
    - Export the types `ParsedArgs`, `Payload`, `BuildResult`, `TargetResult`, `ConfirmResult`, `SendResult`.
    - _Requirements: 1.2, 1.5, 2.2, 2.3, 2.4, 2.5, 3.1, 3.3_

  - [ ]* 3.2 Write property test for application validation
    - Create `tests/unit/properties/p01-application.spec.ts`
    - **Property 1: Application pattern acceptance is exact**
    - **Validates: Requirements 1.2, 1.3**

  - [ ]* 3.3 Write property test for ticket key validation
    - Create `tests/unit/properties/p02-ticket-key.spec.ts`
    - **Property 2: Ticket key validation is exact**
    - **Validates: Requirements 1.5**

  - [ ]* 3.4 Write property test for detail preservation
    - Create `tests/unit/properties/p03-details-preserved.spec.ts`
    - **Property 3: Details preserve every scope issue in order, regardless of status**
    - **Validates: Requirements 2.1, 2.2**

  - [ ]* 3.5 Write property test for key stripping and bullet
    - Create `tests/unit/properties/p04-strip-key.spec.ts`
    - **Property 4: Detail line formatting strips the key and adds the bullet**
    - **Validates: Requirements 2.3**

  - [ ]* 3.6 Write property test for newline round trip
    - Create `tests/unit/properties/p05-details-join.spec.ts`
    - **Property 5: Details join round-trips on newline**
    - **Validates: Requirements 2.4**

  - [ ]* 3.7 Write property test for empty scope
    - Create `tests/unit/properties/p06-empty-scope.spec.ts`
    - **Property 6: Empty scope rejected**
    - **Validates: Requirements 2.5**

  - [ ]* 3.8 Write unit tests for validation and formatting
    - In `tests/unit/announce.spec.ts`, cover the sample inputs ("Dec 17 2026", "06:00 PM", "2 hrs", "No platform access during this deployment."), invalid ticket keys, non-matching application summaries, key stripping with both separators, and blank manual inputs.
    - _Requirements: 1.2, 1.5, 2.3, 3.3, 3.5, 11.1_

- [x] 4. Implement argument parsing and payload construction
  - [x] 4.1 Add `parseArgs` and `buildPayload` to `scripts/announceLib.ts`
    - `parseArgs` handles `--ticket`, `--application`, `--date`, `--time`, `--duration`, `--impact`, repeatable `--detail`, `--send`, `--test`. Missing flags yield empty strings.
    - `buildPayload` collects all errors (ticket key, application, manual inputs, details) and returns a Payload with keys in the fixed order `application, date, time, duration, impact, details`. Manual inputs pass through unchanged. The Payload excludes the Release Summary field.
    - _Requirements: 1.2, 1.5, 2.7, 3.1, 3.2, 3.3, 4.1, 4.2_

  - [ ]* 4.2 Write property test for manual input pass-through
    - Create `tests/unit/properties/p07-manual-passthrough.spec.ts`
    - **Property 7: Manual inputs pass through verbatim**
    - **Validates: Requirements 3.2**

  - [ ]* 4.3 Write property test for missing manual inputs
    - Create `tests/unit/properties/p08-missing-inputs.spec.ts`
    - **Property 8: Missing or blank manual inputs are all named**
    - **Validates: Requirements 3.3**

  - [ ]* 4.4 Write property test for payload shape
    - Create `tests/unit/properties/p09-payload-shape.spec.ts`
    - **Property 9: Payload always has exactly six string-valued keys in fixed order**
    - **Validates: Requirements 2.7, 4.1, 4.2**

  - [ ]* 4.5 Write unit tests for argument parsing and payload construction
    - In `tests/unit/announce.spec.ts`, cover repeatable `--detail`, flag defaults, multiple simultaneous errors, and the fixed key order.
    - _Requirements: 3.1, 3.3, 4.1, 4.2, 11.1_

- [x] 5. Implement target resolution, preview, confirmation, and sending
  - [x] 5.1 Add `resolveTarget`, `isEnvFileIgnored`, and `redactUrl` to `scripts/announceLib.ts`
    - `resolveTarget` picks `ANNOUNCE_TEST_WEBHOOK_URL` with `--test`, otherwise `ANNOUNCE_WEBHOOK_URL`, and treats undefined, empty, whitespace, and placeholder values (`<...>`, `YOUR_...`, `CHANGE_ME`, `TODO`, `REPLACE`) as not set.
    - `isEnvFileIgnored` runs `git check-ignore -q .env` with `execFileSync` and treats a non-zero exit as not ignored. It never prints file contents.
    - `redactUrl` replaces every occurrence of the URL with `[REDACTED]`.
    - _Requirements: 7.1, 7.2, 7.5, 8.1, 8.2, 8.4, 8.5, 8.6, 8.7, 8.9_

  - [x] 5.2 Add `renderPreview`, `confirmSend`, and `sendPayload` to `scripts/announceLib.ts`
    - `renderPreview(payload, mode)` shows every field, the mode (dry-run, test, or real), and the details line count. It never receives a URL.
    - `confirmSend` returns `not-tty` without prompting when stdin is not interactive. Otherwise it requires an exact, case-sensitive match with the ticket key.
    - `sendPayload(fetchImpl, url, payload)` sends POST with `Content-Type: application/json` and `JSON.stringify(payload)`. `fetchImpl` is injected.
    - _Requirements: 4.3, 4.4, 5.3, 5.4, 5.5, 6.1, 6.2, 6.3, 6.4, 7.4_

  - [ ]* 5.3 Write property test for the sent request
    - Create `tests/unit/properties/p10-send-request.spec.ts` using a mocked `fetch` and a fake URL (`https://example.invalid/webhook-real`).
    - **Property 10: Sent requests always use POST, JSON content type, and a body that round-trips to the Payload**
    - **Validates: Requirements 4.3, 4.4, 11.5**

  - [ ]* 5.4 Write property test for the preview
    - Create `tests/unit/properties/p12-preview.spec.ts` using fake URLs only.
    - **Property 12: Preview always shows every field, the mode, and the correct line count, and never the target URL**
    - **Validates: Requirements 5.4, 5.5, 7.4, 8.4**

  - [ ]* 5.5 Write unit tests for target resolution, redaction, confirmation, and sending
    - In `tests/unit/announce.spec.ts`, set both webhook variables to fake values (`https://example.invalid/webhook-real`, `https://example.invalid/webhook-test`) and mock `fetch` in every send test.
    - Cover: placeholder and unset detection, `--test` selecting the test variable, non-TTY blocking without calling the prompt, mismatch cancelling, `.env` not ignored refusing a send, and non-2xx or thrown errors being redacted.
    - _Requirements: 6.3, 6.4, 7.2, 8.5, 8.6, 8.9, 11.1, 11.2, 11.4, 11.5, 11.6_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Implement the CLI entry point `scripts/announce.ts`
  - [x] 7.1 Create `scripts/announce.ts` with an injectable `runCli`
    - Export `runCli(argv, deps)` where `deps` provides `env`, `fetch`, `isTTY`, `prompt`, `cwd`, an output writer, and `isEnvFileIgnored`, so tests can drive it with no real terminal, environment, or network. Call it from a `main()` guarded by `require.main === module`, wired to `process.argv`, `process.env`, global `fetch`, and `readline`.
    - Flow: parse args, build payload (print all errors, exit 1), print the preview, and without `--send` print "No message was sent." and exit 0. With `--send`: resolve target (exit 1 naming the variable), check `.env` is ignored (exit 1), confirm on a TTY (exit 1 on non-TTY or mismatch), send, and print "Sent." or a redacted failure. Wrap `sendPayload` in try/catch and route every message through `redactUrl`.
    - Make no request to any Jira or Atlassian host.
    - _Requirements: 1.5, 3.3, 5.1, 5.2, 5.3, 5.6, 6.1, 6.2, 6.3, 6.4, 7.1, 7.2, 7.3, 7.5, 8.4, 8.5, 8.6, 9.3_

  - [ ]* 7.2 Write property test for dry-run
    - Create `tests/unit/properties/p11-dry-run.spec.ts` with a mocked `fetch`.
    - **Property 11: Dry-run never calls fetch**
    - **Validates: Requirements 5.1, 5.2, 11.3**

  - [ ]* 7.3 Write property test for confirmation
    - Create `tests/unit/properties/p13-confirmation.spec.ts` with a mocked `fetch`.
    - **Property 13: A send occurs if and only if the confirmation response exactly equals the ticket key, on an interactive TTY**
    - **Validates: Requirements 6.2, 6.3, 7.3**

  - [ ]* 7.4 Write property test for non-interactive stdin
    - Create `tests/unit/properties/p14-non-tty.spec.ts` with a mocked `fetch`.
    - **Property 14: Non-interactive stdin always blocks a send**
    - **Validates: Requirements 6.4**

  - [ ]* 7.5 Write property test for target selection
    - Create `tests/unit/properties/p15-target-selection.spec.ts` with two distinct fake URLs and a mocked `fetch`.
    - **Property 15: The `--test` flag selects the test URL and only the test URL**
    - **Validates: Requirements 7.1, 7.5**

  - [ ]* 7.6 Write property test for unset or placeholder targets
    - Create `tests/unit/properties/p16-unset-target.spec.ts` with a mocked `fetch`.
    - **Property 16: An unset or placeholder target URL always blocks sending**
    - **Validates: Requirements 7.2, 8.5, 8.9**

  - [ ]* 7.7 Write property test for URL redaction on failure
    - Create `tests/unit/properties/p17-redaction.spec.ts` with a mocked `fetch` that returns non-2xx statuses or throws errors embedding a fake URL.
    - **Property 17: Failed sends never leak the target URL**
    - **Validates: Requirements 8.6**

  - [ ]* 7.8 Write property test for request destination
    - Create `tests/unit/properties/p18-request-destination.spec.ts` with a mocked `fetch`.
    - **Property 18: Every outgoing request targets only the resolved webhook URL**
    - **Validates: Requirements 9.3**

  - [ ]* 7.9 Write unit tests for the CLI flow
    - Create `tests/unit/announceCli.spec.ts` driving `runCli` with injected fakes. Assert preview-before-fetch ordering, no fetch in dry-run, no fetch on mismatch, no fetch on non-TTY, exit codes, and the "No message was sent." and "Sent." messages.
    - _Requirements: 5.3, 5.6, 6.3, 6.4, 7.2, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_

- [x] 8. Write the Announcement_Skill
  - [x] 8.1 Create `.kiro/skills/deployment-announcement/SKILL.md`
    - Copy the frontmatter and the Trigger, Workflow, and Report layout of `.kiro/skills/jira-userstory-to-automation/SKILL.md`. Use `name: deployment-announcement`, with the trigger "Announce BLR-1025".
    - Workflow order: read ticket (read-only Atlassian MCP tools, using the storage shape recorded in `scope-storage-notes.md`), validate the summary against `Platform Deployment vX.Y.Z` (stop and ask on mismatch or read failure), list every scope issue in Jira order with no status filtering (stop and report if the group is missing, stop and ask if it is empty), ask for any missing date, time, duration, or impact, run `npm run announce -- ...` without `--send` and show the preview verbatim, ask the user to confirm, and only then run with `--send`.
    - Constraints section: no Jira writes; never write, print, or request the real webhook URL; never add `--send` before the user confirms the preview in the current conversation; the skill never calls the webhook itself.
    - Report section: payload fields used, mode (dry-run, test, or real), and send outcome with no URL.
    - Reconcile the confirmation step with the script's TTY requirement. The script refuses `--send` when stdin is not interactive, so the skill must have the user run the final `--send` command in their own terminal and type the ticket key. It must not pipe the key into a non-TTY run.
    - _Requirements: 1.1, 1.3, 1.4, 2.1, 2.5, 2.6, 3.4, 3.5, 6.5, 6.6, 8.8, 9.1, 9.2, 10.1, 10.2, 10.3, 10.4, 10.5_

- [x] 9. Final checkpoint - Ensure all tests pass
  - Run the unit and property tests (mocked `fetch`, fake URLs only), plus `npx tsc --noEmit` if the project has a TypeScript config. Ensure all tests pass, ask the user if questions arise.

- [x] 10. Dry-run BLR-1025 and show the preview only
  - Using the application string and ordered scope issue summaries recorded in `scope-storage-notes.md` (read-only from Task 1; re-read BLR-1025 read-only if they are missing), run:
    `npm run announce -- --ticket BLR-1025 --application "<BLR-1025 summary>" --detail "<line 1>" --detail "<line 2>" ... --date "Dec 17 2026" --time "06:00 PM" --duration "2 hrs" --impact "No platform access during this deployment."`
  - Do NOT pass `--send`. Do NOT pass `--test`. Run the command exactly once, without `--send`, so the script prints the preview and "No message was sent."
  - Show the preview output to the user verbatim and stop. Do not send anything, and tell the user that a real announcement requires them to review the preview and run the `--send` command themselves.
  - Make no call to either webhook URL and no Jira write.
  - _Requirements: 3.5, 5.1, 5.2, 5.4, 5.6, 6.6, 9.2, 12.6_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability.
- Property tests are one sub-task per design property, each in its own file so they can run in parallel.
- All tests use a mocked `fetch` and fake `example.invalid` URLs. Nothing in this plan contacts a real webhook.
- Design issue found while writing tasks: the design's skill step 7 pipes the ticket key into `--send`, but the script refuses `--send` on non-interactive stdin (Requirement 6.4). Task 8.1 resolves this by having the user run the final `--send` command in their own terminal.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "3.4", "3.5", "3.6", "3.7", "3.8", "4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "4.4", "4.5", "5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["5.3", "5.4", "5.5"] },
    { "id": 7, "tasks": ["6"] },
    { "id": 8, "tasks": ["7.1"] },
    { "id": 9, "tasks": ["7.2", "7.3", "7.4", "7.5", "7.6", "7.7", "7.8", "7.9", "8.1"] },
    { "id": 10, "tasks": ["9"] },
    { "id": 11, "tasks": ["10"] }
  ]
}
```
