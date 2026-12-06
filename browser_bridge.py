from __future__ import annotations

import ipaddress
import socket
from typing import Any
from urllib.parse import urlparse

from crawl4ai import AsyncWebCrawler, BrowserConfig, CrawlerRunConfig
from fastapi import FastAPI
from pydantic import BaseModel, Field

app = FastAPI(title="Ryze Browser Bridge", version="1.1")
HEALTH_CONTRACT = "ryze-browser-bridge-v1"
MAX_MARKDOWN_CHARS = 128 * 1024
PAGE_TIMEOUT_MS = 12_000


class BrowseRequest(BaseModel):
    url: str = Field(min_length=8, max_length=2048)


def _safe_public_https_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Only public HTTPS URLs without credentials are allowed.")
    host = parsed.hostname
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
    except OSError as exc:
        raise ValueError("The requested host could not be resolved.") from exc
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise ValueError("Private, loopback, link-local, reserved, and multicast destinations are not allowed.")
    return parsed.geturl()


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "contract": HEALTH_CONTRACT}


@app.post("/browse")
async def browse(request: BrowseRequest) -> dict[str, Any]:
    try:
        safe_url = _safe_public_https_url(request.url)
        browser_config = BrowserConfig(headless=True, verbose=False)
        run_config = CrawlerRunConfig(word_count_threshold=1, page_timeout=PAGE_TIMEOUT_MS)
        async with AsyncWebCrawler(config=browser_config) as crawler:
            result = await crawler.arun(url=safe_url, config=run_config)
        raw_markdown = getattr(result, "markdown", "") or ""
        markdown = raw_markdown if isinstance(raw_markdown, str) else str(raw_markdown)
        success = bool(getattr(result, "success", False))
        # The Ryze adapter requires a string error field, so a successful crawl
        # reports an empty string rather than null.
        return {
            "success": success,
            "url": safe_url,
            "markdown": markdown[:MAX_MARKDOWN_CHARS],
            "error": "" if success else "The page could not be retrieved.",
        }
    except Exception:
        return {"success": False, "url": request.url[:2048], "markdown": "", "error": "The bounded Browser Bridge request failed."}
