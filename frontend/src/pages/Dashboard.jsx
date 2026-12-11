import { lazy, Suspense, useState } from "react";
import { api } from "../api.js";
import { useLoad } from "../util.js";
import { Empty, ErrorNote, usePlayer, useUI } from "../ui.jsx";

const Discovery = lazy(() => import("./Discovery.jsx"));

function VideoShelf({ title, videos, play }) {
  if (!videos.length) return null;
  return (
    <section>
      <h2>{title}</h2>
      <div className="continue-grid">
        {videos.map((video) => (
          <button className="continue-card" key={video.id} onClick={() => play(video, videos)}>
            <span className="continue-thumb">
              <img src={video.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" />
            </span>
            <span className="continue-copy">
              <strong>{video.title}</strong>
              <small className="muted">{video.channel_name}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export default function Dashboard({ query = "" }) {
  const { toast } = useUI();
  const player = usePlayer();
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const home = useLoad(() => Promise.all([
    api.get("/api/videos?sort=newest"),
    api.get("/api/history/watch"),
    api.get("/api/playlists"),
  ]), []);
  const search = useLoad(() => query
    ? api.get(`/api/search?q=${encodeURIComponent(query)}`)
    : Promise.resolve(null), [query]);
  const [videos = [], history = [], playlists = []] = home.data || [];
  const continueWatching = history.filter((row) => row.progress_seconds > 5 && !row.completed)
    .slice(0, 6).map((row) => ({ ...row.video, progress_seconds: row.progress_seconds }));
  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post("/api/videos", { url: url.trim() });
      setUrl("");
      await home.reload();
      toast("Saved to library", "ok");
    } catch (error) {
      toast(error.message, "danger");
    } finally {
      setSaving(false);
    }
  };
  const play = (video, queue) => player.openPlayer(video, undefined, queue);
  const results = query ? search.data?.playlists : [...playlists].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  return (
    <section className="home-page">
      <h1>{query ? `Results for “${query}”` : "Home"}</h1>
      {!query && (
        <form className="row wrap home-add" onSubmit={save}>
          <label className="grow">Add a YouTube video
            <input value={url} onChange={(event) => setUrl(event.target.value)}
              required maxLength={500} placeholder="Paste a YouTube video link" />
          </label>
          <button className="btn primary self-end" disabled={saving}>{saving ? "Saving…" : "Add video"}</button>
        </form>
      )}
      <Suspense fallback={<p role="status">Loading discovery…</p>}>
        <Discovery key={query} query={query} savedVideos={videos} playlists={playlists} onSaved={home.reload} />
      </Suspense>
      <ErrorNote error={query ? search.error : home.error} onRetry={query ? search.reload : home.reload} />
      {!query && !home.data && !home.error && <p role="status">Loading your library…</p>}
      {query && search.data && !search.data.videos.length && !search.data.playlists.length &&
        <Empty title="No library matches" hint="Try a different title, channel, tag, or playlist name." />}
      {!query && <VideoShelf title="Continue watching" videos={continueWatching} play={play} />}
      <VideoShelf title={query ? "Saved videos" : "Recently added"}
        videos={query ? search.data?.videos || [] : videos.slice(0, 6)} play={play} />
      {!!results?.length && (
        <section>
          <h2>{query ? "Playlists" : "Recently updated playlists"}</h2>
          <ul className="home-playlists">
            {results.slice(0, 6).map((playlist) => (
              <li key={playlist.id}><a href={`#/playlists/${playlist.id}`}>{playlist.name}</a>
                <span className="muted">{playlist.count} {playlist.count === 1 ? "video" : "videos"}</span></li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
