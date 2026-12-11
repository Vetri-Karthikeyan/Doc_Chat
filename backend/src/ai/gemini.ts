import { ApiError, GoogleGenAI } from "@google/genai";
import { config, EMBED_DIM } from "../config.js";
import { judgeRerank } from "./judge.js";
import type { AIProvider } from "./types.js";

// The Gemini API accepts at most 100 texts per batch embedding request.
const EMBED_BATCH = 100;

/**
 * Serialises calls and spaces them at least 60s/rpm apart, so ingesting a large document (or two at once)
 * stays under the free tier's requests-per-minute limit instead of bursting into 429s.
 */
function rateLimiter(rpm: number) {
  const gap = 60_000 / rpm;
  let chain: Promise<unknown> = Promise.resolve();
  let nextAt = 0;
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(async () => {
      const wait = nextAt - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      nextAt = Date.now() + gap;
      return fn();
    });
    chain = run.catch(() => {});
    return run;
  };
}

/**
 * Re-throws SDK errors without their message: Google's error bodies can echo the input (document text).
 * Keeps the status so logs are still useful, and names the model on 404 (typo or retired model).
 */
function sanitise(op: string, model: string, err: unknown): never {
  if ((err as Error)?.name === "AbortError") throw err;
  if (err instanceof ApiError) {
    if (err.status === 404) throw new Error(`Gemini model "${model}" not found (${op}); check the model name in .env`);
    throw new Error(`Gemini ${op} failed with HTTP ${err.status}`);
  }
  throw new Error(`Gemini ${op} failed: ${(err as Error)?.name ?? "unknown error"}`);
}

/** gemini-embedding-001 needs manual normalisation below 3072 dims; harmless for already-normalised vectors. */
function normalise(v: number[]): number[] {
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export function createGeminiProvider(): AIProvider {
  const client = new GoogleGenAI({
    apiKey: config.GEMINI_API_KEY,
    // SDK-level retry with exponential backoff (delays in seconds) on 408/429/5xx, max 5 attempts.
    httpOptions: { retryOptions: { attempts: 5, initialDelay: 2, maxDelay: 30, expBase: 2 } },
  });
  const limited = rateLimiter(config.GEMINI_EMBED_RPM);
  const embedModel = config.GEMINI_EMBED_MODEL;
  // gemini-embedding-2 rejects task_type and takes the task as a text prefix instead (per Google's embeddings docs).
  const usesPrefixes = embedModel.startsWith("gemini-embedding-2");

  async function embed(texts: string[], kind: "document" | "query"): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += EMBED_BATCH) {
      const batch = texts.slice(i, i + EMBED_BATCH);
      const contents = usesPrefixes
        ? batch.map((t) => (kind === "query" ? `task: search result | query: ${t}` : `title: none | text: ${t}`))
        : batch;
      const res = await limited(() =>
        client.models.embedContent({
          model: embedModel,
          contents,
          config: {
            ...(usesPrefixes ? {} : { taskType: kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" }),
            outputDimensionality: EMBED_DIM,
          },
        }),
      ).catch((err) => sanitise("embedding", embedModel, err));
      const vectors = res.embeddings?.map((e) => e.values ?? []) ?? [];
      if (vectors.length !== batch.length) throw new Error("Gemini embedding returned the wrong number of vectors");
      for (const v of vectors) {
        if (v.length !== EMBED_DIM) {
          throw new Error(`Gemini embedding has ${v.length} dimensions; the database expects ${EMBED_DIM}`);
        }
        out.push(normalise(v));
      }
    }
    return out;
  }

  async function complete({ system, prompt, maxTokens }: { system: string; prompt: string; maxTokens: number }) {
    const model = config.GEMINI_FAST_MODEL;
    const res = await client.models
      .generateContent({
        model,
        contents: prompt,
        // maxOutputTokens includes thinking tokens on Gemini 3 models, so leave headroom above the visible answer.
        config: { systemInstruction: system, maxOutputTokens: maxTokens + 1024 },
      })
      .catch((err) => sanitise("completion", model, err));
    return (res.text ?? "").trim();
  }

  return {
    embedModel: `gemini/${embedModel}`,
    embedDocuments: (texts) => embed(texts, "document"),
    embedQuery: async (text) => (await embed([text], "query"))[0],
    rerank: (query, docs, topK) => judgeRerank(complete, query, docs, topK),
    complete,

    async streamAnswer({ system, messages, onText, signal }) {
      const model = config.GEMINI_ANSWER_MODEL;
      let full = "";
      try {
        const stream = await client.models.generateContentStream({
          model,
          contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
          config: { systemInstruction: system, maxOutputTokens: 4096, abortSignal: signal },
        });
        for await (const chunk of stream) {
          const delta = chunk.text; // excludes thought parts
          if (delta) {
            full += delta;
            onText(delta);
          }
        }
      } catch (err) {
        sanitise("answer", model, err);
      }
      return full;
    },
  };
}
