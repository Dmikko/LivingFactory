import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";
const chrome =
  process.platform === "win32" &&
  existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe");
export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:5193",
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
      PORT: "5193",
      API_PORT: "4393",
      DEMO_TICK_MS: "1000",
    },
    url: "http://127.0.0.1:5193/api/health",
    reuseExistingServer: false,
  },
});
