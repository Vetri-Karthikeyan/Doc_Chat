import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      NODE_ENV: "test",
      AI_PROVIDER: "mock",
      JWT_SECRET: "test-secret-test-secret",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://rag:rag@localhost:5432/rag_test",
    },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
