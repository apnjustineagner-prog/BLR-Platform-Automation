// utils/potEvidence.ts
//
// Proof-of-test screenshot: outlines `mark` in red and puts `note` in a red
// label beside it, takes the screenshot (viewport unless fullPage), then
// removes both. Saved and attached through attachScreenshot.

import type { Locator, Page, TestInfo } from '@playwright/test';
import { attachScreenshot } from './attachScreenshot';

export async function potShot(
  page: Page,
  testInfo: TestInfo,
  baseName: string,
  label: string,
  opts: { mark?: Locator; note?: string; fullPage?: boolean } = {}
): Promise<void> {
  const marked = opts.mark && (await opts.mark.count()) > 0 ? opts.mark.first() : null;
  if (marked) {
    await marked.scrollIntoViewIfNeeded().catch(() => {});
    await marked.evaluate((el: any, note: string | null) => {
      const d = (globalThis as any).document;
      el.dataset.prevOutline = el.style.outline;
      el.style.outline = '3px solid #e5383b';
      el.style.outlineOffset = '2px';
      if (!note) return;
      const r = el.getBoundingClientRect();
      const tag = d.createElement('div');
      tag.id = 'pot-note';
      tag.textContent = note;
      Object.assign(tag.style, {
        position: 'fixed', zIndex: '2147483647', maxWidth: '520px',
        background: '#e5383b', color: '#fff', font: '600 14px/1.4 -apple-system, Segoe UI, sans-serif',
        padding: '6px 10px', borderRadius: '4px', boxShadow: '0 2px 6px rgba(0,0,0,.25)',
        pointerEvents: 'none',
      });
      d.body.appendChild(tag);
      const w = tag.offsetWidth;
      const vw = (globalThis as any).innerWidth;
      const vh = (globalThis as any).innerHeight;
      if (r.right + 14 + w < vw) {
        tag.style.left = `${r.right + 14}px`;
        tag.style.top = `${Math.max(4, r.top + r.height / 2 - tag.offsetHeight / 2)}px`;
      } else {
        tag.style.left = `${Math.max(4, Math.min(r.left, vw - w - 8))}px`;
        const below = r.bottom + 10;
        tag.style.top = `${below + tag.offsetHeight < vh ? below : Math.max(4, r.top - tag.offsetHeight - 10)}px`;
      }
    }, opts.note ?? null);
  }
  try {
    await attachScreenshot(testInfo, { page, baseName, label, fullPage: opts.fullPage ?? false });
  } finally {
    if (marked) {
      await marked
        .evaluate((el: any) => {
          el.style.outline = el.dataset.prevOutline ?? '';
          el.style.outlineOffset = '';
          (globalThis as any).document.getElementById('pot-note')?.remove();
        })
        .catch(() => {});
    }
  }
}
