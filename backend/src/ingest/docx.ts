import mammoth from "mammoth";
import { parse, type HTMLElement, NodeType } from "node-html-parser";
import { CELL_SEP, type Line, type ParsedDocument } from "./types.js";

/** DOCX → lines. Goes through HTML so tables keep their rows and cells. */
export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const root = parse(html);
  const lines: Line[] = [];

  const walk = (el: HTMLElement) => {
    for (const child of el.childNodes) {
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
      const node = child as HTMLElement;
      const tag = node.tagName?.toLowerCase();
      if (tag === "table") {
        for (const tr of node.querySelectorAll("tr")) {
          const cells = tr.querySelectorAll("th,td").map((c) => clean(c.text));
          if (cells.some(Boolean)) lines.push({ text: cells.join(CELL_SEP), page: null, isTableRow: true });
        }
      } else if (/^h[1-6]$/.test(tag)) {
        const t = clean(node.text);
        if (t) lines.push({ text: t, page: null, isTableRow: false, isHeading: true });
      } else if (tag === "p" || tag === "li") {
        const t = clean(node.text);
        if (t) lines.push({ text: tag === "li" ? `- ${t}` : t, page: null, isTableRow: false });
      } else {
        walk(node);
      }
    }
  };
  walk(root);
  return { lines, pageCount: null };
}

const clean = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
