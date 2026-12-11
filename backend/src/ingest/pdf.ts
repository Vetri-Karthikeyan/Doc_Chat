import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { CELL_SEP, type Line, type ParsedDocument } from "./types.js";

type Item = { str: string; x: number; y: number; w: number; size: number };

/**
 * Extracts text from a PDF while keeping table structure.
 *
 * Plain text extraction flattens tables into an unreadable stream of numbers. Instead we
 * read positioned text items, rebuild visual lines by y-coordinate, and treat large
 * horizontal gaps as column boundaries, emitting " | " between cells. A row of a table
 * therefore stays together on one line ("Q3 | 1,204 | 12%"), which the chunker never splits.
 */
export async function parsePdf(data: Uint8Array): Promise<ParsedDocument> {
  const task = getDocument({
    data,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  const numPages = doc.numPages;

  const lines: Line[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const str = raw.str;
        if (!str || !str.trim()) continue;
        const [a, b, , , e, f] = raw.transform as number[];
        const size = Math.hypot(a, b) || raw.height || 10;
        items.push({ str, x: e, y: f, w: raw.width, size });
      }
      for (const text of buildLines(items)) {
        lines.push({ text, page: p, isTableRow: text.includes(CELL_SEP) });
      }
      page.cleanup();
    }
  } finally {
    await task.destroy(); // pdfjs v6: destroy lives on the loading task
  }
  return { lines: dropRepeatedBoilerplate(lines, numPages), pageCount: numPages };
}

/** Groups items into visual lines and joins them, inserting cell separators at wide gaps. */
export function buildLines(items: Item[]): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    const tol = Math.max(2, it.size * 0.45);
    if (row && Math.abs(row[0].y - it.y) <= tol) row.push(it);
    else rows.push([it]);
  }

  const out: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let text = "";
    let prev: Item | null = null;
    for (const it of row) {
      if (prev) {
        const gap = it.x - (prev.x + prev.w);
        const charW = prev.w / Math.max(1, prev.str.length) || prev.size * 0.5;
        if (gap > Math.max(charW * 1.5, prev.size * 0.8)) text += CELL_SEP;
        else if (gap > charW * 0.2 && !text.endsWith(" ") && !it.str.startsWith(" ")) text += " ";
      }
      text += it.str;
      prev = it;
    }
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean) out.push(clean);
  }
  return out;
}

/** Removes running headers/footers (same text on most pages, or bare page numbers). */
function dropRepeatedBoilerplate(lines: Line[], pages: number): Line[] {
  if (pages < 3) return lines;
  const norm = (t: string) => t.toLowerCase().replace(/\d+/g, "#");
  const pagesWith = new Map<string, Set<number>>();
  for (const l of lines) {
    if (l.text.length > 120) continue;
    const k = norm(l.text);
    if (!pagesWith.has(k)) pagesWith.set(k, new Set());
    pagesWith.get(k)!.add(l.page ?? 0);
  }
  return lines.filter((l) => {
    if (/^(page\s*)?\d+(\s*(of|\/)\s*\d+)?$/i.test(l.text)) return false;
    const seen = pagesWith.get(norm(l.text));
    return !(seen && l.text.length <= 120 && seen.size >= Math.max(3, pages * 0.6));
  });
}
