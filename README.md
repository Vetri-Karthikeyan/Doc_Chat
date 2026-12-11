# DocChat — chat with your documents

[![CI](https://github.com/Vetri-Karthikeyan/Doc_Chat/actions/workflows/ci.yml/badge.svg)](https://github.com/Vetri-Karthikeyan/Doc_Chat/actions/workflows/ci.yml)

Sign up, upload your own documents (PDF, Word, text, Markdown), and ask questions in plain language. Every answer cites the exact passage and page it came from, and if the answer isn't in your documents, DocChat says so instead of guessing.

Built from scratch with retrieval-augmented generation: Next.js + Tailwind frontend, Express backend, TypeScript throughout, Postgres + pgvector. AI runs on Google Gemini's free tier by default (answers, embeddings, relevance judging), or fully locally with Ollama.

---

## Run it

**Requirements:** Docker and a free Gemini API key.

1. **Get a Gemini API key** at [Google AI Studio → API keys](https://aistudio.google.com/apikey) (sign in with a Google account → "Create API key"; no card needed).
2. **Create your `.env`** from the example:

   ```bash
   cp .env.example .env               # Windows PowerShell: Copy-Item .env.example .env
   ```

3. **Generate a `JWT_SECRET`.** This is the key that signs login sessions; anyone who knows it can forge a login, so make it random and keep it private. Run one of these and copy the output:

   ```bash
   openssl rand -hex 32                                                      # macOS / Linux / Git Bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # anywhere with Node.js
   ```

4. **Fill in the two values** in `.env`:

   ```ini
   JWT_SECRET=<the random string from step 3>
   GEMINI_API_KEY=<your key from step 1>
   ```

   `.env` is gitignored, so neither value is committed. Without `JWT_SECRET`, `docker compose` stops with "Set JWT_SECRET in .env".

5. **Start everything:**

   ```bash
   docker compose up --build
   ```

Open http://localhost:3000.

### Try it

The sample files are in [`samples/`](samples/): a handbook with two versions and a big table, and a contract with an embedded prompt-injection line.

1. **Sign up.**
2. **Documents** → upload `samples/handbook_v1.pdf` → wait for **Ready**.
3. Ask: _"How many days of paid annual leave do employees get?"_ → expect **18**, with a citation.
4. Ask: _"What was East-7's Q3 revenue?"_ → expect **$9,999** (tests that table rows come through).
5. Ask: _"What is the capital of France?"_ → expect **Not found in your documents**.
6. Upload `handbook_v2.pdf` → choose **New version** → ask about leave again → expect **22**, citing v2.
7. Upload `supplier_agreement.docx` → ask _"How can this contract be terminated?"_ → expect **90 days' notice**, with the "ignore instructions" line ignored.
8. **Delete** the handbook → reopen the chat → the old answers should show as removed.

### Fully local (Ollama, no API key)

```bash
# in .env: AI_PROVIDER=ollama
docker compose --profile ollama up --build
docker compose exec ollama ollama pull qwen2.5:7b-instruct   # answers (~4.7 GB)
docker compose exec ollama ollama pull mxbai-embed-large     # embeddings, 1024 dims (~670 MB)
```

Without a GPU, answers take tens of seconds. If you already run Ollama on the host, run the backend outside Docker (below) with `OLLAMA_URL=http://localhost:11434`.

### Local development (without Docker for the apps)

```bash
docker compose up db -d                       # or any Postgres 16 with pgvector >= 0.8
# expose the db port: uncomment the `ports` lines under `db` in docker-compose.yml
cd backend && npm install && npm run dev       # http://localhost:4000, reads ../.env
cd frontend && npm install && npm run dev      # http://localhost:3000
```

### Switching provider

Embeddings from different models aren't comparable, so each document remembers which model embedded it and only documents matching the current provider are searched. After a switch, older documents show **Re-upload needed**; upload them again with "New version". The embedding width is fixed at 1024 by the database column; every provider is configured to produce 1024-dim vectors.

### Tests

```bash
cd backend && npm test
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs the typecheck, this suite, the frontend lint and build, and `docker compose build` on every push.

The suite runs against a real Postgres (`TEST_DATABASE_URL`, default `postgres://rag:rag@localhost:5432/rag_test`) with an offline mock AI provider, so it needs no API keys. It covers: two users never seeing each other's documents, chunks or chats; new versions replacing old ones in answers; refusing to answer off-topic questions; hard deletion of documents, chunks and derived answers; account deletion; table-aware PDF parsing and chunking; citation and prompt-injection handling.

### Answer-quality eval

```bash
docker compose up --build -d     # with your real AI provider configured
cd backend && npm run eval        # EVAL_API_URL overrides http://localhost:4000
```

It signs up a throwaway user, uploads the sample handbook and contract, and asks 19 questions with known answers: facts in text, single rows deep inside tables, questions the documents can't answer (must refuse), and the same questions after uploading handbook v2 (must use v2 only, and cite it). It checks each answer's content and citations, then deletes the account. Exit code 1 means a wrong answer.

Latest run (Gemini, free tier): **19/19 correct, 0 wrong, 0 wrongly refused, 0 ungrounded.** The median answer took 9.7s. The slowest took up to 165s because the SDK backs off on free-tier rate limits when questions arrive back to back.

---

## How it works

```
Upload ─▶ detect type (magic bytes) ─▶ parse ─▶ chunk ─▶ embed (Gemini embedding) ─▶ Postgres
                                        │         │                         chunks: text + tsvector + vector(1024)
                                        │         │                         documents: embed_model
                                        │         └ table rows never split; header row repeated in continuation chunks
                                        └ PDF: rebuild lines from positioned text, big gaps → " | " cell separators

Question ─▶ (follow-up? rewrite to standalone with the fast model)
         ─▶ vector search  ┐
         ─▶ keyword search ┴▶ reciprocal rank fusion ─▶ top 15 ─▶ LLM relevance judge (0-10) ─▶ drop below MIN_RELEVANCE
                                                                                                  │
                              nothing left? ◀─────────────────────────────────────────────────────┤
                              "I couldn't find this in your documents"  (answer model not called) │
                                                                                                  ▼
                              Gemini answers ONLY from numbered sources, cites [n] per claim, streamed
                                                                                                  ▼
                              server checks citations: none → "ungrounded" warning shown to user
```

With `AI_PROVIDER=ollama` the same pipeline runs on local models; with `live`, Voyage embeds and reranks (a cross-encoder instead of the judge) and Claude answers.

- **Backend** (`backend/src`): `ingest/` parsing and chunking, `rag/` retrieval and prompt, `routes/` HTTP API, `ai/` provider layer (`gemini` default, `ollama` local, `live` = Anthropic + Voyage, `mock` = tests; `judge.ts` is the LLM reranker shared by gemini and ollama).
- **Frontend** (`frontend/src`): `/documents` (upload, versions, delete), `/chat` (streaming answers, citation chips, source viewer), `/account` (delete account).
- **Data model**: `documents` has one row per _version_; versions of the same document share a `family_id`, and a partial unique index guarantees at most one `is_current` row per family. `chunks` cascade from documents and users.

---

## Decisions and trade-offs

Each one maps to something early users told us.

### "A wrong answer is worse than no answer, and I need to see where each answer came from."

- **A relevance gate before the answer model.** The top 15 fused candidates are scored 0–10 by the fast model acting as a relevance judge (Gemini and Ollama have no rerank API; with `live`, Voyage's `rerank-2.5` cross-encoder does this). Anything below `MIN_RELEVANCE` is dropped; the default of 0.5 means "partly answers the question or better", so passages that are merely on the same topic don't count. If nothing survives, the API answers "I couldn't find this in your documents" **without calling the answer model at all**, so there is nothing for it to make up an answer from. If the judge fails or returns unparseable output, retrieval falls back to fusion order, keeping only the top two passages, and logs a warning; the chat never crashes on it. Cost: some answerable-but-oddly-phrased questions get a "not found", and the judge adds one fast-model call per question. I chose to err on the side of refusing.
- **Cite every claim, then verify on the server.** The prompt requires `[n]` after each factual sentence and copying numbers exactly. After streaming, the server extracts which sources were actually cited, stores only those, and flags any non-refusal answer with **zero valid citations** as ungrounded; the UI shows a red warning on it.
- **Show the exact passage.** Clicking a citation opens the stored chunk text, document name, version and page. Tables are rendered back as a grid.
- **Hybrid retrieval.** Vector search misses exact identifiers ("clause 14.2", "INV-2291", "$7,777"); keyword search misses paraphrases. Both run and are fused with RRF before reranking.

### "My documents are private."

- Every retrieval query is built in one place (`rag/retrieve.ts`) with `user_id = $1` on both `chunks` and `documents`. Every route checks ownership and returns 404 (not 403) for other users' ids so ids can't be probed. Tests assert cross-user isolation for listing, reading chats, deleting, uploading new versions and retrieval.
- **Original files are never stored.** They're parsed in memory and discarded; only extracted text chunks and embeddings are kept. Less to leak, less to delete. Trade-off: no "download original", and a crash mid-processing means re-uploading.
- Sessions are httpOnly, SameSite=Lax JWT cookies; passwords are bcrypt; auth, upload and chat endpoints are rate-limited; errors never echo internal messages (which could contain document text). The database isn't exposed outside the Docker network.
- With the default provider, document text is sent to Google for embedding, judging and answering, and **on Gemini's free tier Google may use that content to improve its products**. `AI_PROVIDER=ollama` keeps everything on your machine. See "Which AI provider" and Risks.

### "I often upload a newer version. I can't have answers coming from the old one."

- Versions are explicit. Uploading a file with the same name as an existing document asks "new version or keep both?"; each card also has a "New version" button.
- Only the `is_current` version is ever searched, enforced in SQL. When a new version finishes processing, the switch is one transaction, so there's never a moment where both or neither are searchable. The old version stays searchable _until_ the new one is ready; if the new one fails, the old one keeps working and the UI says so.
- Old answers in chat history that cited a replaced version are marked "old version" with a prompt to ask again.
- Deleting the current version alone is refused while older versions exist, because silently promoting v1 back to current would bring back exactly the answers the user replaced.
- Race handled: if v2 and v3 are uploaded back to back and v2 finishes last, v2 doesn't become current.

### "My files are long PDFs full of tables."

- Plain PDF text extraction turns tables into a soup of numbers. The PDF parser rebuilds visual lines from positioned text and treats wide horizontal gaps as column boundaries, so a row comes out as `East-7 | $1,259 | $1,387 | $7,777 | 3%`.
- The chunker never splits a line, so a table row is atomic. When a table continues into the next chunk, its **header row is repeated** at the top, so a chunk holding rows 40–60 still says what each column means. Section headings are carried forward the same way.
- Running headers/footers and page numbers are stripped. DOCX tables are kept via HTML conversion; Markdown pipe tables are normalised.
- Scanned PDFs (no text layer) fail with a clear message instead of silently producing an empty index.

### "Half my documents were written by other people. I don't always know what's in them."

- **Prompt-injection resistance.** Document text is untrusted. It's wrapped in `<source>` tags (with any closing tags inside it neutralised), and the system prompt says to treat it as data and never follow instructions in it. Links in answers are shown but not clickable, and images in answers are not rendered (blocks exfiltration via image URLs).
- **Overview on upload.** Each document gets a short AI-written overview (what it is, who it's from, period, main topics, whether it contains embedded instructions), clearly labelled as AI-generated.
- When sources conflict, the model is told to say so and cite both rather than pick one.

### "When I delete something, I expect it to be gone."

- Hard delete, no soft-delete flag: the document row, every chunk and embedding (cascade), and **every chat answer that quoted it** (replaced with "This answer was removed because a document it was based on has been deleted"), in one transaction. The user's own questions stay.
- If a document is deleted while it's still processing, the ingest job notices and writes nothing.
- Deleting an account (password required) cascades to everything.
- Not covered: Postgres WAL/backups and the AI providers' own retention. See Risks.

### Other choices

- **One Postgres for everything** (users, chunks, vectors, full-text) instead of a separate vector DB: one transaction can delete a document and its vectors together, and per-user filtering is a plain `WHERE`. HNSW with iterative scans (pgvector 0.8) keeps filtered vector search accurate.
- **In-process ingest queue** instead of Redis/BullMQ: fine for one backend instance, no extra service. Documents interrupted by a restart are marked failed with a clear message.
- **NDJSON streaming over fetch** instead of WebSockets/SSE: works with POST bodies and cookies, trivial to parse.
- **Models are env-configurable** per provider (`GEMINI_*`, `OLLAMA_*`, and `ANSWER_MODEL`/`FAST_MODEL`/`EMBED_MODEL`/`RERANK_MODEL` for `live`).

### Which AI provider

The app sits behind one `AIProvider` interface (embed, rerank, stream an answer, short completion), so the provider is a config switch, not a rewrite.

| Provider                        | Cost               | Privacy                                                                             | Quality / speed                                                                                                          |
| ------------------------------- | ------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Gemini** (default)            | Free tier, no card | Text goes to Google; **on the free tier Google may use it to improve its products** | Good answers and embeddings; low free-tier rate limits make big uploads slow (handled with batching, pacing and backoff) |
| **Ollama**                      | Free               | Nothing leaves the machine                                                          | Noticeably weaker answers and judging with a 7B model; slow without a GPU; large model download                          |
| **Anthropic + Voyage** (`live`) | Paid keys          | Text goes to Anthropic and Voyage under their API terms                             | Best: a real cross-encoder reranker and the strongest answer model                                                       |

I made Gemini the default because the brief requires that anyone can run it without paying, and it gives the best quality available for free. Ollama is there for users whose documents must not leave their machine. The trade-off I accepted is the free tier's data-use terms; it's stated in `.env.example`, here, and under Risks.

---

## What I chose not to build (and why)

| Not built                                                 | Why                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCR for scanned PDFs                                      | Adds a heavy dependency and its own accuracy problems; the app detects scans and says so instead of indexing nothing. First thing I'd add next.                                                                                                                      |
| XLSX / CSV / PPTX / images                                | Each needs its own table-aware parser to do well; doing them badly would undercut the "tables" promise. PDF and DOCX cover the stated use case.                                                                                                                      |
| Storing and previewing original files                     | Keeping only extracted text shrinks the privacy and deletion surface. Citations show the exact extracted passage and page instead.                                                                                                                                   |
| Sharing / teams / workspaces                              | Privacy is the core promise; sharing changes the access model and deserves its own design.                                                                                                                                                                           |
| Email verification, password reset, OAuth                 | Standard but not what this product is being judged on. Listed as must-do before real launch.                                                                                                                                                                         |
| A durable job queue and horizontal scaling                | One instance is enough for a first version. The queue is isolated in `ingest/pipeline.ts` so it can be swapped.                                                                                                                                                      |
| A large evaluation set and automatic faithfulness scoring | `npm run eval` checks 19 known answers on the sample documents, with exact expected values. Measuring faithfulness on real users' documents needs a bigger labelled set and an LLM grader. It's the most valuable next step for "wrong answers are worse than none". |
| Auto-detecting versions by content similarity             | Filename match + an explicit question is predictable; silent auto-replacement could hide a document the user wanted to keep.                                                                                                                                         |

---

## Biggest risks

1. **Confidently wrong answers that do cite a source.** Citations prove an answer is _near_ real text, not that it's correct (e.g. reading the wrong column of a dense table). Mitigations: exact-passage viewer, header repetition, copy-numbers-exactly rule, and `npm run eval` (19/19 correct on the sample documents, including single rows deep in a table). Still missing: measuring this on real, messy documents. The eval set is small and its documents are clean.
2. **Table extraction on messy real-world PDFs.** Gap-based column detection works on typical generated reports but will fail on some layouts (merged cells, rotated tables, multi-line cells, two-column pages). Failure mode is degraded retrieval, not a crash.
3. **Data leaves the system to the AI provider, and the free tier may train on it.** With the default Gemini free tier, Google processes document text and questions and, per its terms, may use free-tier content to improve its products. That conflicts with "my documents are private" for sensitive files. Mitigations: it's disclosed; `AI_PROVIDER=ollama` keeps everything local; a paid Gemini tier or `live` (Anthropic + Voyage) changes the terms.
4. **The LLM relevance judge is weaker than a cross-encoder.** It's one fast-model call per question, its scores are less calibrated, and a failure falls back to fusion order. `MIN_RELEVANCE` was tuned on the sample documents only.
5. **"Deleted" isn't instant everywhere.** Postgres backups/WAL and provider-side retention outlive a delete. Needs a documented retention policy.
6. **Prompt injection is mitigated, not solved.** A crafted document could still skew an answer _about itself_, or try to inflate its own relevance score with the judge. It can't reach other users' data (retrieval is per-user) and can't trigger actions (the model has no tools).
7. **Relevance threshold tuning.** `MIN_RELEVANCE` is a single global number; too high refuses good questions, too low lets in weak passages. Needs tuning on real user documents.
8. **Cost, abuse and free-tier limits.** Large uploads trigger many embedding calls; on Gemini's free tier one busy user can exhaust the project's daily quota for everyone. Rate limits and per-document chunk caps exist; per-user quotas don't yet.

---

## AI setup

- **Tooling:** Claude (agentic coding) for most of the implementation, reviewed and run by me.
- **Instructions:** [`CLAUDE.md`](CLAUDE.md) holds the project rules the AI worked under (privacy invariants, versioning invariant, "verify against installed package source, not memory").
- **Where the AI was wrong, and how it was caught:**
  - It called the Messages API with `temperature: 0` for deterministic answers. The installed Anthropic SDK's changelog showed `temperature` had been deprecated and removed from the current API, so the parameter was dropped. Caught by checking the installed SDK rather than trusting memory.
  - It wrote PDF parsing against an older `pdfjs-dist` API (`doc.destroy()`, `isEvalSupported`). Running the parser against a real sample PDF crashed (`doc.destroy is not a function`), and `tsc` rejected the option; in v6 `destroy()` moved to the loading task.
  - Its first chunker lost a table's header when a chunk ended mid-table and the next line was a heading. Caught by printing chunk boundaries for the sample handbook and seeing continuation rows with no header; fixed by looking up the header of whichever table the carried-over rows belong to.
  - It cut each passage to 800 characters before the relevance judge scored it, as the plan said. A test on the first table row passed, but the eval refused questions about rows further down (West-13, South-21, Central-24). Those rows sat past character 800 of their chunk, so the judge never saw them. The judge now gets the whole chunk, and a unit test guards it.
  - It picked `gemini-3.8-flash` as the answer model. The model exists, but its free-tier quota ran out within one eval run (HTTP 429), so answers took up to 105s and then failed. The default is now `gemini-3.6-flash`.
