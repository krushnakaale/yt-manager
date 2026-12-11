import { Component, lazy, Suspense, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PlayerProvider, UIProvider } from "./ui.jsx";
import { api, apiBase } from "./api.js";
import { getSearchHistory, isSearchHistoryEnabled, recordSearch } from "./util.js";
import { applyTheme, loadTheme, saveTheme } from "./theme.js";
import Dashboard from "./pages/Dashboard.jsx";
import Library from "./pages/Library.jsx";

const Playlists = lazy(() => import("./pages/Playlists.jsx"));
const Downloads = lazy(() => import("./pages/Downloads.jsx"));
const History = lazy(() => import("./pages/History.jsx"));
const Settings = lazy(() => import("./pages/Settings.jsx"));

const BRAND_ICON = `${import.meta.env.BASE_URL}yt-manager.svg`;

class PageError extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="banner danger" role="alert">
        <strong>YT Manager could not load this page.</strong>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

const MOBILE_HEADER = "(max-width: 760px)";
const ICONS = {
  dashboard: "m3 10 9-7 9 7 M5 9v11h14V9 M10 20v-6h4v6",
  library: "M4 5h4v14H4z M11 5h3v14h-3z M17 6l3-1 3 13-3 1z",
  playlists: "M4 6h16 M4 11h16 M4 16h7 M15 15l5 3-5 3z",
  downloads: "M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4",
  history: "M3 12a9 9 0 1 1 1.8 5.4 M3 5v7h7 M12 7v5l3 2",
  settings: "M9 3h6l1 3 3 1 2 4-2 2v4l-4 3-3-1-3 1-4-3v-4l-2-2 2-4 3-1z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14.5 14.5 20 20",
  close: "m6 6 12 12 M18 6 6 18",
};

