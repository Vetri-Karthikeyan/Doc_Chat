import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { z } from "zod";
import { ai } from "../ai/index.js";
import { requireAuth, userId } from "../auth/session.js";
import { config } from "../config.js";
import { pool, withTransaction, type Queryable } from "../db/pool.js";
import { detectKind, enqueue } from "../ingest/pipeline.js";
import { HttpError, isUuid, notFound } from "../lib/http.js";

// Memory storage: the raw file is parsed and discarded, never persisted.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: config.NODE_ENV === "test" ? 1000 : 60,
  keyGenerator: (req) => req.userId ?? "anon",
  message: { error: "Upload limit reached, try again later", code: "rate_limited" },
});

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

type DocRow = {
  id: string;
  family_id: string;
  version: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
  page_count: number | null;
  chunk_count: number;
  status: "processing" | "ready" | "failed";
  error: string | null;
  summary: string | null;
  is_current: boolean;
  created_at: string;
  ready_at: string | null;
};

const DOC_COLUMNS = `id, family_id, version, filename, mime_type, size_bytes, page_count, chunk_count,
  status, error, summary, is_current, created_at, ready_at`;

/** Lists documents grouped by family (all versions of one document), newest first. */
documentsRouter.get("/", async (req, res) => {
  const { rows: raw } = await pool.query<DocRow & { embed_model: string | null }>(
    `SELECT ${DOC_COLUMNS}, embed_model FROM documents WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId(req)],
  );
  // Ready versions embedded by a different model than the current provider's aren't searched; flag them for re-upload.
  const rows = raw.map(({ embed_model, ...r }) => ({
    ...r,
    needs_reupload: r.status === "ready" && embed_model !== ai().embedModel,
  }));
  const families = new Map<string, (typeof rows)[number][]>();
  for (const r of rows) {
    if (!families.has(r.family_id)) families.set(r.family_id, []);
    families.get(r.family_id)!.push(r);
  }
  res.json({
    families: [...families.entries()].map(([familyId, versions]) => {
      versions.sort((a, b) => b.version - a.version);
      const current = versions.find((v) => v.is_current) ?? null;
      return {
        familyId,
        filename: (current ?? versions[0]).filename,
        current,
        latest: versions[0],
        versions,
      };
    }),
  });
});

/**
 * Upload a document, or a new version of one (pass replacesFamilyId).
 * Responds 202 immediately; parsing and embedding continue in the background.
 * The previous version stays searchable until the new one is ready, then is switched off atomically.
 */
documentsRouter.post("/", uploadLimiter, upload.single("file"), async (req, res) => {
  const uid = userId(req);
  const file = req.file;
  if (!file) throw new HttpError(400, "No file uploaded", "no_file");
  const filename = sanitizeFilename(Buffer.from(file.originalname, "latin1").toString("utf8"));
  const kind = detectKind(filename, file.buffer);
  if (!kind) throw new HttpError(415, "Unsupported file type. Upload PDF, DOCX, TXT or Markdown.", "unsupported_type");

  const { replacesFamilyId } = z.object({ replacesFamilyId: z.uuid().optional() }).parse(req.body ?? {});
  const sha256 = createHash("sha256").update(file.buffer).digest("hex");

  const doc = await withTransaction(async (db) => {
    // A copy embedded by a different model isn't searchable, so re-uploading it is allowed (that's the fix for it).
    const dup = await db.query<{ filename: string }>(
      `SELECT filename FROM documents WHERE user_id = $1 AND sha256 = $2
         AND (status = 'processing' OR (status = 'ready' AND embed_model = $3)) LIMIT 1`,
      [uid, sha256, ai().embedModel],
    );
    if (dup.rows[0]) {
      throw new HttpError(409, `This exact file is already uploaded as "${dup.rows[0].filename}".`, "duplicate");
    }

    let familyId: string = randomUUID();
    let version = 1;
    if (replacesFamilyId) {
      const fam = await db.query<{ max: number }>(
        "SELECT max(version) AS max FROM documents WHERE family_id = $1 AND user_id = $2",
        [replacesFamilyId, uid],
      );
      if (fam.rows[0]?.max == null) throw notFound("Document to replace not found");
      // Serialize concurrent new-version uploads to the same family.
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [replacesFamilyId]);
      familyId = replacesFamilyId;
      const again = await db.query<{ max: number }>("SELECT max(version) AS max FROM documents WHERE family_id = $1", [
        familyId,
      ]);
      version = Number(again.rows[0].max) + 1;
    }

    const { rows } = await db.query<DocRow>(
      `INSERT INTO documents (user_id, family_id, version, filename, mime_type, size_bytes, sha256, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'processing') RETURNING ${DOC_COLUMNS}`,
      [uid, familyId, version, filename, file.mimetype || "application/octet-stream", file.size, sha256],
    );
    return rows[0];
  });

  enqueue({ documentId: doc.id, userId: uid, filename, kind, buffer: file.buffer });
  res.status(202).json({ document: doc });
});

/**
 * Deletes one version. Deleting the current version while older versions exist is refused,
 * because silently promoting an older version would bring back answers the user replaced.
 */
documentsRouter.delete("/:id", async (req, res) => {
  const uid = userId(req);
  const id = req.params.id;
  if (!isUuid(id)) throw notFound();
  const result = await withTransaction(async (db) => {
    const { rows } = await db.query<{ family_id: string; is_current: boolean }>(
      "SELECT family_id, is_current FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE",
      [id, uid],
    );
    if (!rows[0]) throw notFound();
    if (rows[0].is_current) {
      const others = await db.query("SELECT 1 FROM documents WHERE family_id = $1 AND id <> $2 LIMIT 1", [
        rows[0].family_id,
        id,
      ]);
      if (others.rowCount) {
        throw new HttpError(
          409,
          "This is the current version. Delete the whole document, or upload a newer version first.",
          "current_version",
        );
      }
    }
    return purgeDocuments(db, uid, [id]);
  });
  res.json(result);
});

/** Deletes every version of a document. */
documentsRouter.delete("/family/:familyId", async (req, res) => {
  const uid = userId(req);
  const familyId = req.params.familyId;
  if (!isUuid(familyId)) throw notFound();
  const result = await withTransaction(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      "SELECT id FROM documents WHERE family_id = $1 AND user_id = $2 FOR UPDATE",
      [familyId, uid],
    );
    if (!rows.length) throw notFound();
    return purgeDocuments(db, uid, rows.map((r) => r.id));
  });
  res.json(result);
});

/**
 * Hard delete: rows, chunks and embeddings (cascade), plus every assistant answer that cited
 * the document, because those answers contain text taken from it.
 */
export async function purgeDocuments(db: Queryable, uid: string, ids: string[]) {
  const redacted = await db.query(
    `UPDATE messages SET content = $3, citations = '[]'::jsonb, flags = flags || '{"redacted": true}'::jsonb
     WHERE user_id = $1 AND role = 'assistant' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(citations) c WHERE c->>'documentId' = ANY($2::text[])
     )`,
    [uid, ids, "This answer was removed because a document it was based on has been deleted."],
  );
  const deleted = await db.query("DELETE FROM documents WHERE user_id = $1 AND id = ANY($2::uuid[])", [uid, ids]);
  return { deleted: deleted.rowCount ?? 0, redactedAnswers: redacted.rowCount ?? 0 };
}

function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "document";
  return base.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "document";
}
