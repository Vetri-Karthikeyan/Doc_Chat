import Anthropic from "@anthropic-ai/sdk";
import { config, EMBED_DIM } from "../config.js";
import type { AIProvider } from "./types.js";

const VOYAGE_URL = "https://api.voyageai.com/v1";
const EMBED_BATCH = 64;

async function voyage<T>(path: string, body: unknown, attempt = 0): Promise<T> {
  const res = await fetch(`${VOYAGE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.VOYAGE_API_KEY}` },
    body: JSON.stringify(body),
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 5) {
    const wait = Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500;
    await new Promise((r) => setTimeout(r, wait));
    return voyage<T>(path, body, attempt + 1);
  }
  if (!res.ok) {
    // Body may echo input text; log status only.
    throw new Error(`Voyage ${path} failed with HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

type EmbedResponse = { data: { embedding: number[]; index: number }[] };
type RerankResponse = { data: { index: number; relevance_score: number }[] };

async function embed(texts: string[], inputType: "document" | "query"): Promise<number[][]> {
  const out: number[][] = new Array(texts.length);
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const res = await voyage<EmbedResponse>("/embeddings", {
      input: batch,
      model: config.EMBED_MODEL,
      input_type: inputType,
      output_dimension: EMBED_DIM,
      truncation: true,
    });
    for (const d of res.data) out[i + d.index] = d.embedding;
  }
  return out;
}

export function createLiveProvider(): AIProvider {
  const anthropic = new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, maxRetries: 3 });

  return {
    embedModel: `live/${config.EMBED_MODEL}`,
    embedDocuments: (texts) => embed(texts, "document"),
    embedQuery: async (text) => (await embed([text], "query"))[0],

    async rerank(query, docs, topK) {
      if (docs.length === 0) return [];
      const res = await voyage<RerankResponse>("/rerank", {
        query,
        documents: docs,
        model: config.RERANK_MODEL,
        top_k: Math.min(topK, docs.length),
        truncation: true,
      });
      return res.data.map((d) => ({ index: d.index, score: d.relevance_score }));
    },

    async streamAnswer({ system, messages, onText, signal }) {
      const stream = anthropic.messages.stream(
        {
          model: config.ANSWER_MODEL,
          max_tokens: 1500,
          system,
          messages,
        },
        { signal },
      );
      stream.on("text", (delta) => onText(delta));
      const final = await stream.finalMessage();
      return final.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("");
    },

    async complete({ system, prompt, maxTokens }) {
      const msg = await anthropic.messages.create({
        model: config.FAST_MODEL,
        max_tokens: maxTokens,
        system,
        messages: [{ role: "user", content: prompt }],
      });
      return msg.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("")
        .trim();
    },
  };
}
