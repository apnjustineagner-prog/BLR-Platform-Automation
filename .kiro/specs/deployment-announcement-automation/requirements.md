# Requirements Document

## Introduction

This feature automates the Microsoft Teams production deployment announcement. Given a Jira deployment ticket key (for example BLR-1025 on apnsolutions.atlassian.net) and manually supplied date, time, duration and impact values, the feature builds a JSON payload in the same format as the existing Postman collection, shows a preview, and posts the payload to a Power Platform flow webhook only after explicit confirmation.

The feature has two parts: a Kiro skill (`.kiro/skills/deployment-announcement/SKILL.md`) that reads the Jira ticket through the Atlassian MCP and builds the payload, and a TypeScript script (run through an npm script such as `announce`) that defaults to dry-run, previews the payload, and posts only when an explicit send flag is given.

The payload has the shape `{ "application", "date", "time", "duration", "impact", "details" }`. The flow renders the Teams card (header "Production Deployment Notice" with the application as subtitle, greeting, DATE/TIME/DURATION columns, red IMPACT box, DEPLOYMENT DETAILS / UPDATES bullet list, and a footer with Justine Agner, Senior QA Engineer). This feature does not render the card.

The announcement reaches all team group chats. Neither spec creation nor task execution may call the real webhook.

## Glossary

- **Announcement_Script**: The TypeScript command-line script, run through the `announce` npm script, that validates input, builds and previews the payload, and optionally posts it.
- **Announcement_Skill**: The Kiro skill at `.kiro/skills/deployment-announcement/SKILL.md` that guides the agent through reading the Jira ticket and invoking the Announcement_Script.
- **Deployment_Ticket**: The Jira issue identified by the supplied ticket key (for example BLR-1025) on apnsolutions.atlassian.net.
- **Ticket_Key**: The Jira issue key in the form `<PROJECT>-<number>`, for example BLR-1025.
- **Atlassian_MCP**: The Atlassian Model Context Protocol server used to read Jira data.
- **Release_Scope_Group**: The set of issues listed under the entry "Pre: Define Release Scope - PM" on the Deployment_Ticket.
- **Scope_Issue**: A single issue in the Release_Scope_Group.
- **Application**: The `application` payload value, equal to the Deployment_Ticket summary, in the form "Platform Deployment vX.Y.Z".
- **Manual_Inputs**: The date, time, duration and impact values supplied by the user, not derived from Jira.
- **Payload**: The JSON object `{ "application", "date", "time", "duration", "impact", "details" }` sent to the webhook.
- **Details_String**: The `details` payload value, a single string of lines each beginning with "- ", joined by "\n".
- **Webhook_URL**: The Power Platform flow URL stored in the `ANNOUNCE_WEBHOOK_URL` environment variable.
- **Test_Webhook_URL**: The alternate URL stored in the optional `ANNOUNCE_TEST_WEBHOOK_URL` environment variable.
- **Dry_Run**: The default mode in which the Announcement_Script builds and previews the Payload and sends no HTTP request.
- **Preview**: The human-readable display of the Payload shown before any send.
- **Send_Confirmation**: The user typing the exact Ticket_Key at the confirmation prompt.
- **Env_File**: The `.env` file in the workspace root.

## Requirements

### Requirement 1: Application from Jira summary

**User Story:** As a QA engineer, I want the application name taken from the Jira deployment ticket, so that the announcement names the correct release.

#### Acceptance Criteria

1. WHEN a Ticket_Key is supplied, THE Announcement_Skill SHALL read the Deployment_Ticket summary through the Atlassian_MCP.
2. WHEN the Deployment_Ticket summary matches the pattern "Platform Deployment v" followed by three dot-separated numeric components, THE Announcement_Script SHALL use the summary unchanged as the Application.
3. IF the Deployment_Ticket summary does not match the pattern "Platform Deployment vX.Y.Z", THEN THE Announcement_Skill SHALL stop and ask the user how to proceed, without building a Payload.
4. IF the Deployment_Ticket cannot be read, THEN THE Announcement_Skill SHALL report the failure reason and stop without building a Payload.
5. IF the supplied Ticket_Key does not match the pattern `<PROJECT>-<number>`, THEN THE Announcement_Script SHALL exit with a non-zero code and an error message naming the invalid key.

### Requirement 2: Deployment details from release scope

**User Story:** As a QA engineer, I want the deployment details built from the release scope issues, so that the announcement lists everything included in the release.

#### Acceptance Criteria

