---
name: jira-testcase-comment
description: Format the finalized Qase test cases as an ADF table in the Jira ticket's Test Cases field. This is step 9 of the jira-to-qase pipeline; it mirrors Qase and never regenerates cases from the ticket.
---

# Jira Test Case Output

Write the **finalized Qase test cases** back onto the source Jira ticket as an ADF table in the ticket's **Test Cases field** (`customfield_10436`). This skill is the **final formatting step (step 9) of the `jira-to-qase` pipeline** — it does not run on its own and does not generate test cases. The pipeline calls it only **after** the Qase create/update/remove changes have succeeded and the final Qase set has been validated.

Source of truth is **Qase, not the ticket.** Use the validated Qase case titles and IDs. Never regenerate cases from the ticket or add scenarios that are not in Qase.

## Destination — Test Cases field, not a comment
- Test cases go in the dedicated **Test Cases field** `customfield_10436`, NOT in a ticket comment.
- Write the field with `editJiraIssue`, setting `fields.customfield_10436` to the ADF document and `contentFormat: "adf"`.
- The field metadata reports type `textarea` but it renders ADF — you MUST send a real ADF `doc` with a `table` node. A plain string renders flat and loses the table.
- The field holds **one ADF document**. To revise, overwrite the field with the full updated document (there is no per-row/`commentId` edit). Read the current field first if you need to preserve existing content, then write the merged document back.
- Do NOT use `addCommentToJiraIssue` for test cases. (Historically these were posted as comments; current practice is the field. If a stray duplicate comment exists from the old flow, leave it unless the user asks to remove it.)

## Gate
Only write after the Qase changes are confirmed successful and the final set has been validated. If any Qase operation failed, do NOT write — report the failure instead (see `jira-to-qase` Important Rule).

## Field Layout
- **Group by test behavior — one ADF table per group**, each under its own `heading` (level 3), in this order:
  1. **Valid Tests**
  2. **Negative Tests**
  3. **Edge Cases**
  Omit any group that has no cases. Classify each case by behavior: happy-path/valid → Valid; error/validation/negative → Negative; boundary/edge → Edge.
- **Four columns per table: `Test Case Title` | `Test Data` | `Remark` | `Status`.**
  - **Column 1 (`Test Case Title`):** first paragraph = the case title in **bold** (optionally prefixed with its Qase ID); second paragraph = AC coverage, e.g. `AC: 1` or `AC: 1, 3` (use `N/A` if the case maps to no specific AC). Do NOT put Preconditions/Steps/Expected Result in this column.
  - **Column 2 (`Test Data`):** data needed to run the scenario (one item per line via `hardBreak`, or `N/A`). Safe representative values/placeholders.
  - **Column 3 (`Remark`):** single empty paragraph (blank for tester notes/evidence; a tester may later add screenshots/recordings here, sometimes spanning rows via `rowspan`).
  - **Column 4 (`Status`):** a `taskList` with two prefilled `taskItem` checkboxes — `Test Passed` (green) and `Test Failed` (red), both unchecked (`state: "TODO"`).

## Dev/Infra Tests Table (Jira-only)
For ACs with a note starting with **"For Dev Checking"** or that mention **RabbitMQ** (see `jira-to-qase` Dev/Infra ACs):
- Add a separate section **below** all QA tables: level-3 heading **Dev/Infra Tests**, then one table with the same four columns (`Test Case Title | Test Data | Remark | Status`).
- **No Qase ID** in the title cell. Bold title, then `AC: <n>` on its own paragraph.
- **Remark** is filled from the dev's unit test comment: the unit test name(s), what they cover, and the result. If no matching unit test exists, write `Gap: no matching unit test in dev comment`.
- **Status** stays unchecked (`TODO`). QA sets it. Never pre-mark a Dev/Infra row as passed.
- Rows come only from the dev's unit tests. Do not invent scenarios.
- Use the same cell shapes as the QA tables. Do not mix Dev/Infra rows into the Valid / Negative / Edge tables.
- On a rewrite of the field, keep existing Remark and Status values (read and merge first).

## ADF Rules (IMPORTANT)
The Test Cases field must be written using **ADF (`contentFormat: adf`)**, not markdown or wiki markup.

- Do NOT use markdown pipe tables or wiki `||`/`|` syntax with `contentFormat: markdown`. The markdown converter escapes line breaks (`\\` → `\\\\`) and mangles multi-line cells, so the table fails to render.
- Build a real ADF `table` node per group with four columns:
  - Header row: four `tableHeader` cells — `Test Case Title`, `Test Data`, `Remark`, `Status`.
  - One `tableRow` per test case.
- Apply color to Status labels via a `textColor` mark: green `#216e4e` (or `#00875a`) for Test Passed, red `#ae2e24` (or `#de350b`) for Test Failed.
- Give each `taskList`/`taskItem` a unique `localId` per row (e.g. `status-<key>-<n>`, `<key>-<n>-pass`, `<key>-<n>-fail`) so checkboxes render independently.
- Pass the ADF document as `fields.customfield_10436` with `contentFormat: "adf"`.

### Column 1 cell shape
```json
{ "type": "tableCell", "content": [
  { "type": "paragraph", "content": [ { "type": "text", "text": "<QASE-ID> <Expected Behavior> when <Condition>", "marks": [ { "type": "strong" } ] } ] },
  { "type": "paragraph", "content": [ { "type": "text", "text": "AC: 1, 3" } ] }
] }
```

### Status cell shape
```json
{ "type": "tableCell", "content": [
  { "type": "taskList", "attrs": { "localId": "status-<key>-<n>" }, "content": [
    { "type": "taskItem", "attrs": { "localId": "<key>-<n>-pass", "state": "TODO" }, "content": [ { "type": "text", "text": "Test Passed", "marks": [ { "type": "textColor", "attrs": { "color": "#216e4e" } } ] } ] },
    { "type": "taskItem", "attrs": { "localId": "<key>-<n>-fail", "state": "TODO" }, "content": [ { "type": "text", "text": "Test Failed", "marks": [ { "type": "textColor", "attrs": { "color": "#ae2e24" } } ] } ] }
  ] }
] }
```

### Minimal group table shape (one behavior group)
```json
{
  "type": "doc",
  "version": 1,
  "content": [
    { "type": "heading", "attrs": { "level": 3 }, "content": [ { "type": "text", "text": "Valid Tests" } ] },
    { "type": "table", "attrs": { "isNumberColumnEnabled": false, "layout": "default" },
      "content": [
        { "type": "tableRow", "content": [
          { "type": "tableHeader", "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Test Case Title", "marks": [ { "type": "strong" } ] } ] } ] },
          { "type": "tableHeader", "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Test Data", "marks": [ { "type": "strong" } ] } ] } ] },
          { "type": "tableHeader", "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Remark", "marks": [ { "type": "strong" } ] } ] } ] },
          { "type": "tableHeader", "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Status", "marks": [ { "type": "strong" } ] } ] } ] }
        ] }
      ]
    }
  ]
}
```
Append one `tableRow` per Qase case (Column 1 + Test Data + empty Remark + Status), and repeat the heading + table block for **Negative Tests** and **Edge Cases** as needed. The whole document is set as `customfield_10436`.

## Editing vs New Write
- The Test Cases field holds a single document. To revise, overwrite the field with the full updated ADF document — do not stack entries.
- Preserve any tester-added Remark content (screenshots/recordings, `rowspan`) when overwriting; read the field first and merge rather than blindly replacing if a tester has already filled it in.

## Tool Failure
If the Atlassian MCP fails, state the specific issue briefly, never fabricate content or a success status, and ask only for the minimum info needed to continue.
