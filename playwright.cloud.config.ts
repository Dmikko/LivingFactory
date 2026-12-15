import { defineConfig } from "@playwright/test";
import local from "./playwright.config";
const deployed = process.env.LF_BROWSER_URL;
if (
  deployed &&
  !/^https:\/\/(?:staging\.)?factory\.dmikko\.com\/?$/.test(deployed)
)
  throw Error("Expected the configured Factory frontend.");
export default defineConfig({
  ...local,
  testDir: "./tests/cloud-browser",
  outputDir: "test-results/cloud",
  testMatch:
    deployed && process.env.LF_BROWSER_SESSION
      ? "**/*.spec.ts"
      : "**/session.spec.ts",
  use: {
    ...local.use,
    baseURL: deployed ?? "http://127.0.0.1:5195",
    trace: deployed ? "off" : local.use?.trace,
  },
  webServer: deployed
    ? undefined
    : {
        command:
          "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5195 --strictPort",
        env: { VITE_API_ORIGIN: "https://api.staging.factory.dmikko.com" },
        url: "http://127.0.0.1:5195",
        reuseExistingServer: false,
      },
});
