import asyncio
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.background import BackgroundTask

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"

URL_PATTERN = re.compile(r"https?://[^\s\"'<>，。！？、；：）】》]+", re.IGNORECASE)

MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)
DESKTOP_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)


def find_bin(name: str, extra_paths: List[str]) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    for p in extra_paths:
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None


YTDLP_BIN = find_bin(
    "yt-dlp",
    [
        str(Path(sys.executable).parent / "yt-dlp"),
        str(Path.home() / ".local/bin/yt-dlp"),
        "/usr/local/bin/yt-dlp",
    ],
)
FFMPEG_BIN = find_bin(
    "ffmpeg",
    ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"],
)

# yt-dlp 简中字幕候选缓存（按源 URL），供 /api/extract-audio-text 懒拉取，不拖慢主流程
YTDLP_SUBTITLE_CACHE: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}

# 内存 Token 缓存（30 分钟有效），避免暴露任意 URL 造成 SSRF
TOKEN_TTL_SECONDS = 1800
TOKEN_CACHE: Dict[str, Dict[str, Any]] = {}

app = FastAPI(title="原视频提取站 · 无水印真原画")
if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class ExtractRequest(BaseModel):
    text: str
    cookie: Optional[str] = None


def purge_expired_tokens() -> None:
    now = time.time()
    expired = [k for k, v in TOKEN_CACHE.items() if now - v.get("created_at", 0) > TOKEN_TTL_SECONDS]
    for k in expired:
        TOKEN_CACHE.pop(k, None)


def create_download_token(payload: Dict[str, Any]) -> str:
    purge_expired_tokens()
    token = uuid.uuid4().hex
    payload["created_at"] = time.time()
    TOKEN_CACHE[token] = payload
    return token


def create_audio_mp3_token(source_payload: Dict[str, Any], filename: str) -> str:
    return create_download_token({
        "mode": "audio_mp3",
        "source": {k: v for k, v in source_payload.items() if k != "created_at"},
        "filename": filename,
    })


