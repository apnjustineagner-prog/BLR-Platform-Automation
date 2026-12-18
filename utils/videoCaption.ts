// utils/videoCaption.ts
//
// On-screen captions for proof-of-test videos. Adds a fixed banner at the
// top of the page (ticket, AC, current step) and can outline an element or
// show an info panel, then holds long enough to read in the recording.
// Everything added here is removed by clearCaption().
import type { Locator, Page } from '@playwright/test';

const HOLD_MS = Number(process.env.POT_HOLD_MS ?? 2500);

export async function showCaption(
  page: Page,
  title: string,
  step: string,
  holdMs = HOLD_MS
): Promise<void> {
  await page.evaluate(
    ([t, s]) => {
      const d = (globalThis as any).document;
      let el = d.getElementById('pot-caption');
      if (!el) {
        el = d.createElement('div');
        el.id = 'pot-caption';
        Object.assign(el.style, {
          position: 'fixed',
          top: '0',
          left: '0',
          right: '0',
          zIndex: '2147483647',
          background: 'rgba(23,43,77,.94)',
          color: '#fff',
          padding: '10px 18px',
          font: '600 24px/1.4 -apple-system, Segoe UI, sans-serif',
          pointerEvents: 'none',
          boxShadow: '0 2px 8px rgba(0,0,0,.3)',
        });
        d.body.appendChild(el);
      }
      el.innerHTML = '';
      const a = d.createElement('div');
      a.textContent = t;
      a.style.cssText = 'font-size:18px;font-weight:500;opacity:.8';
      const b = d.createElement('div');
      b.textContent = s;
      el.append(a, b);
    },
    [title, step]
  );
  await page.waitForTimeout(holdMs);
}

// Outlines `target` in red with a short label, holds, and leaves it until clearMarks().
export async function markElement(
  page: Page,
  target: Locator,
  label: string,
  holdMs = HOLD_MS
): Promise<void> {
  const el = target.first();
  await el.scrollIntoViewIfNeeded().catch(() => {});
  await el.evaluate((node: any, text: string) => {
    const d = (globalThis as any).document;
    node.dataset.potMark = '1';
    node.style.outline = '3px solid #e5383b';
    node.style.outlineOffset = '2px';
    const r = node.getBoundingClientRect();
    const tag = d.createElement('div');
    tag.className = 'pot-mark-label';
    tag.textContent = text;
    Object.assign(tag.style, {
      position: 'fixed',
      zIndex: '2147483646',
      left: `${Math.max(8, r.left)}px`,
      top: `${r.bottom + 6}px`,
      background: '#e5383b',
      color: '#fff',
      font: '600 14px/1.4 -apple-system, Segoe UI, sans-serif',
      padding: '4px 8px',
      borderRadius: '4px',
      pointerEvents: 'none',
    });
    d.body.appendChild(tag);
  }, label);
  await page.waitForTimeout(holdMs);
}

export async function clearMarks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const d = (globalThis as any).document;
    d.querySelectorAll('[data-pot-mark]').forEach((n: any) => {
      n.style.outline = '';
      n.style.outlineOffset = '';
      delete n.dataset.potMark;
    });
    d.querySelectorAll('.pot-mark-label, #pot-panel').forEach((n: any) => n.remove());
  });
}

// Shows a table panel (e.g. an action history read from the API) centred on
// the page, with its source line, and holds.
export async function showPanel(
  page: Page,
  heading: string,
  source: string,
  columns: string[],
  rows: string[][],
  highlightRow = -1,
  holdMs = HOLD_MS * 2
): Promise<void> {
  await page.evaluate(
    ({ heading, source, columns, rows, highlightRow }) => {
      const d = (globalThis as any).document;
      d.getElementById('pot-panel')?.remove();
      const p = d.createElement('div');
      p.id = 'pot-panel';
      Object.assign(p.style, {
        position: 'fixed',
        zIndex: '2147483645',
        left: '50%',
        top: '120px',
        transform: 'translateX(-50%)',
        width: '94%',
        background: '#fff',
        border: '3px solid #0b7a3e',
        borderRadius: '8px',
        padding: '16px 20px',
        boxShadow: '0 6px 24px rgba(0,0,0,.35)',
        font: '20px/1.5 -apple-system, Segoe UI, sans-serif',
        color: '#172b4d',
      });
      const esc = (s: string) =>
        s.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] as string);
      p.innerHTML =
        `<div style="font:600 26px/1.3 -apple-system,Segoe UI,sans-serif;color:#0b7a3e">${esc(heading)}</div>` +
        `<div style="font-size:16px;color:#5e6c84;margin:2px 0 10px">${esc(source)}</div>` +
        `<table style="width:100%;border-collapse:collapse">` +
        `<tr>${columns.map((c) => `<th style="text-align:left;background:#f4f5f7;padding:10px 14px !important;border:1px solid #c1c7d0 !important;font-size:20px">${esc(c)}</th>`).join('')}</tr>` +
        rows
          .map(
            (r, i) =>
              `<tr style="${i === highlightRow ? 'background:#fff3cd;font-weight:600' : ''}">${r
                .map((c) => `<td style="padding:10px 14px !important;border:1px solid #c1c7d0 !important;font-size:20px">${esc(c)}</td>`)
                .join('')}</tr>`
          )
          .join('') +
        `</table>`;
      d.body.appendChild(p);
    },
    { heading, source, columns, rows, highlightRow }
  );
  await page.waitForTimeout(holdMs);
}

export async function clearCaption(page: Page): Promise<void> {
  await clearMarks(page);
  await page.evaluate(() => (globalThis as any).document.getElementById('pot-caption')?.remove());
}
