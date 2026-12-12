"""Permitted metadata only: official oEmbed endpoint and (optionally) YouTube Data API v3.
This module never downloads video streams."""
import asyncio
import re
from collections import OrderedDict
from hashlib import sha256
from time import monotonic
import xml.etree.ElementTree as ET

import httpx

OEMBED = "https://www.youtube.com/oembed"
API = "https://www.googleapis.com/youtube/v3"
RSS = "https://www.youtube.com/feeds/videos.xml"
ATOM = "{http://www.w3.org/2005/Atom}"
MEDIA = "{http://search.yahoo.com/mrss/}"
YOUTUBE_ATOM = "{http://www.youtube.com/xml/schemas/2015}"


def thumb(video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"


def duration_seconds(value: str) -> int | None:
    match = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", value)
    if not match:
        return None
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


async def fetch_metadata(video_id: str, canonical_url: str, api_key: str = "") -> dict:
    async with httpx.AsyncClient(timeout=10) as c:
        if api_key:
            try:
                r = await c.get(f"{API}/videos", params={"part": "snippet,contentDetails", "id": video_id},
                                headers={"x-goog-api-key": api_key})  # header keeps the key out of URLs/logs
                items = r.json().get("items") if r.status_code == 200 else None
                if items:
                    s = items[0]["snippet"]
                    th = s.get("thumbnails", {})
                    best = (th.get("high") or th.get("medium") or th.get("default") or {}).get("url", thumb(video_id))
                    return {"title": s.get("title", ""), "channel_name": s.get("channelTitle", ""),
                            "thumbnail_url": best,
                            "duration_seconds": duration_seconds(items[0].get("contentDetails", {}).get("duration", ""))}
            except (httpx.HTTPError, ValueError, KeyError):
                pass
        try:
            r = await c.get(OEMBED, params={"url": canonical_url, "format": "json"})
            if r.status_code == 200:
                d = r.json()
                return {"title": d.get("title", ""), "channel_name": d.get("author_name", ""),
                        "thumbnail_url": thumb(video_id)}
        except (httpx.HTTPError, ValueError):
            pass
    return {"title": "", "channel_name": "", "thumbnail_url": thumb(video_id)}


class YouTubeError(RuntimeError):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


_cache = OrderedDict()
_CACHE_SECONDS = 300
_REFRESH_SECONDS = 30
_VIDEO_PARTS = "snippet,contentDetails,statistics"


async def _request(client, endpoint, params, api_key, *, refresh=False, cache=True):
    key = (sha256(api_key.encode()).digest(), endpoint, tuple(sorted(params.items())))
    cached = _cache.get(key) if cache else None
    if cached and monotonic() - cached[0] < min(cached[2], _REFRESH_SECONDS if refresh else _CACHE_SECONDS):
        _cache.move_to_end(key)
        return cached[1]
    try:
        response = await client.get(f"{API}/{endpoint}", params=params, headers={"x-goog-api-key": api_key})
    except httpx.RequestError as exc:
        raise YouTubeError("Could not reach YouTube Data API. Check the backend’s internet connection.") from exc
    try:
        payload = response.json()
    except ValueError as exc:
        raise YouTubeError("YouTube Data API returned an unreadable response.") from exc
    if not isinstance(payload, dict):
        raise YouTubeError("YouTube Data API returned an unexpected response.")
    if not response.is_success:
        error = payload.get("error", {})
        reasons = {item.get("reason") for field in ("errors", "details") for item in error.get(field, [])}
        if endpoint == "videos" and params.get("videoCategoryId") and "videoChartNotFound" in reasons:
            return {"items": []}
        if reasons & {"quotaExceeded", "dailyLimitExceeded", "QUOTA_EXCEEDED", "RESOURCE_EXHAUSTED"}:
            raise YouTubeError("This project’s YouTube Data API quota is exhausted. Check quotas in Google Cloud.", 429)
        if response.status_code == 429 or reasons & {"rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED"}:
            raise YouTubeError("YouTube Data API is rate limiting requests. Try again shortly.", 429)
        if reasons & {"keyInvalid", "API_KEY_INVALID", "API_KEY_EXPIRED"}:
            raise YouTubeError("The YouTube API key is invalid or expired. Update it in Settings.", 400)
        if reasons & {"accessNotConfigured", "SERVICE_DISABLED"}:
            raise YouTubeError("Enable YouTube Data API v3 for this key’s Google Cloud project.", 403)
        if response.status_code in (401, 403):
            raise YouTubeError("YouTube Data API denied access. Check the key’s restrictions in Google Cloud.", 403)
        raise YouTubeError("YouTube Data API rejected the request." if response.status_code < 500
                           else "YouTube Data API is temporarily unavailable.")
    if not isinstance(payload.get("items"), list):
        raise YouTubeError("YouTube Data API returned an unexpected response.")
    if cache:
        directives = dict(
            (name.strip().lower(), value.strip().strip('"'))
            for name, _, value in (item.partition("=") for item in response.headers.get("cache-control", "").split(","))
        )
        max_age = directives.get("max-age", "")
        ttl = min(int(max_age), _CACHE_SECONDS) if max_age.isdecimal() else _CACHE_SECONDS
        if ttl and not ({"no-store", "no-cache"} & directives.keys()):
            stored_at = monotonic()
            _cache[key] = (stored_at, payload, ttl)
            _cache.move_to_end(key)
            if len(_cache) > 128:
                _cache.popitem(last=False)

            def expire():
                current = _cache.get(key)
                if current and current[0] == stored_at:
                    _cache.pop(key, None)

            asyncio.get_running_loop().call_later(ttl, expire)
        else:
            _cache.pop(key, None)
    return payload


def _video(video_id, item):
    snippet = item.get("snippet", {})
    thumbnails = snippet.get("thumbnails", {})
    thumbnail = next((thumbnails[size]["url"] for size in ("high", "medium", "default")
                      if thumbnails.get(size, {}).get("url")), "")
    return {
        "video_id": video_id,
        "url": f"https://www.youtube.com/watch?v={video_id}",
        "title": snippet.get("title", ""),
        "channel_name": snippet.get("channelTitle", ""),
        "thumbnail_url": thumbnail,
        "view_count": item.get("statistics", {}).get("viewCount"),
        "published_at": snippet.get("publishedAt", ""),
        "category_id": snippet.get("categoryId", ""),
        "duration_seconds": duration_seconds(item.get("contentDetails", {}).get("duration", "")),
    }


async def search(query: str, api_key: str, max_results: int = 12) -> list[dict]:
    result = await search_page(query, "IN", "", api_key, max_results=max_results)
    return result["videos"]


async def search_page(query: str, region_code: str, category_id: str, api_key: str,
                      page_token: str = "", max_results: int = 24, *, refresh=False) -> dict:
    params = {"part": "snippet", "type": "video", "maxResults": max_results,
              "q": query, "regionCode": region_code, "videoEmbeddable": "true"}
    if category_id:
        params["videoCategoryId"] = category_id
    if page_token:
        params["pageToken"] = page_token
    async with httpx.AsyncClient(timeout=10) as client:
        payload = await _request(client, "search", params, api_key, refresh=refresh)
        results = [(item["id"]["videoId"], item) for item in payload["items"]
                   if item.get("id", {}).get("videoId")]
        details = {}
        if results:
            try:
                metadata = await _request(client, "videos", {
                    "part": _VIDEO_PARTS, "id": ",".join(video_id for video_id, _ in results),
                }, api_key, refresh=refresh)
                details = {item["id"]: item for item in metadata["items"]}
            except YouTubeError:
                # Public search results can still be shown with their available snippet data.
                pass
    return {"videos": [_video(video_id, details.get(video_id, item)) for video_id, item in results],
            "next_page_token": payload.get("nextPageToken", "")}


async def popular(region_code: str, category_id: str, api_key: str, page_token: str = "",
                  max_results: int = 24, *, refresh=False, cache=True) -> dict:
    params = {"part": _VIDEO_PARTS, "chart": "mostPopular", "maxResults": max_results, "regionCode": region_code}
    if category_id:
        params["videoCategoryId"] = category_id
    if page_token:
        params["pageToken"] = page_token
    async with httpx.AsyncClient(timeout=10) as client:
        payload = await _request(client, "videos", params, api_key, refresh=refresh, cache=cache)
    return {"videos": [_video(item["id"], item) for item in payload["items"] if item.get("id")],
            "next_page_token": payload.get("nextPageToken", "")}


async def _channel_feed(client: httpx.AsyncClient, channel_id: str, channel_name: str) -> list[dict]:
    try:
        response = await client.get(RSS, params={"channel_id": channel_id})
        response.raise_for_status()
        root = ET.fromstring(response.content)
    except (httpx.HTTPError, ET.ParseError) as e:
        raise RuntimeError(f"Could not load YouTube RSS for {channel_name}") from e

    feed_title = root.findtext(f"{ATOM}title", default=channel_name)
    name = feed_title.removesuffix(" - Videos") or channel_name
    videos = []
    for entry in root.findall(f"{ATOM}entry"):
        video_id = entry.findtext(f"{YOUTUBE_ATOM}videoId")
        if not video_id:
            continue
        group = entry.find(f"{MEDIA}group")
        image = group.find(f"{MEDIA}thumbnail") if group is not None else None
        community = group.find(f"{MEDIA}community") if group is not None else None
        statistics = community.find(f"{MEDIA}statistics") if community is not None else None
        videos.append({
            "video_id": video_id,
            "url": f"https://www.youtube.com/watch?v={video_id}",
            "title": entry.findtext(f"{ATOM}title", default=""),
            "channel_name": name,
            "thumbnail_url": image.get("url", "") if image is not None else "",
            "published_at": entry.findtext(f"{ATOM}published", default=""),
            "view_count": statistics.get("views") if statistics is not None else None,
        })
    return videos


async def subscribed_videos(channels: list[dict]) -> list[dict]:
    async with httpx.AsyncClient(timeout=10) as client:
        feeds = await asyncio.gather(
            *(_channel_feed(client, c["channel_id"], c["channel_name"]) for c in channels),
            return_exceptions=True,
        )
    available = [feed for feed in feeds if isinstance(feed, list)]
    if feeds and not available:
        raise RuntimeError("Could not reach the subscribed YouTube RSS feeds.")
    videos = {video["video_id"]: video for feed in available for video in feed}
    return sorted(videos.values(), key=lambda video: video["published_at"], reverse=True)
