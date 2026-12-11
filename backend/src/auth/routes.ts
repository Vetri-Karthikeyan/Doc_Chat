import bcrypt from "bcryptjs";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { HttpError } from "../lib/http.js";
import { clearSession, requireAuth, setSession, userId } from "./session.js";

const credentials = z.object({
  email: z.email("Enter a valid email").transform((e) => e.trim().toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});

// Compared against when the email doesn't exist, so response time doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.NODE_ENV === "test" ? 1000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts, try again later", code: "rate_limited" },
});

export const authRouter = Router();

authRouter.post("/signup", authLimiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id",
      [email, hash],
    );
    setSession(res, rows[0].id);
    res.status(201).json({ user: { id: rows[0].id, email } });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw new HttpError(409, "An account with this email already exists", "email_taken");
    }
    throw err;
  }
});

authRouter.post("/login", authLimiter, async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await pool.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM users WHERE lower(email) = $1",
    [email],
  );
  const ok = await bcrypt.compare(password, rows[0]?.password_hash ?? DUMMY_HASH);
  if (!rows[0] || !ok) throw new HttpError(401, "Wrong email or password", "bad_credentials");
  setSession(res, rows[0].id);
  res.json({ user: { id: rows[0].id, email } });
});

authRouter.post("/logout", (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query("SELECT id, email, created_at FROM users WHERE id = $1", [userId(req)]);
  res.json({ user: rows[0] });
});

/** Deletes the account and, through ON DELETE CASCADE, every document, chunk, embedding, conversation and message. */
authRouter.delete("/me", requireAuth, async (req, res) => {
  const { password } = z.object({ password: z.string() }).parse(req.body ?? {});
  const { rows } = await pool.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [
    userId(req),
  ]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) {
    throw new HttpError(401, "Password is incorrect", "bad_credentials");
  }
  await pool.query("DELETE FROM users WHERE id = $1", [userId(req)]);
  clearSession(res);
  res.json({ ok: true });
});
