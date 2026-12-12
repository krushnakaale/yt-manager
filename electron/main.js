const { app, BrowserWindow, dialog, ipcMain, session, shell } = require("electron");
const { spawn, execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

let win = null, backend = null, stopFile = "", quitting = false, backendError = "";
const cfg = { apiBase: "", token: crypto.randomBytes(32).toString("hex"), port: 0, instance: crypto.randomUUID() };

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

function startBackend() {
  const staticDir = app.isPackaged ? path.join(process.resourcesPath, "frontend") : path.join(__dirname, "..", "frontend", "dist");
  stopFile = path.join(app.getPath("userData"), `stop-${cfg.instance}`);
  const env = {
    ...process.env, YTM_ENV: "production", YTM_PORT: String(cfg.port), YTM_TOKEN: cfg.token,
    YTM_DATA_DIR: app.getPath("userData"), YTM_STATIC_DIR: staticDir,
    YTM_INSTANCE: cfg.instance, YTM_STOP_FILE: stopFile,
  };
  const log = fs.openSync(path.join(app.getPath("userData"), "backend.log"), "w");
  const options = { env, windowsHide: true, stdio: ["ignore", log, log] };
  try {
    if (app.isPackaged) {
      backend = spawn(path.join(process.resourcesPath, "backend", "ytm-backend.exe"), [], options);
    } else {
      const cwd = path.join(__dirname, "..", "backend");
      const venv = path.join(cwd, ".venv", "Scripts", "python.exe");
      backend = spawn(process.env.PYTHON || (fs.existsSync(venv) ? venv : "python"), ["run.py"], {
        ...options, cwd,
      });
    }
  } finally {
    fs.closeSync(log);
  }
  backend.on("error", (error) => { backendError = error.message; });
}

async function waitForBackend(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (backendError || backend.exitCode !== null) {
      throw new Error(backendError || `Backend exited with code ${backend.exitCode}`);
    }
    const ready = await new Promise((resolve) => {
      const request = http.get(`${cfg.apiBase}/api/health`, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => { body += chunk; });
        response.on("end", () => {
          try {
            const health = JSON.parse(body);
            resolve(response.statusCode === 200 && health.app === "yt-manager" && health.instance === cfg.instance);
          } catch { resolve(false); }
        });
        response.on("error", () => resolve(false));
      });
      request.setTimeout(1500, () => request.destroy());
      request.on("error", () => resolve(false));
    });
    if (ready) return;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("Backend did not start in time");
}

// Only our own page (loopback origin) may use the privileged IPC handlers.
const trusted = (event) => {
  try {
    return event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame
      && new URL(event.senderFrame.url).origin === cfg.apiBase;
  } catch {
    return false;
  }
};

function registerIpc() {
  ipcMain.on("ytm:config", (e) => { e.returnValue = trusted(e) ? { apiBase: cfg.apiBase, token: cfg.token, platform: process.platform } : null; });

  ipcMain.handle("ytm:select-folder", async (e) => {
    if (!trusted(e)) return null;
    const r = await dialog.showOpenDialog(win, { title: "Choose download folder", properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle("ytm:open-folder", async (e, p) => {
    if (!trusted(e) || typeof p !== "string") return false;
    try { if (fs.statSync(p).isDirectory()) { await shell.openPath(p); return true; } } catch { /* ignore */ }
    return false;
  });
  ipcMain.handle("ytm:show-item", (e, p) => {
    if (!trusted(e) || typeof p !== "string" || !fs.existsSync(p)) return false;
    shell.showItemInFolder(p);
    return true;
  });
  // The renderer already asked the user; this is a second native confirmation, https only.
  ipcMain.handle("ytm:open-external", async (e, url) => {
    if (!trusted(e) || typeof url !== "string") return false;
    let u; try { u = new URL(url); } catch { return false; }
    if (u.protocol !== "https:") return false;
    const r = await dialog.showMessageBox(win, { type: "question", buttons: ["Open", "Cancel"], defaultId: 1, cancelId: 1, message: "Open this link in your browser?", detail: u.href });
    if (r.response === 0) { await shell.openExternal(u.href); return true; }
    return false;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 640, minHeight: 480, title: "YT Manager",
    icon: path.join(__dirname, "assets", "yt-manager.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));            // no popups
  win.webContents.on("will-navigate", (ev, url) => { if (new URL(url).origin !== cfg.apiBase) ev.preventDefault(); });
  win.webContents.on("will-attach-webview", (ev) => ev.preventDefault());
  win.loadFile(path.join(__dirname, "startup.html"));
}


if (process.env.YTM_DESKTOP_DATA_DIR) {
  const directory = path.resolve(process.env.YTM_DESKTOP_DATA_DIR);
  fs.mkdirSync(directory, { recursive: true });
  app.setPath("userData", directory);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    try {
      app.setAppUserModelId("com.college.ytmanager");
      session.defaultSession.setPermissionCheckHandler(() => false);
      session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
      cfg.port = await freePort();
      cfg.apiBase = `http://127.0.0.1:${cfg.port}`;
      registerIpc();
      createWindow();
      startBackend();
      await waitForBackend();
      if (!quitting) await win.loadURL(cfg.apiBase + "/");
    } catch (error) {
      if (!quitting) {
        dialog.showErrorBox("YT Manager", `Unable to start the application. ${error.message}
See backend.log in the application data folder.`);
        app.quit();
      }
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting || !backend?.pid || backend.exitCode !== null) return;
    event.preventDefault();
    quitting = true;
    const finish = () => {
      clearTimeout(timer);
      try { fs.rmSync(stopFile, { force: true }); } finally { app.quit(); }
    };
    const timer = setTimeout(() => {
      if (process.platform === "win32") {
        execFile("taskkill.exe", ["/PID", String(backend.pid), "/T", "/F"], { windowsHide: true });
      } else {
        backend.kill();
      }
    }, 12000);
    backend.once("exit", finish);
    try { fs.writeFileSync(stopFile, "stop"); } catch { backend.kill(); }
  });
}
