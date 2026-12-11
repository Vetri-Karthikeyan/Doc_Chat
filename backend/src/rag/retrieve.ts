import pgvector from "pgvector";
import { ai } from "../ai/index.js";
import { config } from "../config.js";
import { pool } from "../db/pool.js";

export type Passage = {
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

type Row = Omit<Passage, "score">;

const SELECT = `c.id AS "chunkId", c.document_id AS "documentId", d.family_id AS "familyId",
  d.filename, d.version, c.page_start AS "pageStart", c.page_end AS "pageEnd", c.content`;

/**
 * Every query is scoped by user_id AND is_current. These two conditions are the privacy and
 * versioning guarantees, so they live here, in one place, and nowhere else builds retrieval SQL.
 * It's also scoped to the current embedding model ($3): vectors from another model aren't comparable,
 * so those documents are skipped (the UI asks the user to re-upload them).
 */
const SCOPE = `c.user_id = $1 AND d.user_id = $1 AND d.is_current AND d.status = 'ready'
  AND ($2::uuid[] IS NULL OR d.family_id = ANY($2::uuid[]))
  AND d.embed_model = $3`;

/**
 * Hybrid retrieval:
 *  1. Vector search (semantic) and Postgres full-text search (exact terms, codes, numbers) in parallel.
 *  2. Fuse with Reciprocal Rank Fusion.
 *  3. Rerank the fused candidates (cross-encoder, or an LLM judge for providers without one)
 *     and drop anything below MIN_RELEVANCE.
 * An empty result means "not in your documents", and the caller answers that without calling the LLM.
 */
export async function retrieve(userId: string, query: string, familyIds: string[] | null): Promise<Passage[]> {
  const n = config.CANDIDATES;
  const qvec = await ai().embedQuery(query);

  const [vec, kw] = await Promise.all([vectorSearch(userId, qvec, familyIds, n), keywordSearch(userId, query, familyIds, n)]);

  const fused = new Map<string, { row: Row; rrf: number }>();
  const add = (rows: Row[]) =>
    rows.forEach((row, rank) => {
      const e = fused.get(row.chunkId) ?? { row, rrf: 0 };
      e.rrf += 1 / (60 + rank + 1);
      fused.set(row.chunkId, e);
    });
  add(vec);
  add(kw);

  const candidates = [...fused.values()].sort((a, b) => b.rrf - a.rrf).slice(0, n).map((e) => e.row);
  if (!candidates.length) return [];

  const ranked = await ai().rerank(
    query,
    candidates.map((c) => `${c.filename}\n${c.content}`),
    config.TOP_K,
  );
  return ranked
    .filter((r) => r.score >= config.MIN_RELEVANCE)
    .map((r) => ({ ...candidates[r.index], score: r.score }));
}

async function vectorSearch(userId: string, qvec: number[], familyIds: string[] | null, n: number): Promise<Row[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // With a selective WHERE clause, HNSW can return too few rows; iterative scans (pgvector >= 0.8) fix that.
    await client.query("SAVEPOINT s");
    await client.query("SET LOCAL hnsw.iterative_scan = 'relaxed_order'").catch(() => client.query("ROLLBACK TO SAVEPOINT s"));
    await client.query("SET LOCAL hnsw.ef_search = 100");
    const { rows } = await client.query<Row>(
      `SELECT ${SELECT} FROM chunks c JOIN documents d ON d.id = c.document_id
       WHERE ${SCOPE}
       ORDER BY c.embedding <=> $4 LIMIT $5`,
      [userId, familyIds, ai().embedModel, pgvector.toSql(qvec), n],
    );
    await client.query("COMMIT");
    return rows;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function keywordSearch(userId: string, query: string, familyIds: string[] | null, n: number): Promise<Row[]> {
  // OR the terms together: a question rarely contains every word of the passage that answers it.
  const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 30);
  if (!terms.length) return [];
  const tsq = terms.map((t) => `'${t.replace(/'/g, "")}'`).join(" | ");
  const { rows } = await pool.query<Row>(
    `SELECT ${SELECT} FROM chunks c JOIN documents d ON d.id = c.document_id,
       to_tsquery('english', $4) q
     WHERE ${SCOPE} AND c.tsv @@ q
     ORDER BY ts_rank_cd(c.tsv, q) DESC LIMIT $5`,
    [userId, familyIds, ai().embedModel, tsq, n],
  );
  return rows;
}
