---
name: jira-userstory-to-automation
description: Build Playwright automation directly from a Jira user story and its Acceptance Criteria (AC). Reads the ticket, maps each AC to a test, confirms the plan with the user, then writes the spec, page object, and data following the project's playwright-automation steering. Use when asked to automate a ticket, e.g. "Automate BLR-1234".
---
# Jira User Story to Automation

Automation is derived from the ticket's User Story and AC. The AC is the source of truth. Code conventions (structure, page objects, timeouts, secrets, reporting) live in `.kiro/steering/playwright-automation.md`. Follow them and do not repeat them here.

## Trigger
- `Automate BLR-1234`
- `Create automation for this ticket: <Jira link>`
- `Automate AC 2 and 3 of BLR-1234`

Only write tests when the user asks for them in this way.

## Workflow

1. **Read the ticket.** Use the Atlassian MCP. Fetch the Description/User Story, the AC (check both the dedicated AC field and the Description), business rules, comments, and relevant attachments (Figma, screenshots). Never automate from the title alone and never invent behavior the ticket does not state.
2. **Build an AC traceability list.** Number each AC. For each one, record the actor (account/role), the area (UI, API, or both), the action, and the observable expected result.
3. **Check sufficiency.** If an AC is vague, not observable, or has no stated expected result, list the gap and ask the user. Do not guess values, messages, or rules.
4. **Classify each AC.**
   - **Automate**: observable through the UI or API.
   - **Manual only**: needs email/SMS outside the inbox helpers, third-party systems, visual judgement, or unavailable data. State why.
   - **Dev/unit**: verified by the dev's unit tests. Skip.
5. **Check existing coverage.** Search `tests/`, `pages/`, `utils/` for the same area. Reuse page objects, `*Helpers.ts`, and `*Data.ts`. Extend them instead of creating duplicates. Do not refactor unrelated code.
6. **Explore the real behavior when selectors or flows are unknown.** Use the Playwright MCP against the test environment with the account the AC names. Rules:
   - Never pay or submit irreversible transactions while exploring. Probe one data item at a time and ask before using more.
   - If login/setup fails once, stop and tell the user (see the steering about account lockout).
   - Never print secrets.
7. **Present the plan and wait for approval.** Show a table: AC # | Test title | Account/project | UI or API | Data needed | Automate / Manual / Dev. Include the target file paths (new or extended). Flag data that will be consumed (e.g. PRNs that can be paid only once).
8. **Implement after approval.**
   - Title each test with the ticket ID and AC number, e.g. `BLR-1234 AC2: <behavior>`, so every AC maps to a test. One behavior per test.
   - Assert exactly what the AC states (text, amount, status, column, error). Do not weaken an assertion to make a test pass. If the product contradicts the AC, keep the assertion and report it as a product defect in the file header.
   - Cover the negative and edge cases only when the AC states them.
   - Put the test case text (title, preconditions, steps, expected) in the start-of-test screenshot, and add checkpoint screenshots with `attachScreenshot` or `potShot`, as the steering describes.
   - Do not add Qase reporting.
   - File header: ticket ID, AC numbers covered, run command, known defects.
9. **Verify.** Run `npm run format`, then run the new spec on the right project (`--project=chromium-<key>` or `--project=api`, with `--retries=0` while developing). Fix flaky selectors by waiting on the specific response or element, not by adding sleeps. Report any failure honestly, and distinguish test bugs from product defects.
10. **Report.** Give the AC coverage result: for each AC, Automated (test name, pass/fail), Manual only (reason), or Dev/unit. List files changed and the run command. Do not post to Jira unless the user asks.

## Rules
- Never mark an AC as covered unless a test asserts its expected result.
- Never leave an AC unmentioned in the report.
- Ask before using up limited test data or changing shared files such as `playwright.config.ts` and `utils/accounts.ts`.
- Do not commit or push unless asked.
