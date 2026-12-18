# Deployment Announcement (Kiro + Jira + Teams)

Posts the production deployment announcement to Teams from a Jira deployment ticket.
Kiro reads the ticket (read-only), builds a preview, and you send it from your own terminal.

## One-time setup

1. Pull this repo and run `npm install`. Node 20+ is required.
2. Connect the **Atlassian MCP** in Kiro (read access to the BLR Jira project).
3. Copy `.env.example` into your local `.env` and replace both placeholders:
   - `ANNOUNCE_WEBHOOK_URL`: the real Teams webhook. Ask the team lead for it. Never commit it, paste it in chat, or put it in any other file.
   - `ANNOUNCE_TEST_WEBHOOK_URL`: a test channel webhook, used with `--test`.
4. Confirm `.env` is git-ignored: `git check-ignore .env` must print `.env`. The script refuses to send otherwise.

The skill lives at `.kiro/skills/deployment-announcement/SKILL.md`. Kiro loads it automatically from the workspace.

## Usage

1. In Kiro chat, type: `Announce BLR-1025` (replace with the deployment ticket). Add `in test mode` to target the test webhook.
2. Kiro reads the ticket and the "Pre: Define Release Scope - PM" row, then asks for anything missing: **date, time, duration, impact**.
3. Kiro shows the preview (nothing is sent) and asks you to confirm.
4. After you confirm, Kiro gives you a command ending in `--send`. Run it **in your own terminal** and type the ticket key (for example `BLR-1025`) when prompted.

Example preview command (safe, sends nothing):

```
npm run announce -- --ticket BLR-1025 --application "Platform Deployment v1.25.0" \
  --date "Dec 17 2026" --time "06:00 PM" --duration "2 hrs" \
  --impact "No platform access during this deployment." \
  --detail "First scope item" --detail "Second scope item"
```

Add `--test` to use the test webhook. Add `--send` to actually post.

## Safety rules built in

- Without `--send` the script only previews. It never calls the webhook.
- `--send` needs an interactive terminal and the exact ticket key typed back.
- Jira is only read. Kiro never edits, comments on, or transitions tickets.
- The webhook URL is never printed. Errors are redacted.
- The application string must look like `Platform Deployment vX.Y.Z`. If the ticket summary does not contain a full version, Kiro asks you to confirm one.

## Troubleshooting

| Message | Fix |
| --- | --- |
| Webhook variable not set | `.env` still has the placeholder. Fill in the real URL. |
| `.env` is not git-ignored | Add `.env` to `.gitignore`. |
| Refuses to send, not interactive | Run the `--send` command in a real terminal, not through Kiro. |
| Release scope row not found | The ticket description lacks the "Pre: Define Release Scope - PM" row. Ask the PM. |
