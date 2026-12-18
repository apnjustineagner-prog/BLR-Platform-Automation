# Scope Storage Notes (BLR-1025)

Read-only findings from the Atlassian MCP (`getJiraIssue`, `searchJiraIssuesUsingJql`) on apnsolutions.atlassian.net. No write tools and no webhook calls were used.

## BLR-1025 summary

- Actual Jira summary: `[DEPLOYMENT] [Platform] Voucher Decoupling 1.25.XX`
- This does NOT match `Platform Deployment vX.Y.Z`, and the version still has the placeholder `XX`.
- User decision (Task 1): the application string is `Platform Deployment v1.25.0`. The version comes from the ticket description (release notes path `v1.25.0`) and the fix version `[Platform] Voucher Decoupling 1.25.XX`.
- Consequence for later tasks: the skill cannot take the summary verbatim. It must derive or confirm the application string with the user. The script's `validateApplication` pattern stays as designed. Task 8.1 should say this in the skill.

## How "Pre: Define Release Scope - PM" is stored

- Storage: a row in a table inside the issue **description** field (`description`, rich text). Row label `Pre: Define Release Scope - PM`; the second column ("Document Attachment") holds Jira smart links.
- It is NOT a checklist custom field, NOT issue links (`issuelinks` is empty), and NOT child issues (`subtasks` is empty).
- The parent is epic BLR-1012 (`PG5: Voucher Decoupling`); the epic is not the scope group.
- Extraction for the skill: read `description`, find the table row whose first cell is `Pre: Define Release Scope - PM`, take the `https://apnsolutions.atlassian.net/browse/<KEY>` links in the second cell in document order, then fetch each key's summary (read-only).

## Ordered scope issues (needed by Task 10)

Order is the link order in the description row. All four are status Done; status is not filtered.

1. BLR-999: `[Platform] (Voucher Payment): Rename vc_reference_number to vcp_reference_number`
2. BLR-1007: `[Platform] (Voucher Merchant & Account Credential): Read voucher merchants and credentials from the voucher tables`
3. BLR-1010: `[Platform] (Voucher Payment): Record who approved and who generated a voucher payment`
4. BLR-1041: `[Platform] (Voucher): Connect the voucher modules to the voucher database instance`

The summaries carry no leading issue key, so `stripIssueKey` leaves them unchanged. The `[Platform] (Area):` prefix remains in the detail lines.

## Other observations

- Other rows in the same table (schedule row "Deployment schedule - PM": 12/17/2026, 6pm, 2hrs) match the manual inputs in the spec.
