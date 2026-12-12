import { _electron, expect } from "@playwright/test";
import { resolve } from "node:path";

const [executablePath, dataDir] = process.argv.slice(2);
if (!executablePath || !dataDir) {
  throw new Error("Pass the installed Windows executable and a dedicated test data directory");
}

const playlistName = `Windows QA ${Date.now()}`;
for (const restart of [false, true]) {
  const application = await _electron.launch({
    executablePath: resolve(executablePath),
    env: { ...process.env, YTM_DESKTOP_DATA_DIR: resolve(dataDir) },
    timeout: 60000,
  });
  let backend;
  try {
    const page = await application.firstWindow();
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible({ timeout: 50000 });
    await expect(page).toHaveTitle("YT Manager");
    const config = await page.evaluate(() => ({
      apiBase: window.ytm?.apiBase,
      platform: window.ytm?.platform,
      tokenPresent: Boolean(window.ytm?.token),
    }));
    if (config.platform !== "win32" || !config.tokenPresent) throw new Error("Desktop preload did not connect");
    backend = config.apiBase;
    const health = await page.request.get(new URL("/api/health", backend).href);
    if (!health.ok() || (await health.json()).app !== "yt-manager") throw new Error("Sidecar health failed");
    for (const path of ["/docs", "/openapi.json"]) {
      expect((await page.request.get(new URL(path, backend).href)).status()).toBe(404);
    }
    expect((await page.request.get(new URL("/api/downloads", backend).href)).status()).toBe(401);
    expect(await page.evaluate(() => window.open("about:blank") === null)).toBe(true);
    await page.getByRole("link", { name: "Playlists", exact: true }).click();
    if (!restart) {
      await page.getByLabel("Playlist name").fill(playlistName);
      await page.getByRole("button", { name: "Create playlist" }).click();
    }
    await expect(page.getByText(playlistName, { exact: true }).first()).toBeVisible();
  } finally {
    await application.close();
  }
  if (backend) {
    const stopped = await fetch(new URL("/api/health", backend)).then(() => false, () => true);
    if (!stopped) throw new Error("Sidecar was still serving requests after Electron exited");
  }
}
console.log("PASS Windows desktop startup, title, protected routes, popup blocking, authenticated playlist workflow, restart, and shutdown");
