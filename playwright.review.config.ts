import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";
export default defineConfig({
  testDir: "./tests/review",
  workers: 1,
  timeout: 45000,
  outputDir: "test-results/live-review",
  use: {
    ...base.use,
    baseURL: process.env.FACTORY_REVIEW_URL ?? "http://127.0.0.1:5173",
  },
});
