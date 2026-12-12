import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const baseURL = process.env.YTM_TEST_URL || "http://localhost:15173";
const database = mkdtempSync(join(tmpdir(), "yt-manager-tests-"));

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  use: { baseURL, channel: process.env.YTM_TEST_BROWSER || undefined },
  webServer: process.env.YTM_TEST_URL ? undefined : [
    {
      command: `"${process.env.YTM_TEST_PYTHON || "python"}" run.py`,
      cwd: "../backend",
      url: "http://127.0.0.1:18000/api/health",
      env: { YTM_PORT: "18000", YTM_DATA_DIR: database, YTM_DOWNLOAD_DIR: join(database, "downloads"), YTM_TOKEN: "", YTM_INSTANCE: "", YTM_YT_API_KEY: "" },
    },
    {
      command: "npm run dev -- --host localhost --port 15173 --bypass-lock",
      url: baseURL + "/api/health",
      env: { YTM_DEV_BACKEND: "http://127.0.0.1:18000" },
    },
  ],
});
