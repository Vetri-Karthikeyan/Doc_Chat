import { EMBED_DIM } from "../config.js";
import type { AIProvider } from "./types.js";

/**
 * Deterministic, offline provider for automated tests and CI (AI_PROVIDER=mock).
 * Embeddings are hashed bag-of-words, rerank is term overlap. Not for real use.
 */
const STOP = new Set("the a an of to in on for and or is are was were be by with what which who how does do at it this that as from".split(" "));

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => t.length > 1 && !STOP.has(t));
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function vec(text: string): number[] {
  const v = new Array(EMBED_DIM).fill(0);
  for (const t of tokens(text)) v[hash(t) % EMBED_DIM] += 1;
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export function createMockProvider(): AIProvider {
  return {
    embedModel: "mock/hashed-bow",
    embedDocuments: async (texts) => texts.map(vec),
    embedQuery: async (text) => vec(text),
    async rerank(query, docs, topK) {
      const q = new Set(tokens(query));
      return docs
        .map((d, index) => {
          const dt = new Set(tokens(d));
          const hit = [...q].filter((t) => dt.has(t)).length;
          return { index, score: q.size ? hit / q.size : 0 };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
    },
    async streamAnswer({ system, onText }) {
      // Answer by quoting the first line of source 1, with a citation.
      const m = system.match(/<source id="1"[^>]*>\n?([\s\S]*?)<\/source>/);
      const first = (m?.[1] ?? "").trim().split("\n")[0] ?? "";
      const text = first ? `According to the document, ${first} [1]` : "I couldn't find this in your documents.";
      for (const part of text.match(/.{1,12}/gs) ?? []) onText(part);
      return text;
    },
    async complete({ prompt }) {
      if (prompt.includes("<followup>")) {
        return prompt.match(/<followup>([\s\S]*?)<\/followup>/)?.[1]?.trim() ?? "";
      }
      return "Mock summary of the document.";
    },
  };
}
