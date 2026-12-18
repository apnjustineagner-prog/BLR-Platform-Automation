---
name: deployment-announcement
description: Announce a production deployment to Teams from a Jira deployment ticket. Reads the ticket and its release scope (read-only), collects the date, time, duration and impact, runs the announce script as a preview, and after the user confirms, gives the user the --send command to run in their own terminal. Use when asked to announce a deployment, e.g. "Announce BLR-1025".
---
# Deployment Announcement

The announcement is built from the deployment ticket (application and scope) plus four manual inputs. The script `scripts/announce.ts` (`npm run announce --`) builds the payload, shows the preview, and is the only thing that ever calls the webhook. This skill never calls the webhook and never writes to Jira.

## Trigger
- `Announce BLR-1025`
- `Send the deployment announcement for BLR-1025`
- `Announce BLR-1025 in test mode` (adds `--test`)

## Workflow

1. **Read the ticket (read-only).** Use only Atlassian MCP read tools (`getJiraIssue`, `searchJiraIssuesUsingJql`). Never use edit, comment, transition, worklog, or link tools. Validate the key against `^[A-Z][A-Z0-9]*-\d+$`.
2. **Determine the application string.** It must match `Platform Deployment vX.Y.Z` (digits only).
   - If the ticket summary already matches, use it unchanged.
   - If it does not (BLR-1025's summary is `[DEPLOYMENT] [Platform] Voucher Decoupling 1.25.XX`), derive `vX.Y.Z` from the description (for example the release notes path `v1.25.0`) and build `Platform Deployment vX.Y.Z`. Show the derived value and the source to the user and ask them to confirm it. Do not use a placeholder such as `XX`.
   - If no full `vX.Y.Z` can be found, stop and ask the user for the application string.
3. **Extract the release scope.** The scope is a table row in the ticket **description** whose first cell is `Pre: Define Release Scope - PM`. It is not a custom field, issue link, or subtask.
   - Take the `https://apnsolutions.atlassian.net/browse/<KEY>` smart links in that row's second cell, in document order.
   - Fetch each key's summary (read-only).
   - If the row is missing, stop and report that the group was not found.
   - If the row has no issues, stop and ask the user.
   - List every scope issue in Jira order. Do not filter or skip by status.
   - Use each summary as one `--detail` value. If a summary starts with its issue key and `:` or ` - `, the script strips it, so pass it as is.
4. **Ask for missing manual inputs.** Date, time, duration, and impact. Ask only for those not already given. Pass the user's values verbatim. The ticket's "Deployment schedule - PM" row may be offered as a suggestion, but the user decides.
5. **Run the preview.** Run without `--send`:
   `npm run announce -- --ticket <KEY> --application "<application>" --date "<d>" --time "<t>" --duration "<dur>" --impact "<impact>" --detail "<line1>" --detail "<line2>" ...`
   Add `--test` only if the user asked for test mode. Show the script's preview output verbatim.
6. **Ask the user to confirm** the preview. Do not proceed on silence or ambiguity. If they want changes, update the inputs and re-run the preview.
7. **Hand over the send command.** Only after the user confirms in this conversation, give them the same command with `--send` added. The script refuses `--send` when stdin is not an interactive terminal, so the user must run it in their own terminal and type the ticket key at the prompt. Never pipe or echo the key into the command, and never run `--send` yourself.

## Constraints
- No Jira writes of any kind.
- Never write, print, log, or ask for the real webhook URL. It lives in `.env` (`ANNOUNCE_WEBHOOK_URL`, `ANNOUNCE_TEST_WEBHOOK_URL`). Do not read `.env`.
- Never add `--send` to a command before the user has confirmed the preview in the current conversation, and never execute a `--send` command.
- The skill never calls the webhook. Only the script does.
- If the script reports an error, show it and fix the inputs. Do not work around its checks.

## Report
- Payload fields used: application (and where it came from), date, time, duration, impact, number of detail lines.
- Mode: dry-run, test, or real.
- Outcome: preview shown, confirmed or not, send command handed to the user, or the result the user reports (sent, cancelled, failed). Never include a URL.
