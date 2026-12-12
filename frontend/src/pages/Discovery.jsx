import { api } from "../api.js";
import { useLoad } from "../util.js";
import { ErrorNote, PreviewModal, useUI } from "../ui.jsx";
import { useCallback, useEffect, useRef, useState } from "react";

const POPULAR_CATEGORIES = [
  { id: "", label: "All categories" },
  { id: "10", label: "Music" },
  { id: "20", label: "Gaming" },
  { id: "1", label: "Film & animation" },
];

const SEARCH_CATEGORIES = [
  ...POPULAR_CATEGORIES,
  { id: "27", label: "Education" },
  { id: "28", label: "Technology" },
  { id: "17", label: "Sports" },
  { id: "24", label: "Entertainment" },
];

export default function Discovery({ query, savedVideos, playlists, onSaved }) {
  const [mode, setMode] = useState(null);
  const [category, setCategory] = useState("");
  const settings = useLoad(() => api.get("/api/settings"), []);
  const searchTerm = query.trim();
  const hasKey = settings.data?.yt_api_key_set;
  const source = searchTerm ? "search" : mode || (hasKey ? "popular" : "rss");
  const currentCategory = source === "rss" ? "" : category;
  const enabled = source === "rss" ? !!(settings.data || settings.error || mode) : hasKey;
  return (
    <section className="discovery">
      {(!searchTerm || (enabled && source !== "rss")) && (
        <div className="feed-controls">
          {!searchTerm && (
            <div className="feed-modes" role="group" aria-label="Home feed source">
              {hasKey && <button className="feed-chip" aria-pressed={source === "popular"} onClick={() => setMode("popular")}>Popular on YouTube</button>}
              <button className="feed-chip" aria-pressed={source === "rss"} onClick={() => setMode("rss")}>Latest uploads</button>
            </div>
          )}
          {enabled && source !== "rss" && (
            <div className="feed-chips" role="group" aria-label="YouTube categories">
              {(searchTerm ? SEARCH_CATEGORIES : POPULAR_CATEGORIES).map(({ id, label }) => (
                <button key={id} className="feed-chip" aria-pressed={category === id}
                  onClick={() => setCategory(id)}>{label}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <ErrorNote error={settings.error} onRetry={settings.reload} />
      {!settings.data && !settings.error && !enabled && <p className="muted">Loading YouTube feed…</p>}
      {settings.data && !enabled && (
        <p className="feed-config muted">
          YouTube-wide search is available with an optional Data API key in <a href="#/settings">Settings</a>.
        </p>
      )}
      {enabled && <Feed key={JSON.stringify([source, currentCategory, searchTerm])}
        mode={source} category={currentCategory} query={searchTerm} savedVideos={savedVideos}
        playlists={playlists} onSaved={onSaved} />}
    </section>
  );
}

const RSS_BATCH_SIZE = 24;

function Feed({ mode, category, query, savedVideos, playlists, onSaved }) {
  const { toast } = useUI();
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(RSS_BATCH_SIZE);
  const loadMarker = useRef(null);
  const pending = useRef(false);
  const requestId = useRef(0);
  const isRssFeed = mode === "rss";
  const isSearchFeed = mode === "search";
  const subscriptions = useLoad(
    () => isRssFeed ? api.get("/api/subscriptions") : Promise.resolve([]), [isRssFeed],
  );
  const [channelId, setChannelId] = useState("");
  const [preview, setPreview] = useState(null);
  const [previewQueue, setPreviewQueue] = useState([]);
  const [favoriteOverrides, setFavoriteOverrides] = useState({});
  const displayedVideos = page?.videos || [];
  const [working, setWorking] = useState(null);
  const busy = useRef(false);
  const load = useCallback(async (token = "", refresh = false) => {
    if (pending.current) return;
    pending.current = true;
    const id = ++requestId.current;
    setError("");
    setLoadingMore(!!token);
    setRefreshing(refresh);
    try {
      const params = new URLSearchParams({ mode, category, q: query, page_token: token, refresh: String(refresh) });
      const result = await api.get("/api/feed/youtube?" + params);
      if (requestId.current !== id) return;
      if (!token) setVisibleLimit(RSS_BATCH_SIZE);
      setPage((previous) => {
        if (!token) {
          if (!refresh || isSearchFeed || !previous?.videos.length || result.videos.length < 2) return result;
          const previousFirst = previous.videos[0].video_id;
          const nextIndex = (result.videos.findIndex((video) => video.video_id === previousFirst) + 1)
            % result.videos.length;
          return { ...result, videos: [...result.videos.slice(nextIndex), ...result.videos.slice(0, nextIndex)] };
        }
        const unique = new Map(previous.videos.map((video) => [video.video_id, video]));
        for (const video of result.videos) if (!unique.has(video.video_id)) unique.set(video.video_id, video);
        return { ...result, next_page_token: result.next_page_token === token ? "" : result.next_page_token,
          videos: [...unique.values()] };
      });
    } catch (error) {
      if (requestId.current === id) setError(error.message);
    } finally {
      if (requestId.current === id) {
        pending.current = false;
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, [mode, category, query, isSearchFeed]);
  useEffect(() => {
    load();
    return () => {
      requestId.current++;
      pending.current = false;
    };
  }, [load]);

  const canReveal = isRssFeed && visibleLimit < displayedVideos.length;
  const nextToken = page?.next_page_token;
  const loadMore = useCallback(() => {
    if (canReveal) setVisibleLimit((limit) => limit + RSS_BATCH_SIZE);
    else if (nextToken) load(nextToken);
  }, [canReveal, nextToken, load]);

  useEffect(() => {
    if (!loadMarker.current || error || loadingMore || refreshing || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      loadMore();
    }, { rootMargin: "0px 0px 200px" });
    observer.observe(loadMarker.current);
    return () => observer.disconnect();
  }, [loadMore, visibleLimit, error, loadingMore, refreshing]);
  const openPreview = (video, queue) => {
    setPreview(video);
    setPreviewQueue(queue);
  };
  const isFeedFavorite = (videoId) => Object.prototype.hasOwnProperty.call(favoriteOverrides, videoId)
    ? favoriteOverrides[videoId]
    : savedVideos.some((saved) => saved.video_id === videoId && saved.favorite);

  const save = async (video, playlistId) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(video.video_id);
    try {
      let saved = savedVideos.find((row) => row.video_id === video.video_id);
      if (!saved) {
        try {
          saved = await api.post("/api/videos", { url: video.url });
        } catch (error) {
          if (error.status !== 409) throw error;
          [saved] = await api.get(`/api/videos?youtube_id=${encodeURIComponent(video.video_id)}`);
          if (!saved) throw error;
        }
      }
      if (playlistId) await api.post(`/api/playlists/${playlistId}/items`, { video_id: saved.id });
      toast(playlistId ? "Added to playlist" : "Saved to your library", "ok");
    } catch (error) {
      toast(error.message, "danger");
    } finally {
      await onSaved();
      setWorking(null);
      busy.current = false;
    }
  };
  const toggleFeedFavorite = async (v) => {
    const isFavorite = isFeedFavorite(v.video_id);
    const next = !isFavorite;
    setFavoriteOverrides((current) => ({ ...current, [v.video_id]: next }));
    try {
      await api.put(`/api/videos/youtube/${encodeURIComponent(v.video_id)}/favorite`, { favorite: next });
      onSaved();
      toast(next ? "Added to favourites" : "Removed from favourites", "ok");
    } catch (e) {
      setFavoriteOverrides((current) => ({ ...current, [v.video_id]: isFavorite }));
      toast(e.message, "danger");
    }
  };
  const addChannel = async (e) => {
    e.preventDefault();
    try {
      await api.post("/api/subscriptions", { channel_id: channelId.trim() });
      setChannelId("");
      await Promise.all([subscriptions.reload(), load("", true)]);
      toast("Channel added to Home feed", "ok");
    } catch (e) { toast(e.message, "danger"); }
  };
  const removeChannel = async (id) => {
    try {
      await api.del(`/api/subscriptions/${id}`);
      await Promise.all([subscriptions.reload(), load("", true)]);
      toast("Channel removed from Home feed", "ok");
    } catch (e) { toast(e.message, "danger"); }
  };
  return (
    <>
      {mode !== "popular" && (
        <div className="home-heading">
          <h2>{isSearchFeed ? "YouTube results" : "Latest YouTube videos"}</h2>
          <button className="btn" disabled={refreshing || loadingMore}
            onClick={() => load("", true)}>{refreshing ? "Refreshing…" : "Refresh"}</button>
        </div>
      )}
      <ErrorNote error={error} onRetry={() => load()} />
      <ErrorNote error={subscriptions.error} onRetry={subscriptions.reload} />
      {isRssFeed && (
        <details className="card feed-setup">
          <summary>Customize channels</summary>
          <p className="muted">Add a channel ID or channel URL. When you follow channels, their recent uploads appear here.</p>
          <form className="row wrap" onSubmit={addChannel}>
            <input className="grow" value={channelId} onChange={(e) => setChannelId(e.target.value)} placeholder="UC… or https://www.youtube.com/channel/UC…" aria-label="YouTube channel ID or URL" required />
            <button className="btn primary">Add channel</button>
          </form>
          {subscriptions.data?.filter((s) => s.channel_id).map((s) => (
            <div className="row wrap feed-subscription" key={s.id}>
              <span className="grow">{s.channel_name}</span>
              <span className="muted mono">{s.channel_id}</span>
              <button className="btn danger" onClick={() => removeChannel(s.id)}>Remove</button>
            </div>
          ))}
        </details>
      )}
      {isRssFeed && page?.using_default_channels && displayedVideos.length > 0 && (
        <p className="muted">Recent uploads from {[...new Set(displayedVideos.map((video) => video.channel_name))].join(", ")}.</p>
      )}
      {!page && !error && <p role="status">Loading YouTube videos…</p>}
      {displayedVideos.length ? (
        <div className="youtube-grid">
          {(isRssFeed ? displayedVideos.slice(0, visibleLimit) : displayedVideos).map((v) => {
            const saved = savedVideos.some((row) => row.video_id === v.video_id);
            const favorite = isFeedFavorite(v.video_id);
            const saving = working === v.video_id;
            return (
              <article className="youtube-card" key={v.video_id}>
                <button className="youtube-thumb" onClick={() => openPreview({ ...v, source_url: v.url }, displayedVideos)} aria-label={`Play ${v.title}`}>
                  {v.thumbnail_url && <img src={v.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" />}
                  <span className="play-overlay">▶</span>
                  {v.duration_seconds > 0 && <span className="library-duration">
                    {Math.floor(v.duration_seconds / 60)}:{String(v.duration_seconds % 60).padStart(2, "0")}
                  </span>}
                </button>
                <div className="youtube-meta">
                  <div className="youtube-copy">
                    <h3 title={v.title}>{v.title}</h3>
                    <span>{v.channel_name || "Unknown channel"}</span>
                    <span>{[v.view_count != null ? `${Number(v.view_count).toLocaleString()} views` : "", v.published_at ? new Date(v.published_at).toLocaleDateString() : ""].filter(Boolean).join(" · ")}</span>
                    <div className="youtube-actions">
                      <button className="discovery-watch"
                        onClick={() => openPreview({ ...v, source_url: v.url }, displayedVideos)}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 11 7-11 7z" fill="currentColor" stroke="none" /></svg>
                        Watch
                      </button>
                      <button disabled={saving || saved} onClick={() => save(v)}
                        aria-label={saved ? `Saved ${v.title} to library` : `Add ${v.title} to library`}>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d={saved ? "m5 12 4 4L19 6" : "M12 5v14M5 12h14"} />
                        </svg>
                        {saved ? "Saved" : saving ? "Saving…" : "Add"}
                      </button>
                      <button className="discovery-favorite" onClick={() => toggleFeedFavorite(v)}
                        aria-label={`${favorite ? "Remove" : "Add"} ${v.title} ${favorite ? "from" : "to"} favourites`}
                        aria-pressed={favorite}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.7c0 4.2-8.8 10-8.8 10s-8.8-5.8-8.8-10a4.7 4.7 0 0 1 8.8-2.3 4.7 4.7 0 0 1 8.8 2.3Z" /></svg>
                        <span>Favourite</span>
                      </button>
                    </div>
                    {playlists.length > 0 ? (
                      <select className="library-add-playlist" aria-label={`Add ${v.title} to playlist`}
                        disabled={working === v.video_id} value=""
                        onChange={(e) => { if (e.target.value) save(v, e.target.value); }}>
                        <option value="">Add to playlist…</option>
                        {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
                      </select>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        page && !error && <div className="empty"><strong>{isRssFeed ? "No channel videos yet" : isSearchFeed ? "No YouTube results" : "No popular videos found"}</strong><span className="muted">{isRssFeed ? "Try refreshing or choose different channels." : "Try another topic or refresh the feed."}</span></div>
      )}
      {(canReveal || nextToken) && (
        <div className="row end load-more" ref={loadMarker}>
          <button className="btn" onClick={loadMore} disabled={loadingMore || refreshing}>
            {loadingMore ? "Loading more…" : "Load more videos"}
          </button>
        </div>
      )}
      {preview && <PreviewModal video={preview} queue={previewQueue} onClose={() => setPreview(null)} />}
    </>
  );
}
