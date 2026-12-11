import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";
import { idle } from "../src/ingest/pipeline.js";

const app = createApp();
const samples = resolve(import.meta.dirname, "../../samples");
const v1 = () => readFileSync(resolve(samples, "handbook_v1.pdf"));
const v2 = () => readFileSync(resolve(samples, "handbook_v2.pdf"));

async function signup(email: string) {
  const agent = request.agent(app);
  await agent.post("/auth/signup").send({ email, password: "correct horse battery" }).expect(201);
  return agent;
}

/** Sends a question and parses the NDJSON stream into its final message. */
async function ask(agent: ReturnType<typeof request.agent>, conversationId: string, content: string) {
  const res = await agent.post(`/chat/conversations/${conversationId}/messages`).send({ content }).expect(200);
  const events = res.text.trim().split("\n").map((l) => JSON.parse(l));
  const done = events.find((e) => e.type === "done");
  expect(done, `stream ended without done: ${res.text}`).toBeTruthy();
  return done.message;
}

beforeAll(async () => {
  if (!existsSync(resolve(samples, "handbook_v1.pdf"))) {
    execFileSync("python3", [resolve(samples, "../scripts/make_samples.py"), samples]);
  }
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate();
});

afterAll(async () => {
  await pool.end();
});

describe("auth", () => {
  it("rejects unauthenticated access and duplicate emails", async () => {
    await request(app).get("/documents").expect(401);
    await signup("dup@example.com");
    await request(app).post("/auth/signup").send({ email: "DUP@example.com", password: "another password" }).expect(409);
  });

  it("logs in with the right password only", async () => {
    await request(app).post("/auth/login").send({ email: "dup@example.com", password: "wrong password" }).expect(401);
    await request(app).post("/auth/login").send({ email: "dup@example.com", password: "correct horse battery" }).expect(200);
  });
});