def collect_zh_subtitle_candidates(info: Dict[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    out: Dict[str, List[Dict[str, Any]]] = {"subs": [], "autos": []}
    for key, track in (("subs", info.get("subtitles")), ("autos", info.get("automatic_captions"))):
        for lang in ("zh-Hans", "zh-CN", "zh", "zh-Hans-CN", "zh-orig"):
            for e in (track or {}).get(lang) or []:
                if e.get("ext") in ("vtt", "srt") and e.get("url"):
                    out[key].append(e)
    return out


def subtitle_to_plain_text(content: str) -> str:
    lines_out: List[str] = []
    seen = set()
    for line in content.splitlines():
        line = line.strip()
        if (
            not line
            or line.startswith(("WEBVTT", "NOTE", "Kind:", "Language:", "STYLE", "REGION"))
            or "-->" in line
            or re.fullmatch(r"\d+", line)
        ):
            continue
        line = re.sub(r"<[^>]+>", "", line).strip()
        if line and line not in seen:
            seen.add(line)
            lines_out.append(line)
    return "\n".join(lines_out[:2000])


async def fetch_cached_subtitles(url: str, cookie: Optional[str]) -> str:
    cands = YTDLP_SUBTITLE_CACHE.get(url) or {"subs": [], "autos": []}
    headers = {"User-Agent": DESKTOP_UA}
    if cookie:
        headers["Cookie"] = cookie
    for e in cands.get("subs", []) + cands.get("autos", []):
        try:
            async with httpx.AsyncClient(follow_redirects=True, timeout=10.0, headers=headers) as client:
                resp = await client.get(e["url"])
            if resp.status_code < 400:
                text = subtitle_to_plain_text(resp.text)
                if text:
                    return text
        except Exception:
            continue
    return ""


def extract_hashtags(text: str) -> List[str]:
    tags: List[str] = []
    seen = set()
    for tag in re.findall(r"#([^#\s，。！？、；：…【】\[\]（）()@\"']{1,40})", text or ""):
        tag = tag.rstrip(".,;:!?。，；：！？")
        if tag and tag not in seen:
            seen.add(tag)
            tags.append(tag)
    return tags[:30]


def sanitize_filename(name: str, fallback: str = "original_video") -> str:
    s = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", (name or "").strip())
    s = re.sub(r"_+", "_", s).strip("._ ")
    return (s[:72] if s else fallback)


def extract_urls(raw_text: str) -> List[str]:
    urls = URL_PATTERN.findall(raw_text or "")
    cleaned: List[str] = []
    seen = set()
    for u in urls:
        u = u.rstrip(".,;:!?)\"'`】》」")
        if u and u not in seen:
            seen.add(u)
            cleaned.append(u)
    return cleaned[:10]


def format_size(num_bytes: Optional[int]) -> str:
    if not num_bytes or num_bytes <= 0:
        return "未知"
    val = float(num_bytes)
    for unit in ("B", "KB", "MB", "GB"):
        if val < 1024.0:
            return f"{val:.2f} {unit}"
        val /= 1024.0
    return f"{val:.2f} TB"


def build_quality_summary(
    width: Optional[int] = None,
    height: Optional[int] = None,
    tbr_kbps: Optional[float] = None,
    vcodec: Optional[str] = None,
    fps: Optional[float] = None,
    filesize: Optional[int] = None,
) -> Dict[str, str]:
    res = f"{width}x{height}" if (width and height) else "原画"
    bitrate = f"{tbr_kbps / 1000:.2f} Mbps" if tbr_kbps else "原始码率"
    codec = (vcodec or "h264/hevc").split(".")[0]
    fps_str = f"{fps:.0f}fps" if fps else ""
    return {
        "resolution": res,
        "bitrate": bitrate,
        "codec": codec,
        "fps": fps_str,
        "size": format_size(filesize),
    }


async def extract_douyin_mobile(url: str, cookie: Optional[str] = None) -> Optional[Dict[str, Any]]:
    headers = {"User-Agent": MOBILE_UA}
    if cookie:
        headers["Cookie"] = cookie

    async with httpx.AsyncClient(follow_redirects=True, timeout=15.0, headers=headers) as client:
        resp = await client.get(url)
        final_url = str(resp.url)
        m = re.search(r"/(?:video|note|slides)/(\d+)", final_url) or re.search(r"modal_id=(\d+)", final_url)
        if not m:
            m = re.search(r"/(?:video|note|slides)/(\d+)", resp.text)
        if not m:
            return None
        aweme_id = m.group(1)

        share_url = f"https://www.iesdouyin.com/share/video/{aweme_id}/"
        share_resp = await client.get(share_url)
        html = share_resp.text

        router_match = re.search(r"window\._ROUTER_DATA\s*=\s*(\{.*?\})</script>", html, re.S)
        if not router_match:
            return None

        data = json.loads(router_match.group(1))
        loader_data = data.get("loaderData") or {}
        item = None
        for val in loader_data.values():
            if isinstance(val, dict) and "videoInfoRes" in val:
                items = val["videoInfoRes"].get("item_list") or []
                if items:
                    item = items[0]
                    break
        if not item:
            return None

        title = (item.get("desc") or f"douyin_{aweme_id}").strip()
        video_obj = item.get("video") or {}
        cover_list = (video_obj.get("cover") or {}).get("url_list") or []
        cover = cover_list[0] if cover_list else ""

        images_out: List[Dict[str, str]] = []
        for idx, img in enumerate(item.get("images") or [], 1):
            u_list = img.get("url_list") or []
            if u_list:
                tok = create_download_token({
                    "mode": "proxy",
                    "url": u_list[-1],
                    "referer": "https://www.iesdouyin.com/",
                    "ua": MOBILE_UA,
                    "filename": f"{sanitize_filename(title)}_{aweme_id}_{idx:02d}.jpg",
                    "media_type": "image/jpeg",
                })
                images_out.append({"url": u_list[-1], "download_url": f"/api/download?token={tok}"})

        video_url = ""
        width = video_obj.get("width")
        height = video_obj.get("height")
        bitrate_bps = None

        bit_rates = video_obj.get("bit_rate") or []
        if isinstance(bit_rates, list) and bit_rates:
            bit_rates.sort(
                key=lambda x: (
                    (x.get("play_addr") or {}).get("width", 0) * (x.get("play_addr") or {}).get("height", 0),
                    x.get("bit_rate", 0),
                ),
                reverse=True,
            )
            best = bit_rates[0]
            urls = (best.get("play_addr") or {}).get("url_list") or []
            if urls:
                video_url = urls[0].replace("playwm", "play")
                width = (best.get("play_addr") or {}).get("width") or width
                height = (best.get("play_addr") or {}).get("height") or height
                bitrate_bps = best.get("bit_rate")

        if not video_url:
            play_urls = (video_obj.get("play_addr") or {}).get("url_list") or []
            if play_urls:
                video_url = play_urls[0].replace("playwm", "play")

        download_url = ""
        if video_url:
            tok = create_download_token({
                "mode": "proxy",
                "url": video_url,
                "referer": "https://www.iesdouyin.com/",
                "ua": MOBILE_UA,
                "filename": f"{sanitize_filename(title)}_{aweme_id}.mp4",
                "media_type": "video/mp4",
            })
            download_url = f"/api/download?token={tok}"

        if not download_url and not images_out:
            return None

        return {
            "ok": True,
            "platform": "抖音",
            "title": title,
            "id": aweme_id,
            "cover": cover,
            "quality": build_quality_summary(
                width=width,
                height=height,
                tbr_kbps=(bitrate_bps / 1000.0) if bitrate_bps else None,
            ),
            "download_url": download_url,
            "images": images_out,
            "strategy": "抖音分享直解析(无水印原流)",
        }


async def extract_xhs_web(url: str, cookie: Optional[str] = None) -> Optional[Dict[str, Any]]:
    headers = {"User-Agent": DESKTOP_UA}
    if cookie:
        headers["Cookie"] = cookie

    async with httpx.AsyncClient(follow_redirects=True, timeout=15.0, headers=headers) as client:
        resp = await client.get(url)
        html = resp.text
        m = re.search(r"window\.__INITIAL_STATE__\s*=\s*(\{.*?\})</script>", html, re.S)
        if not m:
            return None
        raw_json = m.group(1).replace("undefined", "null")
        state = json.loads(raw_json)
        note_map = ((state.get("note") or {}).get("noteDetailMap")) or {}
        for key, entry in note_map.items():
            note = (entry or {}).get("note") or {}
            if not note:
                continue
            title = (note.get("title") or note.get("desc") or f"xhs_{key}").strip()
            note_id = str(note.get("noteId") or key)
            images_out: List[Dict[str, str]] = []
            live_videos: List[Dict[str, str]] = []
            for idx, img in enumerate(note.get("imageList") or [], 1):
                u = img.get("urlDefault") or img.get("urlPre") or ""
                if u.startswith("//"):
                    u = "https:" + u
                if u:
                    tok = create_download_token({
                        "mode": "proxy",
                        "url": u,
                        "referer": "https://www.xiaohongshu.com/",
                        "ua": DESKTOP_UA,
                        "filename": f"{sanitize_filename(title)}_{note_id}_{idx:02d}.jpg",
                        "media_type": "image/jpeg",
                    })
                    images_out.append({"url": u, "download_url": f"/api/download?token={tok}"})

                # 小红书实况图：livePhoto 附带 h264 视频流，一并生成防 403 下载链接
                if img.get("livePhoto"):
                    live_url = ((img.get("stream") or {}).get("h264") or [{}])[0].get("masterUrl")
                    if live_url:
                        live_tok = create_download_token({
                            "mode": "proxy",
                            "url": live_url,
                            "referer": "https://www.xiaohongshu.com/",
                            "ua": DESKTOP_UA,
                            "filename": f"{sanitize_filename(title)}_{note_id}_live_{idx:02d}.mp4",
                            "media_type": "video/mp4",
                        })
                        live_videos.append({
                            "url": live_url,
                            "download_url": f"/api/download?token={live_tok}",
                        })

            stream = ((note.get("video") or {}).get("media") or {}).get("stream") or {}
            candidates = []
            for codec_key in ("h265", "h264"):
                for c in stream.get(codec_key) or []:
                    c_copy = dict(c)
                    c_copy["_codec"] = codec_key
                    candidates.append(c_copy)
            candidates.sort(
                key=lambda x: (
                    (x.get("width") or 0) * (x.get("height") or 0),
                    x.get("videoBitrate") or x.get("avgBitrate") or 0,
                ),
                reverse=True,
            )

            download_url = ""
            quality = build_quality_summary()
            if candidates:
                best = candidates[0]
                v_url = best.get("masterUrl") or ((best.get("backupUrls") or [""])[0])
                if v_url:
                    tok = create_download_token({
                        "mode": "proxy",
                        "url": v_url,
                        "referer": "https://www.xiaohongshu.com/",
                        "ua": DESKTOP_UA,
                        "filename": f"{sanitize_filename(title)}_{note_id}.mp4",
                        "media_type": "video/mp4",
                    })
                    download_url = f"/api/download?token={tok}"
                    br = best.get("videoBitrate") or best.get("avgBitrate")
                    quality = build_quality_summary(
                        width=best.get("width"),
                        height=best.get("height"),
                        tbr_kbps=(br / 1000.0) if br else None,
                        vcodec=best.get("_codec"),
                        fps=best.get("fps"),
                        filesize=best.get("size"),
                    )

            cover = images_out[0]["url"] if images_out else ""
            if download_url or images_out or live_videos:
                return {
                    "ok": True,
                    "platform": "小红书",
                    "title": title,
                    "id": note_id,
                    "cover": cover,
                    "quality": quality,
                    "download_url": download_url,
                    "images": images_out,
                    "live_videos": live_videos,
                    "strategy": "小红书直解析(无水印原流)",
                }
    return None


async def extract_via_ytdlp(url: str, cookie: Optional[str] = None) -> Optional[Dict[str, Any]]:
    if not YTDLP_BIN:
        return None

    cmd = [
        YTDLP_BIN,
        "--dump-single-json",
        "--no-playlist",
        "--no-warnings",
        "-f", "bv*+ba/b",
        "-S", "res,vbr,tbr,fps",
    ]
    if cookie:
        cmd.extend(["--add-header", f"Cookie: {cookie}"])
    cmd.append(url)

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, _ = await asyncio.wait_for(proc.communicate(), timeout=35.0)
    except asyncio.TimeoutError:
        proc.kill()
        return None

    if proc.returncode != 0 or not stdout_b:
        return None

    try:
        info = json.loads(stdout_b.decode("utf-8", errors="ignore"))
    except json.JSONDecodeError:
        return None

    # 记录简中字幕候选，/api/extract-audio-text 需要时再拉取正文
    YTDLP_SUBTITLE_CACHE[url] = collect_zh_subtitle_candidates(info)

    title = (info.get("title") or "original_video").strip()
    vid_id = str(info.get("id") or "")
    platform = info.get("extractor_key") or "视频"
    cover = info.get("thumbnail") or ""
    req_formats = info.get("requested_formats") or []

    width = info.get("width")
    height = info.get("height")
    tbr = info.get("tbr")
    vcodec = info.get("vcodec")
    fps = info.get("fps")
    filesize = info.get("filesize") or info.get("filesize_approx")

    if req_formats:
        v_fmt = next((f for f in req_formats if f.get("vcodec") not in (None, "none")), req_formats[0])
        width = v_fmt.get("width") or width
        height = v_fmt.get("height") or height
        vcodec = v_fmt.get("vcodec") or vcodec
        fps = v_fmt.get("fps") or fps
        tbr = sum((f.get("tbr") or 0) for f in req_formats) or tbr
        total_sz = sum((f.get("filesize") or f.get("filesize_approx") or 0) for f in req_formats)
        filesize = total_sz or filesize

    needs_merge = len(req_formats) > 1 or not info.get("url")
    filename = f"{sanitize_filename(title)}_{vid_id}.mp4" if vid_id else f"{sanitize_filename(title)}.mp4"

    if needs_merge:
        tok = create_download_token({
            "mode": "ytdlp_merge",
            "source_url": url,
            "cookie": cookie or "",
            "filename": filename,
        })
    else:
        http_headers = info.get("http_headers") or {}
        tok = create_download_token({
            "mode": "proxy",
            "url": info.get("url"),
            "referer": http_headers.get("Referer") or url,
            "ua": http_headers.get("User-Agent") or DESKTOP_UA,
            "cookie": cookie or "",
            "filename": filename,
            "media_type": "video/mp4",
        })

    return {
        "ok": True,
        "platform": platform,
        "title": title,
        "id": vid_id,
        "cover": cover,
        "quality": build_quality_summary(
            width=width,
            height=height,
            tbr_kbps=tbr,
            vcodec=vcodec,
            fps=fps,
            filesize=filesize,
        ),
        "download_url": f"/api/download?token={tok}",
        "images": [],
        "strategy": "yt-dlp 最高码率无损封装" if needs_merge else "yt-dlp 最高码率原流",
    }


async def extract_single_url(url: str, cookie: Optional[str]) -> Dict[str, Any]:
    effective_cookie = cookie or os.environ.get("DOUYIN_COOKIE") or None

    # 1. 对抖音/小红书先尝试轻量直解析（对云端无头环境更稳），或统一回退 yt-dlp
    lower = url.lower()
    if "douyin.com" in lower or "iesdouyin.com" in lower:
        try:
            res = await extract_douyin_mobile(url, effective_cookie)
            if res:
                return res
        except Exception:
            pass

    if "xiaohongshu.com" in lower or "xhslink.com" in lower:
        try:
            res = await extract_xhs_web(url, effective_cookie)
            if res:
                return res
        except Exception:
            pass

    # 2. 快手短链兜底：先跟随重定向拿到最终 URL，再交给 yt-dlp 解析
    if "kuaishou.com" in lower:
        try:
            async with httpx.AsyncClient(
                follow_redirects=True,
                timeout=10.0,
                headers={"User-Agent": MOBILE_UA},
            ) as client:
                resp = await client.get(url)
                url = str(resp.url)
        except Exception:
            pass

    yt_res = await extract_via_ytdlp(url, effective_cookie)
    if yt_res:
        return yt_res

    return {
        "ok": False,
        "url": url,
        "error": "未能提取到无水印原流（可能是平台触发风控验证，可在下方「高级选项」填入平台 Cookie 后重试）",
    }


@app.get("/health")
async def health() -> JSONResponse:
    return JSONResponse({
        "ok": True,
        "yt_dlp": bool(YTDLP_BIN),
        "ffmpeg": bool(FFMPEG_BIN),
    })


@app.get("/", response_class=HTMLResponse)
async def index() -> HTMLResponse:
    html_file = STATIC_DIR / "index.html"
    if not html_file.is_file():
        return HTMLResponse("<h1>index.html not found</h1>", status_code=404)
    return HTMLResponse(html_file.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# ops-hub 反向代理：把电商运营工作台完整嵌入本工具箱
# ---------------------------------------------------------------------------
OPS_HUB_BASE_URL = "http://127.0.0.1:3820"

# 逐跳头与长度/编码头不转发，避免 Excel / MP4 二进制响应被破坏
_HOP_BY_HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "host",
    "content-length", "content-encoding",
}


@app.get("/ops-hub")
async def ops_hub_redirect() -> RedirectResponse:
    return RedirectResponse("/ops-hub/")


@app.api_route("/ops-hub/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def ops_hub_proxy(path: str, request: Request) -> Response:
    url = f"{OPS_HUB_BASE_URL}/{path}"
    if request.url.query:
        url = f"{url}?{request.url.query}"

    headers = {
        k: v for k, v in request.headers.items()
        if k.lower() not in _HOP_BY_HOP_HEADERS
    }
    body = await request.body()

    async with httpx.AsyncClient(timeout=120.0) as client:
        upstream = await client.request(
            request.method,
            url,
            content=body,
            headers=headers,
        )

    resp_headers = {
        k: v for k, v in upstream.headers.items()
        if k.lower() not in _HOP_BY_HOP_HEADERS
    }
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=resp_headers,
    )


@app.post("/api/extract")
async def api_extract(req: ExtractRequest) -> JSONResponse:
    urls = extract_urls(req.text)
    if not urls:
        raise HTTPException(status_code=400, detail="未检测到有效的 http/https 链接，请粘贴完整分享文案或网址")

    cookie = (req.cookie or "").strip() or None
    results = await asyncio.gather(*(extract_single_url(u, cookie) for u in urls))
    return JSONResponse({"ok": True, "count": len(results), "items": results})


async def fetch_media_to_dir(payload: Dict[str, Any], tmp_dir: str) -> Optional[Path]:
    """把 proxy / ytdlp_merge 两种来源的媒体拉到临时目录，返回文件路径。"""
    mode = payload.get("mode")
    if mode == "ytdlp_merge":
        if not YTDLP_BIN:
            return None
        out_tmpl = os.path.join(tmp_dir, "input.%(ext)s")
        cmd = [
            YTDLP_BIN,
            "-f", "bv*+ba/b",
            "-S", "res,vbr,tbr,fps",
            "--merge-output-format", "mp4",
            "--postprocessor-args", "Merger:-c copy",
            "--no-playlist",
            "-o", out_tmpl,
        ]
        if FFMPEG_BIN:
            cmd.extend(["--ffmpeg-location", os.path.dirname(FFMPEG_BIN)])
        if payload.get("cookie"):
            cmd.extend(["--add-header", f"Cookie: {payload['cookie']}"])
        cmd.append(payload["source_url"])
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await proc.wait()
        files = list(Path(tmp_dir).glob("input.*"))
        if proc.returncode != 0 or not files:
            return None
        return files[0]

    target_url = payload.get("url")
    if not target_url:
        return None
    req_headers = {"User-Agent": payload.get("ua") or DESKTOP_UA}
    if payload.get("referer"):
        req_headers["Referer"] = payload["referer"]
    if payload.get("cookie"):
        req_headers["Cookie"] = payload["cookie"]
    dest = Path(tmp_dir) / "input.bin"
    async with httpx.AsyncClient(follow_redirects=True, timeout=60.0) as client:
        async with client.stream("GET", target_url, headers=req_headers) as resp:
            if resp.status_code >= 400:
                return None
            with open(dest, "wb") as f:
                async for chunk in resp.aiter_bytes(1024 * 256):
                    f.write(chunk)
    return dest if dest.is_file() and dest.stat().st_size > 0 else None


@app.post("/api/extract-audio-text")
async def api_extract_audio_text(req: ExtractRequest) -> JSONResponse:
    urls = extract_urls(req.text)
    if not urls:
        raise HTTPException(status_code=400, detail="未检测到有效的 http/https 链接，请粘贴完整分享文案或网址")

    cookie = (req.cookie or "").strip() or None
    results = await asyncio.gather(*(extract_single_url(u, cookie) for u in urls))

    items: List[Dict[str, Any]] = []
    for url, res in zip(urls, results):
        if not res.get("ok"):
            items.append({"ok": False, "url": url, "error": res.get("error") or "提取失败"})
            continue

        title = (res.get("title") or "").strip()
        description = (res.get("description") or "").strip()
        hashtags = extract_hashtags(title) or extract_hashtags(description)
        subtitles_text = await fetch_cached_subtitles(url, cookie) if url in YTDLP_SUBTITLE_CACHE else ""

        mp3_url = ""
        m_tok = re.search(r"[?&]token=([0-9a-f]+)", res.get("download_url") or "")
        if m_tok:
            src_payload = TOKEN_CACHE.get(m_tok.group(1))
            if src_payload:
                tok = create_audio_mp3_token(src_payload, f"{sanitize_filename(title)}.mp3")
                mp3_url = f"/api/download?token={tok}"

        items.append({
            "ok": True,
            "platform": res.get("platform") or "",
            "title": title,
            "description": description,
            "hashtags": hashtags,
            "subtitles_text": subtitles_text,
            "mp3_download_url": mp3_url,
        })

    return JSONResponse({"ok": True, "count": len(items), "items": items})


LOGO_POSITIONS = {
    "top-left": ("24", "24"),
    "top-right": ("main_w-overlay_w-24", "24"),
    "bottom-left": ("24", "main_h-overlay_h-24"),
    "bottom-right": ("main_w-overlay_w-24", "main_h-overlay_h-24"),
}


async def save_upload(upload: UploadFile, dest_dir: str, name: str) -> str:
    ext = os.path.splitext(upload.filename or "")[1][:10] or ""
    dest = os.path.join(dest_dir, f"{name}{ext}")
    with open(dest, "wb") as f:
        while True:
            chunk = await upload.read(1024 * 256)
            if not chunk:
                break
            f.write(chunk)
    return dest


@app.post("/api/video-logo")
async def api_video_logo(
    video: UploadFile = File(...),
    logo: UploadFile = File(...),
    duration: float = Form(1.5),
    position: str = Form("top-right"),
    scale: float = Form(0.18),
) -> StreamingResponse:
    if not FFMPEG_BIN:
        raise HTTPException(status_code=500, detail="服务端缺少 ffmpeg")
    if position not in LOGO_POSITIONS:
        raise HTTPException(status_code=400, detail="position 仅支持 top-left/top-right/bottom-left/bottom-right")
    duration = max(0.1, min(duration, 30.0))
    scale = max(0.02, min(scale, 0.5))

    tmp_dir = tempfile.mkdtemp(prefix="origweb_logo_")
    try:
        video_path = await save_upload(video, tmp_dir, "video")
        logo_path = await save_upload(logo, tmp_dir, "logo")
        out_path = os.path.join(tmp_dir, "output.mp4")

        x_expr, y_expr = LOGO_POSITIONS[position]
        filter_complex = (
            f"[1:v]scale=main_w*{scale:.4f}:-1[logo];"
            f"[0:v][logo]overlay=x={x_expr}:y={y_expr}:enable='between(t,0,{duration:.2f})'"
        )
        proc = await asyncio.create_subprocess_exec(
            FFMPEG_BIN, "-y", "-i", video_path, "-i", logo_path,
            "-filter_complex", filter_complex,
            "-c:a", "copy", "-movflags", "+faststart", out_path,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _, stderr_b = await proc.communicate()
        if proc.returncode != 0 or not os.path.isfile(out_path):
            err = (stderr_b or b"")[-400:].decode("utf-8", errors="ignore").strip()
            raise HTTPException(status_code=502, detail=f"ffmpeg 叠加失败：{err or '未知错误'}")

        def iter_file():
            with open(out_path, "rb") as f:
                while True:
                    chunk = f.read(1024 * 256)
                    if not chunk:
                        break
                    yield chunk

        return StreamingResponse(
            iter_file(),
            media_type="video/mp4",
            headers={"Content-Disposition": "attachment; filename=\"output.mp4\""},
            background=BackgroundTask(shutil.rmtree, tmp_dir, True),
        )
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


@app.get("/api/download")
async def api_download(token: str = Query(...)) -> StreamingResponse:
    purge_expired_tokens()
    entry = TOKEN_CACHE.get(token)
    if not entry:
        raise HTTPException(status_code=404, detail="下载链接已过期，请重新点击提取")

    filename = entry.get("filename") or "original_video.mp4"
    encoded_name = urllib.parse.quote(filename)
    headers = {
        "Content-Disposition": f"attachment; filename=\"video.mp4\"; filename*=UTF-8''{encoded_name}"
    }

    mode = entry.get("mode")
    if mode == "audio_mp3":
        if not FFMPEG_BIN:
            raise HTTPException(status_code=500, detail="服务端缺少 ffmpeg，无法转码 MP3")

        tmp_dir = tempfile.mkdtemp(prefix="origweb_mp3_")
        try:
            src_file = await fetch_media_to_dir(entry.get("source") or {}, tmp_dir)
            if not src_file:
                raise HTTPException(status_code=502, detail="原始视频拉取失败，无法转码 MP3，请重试")
            out_mp3 = os.path.join(tmp_dir, "output.mp3")
            proc = await asyncio.create_subprocess_exec(
                FFMPEG_BIN, "-y", "-i", str(src_file),
                "-vn", "-acodec", "libmp3lame", "-q:a", "2", out_mp3,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            await proc.wait()
            if proc.returncode != 0 or not os.path.isfile(out_mp3):
                raise HTTPException(status_code=502, detail="MP3 转码失败，请重试")

            def iter_file():
                with open(out_mp3, "rb") as f:
                    while True:
                        chunk = f.read(1024 * 256)
                        if not chunk:
                            break
                        yield chunk

            return StreamingResponse(
                iter_file(),
                media_type="audio/mpeg",
                headers=headers,
                background=BackgroundTask(shutil.rmtree, tmp_dir, True),
            )
        except Exception:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            raise

    if mode == "ytdlp_merge":
        if not YTDLP_BIN or not FFMPEG_BIN:
            raise HTTPException(status_code=500, detail="服务端缺少 yt-dlp 或 ffmpeg")

        tmp_dir = tempfile.mkdtemp(prefix="origweb_")
        out_tmpl = os.path.join(tmp_dir, "output.%(ext)s")
        cmd = [
            YTDLP_BIN,
            "--ffmpeg-location", os.path.dirname(FFMPEG_BIN),
            "-f", "bv*+ba/b",
            "-S", "res,vbr,tbr,fps",
            "--merge-output-format", "mp4",
            "--postprocessor-args", "Merger:-c copy",
            "--no-playlist",
            "-o", out_tmpl,
        ]
        if entry.get("cookie"):
            cmd.extend(["--add-header", f"Cookie: {entry['cookie']}"])
        cmd.append(entry["source_url"])

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        await proc.wait()
        files = list(Path(tmp_dir).glob("output.*"))
        if proc.returncode != 0 or not files:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            raise HTTPException(status_code=502, detail="音画无损合并失败，请重试")

        merged_file = files[0]

        def iter_file():
            with open(merged_file, "rb") as f:
                while True:
                    chunk = f.read(1024 * 256)
                    if not chunk:
                        break
                    yield chunk

        return StreamingResponse(
            iter_file(),
            media_type="video/mp4",
            headers=headers,
            background=BackgroundTask(shutil.rmtree, tmp_dir, True),
        )

    # 单流代理转发（防 403 / 零二次压缩）
    target_url = entry["url"]
    req_headers = {"User-Agent": entry.get("ua") or DESKTOP_UA}
    if entry.get("referer"):
        req_headers["Referer"] = entry["referer"]
    if entry.get("cookie"):
        req_headers["Cookie"] = entry["cookie"]

    client = httpx.AsyncClient(follow_redirects=True, timeout=60.0)
    req = client.build_request("GET", target_url, headers=req_headers)
    upstream = await client.send(req, stream=True)

    if upstream.status_code >= 400:
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"上游媒体返回 {upstream.status_code}")

    if upstream.headers.get("content-length"):
        headers["Content-Length"] = upstream.headers["content-length"]

    async def stream_body():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=1024 * 256):
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        stream_body(),
        media_type=entry.get("media_type") or "application/octet-stream",
        headers=headers,
    )


if __name__ == "__main__":
    import uvicorn

    port = int(os.environ.get("PORT", "7860"))
    uvicorn.run("app:app", host="0.0.0.0", port=port, reload=False)
