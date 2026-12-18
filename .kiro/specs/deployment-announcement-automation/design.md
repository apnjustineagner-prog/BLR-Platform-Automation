# Design Document

## Overview

This feature has two independent artifacts that meet only at the CLI boundary:

1. **Announcement_Skill** (`.kiro/skills/deployment-announcement/SKILL.md`) — an agent workflow document. It reads the Deployment_Ticket through the Atlassian MCP (read-only), extracts the Application and the ordered list of Scope_Issue summaries, collects the four Manual_Inputs from the user, and then runs the Announcement_Script via the `announce` npm script — first without `--send` to show the Preview, then (only after the user confirms in the conversation) with `--send` and the typed Ticket_Key piped to the confirmation prompt.
2. **Announcement_Script** (`scripts/announce.ts`, run as `npm run announce --`) — a pure-logic-first TypeScript CLI. It takes the application, scope issue summaries (or pre-formatted detail lines), and the four manual inputs as flags, builds the Payload, renders the Preview, and — only with `--send` plus a correct typed confirmation on an interactive TTY — POSTs it to the webhook resolved from `.env`.

The skill never parses Jira's internal representation of "Pre: Define Release Scope - PM" itself in a way that's hard-coded into the script; the script receives already-extracted issue summaries as plain strings from the CLI arguments. This keeps the script runnable and testable with no MCP/Jira dependency at all, and keeps the ticket-shape question (resolved by the first implementation task, Requirement 12) isolated to the skill's reading step and to one pure parsing/formatting function with a stable signature, so the real source format can be plugged in without touching the HTTP, confirmation, or payload logic.

## Architecture

```
┌─────────────────────────────┐
│ Announcement_Skill (agent)  │
│ .kiro/skills/deployment-    │
│ announcement/SKILL.md       │
│                              │
│ 1. Read Deployment_Ticket   │
│    via Atlassian MCP (RO)   │
│ 2. Validate summary pattern │
│ 3. Extract Scope_Issue list │
│ 4. Ask user for 4 manual    │
│    inputs                   │
│ 5. Run announce (no --send) │
│ 6. Show Preview to user,    │
│    get confirmation         │
│ 7. Hand the --send command  │
│    to the user (own TTY)    │
└──────────────┬───────────────┘
               │ spawns (npm run announce --)
               ▼
┌─────────────────────────────────────────────────────────┐
│ Announcement_Script  scripts/announce.ts (entry point)   │
│                                                           │
│  parseArgs()        → ScriptInput                        │
│  buildPayload()      ScriptInput → Payload | ValidationError│
│  formatDetails()     ScopeIssueLine[] → string            │
│  renderPreview()     Payload, Mode → string                │
│  resolveTarget()     env, flags → TargetUrl | TargetError  │
│  confirmSend()       TTY, ticketKey → boolean               │
│  sendPayload()       Payload, TargetUrl → Result            │
└───────────────────────────────────────────────────────────┘
```

All functions below `parseArgs` are pure or take their side-effecting dependencies (TTY streams, `fetch`, `process.env`) as parameters, so every branch is unit-testable without a real terminal, environment, or network call.

## Components and Interfaces

### 1. CLI entry point — `scripts/announce.ts`

Invoked as:

```bash
npm run announce -- \
  --ticket BLR-1025 \
  --application "Platform Deployment v2.14.0" \
  --date "Dec 17 2026" --time "06:00 PM" --duration "2 hrs" \
  --impact "No platform access during this deployment." \
  --detail "Fix payment link expiry bug" \
  --detail "Add SSS biller validation" \
  [--send] [--test]
```

- `--detail` is repeatable; one per Scope_Issue, already stripped of the leading key by the skill (see `stripIssueKey` below — exposed so the skill/script agree on the exact stripping rule, but the script accepts pre-stripped lines too since `stripIssueKey` is idempotent on a string with no leading key).
- `package.json` gains:
  ```json
  "scripts": { "announce": "ts-node scripts/announce.ts" }
  ```
  consistent with the existing `ts-node` devDependency and no new dependency.

