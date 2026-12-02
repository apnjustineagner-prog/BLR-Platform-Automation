// utils/highlight.ts
//
// ==============================================================================
// SCREENSHOT HIGHLIGHTS
// ==============================================================================
//
// Draws boxes with labels over parts of the live page so a screenshot shows
// what a test checked (e.g. "AC 1.1" around a column). The overlays are
// position:absolute divs added to <body> with pointer-events:none, so they
// don't change the layout or block clicks. Call clearHighlights() afterwards.
//
// USAGE:
//   await highlightTableColumns(page, '#myTable', [
//     { column: 'Voucher Denomination', label: 'AC 1.1: shown by default' },
//   ]);
//   await attachScreenshot(testInfo, { page, baseName, label: 'ac-1-1', fullPage: false });
//   await clearHighlights(page);
//
// ==============================================================================
import type { Page } from '@playwright/test';

export type ColumnHighlight = {
  // Header text of the column to box (exact, trimmed).
  column: string;
  // Text in the tag above the box.
  label: string;
  // Box colour (default red).
  color?: string;
};

const OVERLAY_CLASS = 'qa-highlight-overlay';

// Boxes each column from its header down to the last row on screen, with a
// label tag just under the box. Throws if a column header isn't found.
export async function highlightTableColumns(
  page: Page,
  tableSelector: string,
  columns: ColumnHighlight[]
): Promise<void> {
  const missing = await page.evaluate(
    ({ tableSelector, columns, cls }) => {
      const doc = (globalThis as any).document;
      const win = globalThis as any;
      const table = doc.querySelector(tableSelector);
      if (!table) return columns.map((c: ColumnHighlight) => c.column);
      // With scrollX, DataTables shows a cloned header in .dataTables_scrollHead
      // and keeps a zero-height sizing header in the table itself.
      const wrapper = table.closest('.dataTables_wrapper');
      const headRow = wrapper?.querySelector('.dataTables_scrollHead thead') ?? table.querySelector('thead');
      const headers = [...headRow.querySelectorAll('th')] as any[];
      const lastVisibleRow = (): any => {
        const rows = [...table.querySelectorAll('tbody tr')] as any[];
        const vh = win.innerHeight;
        return rows.filter((r) => r.getBoundingClientRect().top < vh).pop();
      };
      const notFound: string[] = [];
      for (const c of columns) {
        const idx = headers.findIndex((h) => (h.textContent ?? '').trim() === c.column);
        if (idx < 0) {
          notFound.push(c.column);
          continue;
        }
        const th = headers[idx].getBoundingClientRect();
        const lastRow = lastVisibleRow();
        const cell = lastRow?.children[idx]?.getBoundingClientRect();
        // Leave room under the box for the label.
        const bottom = Math.min(cell ? cell.bottom : th.bottom, win.innerHeight - 40);
        const color = c.color ?? '#e11d48';
        const pad = 3;
        const box = doc.createElement('div');
        box.className = cls;
        Object.assign(box.style, {
          position: 'absolute',
          left: `${th.left + win.scrollX - pad}px`,
          top: `${th.top + win.scrollY - pad}px`,
          width: `${th.width + pad * 2}px`,
          height: `${bottom - th.top + pad * 2}px`,
          border: `4px solid ${color}`,
          borderRadius: '6px',
          background: `${color}14`,
          boxSizing: 'border-box',
          pointerEvents: 'none',
          zIndex: '2147483646',
        });
        const tag = doc.createElement('div');
        tag.className = cls;
        tag.textContent = c.label;
        Object.assign(tag.style, {
          position: 'absolute',
          left: `${th.left + win.scrollX - pad}px`,
          top: `${bottom + win.scrollY + pad + 4}px`,
          padding: '4px 10px',
          background: color,
          color: '#fff',
          font: '600 14px/20px system-ui, sans-serif',
          borderRadius: '4px',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
          zIndex: '2147483647',
        });
        doc.body.append(box, tag);
      }
      return notFound;
    },
    { tableSelector, columns, cls: OVERLAY_CLASS }
  );
  if (missing.length) throw new Error(`highlightTableColumns: no column header ${JSON.stringify(missing)} in ${tableSelector}`);
}

export type CellHighlight = {
  // Index of the row among the drawn body rows (same order as dataTableRows).
  row: number;
  // Header texts of the cells to box; the box spans from the leftmost to the
  // rightmost of them. Omit to box the whole row.
  columns?: string[];
  // Text for this box in the legend under the table.
  label: string;
  // Box colour (default red).
  color?: string;
};

