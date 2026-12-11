/**
 * Ordered, append-only migrations. Never edit one that has shipped; add a new one.
 * Kept as TS strings so they ship inside the compiled build without copying .sql files.
 */
export const migrations: { id: string; sql: string }[] = [
  {
    id: "001_init",
    sql: `
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

-- One row per uploaded version. A "family" groups versions of the same document.
-- Only the row with is_current = true is ever searched.
CREATE TABLE documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   uuid NOT NULL,
  version     int  NOT NULL,
  filename    text NOT NULL,
  mime_type   text NOT NULL,
  size_bytes  int  NOT NULL,
  sha256      text NOT NULL,
  page_count  int,
  chunk_count int NOT NULL DEFAULT 0,
  status      text NOT NULL CHECK (status IN ('processing', 'ready', 'failed')),
  error       text,
  summary     text,
  is_current  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  ready_at    timestamptz,
  UNIQUE (family_id, version)
);
CREATE INDEX documents_user ON documents (user_id, created_at DESC);
CREATE UNIQUE INDEX documents_one_current_per_family ON documents (family_id) WHERE is_current;

CREATE TABLE chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chunk_index int  NOT NULL,
  page_start  int,
  page_end    int,
  content     text NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  embedding   vector(1024) NOT NULL
);
CREATE INDEX chunks_document ON chunks (document_id);
CREATE INDEX chunks_user ON chunks (user_id);
CREATE INDEX chunks_tsv ON chunks USING gin (tsv);
CREATE INDEX chunks_embedding ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user ON conversations (user_id, updated_at DESC);

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  citations       jsonb NOT NULL DEFAULT '[]'::jsonb,
  flags           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation ON messages (conversation_id, created_at);
CREATE INDEX messages_citations ON messages USING gin (citations jsonb_path_ops);
`,
  },
  {
    // Embeddings from different models live in different vector spaces and can't be compared.
    // Each document records the model that embedded it; retrieval only searches documents matching
    // the current provider, and the UI asks for a re-upload for the rest.
    id: "002_embed_model",
    sql: `
ALTER TABLE documents ADD COLUMN embed_model text;
-- Documents ingested before this migration were embedded by the only real provider that existed then.
UPDATE documents SET embed_model = 'live/voyage-3.5' WHERE status = 'ready';
`,
  },
];