### 2. Argument parsing — `parseArgs(argv: string[]): ParsedArgs`

```ts
interface ParsedArgs {
  ticketKey: string;
  application: string;
  date: string;
  time: string;
  duration: string;
  impact: string;
  details: string[]; // one raw line per Scope_Issue, in order
  send: boolean;
  test: boolean;
}
```

Missing required flags produce a `ParsedArgs` with empty-string fields; validation (Requirement 3.3) happens in `buildPayload`, not here, so the "name every missing field" error has one implementation.

### 3. Ticket key validation — `parseTicketKey(key: string): { ok: true; key: string } | { ok: false }`

Regex: `/^[A-Z][A-Z0-9]*-\d+$/`. Used for both CLI validation (Requirement 1.5) and as the exact string the confirmation prompt must match (Requirement 6).

### 4. Application validation — `validateApplication(summary: string): { ok: true; value: string } | { ok: false }`

Regex: `/^Platform Deployment v\d+\.\d+\.\d+$/`. Pure; the skill calls the equivalent check itself before ever invoking the script (Requirement 1.3), and the script re-validates defensively (Requirement 1.2) since it has no way to know the skill checked.

### 5. Detail line parsing boundary — `stripIssueKey(line: string): string`

```ts
// Removes a leading "<KEY>-<number><sep>" (sep = ":" or " - ", optional
// surrounding whitespace) from a single scope-issue summary line.
// Idempotent: a line with no leading key is returned unchanged.
function stripIssueKey(line: string): string;
```

This is the single pluggable seam referenced in Requirement 12. It knows nothing about Jira's checklist/linked-issue/child-issue representation — it only operates on a flat `string[]` of already-fetched summaries (`[ticketKey.title]`-shaped strings), which is what the skill's MCP read ultimately produces regardless of which structure the ticket turns out to use. If the first implementation task finds the group stored as, for example, a checklist custom field whose items are `"BLR-456: Fix X"` strings, no script change is needed. If it turns out to need a different extraction (e.g. linked issues with separate key/summary fields), only the skill's extraction step changes — this function's contract (`string → string`) does not.

### 6. Details formatting — `formatDetails(lines: string[]): string | { error: string }`

```ts
function formatDetails(rawLines: string[]): string | { error: string };
```

