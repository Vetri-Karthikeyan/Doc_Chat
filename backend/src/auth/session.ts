import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { pool } from "../db/pool.js";
import { HttpError } from "../lib/http.js";

export const SESSION_COOKIE = "dc_session";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export function setSession(res: Response, userId: string) {
  const token = jwt.sign({ sub: userId }, config.JWT_SECRET, { expiresIn: "7d" });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.COOKIE_SECURE,
    maxAge: MAX_AGE_MS,
    path: "/",
  });
}

export function clearSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Rejects unauthenticated requests and sets req.userId. Verifies the user still exists (deleted accounts lose access immediately). */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new HttpError(401, "Not signed in", "unauthenticated");
    let sub: string;
    try {
      const payload = jwt.verify(token, config.JWT_SECRET) as { sub?: string };
      if (!payload.sub) throw new Error("no sub");
      sub = payload.sub;
    } catch {
      throw new HttpError(401, "Session expired", "unauthenticated");
    }
    const { rowCount } = await pool.query("SELECT 1 FROM users WHERE id = $1", [sub]);
    if (!rowCount) throw new HttpError(401, "Account not found", "unauthenticated");
    req.userId = sub;
    next();
  } catch (err) {
    next(err);
  }
}

export function userId(req: Request): string {
  if (!req.userId) throw new HttpError(401, "Not signed in", "unauthenticated");
  return req.userId;
}
