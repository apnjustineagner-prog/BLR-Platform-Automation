// Pure helpers for the deployment announcement script.
// Nothing in this file contacts any webhook. isEnvFileIgnored only runs `git check-ignore`.

import { execFileSync } from 'node:child_process';

export interface ParsedArgs {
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

export interface Payload {
  application: string;
  date: string;
  time: string;
  duration: string;
  impact: string;
  details: string;
}

export type BuildResult = { ok: true; payload: Payload } | { ok: false; errors: string[] };

export type TargetResult =
  | { ok: true; url: string }
  | { ok: false; missingVar: 'ANNOUNCE_WEBHOOK_URL' | 'ANNOUNCE_TEST_WEBHOOK_URL' };

export type ConfirmResult = { ok: true } | { ok: false; reason: 'not-tty' | 'mismatch' };

export type SendResult = { ok: true } | { ok: false; status?: number; errorType?: string };

const TICKET_KEY_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/;
const APPLICATION_PATTERN = /^Platform Deployment v\d+\.\d+\.\d+$/;
// Leading "<KEY>-<number>" followed by ":" or " - " (optional surrounding whitespace for ":").
const LEADING_KEY_PATTERN = /^[A-Z][A-Z0-9]*-\d+(?:\s*:\s*|\s+-\s+)/;

export function parseTicketKey(key: string): { ok: true; key: string } | { ok: false } {
  return TICKET_KEY_PATTERN.test(key) ? { ok: true, key } : { ok: false };
}

export function validateApplication(summary: string): { ok: true; value: string } | { ok: false } {
  return APPLICATION_PATTERN.test(summary) ? { ok: true, value: summary } : { ok: false };
}

/** Removes one leading "<KEY>-<n>" plus its separator. Lines without a leading key are returned unchanged. */
export function stripIssueKey(line: string): string {
  return line.replace(LEADING_KEY_PATTERN, '');
}

export function formatDetails(rawLines: string[]): string | { error: string } {
  if (rawLines.length === 0) {
    return { error: 'No scope issues supplied: details cannot be empty' };
  }
  return rawLines.map((line) => `- ${stripIssueKey(line)}`).join('\n');
}

const MANUAL_FIELDS = ['date', 'time', 'duration', 'impact'] as const;

export function validateManualInputs(
  input: Partial<Pick<ParsedArgs, 'date' | 'time' | 'duration' | 'impact'>>,
): { ok: true } | { ok: false; missing: string[] } {
  const missing = MANUAL_FIELDS.filter((f) => {
    const v = input[f];
    return v === undefined || v === null || /^\s*$/.test(v);
  });
  return missing.length === 0 ? { ok: true } : { ok: false, missing: [...missing] };
}

const VALUE_FLAGS = ['ticket', 'application', 'date', 'time', 'duration', 'impact', 'detail'] as const;

/**
 * Parses CLI flags. Accepts either `process.argv` or just the arguments: tokens that are not
 * recognised flags (e.g. node path, script path) are ignored. Supports `--flag value` and `--flag=value`.
 * Missing flags yield empty strings; validation happens in buildPayload.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {
    ticketKey: '',
    application: '',
    date: '',
    time: '',
    duration: '',
    impact: '',
    details: [],
    send: false,
    test: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
    if (name === 'send' && eq === -1) {
      out.send = true;
      continue;
    }
    if (name === 'test' && eq === -1) {
      out.test = true;
      continue;
    }
    if (!(VALUE_FLAGS as readonly string[]).includes(name)) continue;
    let value: string;
    if (eq !== -1) {
      value = token.slice(eq + 1);
    } else if (i + 1 < argv.length) {
      value = argv[++i];
    } else {
      value = '';
    }
    switch (name) {
      case 'ticket':
        out.ticketKey = value;
        break;
      case 'detail':
        out.details.push(value);
        break;
      default:
        out[name as 'application' | 'date' | 'time' | 'duration' | 'impact'] = value;
    }
  }
  return out;
}

/** Validates every input, collecting all errors. The Payload never includes the Release Summary. */
export function buildPayload(input: ParsedArgs): BuildResult {
  const errors: string[] = [];

  if (!parseTicketKey(input.ticketKey).ok) {
    errors.push(`Invalid ticket key: "${input.ticketKey}" (expected format like BLR-1025)`);
  }
  if (!validateApplication(input.application).ok) {
    errors.push(
      `Invalid application: "${input.application}" (expected "Platform Deployment vX.Y.Z")`,
    );
  }
  const manual = validateManualInputs(input);
  if (!manual.ok) {
    errors.push(`Missing required input(s): ${manual.missing.join(', ')}`);
  }
  const details = formatDetails(input.details);
  if (typeof details !== 'string') {
    errors.push(details.error);
  }

  if (errors.length > 0 || typeof details !== 'string') {
    return { ok: false, errors };
  }
  return {
    ok: true,
    payload: {
      application: input.application,
      date: input.date,
      time: input.time,
      duration: input.duration,
      impact: input.impact,
      details,
    },
  };
}

const PLACEHOLDER_PATTERN = /^(?:<.*>|YOUR_.*|CHANGE_ME.*|TODO.*|REPLACE.*)$/i;

function isUsableUrlValue(value: string | undefined): value is string {
  if (value === undefined || value === null) return false;
  const trimmed = value.trim();
  if (trimmed === '') return false;
  return !PLACEHOLDER_PATTERN.test(trimmed);
}

/** Picks ANNOUNCE_TEST_WEBHOOK_URL with --test, otherwise ANNOUNCE_WEBHOOK_URL. Unset/blank/placeholder values count as not set. */
export function resolveTarget(env: NodeJS.ProcessEnv, flags: { test: boolean }): TargetResult {
  const missingVar = flags.test ? 'ANNOUNCE_TEST_WEBHOOK_URL' : 'ANNOUNCE_WEBHOOK_URL';
  const value = env[missingVar];
  if (!isUsableUrlValue(value)) return { ok: false, missingVar };
  return { ok: true, url: value.trim() };
}

/** Returns true when `git check-ignore -q .env` succeeds in cwd. Never reads or prints the file. */
export function isEnvFileIgnored(cwd: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '.env'], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Replaces every occurrence of `url` in `message` with "[REDACTED]". */
export function redactUrl(message: string, url: string | undefined): string {
  if (!url) return message;
  return message.split(url).join('[REDACTED]');
}

export type Mode = 'dry-run' | 'test' | 'real';

/** Renders every Payload field, the mode, and the details line count. Never receives a URL. */
export function renderPreview(payload: Payload, mode: Mode): string {
  const lineCount = payload.details.split('\n').length;
  return [
    'Announcement preview',
    `Mode: ${mode}`,
    `Application: ${payload.application}`,
    `Date: ${payload.date}`,
    `Time: ${payload.time}`,
    `Duration: ${payload.duration}`,
    `Impact: ${payload.impact}`,
    `Details (${lineCount} lines):`,
    payload.details,
  ].join('\n');
}

/** Requires an interactive TTY and a case-sensitive exact match of the typed text to `expected`. */
export async function confirmSend(opts: {
  isTTY: boolean;
  expected: string;
  prompt: (q: string) => Promise<string>;
}): Promise<ConfirmResult> {
  if (!opts.isTTY) return { ok: false, reason: 'not-tty' };
  const answer = await opts.prompt(`Type the ticket key (${opts.expected}) to confirm sending: `);
  const response = answer.replace(/\r?\n$/, '');
  return response === opts.expected ? { ok: true } : { ok: false, reason: 'mismatch' };
}

/** POSTs the payload as JSON. Thrown fetch errors propagate to the caller, who must redact the URL. */
export async function sendPayload(
  fetchImpl: typeof fetch,
  url: string,
  payload: Payload,
): Promise<SendResult> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true };
}
