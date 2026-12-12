import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const PORT = 8791;

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  // One worker: the specs share one server, and quick match would seat players of different
  // specs at the same table.
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    // CI installs Playwright's Chromium; locally CHROME_PATH can point at an installed Chrome.
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  // The real server serves the built client; a 6-second time control keeps matches short.
  webServer: {
    command: "node packages/server/src/main.ts",
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DATA_DIR: mkdtempSync(join(tmpdir(), "fermi-exchange-e2e-")),
      SECONDS: "6,45,60,90",
      // Fixed questions, so each test knows what it trades. Capitals are multiple choice and
      // General is a number question.
      QUESTION_BANK: "e2e/bank.json",
    },
  },
});