function Icon({ name }) {
  return (
    <svg className="shell-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}

function Brand({ onNavigate }) {
  return (
    <a className="yt-brand" href="#/dashboard" onClick={onNavigate}>
      <img src={BRAND_ICON} width="30" height="30" alt="" />
      <strong>YT Manager</strong>
    </a>
  );
}

const NAV = [
  ["dashboard", "Home", Dashboard],
  ["library", "Library", Library],
  ["playlists", "Playlists", Playlists],
  ["downloads", "Downloads", Downloads],
  ["history", "History", History],
  ["settings", "Settings", Settings],
];

const parse = () => {
  const [path, query = ""] = location.hash.replace(/^#/, "").split("?");
  const [, page = "dashboard", arg] = path.split("/");
  return {
    page: page === "about" ? "settings" : NAV.some((n) => n[0] === page) ? page : "dashboard",
    arg,
    query: new URLSearchParams(query).get("q") || "",
  };
};

export default function App() {
  const [route, setRoute] = useState(parse);
  const [theme, setTheme] = useState(() => { const t = loadTheme(); applyTheme(t); return t; });
  const [online, setOnline] = useState(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchInput = useRef(null);
  const searchToggle = useRef(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchHistoryEnabled, setSearchHistoryEnabled] = useState(isSearchHistoryEnabled);
  const [searchHistory, setSearchHistory] = useState(getSearchHistory);

  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => setGlobalSearch(route.query), [route.query]);
  useEffect(() => {
    const syncSearchHistory = () => {
      setSearchHistoryEnabled(isSearchHistoryEnabled());
      setSearchHistory(getSearchHistory());
    };
    window.addEventListener("ytm-search-history-change", syncSearchHistory);
    return () => window.removeEventListener("ytm-search-history-change", syncSearchHistory);
  }, []);

  // Backend health check
  useEffect(() => {
    let alive = true;
    const ping = async () => {
      const connected = await api.health();
      if (alive) setOnline(connected);
    };
    ping();
    const id = setInterval(ping, 5000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  // "/" jumps to library search
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey ||
          e.target.isContentEditable || e.target.closest?.("input, textarea, select, [role='dialog']")) return;
      e.preventDefault();
      if (window.matchMedia(MOBILE_HEADER).matches) {
        flushSync(() => setMobileSearchOpen(true));
      }
      searchInput.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const refreshTheme = () => applyTheme(theme);
    refreshTheme();
    scheme.addEventListener("change", refreshTheme);
    return () => scheme.removeEventListener("change", refreshTheme);
  }, [theme]);

  const changeTheme = (t) => { setTheme(t); saveTheme(t); applyTheme(t); };

  const closeSearch = () => {
    setSearchFocused(false);
    setMobileSearchOpen(false);
    if (window.matchMedia(MOBILE_HEADER).matches) searchToggle.current?.focus();
  };

  const toggleSearch = () => {
    if (mobileSearchOpen) {
      closeSearch();
      return;
    }
    flushSync(() => setMobileSearchOpen(true));
    searchInput.current?.focus();
  };

  const submitSearch = (e) => {
    e.preventDefault();
    const q = globalSearch.trim();
    if (q) setSearchHistory(recordSearch(q));
    closeSearch();
    location.hash = q ? `#/dashboard?q=${encodeURIComponent(q)}` : "#/dashboard";
  };
  const suggestions = searchHistoryEnabled
    ? searchHistory.filter((item) => !globalSearch.trim() || item.toLowerCase().includes(globalSearch.trim().toLowerCase())).slice(0, 6)
    : [];
  const chooseSuggestion = (query) => {
    setGlobalSearch(query);
    closeSearch();
    location.hash = `#/dashboard?q=${encodeURIComponent(query)}`;
  };

  const Page = NAV.find((n) => n[0] === route.page)[2];
  const connection = online === null ? "Connecting" : online ? "Connected" : "Disconnected";
  const backendAddress = apiBase();

  return (
    <UIProvider>
      <PlayerProvider>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main").focus(); }}>Skip to content</a>
      <div className="shell">
        <header className="topbar">
          <Brand onNavigate={closeSearch} />
          <button className="mobile-search-toggle shell-icon-button" ref={searchToggle} type="button"
            aria-label={mobileSearchOpen ? "Close search" : "Open search"}
            aria-expanded={mobileSearchOpen} aria-controls="header-search" onClick={toggleSearch}>
            <Icon name={mobileSearchOpen ? "close" : "search"} />
          </button>
          <form id="header-search" className={"global-search" + (mobileSearchOpen ? " is-open" : "")}
            role="search" onSubmit={submitSearch}
            onFocus={() => setSearchFocused(true)}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSearchFocused(false); }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              closeSearch();
              if (!window.matchMedia(MOBILE_HEADER).matches) e.target.blur();
            }}>
            <div className="search-field">
              <button className="shell-icon-button" type="submit" aria-label="Search">
                <Icon name="search" />
              </button>
              <input id="global-search" ref={searchInput} value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)} onClick={() => setSearchFocused(true)}
                enterKeyHint="search"
                placeholder="Search videos, channels, playlists…" aria-label="Search videos"
                autoComplete="off" />
              {globalSearch ? (
                <button className="shell-icon-button" type="button" aria-label="Clear search"
                  onClick={() => {
                    setGlobalSearch("");
                    location.hash = "#/dashboard";
                    searchInput.current?.focus();
                  }}>
                  <Icon name="close" />
                </button>
              ) : <kbd className="search-shortcut" aria-hidden="true">/</kbd>}
            </div>
            {searchFocused && suggestions.length > 0 && (
              <ul className="search-history-suggestions" aria-label="Recent searches">
                {suggestions.map((item) => (
                  <li key={item}>
                    <button type="button" onPointerDown={(event) => event.preventDefault()}
                      onClick={() => chooseSuggestion(item)}>
                      <Icon name="history" /><span>{item}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </form>
          <span className="backend-status" data-state={connection.toLowerCase()} aria-live="polite"
            title={backendAddress ? `Backend: ${backendAddress} · ${connection}` : `Backend via ${location.origin} · ${connection}`}>
            <span className="backend-dot" aria-hidden="true" />
            {connection}
          </span>
        </header>
        <nav className="side" aria-label="Main">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#/${id}`} onClick={() => setMobileSearchOpen(false)}
              className={route.page === id ? "active" : ""} aria-current={route.page === id ? "page" : undefined}>
              <Icon name={id} /><span>{label}</span>
            </a>
          ))}
        </nav>
        <main id="main" tabIndex={-1}>
          {online === false && <div className="banner danger" role="alert">YT Manager could not reach its backend. Check that the API is running, or the server address in Settings.</div>}
          <PageError key={route.page}>
            <Suspense fallback={<p role="status">Loading YT Manager…</p>}>
              <Page arg={route.arg} query={route.query} theme={theme} changeTheme={changeTheme} />
            </Suspense>
          </PageError>
        </main>
      </div>
      </PlayerProvider>
    </UIProvider>
  );
}
