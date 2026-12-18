// CLI entry point for the deployment announcement script.
// Without --send nothing is sent. With --send the payload is POSTed to the webhook from .env
// only after the user types the ticket key on an interactive terminal.
// This file never contacts Jira or Atlassian.

import 'dotenv/config';
import * as readline from 'node:readline';
import {
  buildPayload,
  confirmSend,
  isEnvFileIgnored,
  parseArgs,
  redactUrl,
  renderPreview,
  resolveTarget,
  sendPayload,
  type Mode,
} from './announceLib';

export interface CliDeps {
  env: NodeJS.ProcessEnv;
  fetch: typeof fetch;
  isTTY: boolean;
  prompt: (question: string) => Promise<string>;
  cwd: string;
  write: (line: string) => void;
  isEnvFileIgnored: (cwd: string) => boolean;
}

/** Runs the CLI flow and returns the exit code. Performs no process-level I/O of its own. */
export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  const args = parseArgs(argv);

  const built = buildPayload(args);
  if (!built.ok) {
    for (const error of built.errors) deps.write(error);
    return 1;
  }

  const mode: Mode = args.test ? 'test' : args.send ? 'real' : 'dry-run';
  deps.write(renderPreview(built.payload, mode));

  if (!args.send) {
    deps.write('No message was sent.');
    return 0;
  }

  const target = resolveTarget(deps.env, { test: args.test });
  if (!target.ok) {
    deps.write(`Cannot send: ${target.missingVar} is not set in .env (or is still a placeholder).`);
    return 1;
  }

  // From here on the URL is known, so every message goes through redactUrl.
  const out = (message: string): void => deps.write(redactUrl(message, target.url));

  if (!deps.isEnvFileIgnored(deps.cwd)) {
    out('Cannot send: .env is not git-ignored. Add it to .gitignore first.');
    return 1;
  }

  const confirmation = await confirmSend({
    isTTY: deps.isTTY,
    expected: args.ticketKey,
    prompt: deps.prompt,
  });
  if (!confirmation.ok) {
    out(
      confirmation.reason === 'not-tty'
        ? 'Cannot send: confirmation requires an interactive terminal.'
        : 'Send cancelled.',
    );
    return 1;
  }

  try {
    const result = await sendPayload(deps.fetch, target.url, built.payload);
    if (!result.ok) {
      out(`Send failed: ${result.status ?? result.errorType ?? 'unknown error'}`);
      return 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    out(`Send failed: ${message}`);
    return 1;
  }

  out('Sent.');
  return 0;
}

async function main(): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const prompt = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, resolve));
  try {
    const code = await runCli(process.argv.slice(2), {
      env: process.env,
      fetch: globalThis.fetch,
      isTTY: process.stdin.isTTY === true,
      prompt,
      cwd: process.cwd(),
      write: (line) => console.log(line),
      isEnvFileIgnored,
    });
    rl.close();
    process.exit(code);
  } catch (err) {
    rl.close();
    console.error(err instanceof Error ? err.message : 'Unexpected error');
    process.exit(1);
  }
}

if (require.main === module) {
  void main();
}
