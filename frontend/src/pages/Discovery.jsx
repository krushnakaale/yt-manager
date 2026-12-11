import { api } from "../api.js";
import { useLoad } from "../util.js";
import { ErrorNote, PreviewModal, useUI } from "../ui.jsx";
import { useEffect, useRef, useState } from "react";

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
  const [mode, setMode] = useState("popular");
  const [category, setCategory] = useState("");
  const settings = useLoad(() => api.get("/api/settings"), []);
  const searchTerm = query.trim();
  const source = searchTerm ? "search" : mode;
  const currentCategory = source === "rss" ? "" : category;
  const enabled = source === "rss" || settings.data?.yt_api_key_set;
  return (
    <section className="discovery">
      {!searchTerm && (
        <div className="feed-modes" role="group" aria-label="Home feed source">
          <button className="feed-chip" aria-pressed={mode === "popular"} onClick={() => setMode("popular")}>Popular on YouTube</button>
          <button className="feed-chip" aria-pressed={mode === "rss"} onClick={() => setMode("rss")}>My channels (RSS)</button>
        </div>
      )}
      <ErrorNote error={settings.error} onRetry={settings.reload} />
      {!settings.data && !settings.error && source !== "rss" && <p className="muted">Checking YouTube setup…</p>}
      {settings.data && !enabled && (
        <p className="feed-config muted">
          Add a YouTube Data API key in <a href="#/settings">Settings</a> to {searchTerm ? "search YouTube" : "see popular videos"}.
        </p>
      )}
      {enabled && source !== "rss" && (
        <div className="feed-chips" role="group" aria-label="YouTube categories">
          {(searchTerm ? SEARCH_CATEGORIES : POPULAR_CATEGORIES).map(({ id, label }) => (
            <button key={id} className="feed-chip" aria-pressed={category === id}
              onClick={() => setCategory(id)}>{label}</button>
          ))}
        </div>
      )}
      {enabled && <Feed key={JSON.stringify([source, currentCategory, searchTerm])}
        mode={source} category={currentCategory} query={searchTerm} savedVideos={savedVideos}
        playlists={playlists} onSaved={onSaved} />}
    </section>
  );
}

function Feed({ mode, category, query, savedVideos, playlists, onSaved }) {
  const { toast } = useUI();
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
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
  const getPage = (token = "", refresh = false) => {
    const params = new URLSearchParams({ mode, category, q: query, page_token: token, refresh: String(refresh) });
    return api.get(`/api/feed/youtube?${params}`);
  };
  const load = async (token = "", refresh = false) => {
    if (pending.current) return;
    pending.current = true;
    const id = ++requestId.current;
    setError("");
    setLoadingMore(!!token);
    setRefreshing(refresh);
    try {
      const result = await getPage(token, refresh);
      if (requestId.current !== id) return;
      setPage((previous) => {
        if (!token) return result;
        const unique = new Map(previous.videos.map((video) => [video.video_id, video]));
        for (const video of result.videos) if (!unique.has(video.video_id)) unique.set(video.video_id, video);
        return { ...result, videos: [...unique.values()] };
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
  };
  useEffect(() => {
    load();
    return () => {
      requestId.current++;
      pending.current = false;
    };
    // The feed remounts when its mode, category or search query changes.
  }, []);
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
      <div className="home-heading">
        <h2>{isSearchFeed ? "YouTube results" : isRssFeed ? "Latest from your channels" : "Popular on YouTube · India"}</h2>
        <button className="btn" disabled={refreshing || loadingMore}
          onClick={() => load("", true)}>{refreshing ? "Refreshing…" : "Refresh"}</button>
      </div>
      <ErrorNote error={error} onRetry={() => load()} />
      <ErrorNote error={subscriptions.error} onRetry={subscriptions.reload} />
      {isRssFeed && (
        <div className="card feed-setup">
          <strong>Add channels to your Home feed</strong>
          <p className="muted">Paste a YouTube channel ID (starts with UC) or a youtube.com/channel/… URL. YouTube RSS only provides new videos from channels you follow; it cannot provide global recommendations without an API key.</p>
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
        </div>
      )}
      {!page && !error && <p role="status">Loading YouTube videos…</p>}
      {!!displayedVideos.length && !playlists.length && <a className="feed-playlist-link" href="#/playlists">Create a playlist</a>}
      {displayedVideos.length ? (
        <div className="youtube-grid">
          {displayedVideos.map((v) => (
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
                  <div className="youtube-actions always-visible">
                    <button onClick={() => openPreview({ ...v, source_url: v.url }, displayedVideos)}>Watch</button>
                    <button className="video-icon-action" disabled={working === v.video_id || savedVideos.some((row) => row.video_id === v.video_id)} onClick={() => save(v)} title="Add to library" aria-label={`Add ${v.title} to library`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h12v15l-6-3.5-6 3.5z" /><path d="M12 7v6M9 10h6" /></svg>
                    </button>
                    <button
                      className={"video-icon-action" + (isFeedFavorite(v.video_id) ? " is-favorite" : "")}
                      onClick={() => toggleFeedFavorite(v)}
                      title="Toggle favourite"
                      aria-label={`${isFeedFavorite(v.video_id) ? "Remove" : "Add"} ${v.title} ${isFeedFavorite(v.video_id) ? "from" : "to"} favourites`}
                      aria-pressed={isFeedFavorite(v.video_id)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.7c0 4.2-8.8 10-8.8 10s-8.8-5.8-8.8-10a4.7 4.7 0 0 1 8.8-2.3 4.7 4.7 0 0 1 8.8 2.3Z" /></svg>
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
          ))}
        </div>
      ) : (
        page && !error && <div className="empty"><strong>{isRssFeed ? "No channel videos yet" : isSearchFeed ? "No YouTube results" : "No popular videos found"}</strong><span className="muted">{isRssFeed ? "Add one or more YouTube channel IDs above to see their latest uploads." : "Try another topic or refresh the feed."}</span></div>
      )}
      {page?.next_page_token && (
        <div className="row end load-more">
          <button className="btn" onClick={() => load(page.next_page_token)} disabled={loadingMore || refreshing}>
            {loadingMore ? "Loading more…" : "Load more videos"}
          </button>
        </div>
      )}
      {preview && <PreviewModal video={preview} queue={previewQueue} onClose={() => setPreview(null)} />}
    </>
  );
}
