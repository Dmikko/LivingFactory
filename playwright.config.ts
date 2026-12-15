import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome =
  process.platform === "win32" &&
  existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe");
const webPort = process.env.LF_TEST_PORT ?? "5193";
const apiPort = process.env.LF_TEST_API_PORT ?? "4393";
const baseURL = "http://127.0.0.1:" + webPort;
export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL,
    viewport: { width: 1440, height: 960 },
    channel: chrome ? "chrome" : undefined,
    launchOptions: {
      args: [
        "--no-proxy-server",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
    },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/dev.mjs",
    env: {
      FACTORY_DB: ":memory:",
      PORT: webPort,
      API_PORT: apiPort,
      DEMO_TICK_MS: "1000",
    },
    url: baseURL + "/api/health",
    reuseExistingServer: false,
  },
});
