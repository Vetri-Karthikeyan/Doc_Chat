import { CELL_SEP, type Line, type ParsedDocument } from "./types.js";

/** Plain text / Markdown. Markdown tables ("| a | b |") are normalised to cell rows. */
export function parseText(buffer: Buffer): ParsedDocument {
  const text = buffer.toString("utf8").replace(/\r\n?/g, "\n");
  if (text.includes("\u0000")) throw new Error("This file looks binary, not text.");
  const lines: Line[] = [];
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    if (/^\|?\s*:?-{3,}/.test(t) && /^[|\s:-]+$/.test(t)) continue; // markdown table divider
    if (t.startsWith("|") && t.endsWith("|") && t.length > 2) {
      const cells = t.slice(1, -1).split("|").map((c) => c.trim());
      lines.push({ text: cells.join(CELL_SEP), page: null, isTableRow: true });
    } else {
      lines.push({ text: t, page: null, isTableRow: false, isHeading: /^#{1,6}\s/.test(t) });
    }
  }
  return { lines, pageCount: null };
}
