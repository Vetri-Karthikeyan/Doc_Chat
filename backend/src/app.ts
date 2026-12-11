import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { authRouter } from "./auth/routes.js";
import { config } from "./config.js";
import { pool } from "./db/pool.js";
import { errorHandler } from "./lib/http.js";
import { chatRouter } from "./routes/chat.js";
import { documentsRouter } from "./routes/documents.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: config.FRONTEND_ORIGIN.split(",").map((s) => s.trim()),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.get("/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true });
  });

  app.use("/auth", authRouter);
  app.use("/documents", documentsRouter);
  app.use("/chat", chatRouter);

  app.use((_req, res) => res.status(404).json({ error: "Not found", code: "not_found" }));
  app.use(errorHandler);
  return app;
}
