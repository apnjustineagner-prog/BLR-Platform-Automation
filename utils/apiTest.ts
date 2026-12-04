// utils/apiTest.ts
//
// ==============================================================================
// API TEST FIXTURE — REQUEST/RESPONSE SCREENSHOT EVIDENCE
// ==============================================================================
//
// API specs have no page to screenshot, so this fixture builds one: after every
// test it renders the calls the test made through BillerooApi (method, path,
// query, request body, status, response body, time) as an evidence page and
// screenshots it with attachScreenshot():
//
//   screenshots/<spec-slug>/<test-title>-api.png   + HTML report + Qase
//
// Only the VALIDATE, PAY and GENERATE calls are shown (EVIDENCE_PATHS) — biller lists,
// generate, wallet balance etc. are left out. Tests with neither get no
// screenshot. The full list of calls is still attached as api-calls.json.
// Calls made in beforeAll show up in the first test's screenshot.
// The Authorization value is never recorded or shown.
//
// USAGE: import { test, expect } from '../../utils/apiTest' instead of
// '@playwright/test'. Nothing else changes.
//
// ==============================================================================
import { test as base, expect, type Browser, type TestInfo } from '@playwright/test';
import { apiCallLog, BILLEROO_API_BASE, type ApiCall } from './billerooApi';
import { attachScreenshot } from './attachScreenshot';

export { expect };

// Display-only shortening; api-calls.json keeps everything.
const MAX_ARRAY_ITEMS = 10;

// Calls worth a screenshot: POST /validate, /v2/validate, /pay, /v2/pay, and
// /generate (Individual falls back to it when its PRN list is empty).
const EVIDENCE_PATHS = /^\/((v2\/)?(validate|pay)|generate)$/;
const MAX_STRING = 200;

function shortenJwt(s: string): string {
  return s.replace(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, (jwt) => `${jwt.slice(0, 16)}…${jwt.slice(-8)}`);
}

function forDisplay(v: unknown): unknown {
  if (typeof v === 'string') {
    const s = shortenJwt(v);
    return s.length > MAX_STRING ? `${s.slice(0, MAX_STRING)}… (${s.length} chars)` : s;
  }
  if (Array.isArray(v)) {
    const shown = v.slice(0, MAX_ARRAY_ITEMS).map(forDisplay);
    if (v.length > MAX_ARRAY_ITEMS) shown.push(`… ${v.length - MAX_ARRAY_ITEMS} more items`);
    return shown;
  }
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, forDisplay(x)]));
  return v;
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const pretty = (v: unknown) => esc(JSON.stringify(forDisplay(v), null, 2) ?? '');

function statusClass(status: number): string {
  if (status >= 500) return 's5';
  if (status >= 400) return 's4';
  return 's2';
}

function renderCall(c: ApiCall, i: number): string {
  const qs = new URLSearchParams(c.query).toString();
  const url = `${shortenJwt(c.path)}${qs ? `?${qs}` : ''}`;
  const request =
    c.requestBody === undefined
      ? ''
      : `<div class="label">Request body</div><pre>${pretty(c.requestBody)}</pre>`;
  return `
  <section class="call">
    <div class="line">
      <span class="n">#${i + 1}</span>
      <span class="m ${c.method}">${c.method}</span>
      <span class="url">${esc(url)}</span>
      <span class="st ${statusClass(c.status)}">${c.status}</span>
      <span class="ms">${c.durationMs} ms</span>
    </div>
    <div class="meta">${esc(BILLEROO_API_BASE)} · ${esc(c.at)} · Authorization: ${
      c.authorized ? '•••• (hidden)' : '<b>none</b>'
    }</div>
    ${request}
    <div class="label">Response</div><pre>${pretty(c.responseBody)}</pre>
  </section>`;
}

function renderPage(testInfo: TestInfo, calls: ApiCall[]): string {
  const passed = testInfo.status === testInfo.expectedStatus;
  const result = testInfo.status === 'failed' && testInfo.expectedStatus === 'failed'
    ? 'EXPECTED FAIL'
    : (testInfo.status ?? 'unknown').toUpperCase();
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  body{margin:0;padding:24px;background:#f6f7f9;color:#1d2330;font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif}
  header{margin-bottom:16px}
  h1{font-size:17px;margin:0 0 4px}
  .sub{color:#5b6475}
  .res{display:inline-block;padding:2px 8px;border-radius:4px;font-weight:600;color:#fff;margin-left:6px}
  .ok{background:#1f8a4c}.bad{background:#c0392b}
  .call{background:#fff;border:1px solid #dde1e8;border-radius:8px;padding:12px 14px;margin-bottom:12px}
  .line{display:flex;align-items:center;gap:8px;font-family:SFMono-Regular,Menlo,monospace}
  .n{color:#8a93a3}
  .m{font-weight:700;padding:1px 6px;border-radius:4px;color:#fff}
  .GET{background:#2f6fde}.POST{background:#1f8a4c}
  .url{flex:1;word-break:break-all}
  .st{font-weight:700;padding:1px 8px;border-radius:4px;color:#fff}
  .s2{background:#1f8a4c}.s4{background:#d17a00}.s5{background:#c0392b}
  .ms{color:#5b6475}
  .meta{color:#8a93a3;font-size:12px;margin:4px 0 6px}
  .label{font-weight:600;margin-top:8px;color:#3b4456}
  pre{margin:4px 0 0;background:#0f1520;color:#d8dee9;padding:10px 12px;border-radius:6px;
      font:12px/1.45 SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-all}
  </style></head><body>
  <header>
    <h1>${esc(testInfo.titlePath.slice(1).join(' › '))}
      <span class="res ${passed ? 'ok' : 'bad'}">${esc(result)}</span></h1>
    <div class="sub">${esc(testInfo.file.split(/[\\/]tests[\\/]/).pop() ?? '')} · ${
      calls.length
    } API call${calls.length === 1 ? '' : 's'} · ${esc(new Date().toISOString())}</div>
  </header>
  ${calls.map(renderCall).join('')}
  </body></html>`;
}

async function screenshotCalls(browser: Browser, testInfo: TestInfo, calls: ApiCall[]) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  try {
    await page.setContent(renderPage(testInfo, calls), { waitUntil: 'load' });
    await attachScreenshot(testInfo, { page, label: 'api', fullPage: true });
  } finally {
    await page.close();
  }
}

export const test = base.extend<{ apiEvidence: void }>({
  apiEvidence: [
    async ({ browser }, use, testInfo) => {
      await use();
      // Includes calls from beforeAll that ran before this test.
      const calls = apiCallLog.splice(0, apiCallLog.length);
      if (!calls.length) return;
      await testInfo.attach('api-calls.json', {
        body: JSON.stringify(calls, null, 2),
        contentType: 'application/json',
      });
      const evidence = calls.filter((c) => c.method === 'POST' && EVIDENCE_PATHS.test(c.path));
      if (!evidence.length) return;
      try {
        await screenshotCalls(browser, testInfo, evidence);
      } catch (e) {
        // Evidence must never fail a test.
        console.warn(`[api-evidence] screenshot failed: ${(e as Error).message}`);
      }
    },
    { auto: true },
  ],
});
