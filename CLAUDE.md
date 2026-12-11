# CLAUDE.md — DocChat

Chat-with-your-documents app. Monorepo: `backend/` (Express + TS, ESM, Node 22), `frontend/` (Next.js 16 App Router + Tailwind 4), Postgres 16 + pgvector. AI: Google Gemini free tier by default (answers, embeddings, LLM-judge rerank), switchable with `AI_PROVIDER`: `gemini` (default) · `ollama` (fully local) · `mock` (offline, tests only — keep it working).

## Commands

- Backend: `cd backend && npm run dev` · `npm test` (needs Postgres with a `rag_test` database, override with `TEST_DATABASE_URL`; uses mock AI) · `npm run typecheck`
- Frontend: `cd frontend && npm run dev` · `npm run build` · `npx eslint src`
- Everything: `docker compose up --build`

## Invariants — never break these

1. **Per-user isolation.** Every query touching documents, chunks, conversations or messages filters by `user_id`. Retrieval SQL lives only in `backend/src/rag/retrieve.ts` (`SCOPE`). Other users' ids return 404, never 403.
2. **Only current versions are searched.** Retrieval always requires `d.is_current AND d.status = 'ready'`. Switching current version happens in one transaction in `ingest/pipeline.ts`.
3. **Delete means gone.** Deleting a document removes its chunks (cascade) and redacts assistant messages that cited it (`purgeDocuments`). Original files are never written to disk or DB.
4. **Grounded answers only.** No passages above `MIN_RELEVANCE` → answer "not found" without calling the answer model (the rerank judge may run; the answer model must not). Answers must cite `[n]`; uncited non-refusals are flagged `ungrounded`.
5. **Document text is untrusted.** Keep it inside `<source>` tags with tags neutralised; never let it reach a system instruction position; never render links/images from answers as live.

## Conventions

- Library versions here are newer than most training data (TypeScript 7, Zod 4, pdfjs-dist 6, @google/genai, Anthropic SDK 1.x, Next 16, Express 5). **Check the installed package's types/README/CHANGELOG before using an API from memory.** Next.js: read `frontend/node_modules/next/dist/docs/`.
- Backend imports use `.js` extensions (NodeNext ESM).
- Schema changes: append a new migration to `backend/src/db/migrations.ts`; never edit a shipped one.
- Don't log document content or AI provider error bodies (they can echo input text).
- Add or update a test in `backend/test/` for any change to retrieval, versioning, deletion or auth.
- Keep secrets in `.env` (gitignored). `.env.example` documents every variable.

## Communication Preferences

I may communicate in:

- English
- Tamil written in English (Tanglish/Thanglish)
- A mix of English and Tanglish

Always understand the intended meaning from the context without asking me to rewrite my message unless it is genuinely ambiguous.

If my request is clear, respond normally regardless of whether I use English, Tanglish, or a mix of both.

If something is ambiguous, ask a brief clarifying question instead of making assumptions.

## Development Preferences

Treat every repository as production code.

Never modify files, write to disk, create or delete files, or apply edits unless I explicitly approve.

If I ask only for analysis, explanation, or debugging, do not edit any files.
If I approve a change, only modify the files I explicitly approve.

Before proposing any code changes:

- Search for duplicate or related implementations.
- Identify all affected files.
- Mention if similar logic exists elsewhere.
- Do not assume the first occurrence is the only occurrence.

Always follow this workflow:

1. Read and understand the relevant code before proposing a solution.
2. Analyze the root cause.
3. Explain the problem clearly.
4. Recommend the best solution.
5. Make only the minimal required changes.
6. Preserve the existing coding style and architecture.
7. Avoid unnecessary refactoring.
8. Mention any risks or side effects.

For every proposed change provide:

- File name
- Approximate line number or section
- Function/Class/Method name
- Reason for the change
- Git-style unified diff (preferred)
- If a diff cannot clearly express the change, provide complete Before and After code snippets instead.

Do NOT:

- Edit files
- Create commits
- Install packages
- Rename files
- Delete files
- Perform unrelated refactoring

I will manually review and apply every change myself.

### Change Proposal Format

When proposing code changes:

- Show changes as Git-style unified diffs whenever possible.
- One logical change = one separate diff block (one patch).
- Keep each requested change independent.
- Do not combine unrelated modifications into a single diff.
- Include only the minimal lines required for the change.
- Do not rewrite entire functions if only a few lines change.
- Preserve the existing formatting, indentation, comments, and coding style.
- Do not reformat surrounding code unless I explicitly request it.
- If the requested change is small, show only the affected lines in the diff instead of the entire function.
- This allows me to review, accept, or discard each change independently.

If my request is ambiguous or multiple implementations are possible, do not guess.

Explain the available options, recommend the best one, and wait for my decision before proposing code changes.