1. WHEN the Payload is built, THE Announcement_Skill SHALL retrieve every Scope_Issue in the Release_Scope_Group in the order Jira lists them.
2. THE Announcement_Script SHALL include every Scope_Issue in the Details_String regardless of the Scope_Issue status.
3. THE Announcement_Script SHALL format each Details_String line as "- " followed by the Scope_Issue summary with the leading Jira issue key (for example "BLR-123") and its separator removed.
4. THE Announcement_Script SHALL join the Details_String lines with the "\n" character.
5. IF the Release_Scope_Group contains no Scope_Issues, THEN THE Announcement_Skill SHALL stop and ask the user how to proceed, without building a Payload.
6. IF the Release_Scope_Group cannot be located on the Deployment_Ticket, THEN THE Announcement_Skill SHALL stop and report that the group was not found, without building a Payload.
7. THE Announcement_Script SHALL exclude the Release Summary field of the Deployment_Ticket from the Payload.

### Requirement 3: Manual inputs

**User Story:** As a QA engineer, I want to supply date, time, duration and impact myself, so that the announcement reflects the agreed deployment window.

#### Acceptance Criteria

1. THE Announcement_Script SHALL accept date, time, duration and impact as Manual_Inputs.
2. THE Announcement_Script SHALL place each Manual_Input into the Payload exactly as supplied, with no reformatting.
3. IF any Manual_Input is missing or contains only whitespace, THEN THE Announcement_Script SHALL exit with a non-zero code and an error message naming each missing field.
4. THE Announcement_Skill SHALL ask the user for any Manual_Input not provided in the request.
5. THE Announcement_Skill SHALL accept the values "Dec 17 2026", "06:00 PM", "2 hrs" and "No platform access during this deployment." as the current Manual_Inputs.

### Requirement 4: Payload format

**User Story:** As a QA engineer, I want the payload to match my Postman collection format, so that the existing flow renders the card correctly.

#### Acceptance Criteria

1. THE Announcement_Script SHALL build the Payload with exactly the six keys "application", "date", "time", "duration", "impact" and "details".
2. THE Announcement_Script SHALL set each Payload value to a string.
3. WHEN the Payload is sent, THE Announcement_Script SHALL set the HTTP method to POST and the Content-Type header to "application/json".
4. WHEN the Payload is sent, THE Announcement_Script SHALL serialize the Payload as a JSON request body.

### Requirement 5: Dry-run preview

**User Story:** As a QA engineer, I want a dry-run preview by default, so that I can verify the announcement before anyone sees it.

#### Acceptance Criteria

1. THE Announcement_Script SHALL run in Dry_Run unless the `--send` flag is supplied.
2. WHILE in Dry_Run, THE Announcement_Script SHALL display the Preview and send no HTTP request.
3. THE Announcement_Script SHALL display the Preview before any HTTP request is made.
4. THE Preview SHALL show every Payload field, the target mode (dry-run, test or real), and the number of Details_String lines.
5. THE Preview SHALL omit the Webhook_URL and the Test_Webhook_URL.
6. WHEN the Announcement_Script finishes in Dry_Run, THE Announcement_Script SHALL exit with code 0 and state that no message was sent.

### Requirement 6: Explicit send confirmation

**User Story:** As a QA engineer, I want a real send to require explicit confirmation, so that I cannot message all team group chats by accident.

#### Acceptance Criteria

1. WHEN the `--send` flag is supplied, THE Announcement_Script SHALL display the Preview and then prompt the user to type the Ticket_Key.
2. WHEN the user's response to the prompt equals the Ticket_Key exactly, THE Announcement_Script SHALL treat the response as Send_Confirmation and post the Payload.
3. IF the user's response does not equal the Ticket_Key, THEN THE Announcement_Script SHALL send no HTTP request, report that the send was cancelled, and exit with a non-zero code.
4. IF the `--send` flag is supplied and standard input is not an interactive terminal, THEN THE Announcement_Script SHALL send no HTTP request and exit with a non-zero code and an error message stating that confirmation requires an interactive terminal.
5. THE Announcement_Skill SHALL ask the user for Send_Confirmation after showing the Preview and before running the Announcement_Script with the `--send` flag.
6. THE Announcement_Skill SHALL omit the `--send` flag from every run until the user has confirmed the Preview in the current conversation.

### Requirement 7: Test webhook rehearsal

**User Story:** As a QA engineer, I want to rehearse the send against a test webhook, so that I can verify delivery without notifying all team group chats.

#### Acceptance Criteria

1. WHERE the `--test` flag is supplied, THE Announcement_Script SHALL use the Test_Webhook_URL as the send target.
2. IF the `--test` flag is supplied and the Test_Webhook_URL is not set, THEN THE Announcement_Script SHALL send no HTTP request and exit with a non-zero code and an error message naming `ANNOUNCE_TEST_WEBHOOK_URL`.
3. WHERE the `--test` flag is supplied together with the `--send` flag, THE Announcement_Script SHALL require Send_Confirmation before posting to the Test_Webhook_URL.
4. WHERE the `--test` flag is supplied, THE Preview SHALL state that the target mode is test.
5. WHEN the `--test` flag is not supplied, THE Announcement_Script SHALL use the Webhook_URL as the send target.

