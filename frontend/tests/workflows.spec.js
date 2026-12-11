import { expect, test } from "@playwright/test";

const widths = [320, 375, 390, 430, 768, 1024, 1366, 1920];
const sections = ["Home", "Library", "Playlists", "Downloads", "History", "Settings"];

for (const width of widths) {
  test(`brand and navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.goto("/");
    await expect(page).toHaveTitle("YT Manager");
    const iconURL = await page.locator('link[rel="icon"]').evaluate((icon) => icon.href);
    expect((await page.request.get(iconURL)).ok()).toBeTruthy();
    const header = page.getByRole("banner");
    const brand = header.getByRole("link", { name: "YT Manager" });
    const search = header.getByRole("textbox", { name: "Search videos" });
    const connection = header.getByText("Connected", { exact: true });
    await expect(connection).toBeVisible();
    expect((await header.boundingBox()).height).toBe(62);
    for (const part of [brand, width <= 760 ? header.getByRole("button", { name: "Open search" }) : search, connection]) {
      const bounds = await part.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    if (width <= 760) await expect(search).toBeHidden();
    else await expect(search).toBeVisible();
    await expect(brand).toHaveText("YT Manager");
    await expect(brand).toBeVisible();
    const bounds = await brand.locator("strong").boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    if (process.env.YTM_CAPTURE_DOCS && width === 1366) {
      await page.emulateMedia({ colorScheme: "light" });
      await expect(page.getByText(/Add a YouTube Data API key/)).toBeVisible();
      await page.screenshot({ path: "../docs/screenshots/home.png" });
    }
    const nav = page.getByRole("navigation", { name: "Main" });
    if (width > 760) {
      const headerBounds = await header.boundingBox();
      expect((await nav.boundingBox()).y).toBe(headerBounds.y + headerBounds.height);
    }
    for (const name of sections) {
      const link = nav.getByRole("link", { name, exact: true });
      await link.click();
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await expect(page.getByRole("heading", { name: "About YT Manager" })).toBeVisible();
    const theme = page.getByLabel("Theme");
    await theme.selectOption("dark");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    if (process.env.YTM_CAPTURE_DOCS && width === 390) {
      await page.setViewportSize({ width, height: 420 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: "../docs/screenshots/mobile-settings.png" });
      await page.setViewportSize({ width, height: 820 });
    }
    await theme.selectOption("light");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
    await theme.selectOption("system");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(brand).toBeVisible();
    if (width === 390) {
      await page.setViewportSize({ width: 844, height: 390 });
      await expect(brand).toBeVisible();
      await expect(search).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
    }
  });
}

test("restore, search, playlist, and watch history workflows", async ({ page }) => {
  const title = "Workspace workflow sample";
  const videoId = "dQw4w9WgXcQ";
  await page.goto("/#/settings");
  await page.locator('input[accept="application/json"]').setInputFiles({
    name: "qa-backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ videos: [{ video_id: videoId, title }] })),
  });
  await expect.poll(async () => {
    const result = await page.request.get("/api/videos");
    return (await result.json()).some((video) => video.title === title);
  }).toBeTruthy();
  const search = page.getByRole("textbox", { name: "Search videos" });
  await search.fill(title);
  await search.press("Enter");
  await expect(page.getByRole("heading", { name: /Results for/ })).toBeVisible();
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.abort());
  await page.getByRole("button", { name: title }).click();
  const player = page.locator('iframe[src*="youtube-nocookie.com"]');
  await expect(player).toHaveCount(1);
  await page.getByRole("button", { name: "Minimize player" }).click();

  await page.getByRole("link", { name: "Playlists", exact: true }).click();
  await expect(player).toHaveCount(1);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(player).toHaveCount(0);
  const playlistName = `QA playlist ${Date.now()}`;
  await page.getByLabel("Playlist name").fill(playlistName);
  await page.getByRole("button", { name: "Create playlist" }).click();
  await expect(page.getByText(playlistName, { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  const picker = page.getByRole("combobox", { name: `Add ${title} to playlist` });
  await picker.selectOption({ label: playlistName });
  await expect(page.getByRole("status")).toContainText(/added|saved/i);
  const response = await page.request.get("/api/videos");
  const video = (await response.json()).find((item) => item.video_id === videoId);
  const recorded = await page.request.post("/api/history/watch", {
    data: { video_id: video.id, progress_seconds: 24, duration_seconds: 100 },
  });
  expect(recorded.ok()).toBeTruthy();
  await page.getByRole("link", { name: "History", exact: true }).click();
  const row = page.locator(".watch-history-item").filter({ hasText: title });
  await expect(row.getByText(/24%/)).toBeVisible();
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(row).toHaveCount(0);
});

test("home reports invalid video URLs and offline errors", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Add a YouTube video").fill("https://example.org/video");
  await page.getByRole("button", { name: "Add video" }).click();
  await expect(page.getByRole("status")).toContainText("Only youtube.com");
  await page.route("**/api/health", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("YT Manager could not reach its backend");
});


test("compact search supports touch, shortcut, history, and clear", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/");
  const open = page.getByRole("button", { name: "Open search" });
  const search = page.getByRole("textbox", { name: "Search videos" });
  await expect(search).toBeHidden();
  await open.click();
  await expect(search).toBeFocused();
  await search.fill("Mobile search sample");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Mobile search sample/ })).toBeVisible();
  await expect(search).toBeHidden();

  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  const suggestion = page.getByRole("button", { name: "Mobile search sample", exact: true });
  await expect(suggestion).toBeVisible();
  const field = await search.boundingBox();
  expect((await suggestion.boundingBox()).y).toBeGreaterThan(field.y + field.height);
  await suggestion.click();
  await expect(search).toBeHidden();
  await open.click();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(open).toBeFocused();
});

test("connection status waits for the health response and reports recovery", async ({ page }) => {
  let releaseHealth;
  const pending = new Promise((resolve) => { releaseHealth = resolve; });
  const holdHealth = async (route) => {
    await pending;
    await route.abort();
  };
  await page.route("**/api/health", holdHealth);
  await page.goto("/");
  const indicator = page.locator(".backend-status");
  await expect(indicator).toHaveText("Connecting");
  await expect(indicator).toHaveAttribute("title", /Backend via/);
  releaseHealth();
  await expect(indicator).toHaveText("Disconnected");
  await page.unroute("**/api/health", holdHealth);
  await expect(indicator).toHaveText("Connected", { timeout: 10000 });
});

test("discovery renders, filters, paginates, and adds videos to a playlist", async ({ page }) => {
  // Deterministic upstream fixtures. Live YouTube is verified separately.
  const playlist = await page.request.post("/api/playlists", { data: { name: "Discovery test playlist" } });
  expect(playlist.ok()).toBeTruthy();
  const first = {
    video_id: "jNQXAC9IVRw",
    url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    title: "Discovery fixture",
    channel_name: "Discovery channel",
    thumbnail_url: "https://i.ytimg.com/vi/jNQXAC9IVRw/hqdefault.jpg",
    duration_seconds: 125,
    view_count: "42",
    published_at: "2024-06-01T00:00:00Z",
  };
  const saved = await page.request.post("/api/backup/restore", { data: {
    videos: [{ video_id: first.video_id, title: first.title }],
  } });
  expect(saved.ok()).toBeTruthy();
  await page.route("**/api/settings", (route) => route.fulfill({ json: { yt_api_key_set: true } }));
  await page.route("**/api/feed/youtube?*", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const paged = params.has("page_token") && !!params.get("page_token");
    return route.fulfill({ json: {
      videos: paged ? [{ ...first, video_id: "aqz-KE-bpKQ", title: "Page two fixture" }] : [first],
      next_page_token: paged ? "" : "next",
    } });
  });
  await page.goto("/");
  const discovery = page.locator(".discovery");
  await expect(discovery.getByRole("heading", { name: first.title })).toBeVisible();
  await expect(discovery.getByText("2:05", { exact: true })).toBeVisible();
  const filtered = page.waitForRequest((request) => new URL(request.url()).searchParams.get("category") === "10");
  await discovery.getByRole("button", { name: "Music", exact: true }).click();
  await filtered;
  await discovery.getByRole("button", { name: "Load more videos" }).click();
  await expect(discovery.getByRole("heading", { name: "Page two fixture" })).toBeVisible();
  await discovery.getByRole("combobox", { name: `Add ${first.title} to playlist` }).selectOption({
    label: "Discovery test playlist",
  });
  await expect(page.getByText("Added to playlist", { exact: true })).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search videos" });
  await search.fill("discovery query");
  const requested = page.waitForRequest((request) => {
    const params = new URL(request.url()).searchParams;
    return params.get("mode") === "search" && params.get("q") === "discovery query";
  });
  await search.press("Enter");
  await requested;
  await expect(discovery.getByRole("heading", { name: "YouTube results" })).toBeVisible();
});

test("live YouTube RSS, key rejection, library and official embed", async ({ page }) => {
  test.skip(process.env.YTM_LIVE_YOUTUBE !== "1" || !!process.env.YTM_TEST_URL,
    "Opt-in live providers against the isolated test backend");
  const api = page.request;
  const missing = await api.get("/api/feed/youtube?mode=popular");
  expect(missing.status()).toBe(400);
  await api.put("/api/settings", { data: { yt_api_key: "invalid-yt-manager-test-key" } });
  try {
    const invalid = await api.post("/api/settings/youtube/test");
    expect(invalid.status()).toBe(400);
    expect((await invalid.json()).detail).toMatch(/invalid or expired/);
  } finally {
    await api.put("/api/settings", { data: { yt_api_key: "" } });
  }
  const subscription = await api.post("/api/subscriptions", { data: { channel_id: "UCsTcErHg8oDvUnTzoqsYeNw" } });
  expect(subscription.ok()).toBeTruthy();
  const playlist = await api.post("/api/playlists", { data: { name: "Live RSS smoke playlist" } });
  expect(playlist.ok()).toBeTruthy();
  const { id } = await playlist.json();

  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto("/");
  const requested = page.waitForResponse((response) => response.url().includes("/api/feed/youtube?mode=rss"));
  await page.getByRole("button", { name: "My channels (RSS)" }).click();
  const response = await requested;
  expect(response.ok()).toBeTruthy();
  const rss = await response.json();
  expect(rss.videos.length).toBeGreaterThan(0);
  const video = rss.videos[0];
  const card = page.locator(".youtube-card").filter({ has: page.getByRole("heading", { name: video.title, exact: true }) });
  await expect(card.locator("img")).toHaveAttribute("src", /^https:\/\//);
  await card.getByRole("button", { name: `Add ${video.title} to library`, exact: true }).click();
  await expect(page.getByText("Saved to your library", { exact: true })).toBeVisible();
  await card.getByRole("combobox").selectOption(String(id));
  await expect(page.getByText("Added to playlist", { exact: true })).toBeVisible();
  expect((await (await api.get(`/api/playlists/${id}`)).json()).count).toBe(1);
  const embed = page.waitForResponse((result) => result.url().includes(`youtube-nocookie.com/embed/${video.video_id}`),
    { timeout: 10000 }).catch(() => null);
  await card.getByRole("button", { name: `Play ${video.title}`, exact: true }).click();
  await expect(page.locator('iframe[src*="youtube-nocookie.com/embed/"]')).toHaveCount(1);
  console.log(`Live YouTube RSS returned ${rss.videos.length} videos. Embed HTTP status: ${(await embed)?.status() ?? "unavailable"}.`);
});