- Returns `{ error: ... }` when `rawLines.length === 0` (Requirement 2.5 — the *script* refuses; the *skill* is the one that asks the user, per 2.5's wording, by checking before it ever calls the script with zero `--detail` flags).
- Otherwise maps each line through `stripIssueKey`, prefixes `"- "`, and joins with `"\n"`.

### 7. Manual input validation — `validateManualInputs(input: Pick<ParsedArgs, 'date'|'time'|'duration'|'impact'>): { ok: true } | { ok: false; missing: string[] }`

A field is missing if it is `undefined`, `""`, or whitespace-only (`/^\s*$/`). `missing` lists field names in a fixed order (`date, time, duration, impact`) for a deterministic error message.

### 8. Payload construction — `buildPayload(input: ParsedArgs): { ok: true; payload: Payload } | { ok: false; errors: string[] }`

```ts
interface Payload {
  application: string;
  date: string;
  time: string;
  duration: string;
  impact: string;
  details: string;
}
```

Orchestrates `parseTicketKey`, `validateApplication`, `validateManualInputs`, and `formatDetails`, collecting every error (not just the first) into `errors` so the CLI can report all problems in one run. Key order is fixed by the object literal and never varies with input (Requirement 4.1).

### 9. Env resolution — `resolveTarget(env: NodeJS.ProcessEnv, flags: { test: boolean }): { ok: true; url: string } | { ok: false; missingVar: string }`

```ts
const PLACEHOLDER_PATTERN = /^\s*(|<.*>|YOUR[_-].*|TODO.*|CHANGE[_-]ME.*|REPLACE.*)\s*$/i;

function isUnset(value: string | undefined): boolean {
  return value === undefined || PLACEHOLDER_PATTERN.test(value);
}
```

- `flags.test` → variable name `ANNOUNCE_TEST_WEBHOOK_URL`; else `ANNOUNCE_WEBHOOK_URL`.
- If `isUnset(env[name])`, returns `{ ok: false, missingVar: name }` (Requirements 7.2, 8.5, 8.9).
- Never returns the URL in a logged form elsewhere — callers hold it only long enough to pass to `sendPayload`.

### 10. Git-ignore guard — `isEnvFileIgnored(cwd: string): boolean`

Runs `git check-ignore -q .env` (via `child_process.execFileSync`, swallowing a non-zero exit as "not ignored") before any `--send` path proceeds. If the Env_File is not git-ignored, the script exits non-zero with an error that does not print the file's contents (Requirement 8.7 inferred guard — "refuse if .env not git-ignored"). This check is skipped for dry-run, since dry-run makes no request and the check only gates a real/test send.

### 11. Preview rendering — `renderPreview(payload: Payload, mode: 'dry-run' | 'test' | 'real'): string`

Prints every Payload field, the literal `mode` string, and `payload.details.split('\n').length`. Never receives or reads a URL, so there is nothing to redact (Requirement 5.5 is true by construction, not by scrubbing).

### 12. Send confirmation — `confirmSend(opts: { isTTY: boolean; expected: string; prompt: (q: string) => Promise<string> }): Promise<{ ok: true } | { ok: false; reason: 'not-tty' | 'mismatch' }>`

- `!isTTY` → `{ ok: false, reason: 'not-tty' }` without calling `prompt` (Requirement 6.4).
- Otherwise awaits `prompt(...)`; compares the trimmed-of-trailing-newline response to `expected` with exact (case-sensitive, no trimming of internal content) string equality.

### 13. Sending — `sendPayload(fetchImpl: typeof fetch, url: string, payload: Payload): Promise<{ ok: true } | { ok: false; status?: number; errorType?: string }>`

```ts
const res = await fetchImpl(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});
if (!res.ok) return { ok: false, status: res.status };
return { ok: true };
```

Network/throw errors are caught by the caller and converted to `{ ok: false, errorType: ... }`. `fetchImpl` is injected so tests substitute a mock and production code passes the global `fetch` (Node 20+, matching `@types/node ^20`).

### 14. Error/redaction helper — `redactUrl(message: string, url: string | undefined): string`

Replaces every occurrence of `url` inside `message` with `"[REDACTED]"` before the message is logged (Requirement 8.6). Called at every catch site around `sendPayload`, not just HTTP-status failures, since thrown `fetch` errors (DNS, TLS, timeout) commonly interpolate the URL into `error.message`.

### 15. Main flow — `main()`

```
args = parseArgs(process.argv)
built = buildPayload(args)
if !built.ok -> print errors, exit 1

print renderPreview(built.payload, args.test ? 'test' : (args.send ? 'real' : 'dry-run'))

if !args.send:
  print "No message was sent."
  exit 0

target = resolveTarget(process.env, { test: args.test })
if !target.ok -> print error naming target.missingVar, exit 1

if !isEnvFileIgnored(cwd) -> print refusal, exit 1

confirmation = await confirmSend({ isTTY: process.stdin.isTTY === true, expected: args.ticketKey, prompt: readlineQuestion })
if !confirmation.ok:
  if confirmation.reason === 'not-tty': print "confirmation requires an interactive terminal", exit 1
  else: print "Send cancelled.", exit 1

result = await sendPayload(fetch, target.url, built.payload)
if !result.ok:
  print redactUrl(`Send failed: ${result.status ?? result.errorType}`, target.url)
  exit 1

print "Sent."
exit 0
```

### 16. Announcement_Skill — `.kiro/skills/deployment-announcement/SKILL.md`

Follows the frontmatter/Trigger/Workflow/Report layout of `.kiro/skills/jira-userstory-to-automation/SKILL.md`:

- **Frontmatter**: `name: deployment-announcement`, `description` stating it announces a production deployment from a Jira ticket via Teams, read-only against Jira.
- **Trigger**: e.g. "Announce BLR-1025", "Send the deployment announcement for BLR-1025".
- **Workflow** (matching Requirement 10.4's order):
  1. Read the Deployment_Ticket via Atlassian MCP (read-only tools only: get/search, never edit/comment/transition).
  2. Validate the summary against `Platform Deployment vX.Y.Z`; if it doesn't match, stop and ask the user how to proceed.
  3. Locate "Pre: Define Release Scope - PM" and list every Scope_Issue under it in Jira's order; if the group is missing, stop and report; if it has zero issues, stop and ask the user. Never filter by status.
  4. Ask the user for date, time, duration, impact (any not already supplied in the request).
  5. Run `npm run announce -- --ticket <key> --application "<summary>" --detail "<line1>" --detail "<line2>" ... --date "<d>" --time "<t>" --duration "<dur>" --impact "<impact>"` (no `--send`, optionally `--test`) and show the user the resulting Preview verbatim.
  6. Ask the user to confirm the Preview. Do not add `--send` until the user confirms in this conversation.
  7. Because the script refuses `--send` on non-interactive stdin (Requirement 6.4), the skill does not pipe the key. It gives the user the exact `npm run announce -- ... --send` command to run in their own terminal, where the user types the Ticket_Key at the prompt.
- **Constraints** section: never perform a Jira write operation; never print, log, or ask the user for the real webhook URL; never run with `--send` before the user has confirmed the Preview in the current conversation; the skill never calls the webhook directly — only the script does.
- **Report**: states which Payload fields were used (application, date/time/duration/impact, number of detail lines), the mode (dry-run/test/real), and the send outcome (not sent / sent / cancelled / failed, with no URL).

## Data Models

```ts
// scripts/announce.ts (or scripts/announceLib.ts if split for testability)

interface ParsedArgs {
  ticketKey: string;
  application: string;
  date: string;
  time: string;
  duration: string;
  impact: string;
  details: string[];
  send: boolean;
  test: boolean;
}

interface Payload {
  application: string;
  date: string;
  time: string;
  duration: string;
  impact: string;
  details: string;
}

type BuildResult =
  | { ok: true; payload: Payload }
  | { ok: false; errors: string[] };

type TargetResult =
  | { ok: true; url: string }
  | { ok: false; missingVar: 'ANNOUNCE_WEBHOOK_URL' | 'ANNOUNCE_TEST_WEBHOOK_URL' };

type ConfirmResult =
  | { ok: true }
  | { ok: false; reason: 'not-tty' | 'mismatch' };

type SendResult =
  | { ok: true }
  | { ok: false; status?: number; errorType?: string };
```

File layout:

- `scripts/announce.ts` — CLI entry (`main()`, `process.argv`/`process.env`/`process.exit` wiring, the only file that touches real I/O at module scope).
- `scripts/announceLib.ts` — every function in Components 2–14 above, all pure or dependency-injected, imported by both `announce.ts` and its tests.
- `tests/unit/announce.spec.ts` — unit tests for `announceLib.ts`, run via `npx playwright test tests/unit/announce.spec.ts --project=api` or a plain `ts-node`/Playwright-test-runner unit target consistent with how `tests/api/` already runs without a browser. (Playwright's test runner supports pure-logic specs; no new test framework dependency is introduced.)

## Error Handling

| Condition | Requirement | Exit behavior |
|---|---|---|
| Invalid `--ticket` format | 1.5 | Non-zero, message names the invalid key |
| Application summary doesn't match pattern (script-side defensive check) | 1.2/1.3 | Included in `buildPayload` errors, non-zero |
| Zero `--detail` flags | 2.5 | Non-zero, `formatDetails` error surfaced (skill is expected to never reach this because it stops earlier, but the script still guards it) |
| Missing/whitespace manual input(s) | 3.3 | Non-zero, names every missing field |
| `--test` without `ANNOUNCE_TEST_WEBHOOK_URL` set/non-placeholder | 7.2 | Non-zero, names `ANNOUNCE_TEST_WEBHOOK_URL`, no fetch |
| Send target unset/placeholder | 8.5, 8.9 | Non-zero, names the missing var, no fetch |
| `.env` not git-ignored and a send was requested | inferred guard | Non-zero, refusal message, no fetch |
| `--send` on non-TTY stdin | 6.4 | Non-zero, "confirmation requires an interactive terminal", no fetch |
| Confirmation response ≠ Ticket_Key | 6.3 | Non-zero, "Send cancelled.", no fetch |
| HTTP non-2xx or thrown fetch error | 8.6 | Non-zero, status/error type reported, URL replaced with `[REDACTED]` |
| Dry-run, all valid | 5.6 | Exit 0, "No message was sent." |
| Successful send | — | Exit 0, "Sent." |

All error paths that could include a URL route through `redactUrl` before being printed; `renderPreview` never receives a URL so it cannot leak one.

## Testing Strategy

**Unit tests** (`tests/unit/announce.spec.ts`), all against `announceLib.ts` with `fetch` always mocked (Requirement 11.2) and `ANNOUNCE_WEBHOOK_URL`/`ANNOUNCE_TEST_WEBHOOK_URL` set to non-routable fake values such as `https://example.invalid/webhook-real` and `https://example.invalid/webhook-test` in every test (Requirement 11.6):

- Example: `validateManualInputs` accepts the current literal values ("Dec 17 2026", "06:00 PM", "2 hrs", "No platform access during this deployment.") (Requirement 3.5).
- Example: dry-run prints the preview before any fetch call is made, and in a defined order (Requirement 5.3).
- Example: `--test` without `ANNOUNCE_TEST_WEBHOOK_URL` exits non-zero naming the variable, no fetch call (Requirement 7.2).
- Example: non-TTY with `--send` exits non-zero without calling `prompt` or `fetch` (Requirement 6.4).
- Example: `.env` not git-ignored refuses a `--send` run with no fetch call.
- Property tests (`fast-check`, added as a new devDependency since none of the existing deps provide PBT; Playwright's test runner hosts the `test()` blocks) — each run ≥100 iterations, one per property listed below.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Application pattern acceptance is exact

For any string, `validateApplication` accepts it if and only if it matches `Platform Deployment v` followed by three dot-separated non-negative integers, and when accepted, returns the string unchanged.

**Validates: Requirements 1.2, 1.3**

### Property 2: Ticket key validation is exact

For any string, `parseTicketKey` accepts it if and only if it matches `<PROJECT>-<number>` (one or more uppercase letters/digits starting with a letter, a hyphen, one or more digits), and the CLI exits non-zero naming the key whenever it is rejected.

**Validates: Requirements 1.5**

### Property 3: Details preserve every scope issue in order, regardless of status

For any non-empty list of scope-issue summary lines (including lines with arbitrary status-like text), `formatDetails` produces exactly one output line per input line, in the same order, with no line dropped or added.

**Validates: Requirements 2.1, 2.2**

### Property 4: Detail line formatting strips the key and adds the bullet

For any scope-issue summary line optionally prefixed with `"<KEY>-<number>"` followed by `":"` or `" - "` and optional whitespace, the corresponding output line equals `"- "` concatenated with the remainder of the input with the leading key/separator removed, and does not begin with a Jira issue key followed by that separator.

**Validates: Requirements 2.3**

### Property 5: Details join round-trips on newline

For any non-empty list of formatted detail lines, splitting `formatDetails`'s output on `"\n"` yields back exactly that list of lines, and the output contains no leading or trailing empty line.

**Validates: Requirements 2.4**

### Property 6: Empty scope rejected

For any call to `formatDetails` with an empty list, the result is an error and no Payload is built from it.

**Validates: Requirements 2.5**

### Property 7: Manual inputs pass through verbatim

For any four non-blank strings (including ones containing punctuation, unicode, and internal whitespace) supplied as date, time, duration, and impact, `buildPayload`'s resulting Payload has those exact fields with no reformatting, trimming, or case change.

**Validates: Requirements 3.2**

### Property 8: Missing or blank manual inputs are all named

For any subset of {date, time, duration, impact} set to missing, empty, or whitespace-only, `validateManualInputs` reports exactly that subset as missing (no false positives, no omissions), and the CLI exits non-zero.

**Validates: Requirements 3.3**

### Property 9: Payload always has exactly six string-valued keys in fixed order

For any valid combination of application, manual inputs, and non-empty detail lines, the built Payload's own enumerable keys are exactly `["application", "date", "time", "duration", "impact", "details"]` in that order, and every value is a string.

**Validates: Requirements 4.1, 4.2, 2.7**

### Property 10: Sent requests always use POST, JSON content type, and a body that round-trips to the Payload

For any valid Payload (including ones with newlines, quotes, and unicode inside `details` or `impact`), when `sendPayload` is invoked, the mocked fetch call's method is `"POST"`, its `Content-Type` header is `"application/json"`, and `JSON.parse(call.body)` deep-equals the original Payload.

**Validates: Requirements 4.3, 4.4, 11.5**

### Property 11: Dry-run never calls fetch

For any valid CLI input where `--send` is absent, regardless of `--test` or the values of any field, no fetch call occurs and the process exits 0.

**Validates: Requirements 5.1, 5.2, 11.3**

### Property 12: Preview always shows every field, the mode, and the correct line count, and never the target URL

For any valid Payload, mode, and any configured (fake) webhook/test URLs, `renderPreview`'s output contains the literal value of every Payload field, the literal mode string, a count equal to the number of `"\n"`-separated lines in `details`, and does not contain either configured URL string.

**Validates: Requirements 5.4, 5.5, 7.4, 8.4**

### Property 13: A send occurs if and only if the confirmation response exactly equals the ticket key, on an interactive TTY

For any ticket key and any user response string, with `isTTY` true, `confirmSend` succeeds if and only if the response is exactly equal (character for character) to the ticket key; on success exactly one fetch call is made and the process exits 0, and on failure no fetch call is made and the process exits non-zero.

**Validates: Requirements 6.2, 6.3, 7.3**

### Property 14: Non-interactive stdin always blocks a send

For any CLI input with `--send` present and `isTTY` false, no prompt is issued, no fetch call occurs, and the process exits non-zero.

**Validates: Requirements 6.4**

### Property 15: The `--test` flag selects the test URL and only the test URL

For any two distinct non-placeholder fake URLs assigned to `ANNOUNCE_WEBHOOK_URL` and `ANNOUNCE_TEST_WEBHOOK_URL`, a run with `--test --send` and correct confirmation sends to the test URL and never to the real URL, and a run with `--send` alone (no `--test`) sends to the real URL and never to the test URL.

**Validates: Requirements 7.1, 7.5**

### Property 16: An unset or placeholder target URL always blocks sending

For any value of the relevant environment variable drawn from {undefined, empty string, whitespace-only, a placeholder like `<URL>` / `YOUR_URL_HERE` / `CHANGE_ME`}, `resolveTarget` reports it as not set, no fetch call occurs, and the process exits non-zero naming that variable.

**Validates: Requirements 7.2, 8.5, 8.9**

### Property 17: Failed sends never leak the target URL

For any target URL and any failure mode (HTTP status 300–599, or a thrown error whose message embeds the URL), the text printed by the CLI after the failure does not contain the URL substring, contains `"[REDACTED]"` in its place, and the process exits non-zero.

**Validates: Requirements 8.6**

### Property 18: Every outgoing request targets only the resolved webhook URL

For any sequence of CLI runs against the mocked fetch, every fetch call's URL argument equals the URL returned by `resolveTarget` for that run's flags, and no call is made to any Jira/Atlassian host.

**Validates: Requirements 9.3**

## Open Items Resolved by Implementation

Per Requirement 12, the first implementation task reads BLR-1025 through the Atlassian MCP (read-only) to determine how "Pre: Define Release Scope - PM" is stored (checklist field, linked-issue group, or child issues) and confirms the summary matches `Platform Deployment vX.Y.Z`. This design anticipates any of those shapes by keeping the skill's extraction step (MCP read → flat `string[]` of summary lines) fully decoupled from `announceLib.ts`, which only ever consumes that flat list. If the storage cannot be determined, the task stops and asks before any later task proceeds, and performs no call to either webhook URL.