describe("documents, versions, privacy and deletion", () => {
  let alice: ReturnType<typeof request.agent>;
  let bob: ReturnType<typeof request.agent>;
  let familyId: string;
  let convId: string;

  beforeAll(async () => {
    alice = await signup("alice@example.com");
    bob = await signup("bob@example.com");
  });

  it("ingests a PDF and answers with citations to it", async () => {
    const up = await alice.post("/documents").attach("file", v1(), "handbook.pdf").expect(202);
    familyId = up.body.document.family_id;
    await idle();
    const list = await alice.get("/documents").expect(200);
    expect(list.body.families[0].current).toMatchObject({ status: "ready", version: 1 });
    expect(list.body.families[0].current.chunk_count).toBeGreaterThan(0);

    convId = (await alice.post("/chat/conversations").expect(201)).body.conversation.id;
    const msg = await ask(alice, convId, "How many days of paid annual leave do employees get?");
    expect(msg.citations.length).toBeGreaterThan(0);
    expect(msg.citations[0]).toMatchObject({ filename: "handbook.pdf", version: 1, pageStart: 1 });
    expect(msg.citations.map((c: { content: string }) => c.content).join()).toContain("18 days");
  });

  it("refuses rather than guesses when nothing relevant exists", async () => {
    const msg = await ask(alice, convId, "What is the capital of France?");
    expect(msg.flags.noAnswer).toBe(true);
    expect(msg.citations).toEqual([]);
  });

  it("rejects an identical re-upload", async () => {
    await alice.post("/documents").attach("file", v1(), "copy.pdf").expect(409);
  });

  it("never shows one user's documents, chunks or chats to another", async () => {
    const list = await bob.get("/documents").expect(200);
    expect(list.body.families).toEqual([]);
    await bob.get(`/chat/conversations/${convId}/messages`).expect(404);
    await bob.delete(`/documents/family/${familyId}`).expect(404);
    await bob.post("/documents").field("replacesFamilyId", familyId).attach("file", v2(), "x.pdf").expect(404);

    const bobConv = (await bob.post("/chat/conversations").expect(201)).body.conversation.id;
    await bob.post("/documents").attach("file", Buffer.from("Bob's notes about gardening tomatoes."), "bob.txt").expect(202);
    await idle();
    const msg = await ask(bob, bobConv, "How many days of paid annual leave do employees get?");
    expect(JSON.stringify(msg)).not.toContain("18 days");
    expect(msg.citations.every((c: { filename: string }) => c.filename === "bob.txt")).toBe(true);
  });

  it("answers only from the newest version after a new version is uploaded", async () => {
    await alice.post("/documents").field("replacesFamilyId", familyId).attach("file", v2(), "handbook.pdf").expect(202);
    await idle();
    const list = await alice.get("/documents").expect(200);
    const fam = list.body.families.find((f: { familyId: string }) => f.familyId === familyId);
    expect(fam.versions.map((v: { version: number; is_current: boolean }) => [v.version, v.is_current])).toEqual([
      [2, true],
      [1, false],
    ]);

    const msg = await ask(alice, convId, "How many days of paid annual leave do employees get?");
    expect(msg.citations.length).toBeGreaterThan(0);
    expect(msg.citations.every((c: { version: number }) => c.version === 2)).toBe(true);
    const text = msg.citations.map((c: { content: string }) => c.content).join();
    expect(text).toContain("22 days");
    expect(text).not.toContain("18 days");

    // The earlier answer is still in the chat, but flagged as citing an outdated version.
    const history = await alice.get(`/chat/conversations/${convId}/messages`).expect(200);
    const first = history.body.messages.find((m: { role: string }) => m.role === "assistant");
    expect(first.citations[0].outdated).toBe(true);
  });

  it("won't delete the current version alone (that would resurrect the old one)", async () => {
    const list = await alice.get("/documents").expect(200);
    const fam = list.body.families.find((f: { familyId: string }) => f.familyId === familyId);
    await alice.delete(`/documents/${fam.current.id}`).expect(409);
  });

  it("hard-deletes a document, its chunks, and answers derived from it", async () => {
    const res = await alice.delete(`/documents/family/${familyId}`).expect(200);
    expect(res.body.deleted).toBe(2);
    expect(res.body.redactedAnswers).toBeGreaterThanOrEqual(2);

    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM chunks c JOIN users u ON u.id = c.user_id WHERE u.email = 'alice@example.com'",
    );
    expect(rows[0].n).toBe(0);

    const history = await alice.get(`/chat/conversations/${convId}/messages`).expect(200);
    const leaked = JSON.stringify(history.body.messages.filter((m: { role: string }) => m.role === "assistant"));
    expect(leaked).not.toMatch(/18 days|22 days/);
  });

  it("deleting the account removes everything", async () => {
    await bob.delete("/auth/me").send({ password: "wrong" }).expect(401);
    await bob.delete("/auth/me").send({ password: "correct horse battery" }).expect(200);
    const { rows } = await pool.query(
      "SELECT (SELECT count(*) FROM users WHERE email = 'bob@example.com')::int AS users, (SELECT count(*) FROM documents d WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = d.user_id))::int AS orphans",
    );
    expect(rows[0]).toEqual({ users: 0, orphans: 0 });
    await bob.get("/documents").expect(401);
  });

  it("never searches documents embedded by a different model, and flags them for re-upload", async () => {
    const carol = await signup("carol@example.com");
    const conv = (await carol.post("/chat/conversations").expect(201)).body.conversation.id;
    const up = await carol
      .post("/documents")
      .attach("file", Buffer.from("The warranty period for all pumps is 36 months."), "warranty.txt")
      .expect(202);
    await carol.post("/documents").attach("file", Buffer.from("Office plants are watered on Fridays."), "plants.txt").expect(202);
    await idle();

    const before = await ask(carol, conv, "What is the warranty period for pumps?");
    expect(before.citations.map((c: { filename: string }) => c.filename)).toContain("warranty.txt");

    // Simulate a provider switch: this document's vectors now come from a model the current provider doesn't use.
    await pool.query("UPDATE documents SET embed_model = 'other/old-model' WHERE id = $1", [up.body.document.id]);

    const after = await ask(carol, conv, "What is the warranty period for pumps?");
    expect(after.flags.noAnswer).toBe(true);
    expect(JSON.stringify(after)).not.toContain("36 months");

    const list = await carol.get("/documents").expect(200);
    const flags = Object.fromEntries(
      list.body.families.map((f: { filename: string; current: { needs_reupload: boolean } }) => [
        f.filename,
        f.current.needs_reupload,
      ]),
    );
    expect(flags).toEqual({ "warranty.txt": true, "plants.txt": false });

    // With nothing searchable left, the answer says why instead of a bare "not found".
    await pool.query("UPDATE documents SET embed_model = 'other/old-model' WHERE user_id = (SELECT id FROM users WHERE email = 'carol@example.com')");
    const none = await ask(carol, conv, "What is the warranty period for pumps?");
    expect(none.flags.noDocuments).toBe(true);
    expect(none.content).toMatch(/re-upload/i);

    // Re-uploading the identical file is the fix, so the duplicate check must allow it; it's searchable again after.
    await carol
      .post("/documents")
      .field("replacesFamilyId", up.body.document.family_id)
      .attach("file", Buffer.from("The warranty period for all pumps is 36 months."), "warranty.txt")
      .expect(202);
    await idle();
    const again = await ask(carol, conv, "What is the warranty period for pumps?");
    expect(again.citations.map((c: { filename: string; version: number }) => [c.filename, c.version])).toContainEqual([
      "warranty.txt",
      2,
    ]);
  });

  it("rejects unsupported and scanned/empty files clearly", async () => {
    await alice.post("/documents").attach("file", Buffer.from("MZ\x90\x00binary"), "virus.exe").expect(415);
    const up = await alice.post("/documents").attach("file", Buffer.from("   \n  "), "empty.txt").expect(202);
    await idle();
    const list = await alice.get("/documents").expect(200);
    const doc = list.body.families.find((f: { latest: { id: string } }) => f.latest.id === up.body.document.id).latest;
    expect(doc.status).toBe("failed");
    expect(doc.error).toMatch(/no readable text/);
  });
});