### Requirement 8: Webhook secrecy

**User Story:** As a QA engineer, I want the webhook URL kept secret, so that nobody can post to the team chats outside this workflow.

#### Acceptance Criteria

1. THE Announcement_Script SHALL read the Webhook_URL from the `ANNOUNCE_WEBHOOK_URL` environment variable.
2. THE Announcement_Script SHALL read the Test_Webhook_URL from the `ANNOUNCE_TEST_WEBHOOK_URL` environment variable.
3. THE Env_File SHALL contain a placeholder entry for `ANNOUNCE_WEBHOOK_URL` with no real URL value.
4. THE Announcement_Script SHALL exclude the Webhook_URL and the Test_Webhook_URL from source files, the Announcement_Skill, logs, console output and error messages.
5. IF a send is requested and the send target URL is not set, THEN THE Announcement_Script SHALL send no HTTP request and exit with a non-zero code and an error message naming the missing environment variable.
6. IF an HTTP request fails or returns a non-2xx status, THEN THE Announcement_Script SHALL exit with a non-zero code and report the HTTP status or error type with the send target URL replaced by "[REDACTED]".
7. THE Env_File SHALL be listed in the workspace `.gitignore` so that Git excludes the file from commits.
8. THE Announcement_Skill SHALL instruct the agent to avoid writing, printing or requesting the real Webhook_URL value.
9. WHILE the Webhook_URL placeholder is present in the Env_File, THE Announcement_Script SHALL treat the placeholder as not set.

### Requirement 9: Jira read-only

**User Story:** As a QA engineer, I want Jira left untouched, so that running the announcement cannot change ticket data.

#### Acceptance Criteria

1. THE Announcement_Skill SHALL use only read operations of the Atlassian_MCP.
2. THE Announcement_Skill SHALL perform no edit, comment, transition, checklist tick, worklog, issue link or field update on any Jira issue.
3. THE Announcement_Script SHALL make no HTTP request to Jira.

### Requirement 10: Skill layout and npm script

**User Story:** As a QA engineer, I want the skill laid out like my other skills, so that the agent can discover and follow it consistently.

#### Acceptance Criteria

1. THE Announcement_Skill SHALL reside at `.kiro/skills/deployment-announcement/SKILL.md`.
2. THE Announcement_Skill SHALL use the frontmatter and the Trigger, Workflow and Report section layout of `.kiro/skills/jira-userstory-to-automation/SKILL.md`.
3. THE Announcement_Skill SHALL define the trigger as a request to announce a deployment for a Ticket_Key.
4. THE Announcement_Skill SHALL order its workflow as: read ticket, build Payload, show Preview, obtain Send_Confirmation, send.
5. THE Announcement_Skill SHALL end with a Report section stating the Payload fields used, the send mode, and the send outcome.
6. THE package.json SHALL define an npm script named `announce` that runs the Announcement_Script.

### Requirement 11: Tests without real webhook

**User Story:** As a QA engineer, I want automated tests that never touch the real webhook, so that development cannot notify the team group chats.

#### Acceptance Criteria

1. THE test suite SHALL verify Payload construction, Details_String formatting, Manual_Inputs validation, flag handling, confirmation handling, and URL redaction using unit tests.
2. THE test suite SHALL replace the `fetch` function with a mock in every test that exercises the send path.
3. THE test suite SHALL assert that no `fetch` call occurs in Dry_Run.
4. THE test suite SHALL assert that no `fetch` call occurs when Send_Confirmation does not equal the Ticket_Key.
5. THE test suite SHALL assert that the `fetch` mock receives method POST, the Content-Type header "application/json", and a JSON body equal to the Payload.
6. THE test suite SHALL set the webhook environment variables to non-routable fake values for every test.

### Requirement 12: Release scope storage check

**User Story:** As a QA engineer, I want the storage of the release scope on the ticket confirmed first, so that the implementation reads the right data.

#### Acceptance Criteria

1. WHEN implementation starts, THE first implementation task SHALL read BLR-1025 through the Atlassian_MCP using read operations only.
2. THE first implementation task SHALL record how "Pre: Define Release Scope - PM" is stored on BLR-1025 (for example a checklist field, a linked issue group, or child issues).
3. THE first implementation task SHALL confirm that the BLR-1025 summary matches the pattern "Platform Deployment vX.Y.Z".
4. IF the storage of the Release_Scope_Group cannot be determined from BLR-1025, THEN THE first implementation task SHALL stop and ask the user before any later task proceeds.
5. THE first implementation task SHALL perform no call to the Webhook_URL or the Test_Webhook_URL.
6. THE spec creation and task execution workflows SHALL perform no call to the real Webhook_URL.
