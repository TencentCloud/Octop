"""URL helpers shared across infra and API layers."""

import re

_SCHEME_RE = re.compile(r"^([A-Za-z][A-Za-z0-9+.-]*)://")


def normalize_nav_url(raw: str) -> str:
    """``baidu.com`` → ``https://baidu.com``; empty input → ``\"\"``."""
    t = raw.strip()
    if not t:
        return ""
    scheme = _SCHEME_RE.match(t)
    if scheme:
        if scheme.group(1).lower() in ("http", "https"):
            return t
        return ""
    if t.startswith("//"):
        # Protocol-relative URL (e.g. pasted from a page source): keep the host
        # and force https, instead of producing "https:////host" with an empty
        # host name.
        return f"https://{t[2:]}"
    return f"https://{t}"
