import type { Line } from "./types.js";

export type Chunk = {
  index: number;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
};

export type ChunkOptions = { targetChars: number; maxChars: number; overlapChars: number };
const DEFAULTS: ChunkOptions = { targetChars: 1600, maxChars: 2400, overlapChars: 250 };

/**
 * Packs lines into ~400-token chunks without ever splitting a line (so a table row is atomic).
 *
 * - Headings start a new chunk when the current one is already reasonably full, so sections stay together.
 * - When a table continues into a new chunk, its header row is repeated at the top, so a row like
 *   "Q3 | 1,204 | 12%" is still retrievable and readable without the chunk that held the header.
 * - The last few lines of each chunk overlap into the next for context.
 */
export function chunkLines(lines: Line[], opts: Partial<ChunkOptions> = {}): Chunk[] {
  const o = { ...DEFAULTS, ...opts };
  const chunks: Chunk[] = [];
  let cur: Line[] = [];
  let curLen = 0;
  let tableHeader: Line | null = null;
  let lastHeading: Line | null = null;

  const flush = () => {
    if (!cur.length) return;
    const pages = cur.map((l) => l.page).filter((p): p is number => p !== null);
    chunks.push({
      index: chunks.length,
      content: cur.map((l) => l.text).join("\n"),
      pageStart: pages.length ? Math.min(...pages) : null,
      pageEnd: pages.length ? Math.max(...pages) : null,
    });
  };

  const startNext = (incoming: Line) => {
    // Overlap: carry the tail of the previous chunk.
    const tail: Line[] = [];
    let tailLen = 0;
    for (let i = cur.length - 1; i >= 0 && tailLen + cur[i].text.length <= o.overlapChars; i--) {
      tail.unshift(cur[i]);
      tailLen += cur[i].text.length + 1;
    }
    const prefix: Line[] = [];
    if (lastHeading && !incoming.isHeading && !tail.includes(lastHeading)) prefix.push(lastHeading);
    // If the new chunk opens with table rows (carried over or incoming), repeat the table's header row.
    const opensWithTable = tail.length ? tail[0].isTableRow : incoming.isTableRow;
    const header = tail.length ? headerOf(cur, cur.length - tail.length) : tableHeader;
    if (opensWithTable && header && !tail.includes(header) && header !== incoming) {
      prefix.push({ ...header, text: `${stripContinued(header.text)}${CONTINUED}` });
    }
    cur = [...prefix, ...tail];
    curLen = cur.reduce((s, l) => s + l.text.length + 1, 0);
  };

  for (const raw of lines) {
    for (const line of splitLong(raw, o.maxChars)) {
      // Track table state: the first row of a run of table rows is treated as its header.
      if (line.isTableRow) {
        if (!tableHeader) tableHeader = line;
      } else {
        tableHeader = null;
      }

      const len = line.text.length + 1;
      const headingBreak = line.isHeading && curLen > o.targetChars * 0.5;
      if (cur.length && (curLen + len > o.targetChars || headingBreak)) {
        flush();
        startNext(line);
      }
      if (line.isHeading) lastHeading = line;
      cur.push(line);
      curLen += len;
    }
  }
  flush();
  return dedupe(chunks);
}

const CONTINUED = " (table header, continued)";
const stripContinued = (t: string) => (t.endsWith(CONTINUED) ? t.slice(0, -CONTINUED.length) : t);

/** The first row of the table run that contains lines[idx]. */
function headerOf(lines: Line[], idx: number): Line | null {
  if (!lines[idx]?.isTableRow) return null;
  let j = idx;
  while (j > 0 && lines[j - 1].isTableRow) j--;
  return lines[j];
}

function splitLong(line: Line, max: number): Line[] {
  if (line.text.length <= max) return [line];
  const parts: Line[] = [];
  const sentences = line.text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [line.text];
  let buf = "";
  for (const s of sentences) {
    if (buf && buf.length + s.length > max) {
      parts.push({ ...line, text: buf.trim() });
      buf = "";
    }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) parts.push({ ...line, text: s.slice(i, i + max).trim() });
    } else buf += s;
  }
  if (buf.trim()) parts.push({ ...line, text: buf.trim() });
  return parts;
}

function dedupe(chunks: Chunk[]): Chunk[] {
  const seen = new Set<string>();
  return chunks
    .filter((c) => {
      if (seen.has(c.content)) return false;
      seen.add(c.content);
      return true;
    })
    .map((c, i) => ({ ...c, index: i }));
}
