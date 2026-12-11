import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { ai, type ChatTurn } from "../ai/index.js";
import { requireAuth, userId } from "../auth/session.js";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { isUuid, notFound } from "../lib/http.js";
import { buildSystemPrompt, extractCitations, isNotFound, NOT_FOUND, REWRITE_SYSTEM } from "../rag/prompt.js";
import { retrieve, type Passage } from "../rag/retrieve.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const askLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: config.NODE_ENV === "test" ? 1000 : 20,
  keyGenerator: (req) => req.userId ?? "anon",
  message: { error: "Too many questions, slow down a little", code: "rate_limited" },
});

export type Citation = {
  n: number;
  chunkId: string;
  documentId: string;
  familyId: string;
  filename: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  content: string;
  score: number;
};

chatRouter.get("/conversations", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 200",
    [userId(req)],
  );
  res.json({ conversations: rows });
});

chatRouter.post("/conversations", async (req, res) => {
  const { rows } = await pool.query(
    "INSERT INTO conversations (user_id, title) VALUES ($1, 'New chat') RETURNING id, title, created_at, updated_at",
    [userId(req)],
  );
  res.status(201).json({ conversation: rows[0] });
});

chatRouter.delete("/conversations/:id", async (req, res) => {
  if (!isUuid(req.params.id)) throw notFound();
  const { rowCount } = await pool.query("DELETE FROM conversations WHERE id = $1 AND user_id = $2", [
    req.params.id,
    userId(req),
  ]);
  if (!rowCount) throw notFound();
  res.json({ ok: true });
});

/** Messages, with each citation marked stale if its document version is no longer current (or gone). */
chatRouter.get("/conversations/:id/messages", async (req, res) => {
  const uid = userId(req);
  if (!isUuid(req.params.id)) throw notFound();
  await ownConversation(uid, req.params.id);
  const { rows } = await pool.query<{ citations: Citation[] }>(
    "SELECT id, role, content, citations, flags, created_at FROM messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at",
    [req.params.id, uid],
  );
  const docIds = [...new Set(rows.flatMap((r) => r.citations.map((c) => c.documentId)))];
  const current = new Set<string>();
  if (docIds.length) {
    const r = await pool.query<{ id: string }>(
      "SELECT id FROM documents WHERE user_id = $1 AND id = ANY($2::uuid[]) AND is_current",
      [uid, docIds],
    );
    r.rows.forEach((d) => current.add(d.id));
  }
  res.json({
    messages: rows.map((m) => ({
      ...m,
      citations: m.citations.map((c) => ({ ...c, outdated: !current.has(c.documentId) })),
    })),
  });
});

const askSchema = z.object({
  content: z.string().trim().min(1, "Ask a question").max(4000),
  familyIds: z.array(z.uuid()).max(50).optional(),
});

/**
 * Ask a question. Streams newline-delimited JSON events:
 *   {type:"delta", text} ... then {type:"done", message} or {type:"error", error}
 */
