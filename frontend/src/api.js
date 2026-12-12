const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

export function normalizeServer(value) {
  const address = value.trim();
  if (!address) return "";
  const url = new URL(address);
  const native = window.Capacitor?.isNativePlatform?.();
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && !native)) {
    throw new Error("Use an HTTPS server address");
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Enter the server origin without credentials, a path, or a query");
  }
  return url.origin;
}

export function apiBase() {
  if (window.ytm?.apiBase) return window.ytm.apiBase;                     // Electron: local sidecar
  const saved = ls("ytm.server");                                          // Android: configured in Settings
  if (saved) {
    try { return normalizeServer(saved); } catch { /* prompt to reconnect in Settings */ }
  }
  return window.Capacitor?.isNativePlatform?.() ? "http://127.0.0.1:8000" : "";
}
const token = () => window.ytm?.token || ls("ytm.token") || "";

async function raw(path, { method = "GET", body, form } = {}) {
  const headers = { "X-YTM-Token": token() };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(apiBase() + path, { method, headers, redirect: "error", signal: AbortSignal.timeout(form ? 180000 : 45000), body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw new Error(`Cannot reach the YT Manager backend at ${apiBase() || location.origin}`);
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : j.detail?.[0]?.msg || msg;
    } catch { /* keep default */ }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res;
}
const json = async (p, o) => { const r = await raw(p, o); return r.status === 204 ? null : r.json(); };

export const api = {
  get: (p) => json(p),
  post: (p, body = {}) => json(p, { method: "POST", body }),
  patch: (p, body) => json(p, { method: "PATCH", body }),
  put: (p, body) => json(p, { method: "PUT", body }),
  del: (p) => json(p, { method: "DELETE" }),
  upload: (p, file) => { const f = new FormData(); f.append("file", file); return json(p, { method: "POST", form: f }); },
  blob: async (p) => (await raw(p)).blob(),
  downloadLink: (p) => token() ? null : apiBase() + p,
  health: async () => {
    try {
      const response = await fetch(apiBase() + "/api/health", {
        redirect: "error", signal: AbortSignal.timeout(3000),
      });
      return response.ok && (await response.json()).status === "ok";
    } catch {
      return false;
    }
  },
};