// Boxes cells (or whole rows) of a table. Labels go in a legend stacked under
// the last drawn row, each in its box's colour, so they never cover data.
// Throws if a row or column isn't found.
export async function highlightTableCells(
  page: Page,
  tableSelector: string,
  items: CellHighlight[]
): Promise<void> {
  const problems = await page.evaluate(
    ({ tableSelector, items, cls }) => {
      const doc = (globalThis as any).document;
      const win = globalThis as any;
      const table = doc.querySelector(tableSelector);
      if (!table) return [`no table ${tableSelector}`];
      const wrapper = table.closest('.dataTables_wrapper');
      const headRow = wrapper?.querySelector('.dataTables_scrollHead thead') ?? table.querySelector('thead');
      const headers = ([...headRow.querySelectorAll('th')] as any[]).map((h) => (h.textContent ?? '').trim());
      const rows = ([...table.querySelectorAll('tbody tr')] as any[]).filter((r) => r.children.length > 1);
      const out: string[] = [];
      const pad = 3;
      const place = (el: any, style: Record<string, string>) => {
        el.className = cls;
        Object.assign(el.style, { position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box' }, style);
        doc.body.append(el);
      };
      // Scroll so the highlighted rows AND the legend under the last drawn row
      // are on screen. If the table is too long for both, centre the first
      // highlighted row and put the legend right under the lowest box.
      const legendH = items.length * 32 + 20;
      const targets = items.map((it: CellHighlight) => rows[it.row]).filter(Boolean);
      let legendUnderBoxes = false;
      if (targets.length) {
        const lastRow = rows[rows.length - 1];
        const firstTop = Math.min(...targets.map((t: any) => t.getBoundingClientRect().top));
        const need = lastRow.getBoundingClientRect().bottom + legendH - win.innerHeight;
        if (need > 0) {
          if (firstTop - need >= 20) win.scrollBy(0, need);
          else {
            targets[0].scrollIntoView({ block: 'center' });
            legendUnderBoxes = true;
          }
        }
      }
      const legend: { label: string; color: string }[] = [];
      let lowestBox = 0;
      for (const it of items) {
        const tr = rows[it.row];
        if (!tr) {
          out.push(`no row ${it.row} (${rows.length} drawn)`);
          continue;
        }
        const idx = (it.columns ?? []).map((c: string) => headers.indexOf(c));
        if (idx.some((i: number) => i < 0)) {
          out.push(`no column in ${JSON.stringify(it.columns)}`);
          continue;
        }
        const cells = idx.length ? idx.map((i: number) => tr.children[i]) : [...tr.children];
        const rects = cells.map((c: any) => c.getBoundingClientRect());
        const left = Math.min(...rects.map((r: any) => r.left));
        const right = Math.max(...rects.map((r: any) => r.right));
        const top = Math.min(...rects.map((r: any) => r.top));
        const bottom = Math.max(...rects.map((r: any) => r.bottom));
        const color = it.color ?? '#e11d48';
        place(doc.createElement('div'), {
          left: `${left + win.scrollX - pad}px`,
          top: `${top + win.scrollY - pad}px`,
          width: `${right - left + pad * 2}px`,
          height: `${bottom - top + pad * 2}px`,
          border: `4px solid ${color}`,
          borderRadius: '6px',
          background: `${color}14`,
          zIndex: '2147483646',
        });
        legend.push({ label: it.label, color });
        lowestBox = Math.max(lowestBox, bottom + pad);
      }
      // Legend under the last drawn row (or the lowest box), left-aligned
      // with the table.
      const legendTop = legendUnderBoxes
        ? lowestBox
        : (rows[rows.length - 1] ?? table).getBoundingClientRect().bottom;
      const tl = table.getBoundingClientRect().left;
      legend.forEach((l, i) => {
        const tag = doc.createElement('div');
        tag.textContent = l.label;
        place(tag, {
          left: `${tl + win.scrollX}px`,
          top: `${legendTop + win.scrollY + 10 + i * 32}px`,
          padding: '4px 10px',
          background: l.color,
          color: '#fff',
          font: '600 14px/20px system-ui, sans-serif',
          borderRadius: '4px',
          whiteSpace: 'nowrap',
          zIndex: '2147483647',
        });
      });
      return out;
    },
    { tableSelector, items, cls: OVERLAY_CLASS }
  );
  if (problems.length) throw new Error(`highlightTableCells: ${problems.join('; ')}`);
}

export type ElementHighlight = {
  // CSS selector of the element to box (first match).
  selector: string;
  // Box this ancestor of the match instead (e.g. '.select2-selection').
  closest?: string;
  // Text in the tag just under the box.
  label: string;
  color?: string;
};

// Boxes page elements (inputs, buttons...) with a label just under each.
// Throws if a selector matches nothing.
export async function highlightElements(page: Page, items: ElementHighlight[]): Promise<void> {
  const missing = await page.evaluate(
    ({ items, cls }) => {
      const doc = (globalThis as any).document;
      const win = globalThis as any;
      const out: string[] = [];
      const pad = 4;
      for (const it of items) {
        let el = doc.querySelector(it.selector);
        if (el && it.closest) el = el.closest(it.closest) ?? el;
        if (!el) {
          out.push(it.selector);
          continue;
        }
        const r = el.getBoundingClientRect();
        const color = it.color ?? '#e11d48';
        const box = doc.createElement('div');
        box.className = cls;
        Object.assign(box.style, {
          position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
          left: `${r.left + win.scrollX - pad}px`, top: `${r.top + win.scrollY - pad}px`,
          width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
          border: `4px solid ${color}`, borderRadius: '8px', zIndex: '2147483646',
        });
        const tag = doc.createElement('div');
        tag.className = cls;
        tag.textContent = it.label;
        Object.assign(tag.style, {
          position: 'absolute', pointerEvents: 'none',
          left: `${r.left + win.scrollX - pad}px`, top: `${r.bottom + win.scrollY + pad + 2}px`,
          padding: '2px 8px', background: color, color: '#fff',
          font: '600 13px/18px system-ui, sans-serif', borderRadius: '4px', whiteSpace: 'nowrap',
          zIndex: '2147483647',
        });
        doc.body.append(box, tag);
        // Keep the label on screen: right-align it with the box if it would
        // run past the right edge.
        const tw = tag.getBoundingClientRect().width;
        if (r.left - pad + tw > win.innerWidth - 8) tag.style.left = `${r.right + win.scrollX + pad - tw}px`;
      }
      return out;
    },
    { items, cls: OVERLAY_CLASS }
  );
  if (missing.length) throw new Error(`highlightElements: nothing matches ${JSON.stringify(missing)}`);
}

export async function clearHighlights(page: Page): Promise<void> {
  await page.evaluate((cls) => {
    (globalThis as any).document.querySelectorAll(`.${cls}`).forEach((el: any) => el.remove());
  }, OVERLAY_CLASS);
}
