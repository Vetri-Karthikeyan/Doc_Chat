import { config, EMBED_DIM } from "../config.js";
import { judgeRerank } from "./judge.js";
import type { AIProvider } from "./types.js";

const EMBED_BATCH = 32;
// Ollama's default context window is too small for 8 sources plus the rules; raise it.
const NUM_CTX = 8192;

/** POSTs to Ollama. Turns "model not found" and "can't connect" into errors that say what to do. */
async function ollama(path: string, body: { model: string } & Record<string, unknown>, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(`${config.OLLAMA_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new Error(`Can't reach Ollama at ${config.OLLAMA_URL}. Is it running?`);
  }
  if (res.status === 404) {
    throw new Error(`Ollama model "${body.model}" is not pulled. Run: ollama pull ${body.model}`);
  }
  if (!res.ok) {
    // The body may echo input text; log status only.
    throw new Error(`Ollama ${path} failed with HTTP ${res.status}`);
  }
  return res;
}

/** mxbai-embed-large is asymmetric: queries need this instruction prefix, passages don't. */
function queryPrefix(model: string): string {
  return model.startsWith("mxbai-embed-large") ? "Represent this sentence for searching relevant passages: " : "";
}

export function createOllamaProvider(): AIProvider {
  const embedModel = config.OLLAMA_EMBED_MODEL;
  const chatModel = config.OLLAMA_CHAT_MODEL;

  async function embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const res = await ollama("/api/embed", { model: embedModel, input: texts.slice(i, i + EMBED_BATCH), truncate: true });
      const { embeddings } = (await res.json()) as { embeddings: number[][] };
      for (const v of embeddings) {
        if (v.length !== EMBED_DIM) {
          throw new Error(`Ollama model "${embedModel}" produces ${v.length}-dim vectors; the database expects ${EMBED_DIM}`);
        }
        out.push(v);
      }
    }
    return out;
  }

  async function complete({ system, prompt, maxTokens }: { system: string; prompt: string; maxTokens: number }) {
    const res = await ollama("/api/chat", {
      model: chatModel,
      stream: false,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      options: { num_ctx: NUM_CTX, num_predict: maxTokens },
    });
    const data = (await res.json()) as { message?: { content?: string } };
    return (data.message?.content ?? "").trim();
  }

  return {
    embedModel: `ollama/${embedModel}`,
    embedDocuments: (texts) => embed(texts),
    embedQuery: async (text) => (await embed([queryPrefix(embedModel) + text]))[0],
    rerank: (query, docs, topK) => judgeRerank(complete, query, docs, topK),
    complete,

    async streamAnswer({ system, messages, onText, signal }) {
      const res = await ollama(
        "/api/chat",
        {
          model: chatModel,
          stream: true,
          messages: [{ role: "system", content: system }, ...messages],
          options: { num_ctx: NUM_CTX, num_predict: 1500 },
        },
        signal,
      );
      if (!res.body) throw new Error("Ollama returned an empty stream");
      // NDJSON: one {"message":{"content":"..."},"done":false} object per line.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let full = "";
      const handle = (line: string) => {
        if (!line.trim()) return;
        const evt = JSON.parse(line) as { message?: { content?: string }; error?: string };
        if (evt.error) throw new Error("Ollama stream reported an error");
        const delta = evt.message?.content;
        if (delta) {
          full += delta;
          onText(delta);
        }
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          handle(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      }
      handle(buf);
      return full;
    },
  };
}
