// global-teardown.ts
//
// ═══════════════════════════════════════════════════════════════════════════
// GLOBAL TEARDOWN - CLEANUP AFTER ALL TESTS
// ═══════════════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Runs ONCE after all test workers finish
//   Locally the session file is KEPT so the next run reuses it (auth.setup
//   checks it's still valid first). In CI it's deleted for security.
//
// RUNS:
//   Automatically after all tests complete
//   Configured in playwright.config.ts → globalTeardown
//
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'fs';
import path from 'path';
import { activeAccount } from './utils/accounts';

// Session file for the account this run used (TEST_ACCOUNT).
const STORAGE_FILE = path.resolve(process.cwd(), activeAccount().storageStateFile);

async function globalTeardown() {
  // Kept locally so the next run (and `npx playwright codegen
  // --load-storage=storageState.json <url>`) can reuse it.
  if (!process.env.CI) {
    console.log('[global-teardown] Session kept for reuse (set FRESH_LOGIN=1 to force a new login).');
    return;
  }
  if (fs.existsSync(STORAGE_FILE)) {
    fs.unlinkSync(STORAGE_FILE);
    console.log('[global-teardown] storageState.json deleted.');
  }
}

export default globalTeardown;
