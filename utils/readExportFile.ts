// utils/readExportFile.ts
//
// Rows of an exported report, CSV or .xlsx (first sheet), as cell texts.
// The .xlsx reader is the same one the BLR-1036 baseline spec uses.

import fs from 'fs';
import { execFileSync } from 'child_process';
import { parseCsv } from '../tests/platform/Transaction/transactionHelpers';

export function readXlsx(file: string): string[][] {
  const unzip = (entry: string) => {
    try {
      return execFileSync('unzip', ['-p', file, entry], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    } catch {
      return '';
    }
  };
  const decode = (s: string) =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const shared = [...unzip('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''))
  );
  return [...unzip('xl/worksheets/sheet1.xml').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((row) =>
    [...row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/g)].map(([, attrs, body]) => {
      const text = body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1];
      const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
      if (/t="s"/.test(attrs)) return shared[Number(value)] ?? '';
      return decode(text ?? value);
    })
  );
}

export function readExportFile(file: string): string[][] {
  const rows = /\.xlsx$/i.test(file) ? readXlsx(file) : parseCsv(fs.readFileSync(file, 'utf8'));
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}
