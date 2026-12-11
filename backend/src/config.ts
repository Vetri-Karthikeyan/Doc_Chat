import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default("postgres://rag:rag@localhost:5432/rag"),
  JWT_SECRET: z.string().min(16).optional(),
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000"),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // "gemini" = Google Gemini free tier (default). "ollama" = fully local models.
  // "live" = Anthropic + Voyage (paid, optional). "mock" = deterministic offline provider used by tests only.
  AI_PROVIDER: z.enum(["gemini", "ollama", "live", "mock"]).default("gemini"),

  GEMINI_API_KEY: z.string().optional(),
  // Not gemini-3.8-flash: its free-tier quota is tiny, so answers stalled in 429 retries during the eval.
  GEMINI_ANSWER_MODEL: z.string().default("gemini-3.6-flash"),
  GEMINI_FAST_MODEL: z.string().default("gemini-3.5-flash-lite"),
  GEMINI_EMBED_MODEL: z.string().default("gemini-embedding-001"),
  // Max embedding requests per minute (each request carries up to 100 chunks). Free-tier limits vary by project.
  GEMINI_EMBED_RPM: z.coerce.number().positive().default(30),

  OLLAMA_URL: z.string().default("http://localhost:11434"),
  OLLAMA_CHAT_MODEL: z.string().default("qwen2.5:7b-instruct"),
  OLLAMA_EMBED_MODEL: z.string().default("mxbai-embed-large"),

  ANTHROPIC_API_KEY: z.string().optional(),
  VOYAGE_API_KEY: z.string().optional(),
  ANSWER_MODEL: z.string().default("claude-sonnet-5-5"),
  FAST_MODEL: z.string().default("claude-haiku-5-5"),
  EMBED_MODEL: z.string().default("voyage-3.5"),
  RERANK_MODEL: z.string().default("rerank-2.5"),

  // Retrieval tuning
  // Default depends on the reranker's scale; see the provider defaults below.
  MIN_RELEVANCE: z.coerce.number().min(0).max(1).optional(),
  CANDIDATES: z.coerce.number().default(40),
  // How many fused candidates the LLM relevance judge scores (gemini/ollama; they have no rerank API).
  RERANK_CANDIDATES: z.coerce.number().int().positive().default(15),
  TOP_K: z.coerce.number().default(8),

  // Upload limits
  MAX_UPLOAD_MB: z.coerce.number().default(25),
  MAX_CHUNKS_PER_DOC: z.coerce.number().default(3000),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment:", parsed.error.issues);
  process.exit(1);
}

const env = parsed.data;

if (!env.JWT_SECRET) {
  if (env.NODE_ENV === "production") {
    console.error("JWT_SECRET is required in production");
    process.exit(1);
  }
  env.JWT_SECRET = "dev-only-insecure-secret-change-me";
}

const requiredKeys = { gemini: ["GEMINI_API_KEY"], live: ["ANTHROPIC_API_KEY", "VOYAGE_API_KEY"], ollama: [], mock: [] }[
  env.AI_PROVIDER
];
if (env.NODE_ENV !== "test") {
  const missing = requiredKeys.filter((k) => !process.env[k]);
  if (missing.length) {
    console.error(
      `AI_PROVIDER=${env.AI_PROVIDER} needs ${missing.join(", ")}. Copy .env.example to .env and fill them in.`,
    );
    process.exit(1);
  }
}

// Voyage's cross-encoder (live) and the mock score on their own scales; the LLM judge (gemini/ollama)
// scores 0-10, and 5 means "partly answers the question" (see ai/judge.ts), hence 0.5.
env.MIN_RELEVANCE ??= env.AI_PROVIDER === "gemini" || env.AI_PROVIDER === "ollama" ? 0.5 : 0.3;

/** Embedding width is fixed by the DB column; keep in sync with migrations. */
export const EMBED_DIM = 1024;

export const config = env as typeof env & { JWT_SECRET: string; MIN_RELEVANCE: number };
