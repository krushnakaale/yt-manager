"""Convert an already-downloaded local media file with FFmpeg."""

import asyncio
import os
import shutil
import subprocess
from importlib import import_module


PROFILES = {
    "mp4": ("1080p", "720p", "480p"),
    "mp3": ("320k", "192k", "128k"),
}


def ffmpeg_path():
    installed = shutil.which("ffmpeg")
    if installed:
        return installed
    try:
        return import_module("imageio_ffmpeg").get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        return None


async def convert(source, output, output_format, quality, max_bytes):
    ffmpeg = ffmpeg_path()
    if not ffmpeg:
        raise ValueError("FFmpeg is unavailable on the backend. Select Original or install FFmpeg.")
    if output_format not in PROFILES or quality not in PROFILES[output_format]:
        raise ValueError("Unsupported output format or quality")
    if output_format == "mp4":
        height = int(quality.removesuffix("p"))
        encode = [
            "-map", "0:V:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "fast",
            "-vf", f"scale=-2:trunc(min(ih\\,{height})/2)*2", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-movflags", "+faststart",
        ]
    else:
        encode = ["-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-b:a", quality]

    process = await asyncio.create_subprocess_exec(
        ffmpeg, "-nostdin", "-v", "error", "-n", "-protocol_whitelist", "file",
        "-format_whitelist", "mov,mp3,wav,flac,aac,ogg,matroska,webm,avi,mpegts",
        "-i", str(source), *encode, "-map_metadata", "-1", "-map_chapters", "-1",
        "-fs", str(max_bytes), "-f", output_format, str(output),
        stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
    )
    try:
        code = await process.wait()
    except asyncio.CancelledError:
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        await process.wait()
        raise
    if code or not output.is_file() or not output.stat().st_size:
        stream = "video" if output_format == "mp4" else "audio"
        raise ValueError(f"Could not convert this file. Check that it contains a supported {stream} stream.")
    if output.stat().st_size >= max_bytes:
        raise ValueError("Converted file reached the download size limit.")