chatRouter.post("/conversations/:id/messages", askLimiter, async (req, res) => {
  const uid = userId(req);
  if (!isUuid(req.params.id)) throw notFound();
  const conversationId = req.params.id;
  const conv = await ownConversation(uid, conversationId);
  const { content, familyIds } = askSchema.parse(req.body);

  // History before this question, for follow-ups. Redacted answers are excluded.
  const hist = await pool.query<ChatTurn>(
    `SELECT role, content FROM messages WHERE conversation_id = $1 AND NOT (flags ? 'redacted')
     ORDER BY created_at DESC LIMIT 6`,
    [conversationId],
  );
  const history = normalizeHistory(hist.rows.reverse());

  await pool.query("INSERT INTO messages (conversation_id, user_id, role, content) VALUES ($1, $2, 'user', $3)", [
    conversationId,
    uid,
    content,
  ]);
  if (conv.title === "New chat") {
    await pool.query("UPDATE conversations SET title = $2 WHERE id = $1", [conversationId, content.slice(0, 80)]);
  }

  res.status(200);
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  const send = (event: object) => res.write(JSON.stringify(event) + "\n");

  const abort = new AbortController();
  res.on("close", () => abort.abort());

  try {
    const ready = await pool.query<{ searchable: boolean }>(
      `SELECT bool_or(embed_model = $2) AS searchable FROM documents
       WHERE user_id = $1 AND is_current AND status = 'ready' HAVING count(*) > 0`,
      [uid, ai().embedModel],
    );
    if (!ready.rows[0]?.searchable) {
      const text = ready.rowCount
        ? "Your documents were indexed with a different AI model than the one this server now uses, so they can't be searched. Re-upload them on the Documents page, then ask again."
        : "You don't have any processed documents yet. Upload a document first, then ask about it.";
      const message = await saveAnswer(uid, conversationId, text, [], { noDocuments: true });
      send({ type: "done", message });
      return res.end();
    }

    const query = history.length ? await standaloneQuery(history, content) : content;
    const passages = await retrieve(uid, query, familyIds?.length ? familyIds : null);

    // Nothing relevant enough: say so without asking the model, so it has nothing to make up an answer from.
    if (!passages.length) {
      const message = await saveAnswer(
        uid,
        conversationId,
        `${NOT_FOUND} Nothing in ${familyIds?.length ? "the selected documents" : "your documents"} looked relevant enough to answer from. Try rephrasing, or check that the right document is uploaded.`,
        [],
        { noAnswer: true },
      );
      send({ type: "done", message });
      return res.end();
    }

    let answer = await ai().streamAnswer({
      system: buildSystemPrompt(passages),
      messages: [...history, { role: "user", content }],
      onText: (text) => send({ type: "delta", text }),
      signal: abort.signal,
    });
    answer = answer.trim();

    const used = extractCitations(answer, passages.length);
    const citations = used.map((n) => toCitation(n, passages[n - 1]));
    const notFound = isNotFound(answer);
    const flags: Record<string, boolean> = {};
    if (notFound) flags.noAnswer = true;
    // An answer with no citations isn't grounded in anything we can show; tell the user not to rely on it.
    else if (!citations.length) flags.ungrounded = true;

    const message = await saveAnswer(uid, conversationId, answer, citations, flags);
    send({ type: "done", message });
    res.end();
  } catch (err) {
    if (abort.signal.aborted) return;
    console.error("[chat]", (err as Error).message);
    send({ type: "error", error: "Sorry, something went wrong while answering. Please try again." });
    res.end();
  }
});

/**
 * Strips old [n] markers (they referred to a different source list) and makes the turns
 * alternate user/assistant starting with user, as the Messages API expects.
 */
export function normalizeHistory(turns: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    const content = t.role === "assistant" ? t.content.replace(/\[\d{1,3}\]/g, "").trim() : t.content;
    if (!out.length && t.role === "assistant") continue;
    const last = out[out.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${content}`;
    else out.push({ role: t.role, content });
  }
  // The new question is appended as a user turn, so history must end with an assistant turn.
  while (out.length && out[out.length - 1].role === "user") out.pop();
  return out;
}

async function ownConversation(uid: string, id: string) {
  const { rows } = await pool.query<{ id: string; title: string }>(
    "SELECT id, title FROM conversations WHERE id = $1 AND user_id = $2",
    [id, uid],
  );
  if (!rows[0]) throw notFound("Conversation not found");
  return rows[0];
}

async function standaloneQuery(history: ChatTurn[], question: string): Promise<string> {
  try {
    const convo = history.map((t) => `${t.role}: ${t.content.slice(0, 1500)}`).join("\n");
    const out = await ai().complete({
      system: REWRITE_SYSTEM,
      maxTokens: 200,
      prompt: `<conversation>\n${convo}\n</conversation>\n<followup>${question}</followup>`,
    });
    return out || question;
  } catch {
    return question;
  }
}

function toCitation(n: number, p: Passage): Citation {
  return {
    n,
    chunkId: p.chunkId,
    documentId: p.documentId,
    familyId: p.familyId,
    filename: p.filename,
    version: p.version,
    pageStart: p.pageStart,
    pageEnd: p.pageEnd,
    content: p.content,
    score: Math.round(p.score * 1000) / 1000,
  };
}

async function saveAnswer(
  uid: string,
  conversationId: string,
  content: string,
  citations: Citation[],
  flags: Record<string, boolean>,
) {
  const { rows } = await pool.query(
    `INSERT INTO messages (conversation_id, user_id, role, content, citations, flags)
     VALUES ($1, $2, 'assistant', $3, $4, $5) RETURNING id, role, content, citations, flags, created_at`,
    [conversationId, uid, content, JSON.stringify(citations), JSON.stringify(flags)],
  );
  await pool.query("UPDATE conversations SET updated_at = now() WHERE id = $1", [conversationId]);
  return { ...rows[0], citations: citations.map((c) => ({ ...c, outdated: false })) };
}

