import { createApp } from "./app.js";
import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { pool } from "./db/pool.js";
import { failInterruptedJobs } from "./ingest/pipeline.js";

async function waitForDb(attempts = 30) {
  for (let i = 1; i <= attempts; i++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch {
      console.log(`[startup] waiting for database (${i}/${attempts})...`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error("Database not reachable");
}

async function main() {
  await waitForDb();
  await migrate();
  await failInterruptedJobs();
  const server = createApp().listen(config.PORT, () => {
    console.log(`[startup] API listening on :${config.PORT} (AI provider: ${config.AI_PROVIDER})`);
  });
  const shutdown = () => {
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error("[startup] failed:", err);
  process.exit(1);
});
