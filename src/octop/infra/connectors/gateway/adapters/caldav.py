"""CalDAV calendar tools over WebDAV discovery, REPORT, and event resources."""

from __future__ import annotations

import base64
import json
import os
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from octop.i18n import tr
from octop.infra.connectors.builder import normalize_caldav_url
from octop.infra.errors import OctopError

_MAX_CALENDARS = 20
_MAX_EVENTS = 100
_TEXT_CHARS = 2000
_REDIRECTS = 5
_WELL_KNOWN = "/.well-known/caldav"
_DEFAULT_TIMEZONE = "Asia/Shanghai"
# Providers that move an account between sibling hosts, e.g. p67-caldav.icloud.com.
_SHARD_DOMAINS = ("icloud.com", "icloud.com.cn")


class _HttpStatusError(ValueError):
    """HTTP failure that still carries the status code."""

    def __init__(self, message: str, status: int) -> None:
        super().__init__(message)
        self.status = status


_PROPFIND_ACCOUNT = """<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:current-user-principal/>
    <d:displayname/>
    <d:resourcetype/>
    <c:calendar-home-set/>
  </d:prop>
</d:propfind>
"""

_PROPFIND_HOME = """<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <c:calendar-description/>
  </d:prop>
</d:propfind>
"""

TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_calendars",
        "description": "List calendars available on the connected CalDAV account.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_events",
        "description": (
            "List events in a time range. Omit calendar_url to search every calendar "
            "on the account. Times are ISO-8601; a value without an offset uses the "
            "server timezone, and a date-only value means that whole day."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "start": {
                    "type": "string",
                    "description": "Range start, ISO-8601; no offset means the server timezone",
                },
                "end": {
                    "type": "string",
                    "description": "Range end, ISO-8601; no offset means the server timezone",
                },
                "calendar_url": {
                    "type": "string",
                    "description": "Calendar URL from list_calendars",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": _MAX_EVENTS,
                    "description": "Max events; default 50",
                },
            },
            "required": ["start", "end"],
        },
    },
    {
        "name": "get_event",
        "description": "Read one event by the event URL returned from list_events.",
        "inputSchema": {
            "type": "object",
            "properties": {"event_url": {"type": "string"}},
            "required": ["event_url"],
        },
    },
    {
        "name": "create_event",
        "description": (
            "Create an event on a calendar. This writes to the remote calendar. "
            "Times without an offset use the server timezone."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "calendar_url": {"type": "string"},
                "summary": {"type": "string"},
                "start": {
                    "type": "string",
                    "description": "ISO-8601 start; no offset means the server timezone",
                },
                "end": {
                    "type": "string",
                    "description": "ISO-8601 end; no offset means the server timezone",
                },
                "description": {"type": "string"},
                "location": {"type": "string"},
            },
            "required": ["summary", "start", "end"],
        },
    },
    {
        "name": "update_event",
        "description": "Update fields on an existing event. Omitted fields stay unchanged.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "event_url": {"type": "string"},
                "summary": {"type": "string"},
                "start": {"type": "string"},
                "end": {"type": "string"},
                "description": {"type": "string"},
                "location": {"type": "string"},
                "etag": {"type": "string", "description": "ETag from list_events or get_event"},
            },
            "required": ["event_url"],
        },
    },
    {
        "name": "delete_event",
        "description": "Delete an event. This writes to the remote calendar.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "event_url": {"type": "string"},
                "etag": {"type": "string"},
            },
            "required": ["event_url"],
        },
    },
]


def list_tools() -> list[dict[str, Any]]:
    return TOOLS


def call_tool(creds: dict[str, Any], name: str, args: dict[str, Any]) -> str:
    if name == "list_calendars":
        return _dump({"calendars": _list_calendars(creds)})
    if name == "list_events":
        return _dump(_list_events(creds, args))
    if name == "get_event":
        return _dump(_get_event(creds, args))
    if name == "create_event":
        return _dump(_create_event(creds, args))
    if name == "update_event":
        return _dump(_update_event(creds, args))
    if name == "delete_event":
        return _dump(_delete_event(creds, args))
    raise ValueError(_text(creds, "unknown_tool", name=name))


def probe_credentials(creds: dict[str, Any]) -> None:
    if not _list_calendars(creds):
        raise ValueError(_text(creds, "no_calendars"))


def _text(creds: dict[str, Any], key: str, **kwargs: object) -> str:
    return tr(f"caldav.{key}", str(creds.get("_locale") or "en"), **kwargs)


def _dump(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


def _account(creds: dict[str, Any]) -> tuple[str, str, str]:
    url = normalize_caldav_url(str(creds.get("url") or ""))
    username = str(creds.get("username") or "").strip()
    password = str(creds.get("password") or "")
    if not username or ":" in username or any(char in username for char in "\r\n\x00"):
        raise ValueError(_text(creds, "username_required"))
    if not password.strip() or any(char in password for char in "\r\n\x00"):
        raise ValueError(_text(creds, "password_required"))
    return url, username, password


def _authorization(creds: dict[str, Any]) -> str:
    """Return the request Authorization value. Basic auth now; Bearer can replace this later."""
    _url, username, password = _account(creds)
    token = base64.b64encode(f"{username}:{password}".encode()).decode("ascii")
    return f"Basic {token}"


def _absolute(base: str, href: str) -> str:
    joined = urljoin(base if base.endswith("/") else base + "/", href.strip())
    parsed = urlsplit(joined)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username:
        raise ValueError("invalid href")
    return joined


def _checked_url(creds: dict[str, Any], raw: str, *, error_key: str) -> str:
    try:
        checked = normalize_caldav_url(raw)
    except (ValueError, OctopError) as exc:
        raise ValueError(_text(creds, error_key)) from exc
    if urlsplit(raw).path.endswith("/"):
        return checked + "/"
    return checked


def _port(scheme: str, port: int | None) -> int:
    return port or (443 if scheme == "https" else 80)


def _trusted_url(creds: dict[str, Any], url: str) -> bool:
    """Whether url may receive the password configured for the account URL."""
    home = urlsplit(_account(creds)[0])
    target = urlsplit(url)
    home_host = (home.hostname or "").rstrip(".")
    host = (target.hostname or "").rstrip(".")
    upgrade = home.scheme == "http" and target.scheme == "https"
    if target.scheme != home.scheme and not upgrade:
        return False
    port = _port(target.scheme, target.port)
    expected = 443 if upgrade and home.port is None else _port(home.scheme, home.port)
    if port != expected:
        return False
    if host == home_host or host.endswith(f".{home_host}"):
        return True
    return any(
        all(name == domain or name.endswith(f".{domain}") for name in (home_host, host))
        for domain in _SHARD_DOMAINS
    )


def _request(
    creds: dict[str, Any],
    method: str,
    url: str,
    *,
    depth: str | None = None,
    body: str | None = None,
    content_type: str | None = None,
    etag: str | None = None,
    create: bool = False,
) -> httpx.Response:
    _password = str(creds.get("password") or "")
    headers = {
        "Authorization": _authorization(creds),
        "Accept": "application/xml, text/calendar, */*",
    }
    if depth is not None:
        headers["Depth"] = depth
    if body is not None:
        headers["Content-Type"] = content_type or "application/xml; charset=utf-8"
    if etag:
        headers["If-Match"] = etag
    if create:
        headers["If-None-Match"] = "*"
    current = _checked_url(creds, url, error_key="invalid_response")
    try:
        with httpx.Client(timeout=30.0, follow_redirects=False) as client:
            for _ in range(_REDIRECTS + 1):
                if not _trusted_url(creds, current):
                    host = urlsplit(current).netloc
                    raise ValueError(_text(creds, "untrusted_url", host=host))
                response = client.request(method, current, headers=headers, content=body)
                if not response.is_redirect:
                    break
                location = response.headers.get("location")
                if not location:
                    raise ValueError(_text(creds, "invalid_response"))
                current = _checked_url(
                    creds, _absolute(current, location), error_key="invalid_response"
                )
            else:
                raise ValueError(_text(creds, "invalid_response"))
    except httpx.HTTPError as exc:
        raise ValueError(_text(creds, "network_error")) from exc
    if response.status_code in {401, 403}:
        raise ValueError(_text(creds, "auth_error"))
    if response.status_code >= 400:
        reason = response.text.replace(_password, "***")[:300] if _password else response.text[:300]
        raise _HttpStatusError(
            _text(creds, "http_error", status=response.status_code, reason=reason),
            response.status_code,
        )
    response.extensions["octop_final_url"] = current
    return response


def _xml(creds: dict[str, Any], response: httpx.Response) -> ElementTree.Element:
    try:
        return ElementTree.fromstring(response.content)
    except ElementTree.ParseError as exc:
        raise ValueError(_text(creds, "invalid_response")) from exc


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child(node: ElementTree.Element, name: str) -> ElementTree.Element | None:
    for child in node:
        if _local(child.tag) == name:
            return child
    return None


def _responses(root: ElementTree.Element) -> list[ElementTree.Element]:
    return [node for node in root.iter() if _local(node.tag) == "response"]


def _prop(response: ElementTree.Element) -> ElementTree.Element | None:
    for node in response.iter():
        if _local(node.tag) == "prop":
            return node
    return None


def _href_text(node: ElementTree.Element | None) -> str:
    if node is None:
        return ""
    href = _child(node, "href")
    if href is not None and href.text:
        return href.text.strip()
    return (node.text or "").strip()


def _propfind(
    creds: dict[str, Any], url: str, body: str, depth: str
) -> tuple[str, ElementTree.Element]:
    response = _request(creds, "PROPFIND", url, depth=depth, body=body)
    final = str(response.extensions.get("octop_final_url") or url)
    return final, _xml(creds, response)


def _first_href(root: ElementTree.Element, prop_name: str) -> str:
    for response in _responses(root):
        prop = _prop(response)
        if prop is None:
            continue
        found = _child(prop, prop_name)
        href = _href_text(found)
        if href:
            return href
    return ""


def _is_calendar(prop: ElementTree.Element) -> bool:
    resource = _child(prop, "resourcetype")
    if resource is None:
        return False
    return any(_local(child.tag) == "calendar" for child in resource)


def _resolve_href(creds: dict[str, Any], base: str, href: str) -> str:
    return _checked_url(creds, _absolute(base, href), error_key="invalid_response")


def _well_known_url(start: str) -> str:
    parsed = urlsplit(start)
    return f"{parsed.scheme}://{parsed.netloc}{_WELL_KNOWN}"


def _discover_account(creds: dict[str, Any], start: str) -> tuple[str, ElementTree.Element]:
    try:
        return _propfind(creds, start, _PROPFIND_ACCOUNT, "0")
    except _HttpStatusError as exc:
        path = urlsplit(start).path.rstrip("/")
        if exc.status not in {404, 405} or path == _WELL_KNOWN:
            raise
        return _propfind(creds, _well_known_url(start), _PROPFIND_ACCOUNT, "0")


def _list_calendars(creds: dict[str, Any]) -> list[dict[str, str]]:
    start, _user, _password = _account(creds)
    final, root = _discover_account(creds, start)
    principal = _first_href(root, "current-user-principal")
    home = _first_href(root, "calendar-home-set")
    if principal:
        principal_url = _resolve_href(creds, final, principal)
        _principal_final, principal_root = _propfind(creds, principal_url, _PROPFIND_ACCOUNT, "0")
        home = _first_href(principal_root, "calendar-home-set") or home
        home_base = _principal_final
    else:
        home_base = final
    home_url = _resolve_href(creds, home_base, home) if home else final
    home_final, home_root = _propfind(creds, home_url, _PROPFIND_HOME, "1")
    calendars: list[dict[str, str]] = []
    for response in _responses(home_root):
        href_node = _child(response, "href")
        prop = _prop(response)
        if href_node is None or not href_node.text or prop is None or not _is_calendar(prop):
            continue
        try:
            calendar_url = _resolve_href(creds, home_final, href_node.text)
        except ValueError:
            continue
        name_node = _child(prop, "displayname")
        desc_node = _child(prop, "calendar-description")
        calendars.append(
            {
                "name": (name_node.text or "").strip() if name_node is not None else "",
                "url": calendar_url,
                "description": (desc_node.text or "").strip() if desc_node is not None else "",
            }
        )
        if len(calendars) >= _MAX_CALENDARS:
            break
    return calendars


def _configured_timezone() -> str:
    """Return the server timezone from env or config.json, without creating the file."""
    env = (
        os.environ.get("OCTOP_DEFAULT_TIMEZONE") or os.environ.get("OCTOP_CRON_TIMEZONE") or ""
    ).strip()
    if env:
        return env
    from octop.config import load_config
    from octop.infra.utils.paths import PathLayout

    path = PathLayout.from_env().config
    if not path.is_file():
        return _DEFAULT_TIMEZONE
    try:
        return load_config(path).default_timezone.strip() or _DEFAULT_TIMEZONE
    except (OSError, ValueError, json.JSONDecodeError):
        return _DEFAULT_TIMEZONE


def _zone(creds: dict[str, Any]) -> ZoneInfo:
    name = str(creds.get("_timezone") or "").strip() or _configured_timezone()
    try:
        return ZoneInfo(name)
    except ZoneInfoNotFoundError:
        return ZoneInfo(_DEFAULT_TIMEZONE)


def _parse_time(creds: dict[str, Any], raw: Any, field: str) -> datetime:
    text = str(raw or "").strip()
    if not text:
        raise ValueError(_text(creds, "invalid_time", field=field))
    zone = _zone(creds)
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            parsed = datetime.combine(date.fromisoformat(text), datetime.min.time(), tzinfo=zone)
        else:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=zone)
        parsed = parsed.astimezone(UTC)
    except ValueError as exc:
        raise ValueError(_text(creds, "invalid_time", field=field)) from exc
    return parsed


def _stamp(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def _calendar_query(start: datetime, end: datetime, *, expand: bool) -> str:
    data = (
        f'<c:calendar-data><c:expand start="{_stamp(start)}" end="{_stamp(end)}"/></c:calendar-data>'
        if expand
        else "<c:calendar-data/>"
    )
    return f"""<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <d:getetag/>
    {data}
  </d:prop>
  <c:filter>
    <c:comp-filter name="VCALENDAR">
      <c:comp-filter name="VEVENT">
        <c:time-range start="{_stamp(start)}" end="{_stamp(end)}"/>
      </c:comp-filter>
    </c:comp-filter>
  </c:filter>
</c:calendar-query>
"""


def _unfold(ics: str) -> list[str]:
    lines: list[str] = []
    for raw in ics.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw.startswith((" ", "\t")) and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    return lines


def _unescape(value: str) -> str:
    return re.sub(r"\\([\\;,nN])", lambda m: "\n" if m[1] in "nN" else m[1], value)


def _escape(value: str) -> str:
    value = value.replace("\r\n", "\n").replace("\r", "\n")
    return value.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _events_from_ics(ics: str) -> list[dict[str, str]]:
    events: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    nested = 0  # depth of components inside the VEVENT, such as VALARM
    for line in _unfold(ics):
        upper = line.upper()
        if upper == "BEGIN:VEVENT":
            current = {}
            nested = 0
            continue
        if upper == "END:VEVENT":
            if current is not None:
                events.append(current)
            current = None
            continue
        if current is None:
            continue
        if upper.startswith("BEGIN:"):
            nested += 1
        elif upper.startswith("END:"):
            nested -= 1
        if nested or ":" not in line:
            continue
        left, value = line.split(":", 1)
        name = left.split(";", 1)[0].upper()
        if name in {"UID", "SUMMARY", "DTSTART", "DTEND", "DESCRIPTION", "LOCATION", "RRULE"}:
            current[name] = _unescape(value)
            if name in {"DTSTART", "DTEND"} and "VALUE=DATE" in left.upper():
                current[f"{name}_DATE"] = "1"
    return events


def _clip(value: str) -> str:
    return value[:_TEXT_CHARS]


def _event_payload(
    event: dict[str, str], *, url: str, etag: str, calendar_url: str
) -> dict[str, Any]:
    return {
        "uid": event.get("UID", ""),
        "summary": _clip(event.get("SUMMARY", "")),
        "start": event.get("DTSTART", ""),
        "end": event.get("DTEND", ""),
        "all_day": event.get("DTSTART_DATE") == "1",
        "location": _clip(event.get("LOCATION", "")),
        "description": _clip(event.get("DESCRIPTION", "")),
        "rrule": event.get("RRULE", ""),
        "url": url,
        "etag": etag,
        "calendar_url": calendar_url,
    }


def _calendar_data(response: ElementTree.Element) -> tuple[str, str]:
    prop = _prop(response)
    if prop is None:
        return "", ""
    etag_node = _child(prop, "getetag")
    data_node = _child(prop, "calendar-data")
    etag = (etag_node.text or "").strip() if etag_node is not None else ""
    data = "".join(data_node.itertext()) if data_node is not None else ""
    return etag, data


def _choose_calendars(
    creds: dict[str, Any], calendars: list[dict[str, str]], raw_url: Any
) -> list[dict[str, str]]:
    wanted = str(raw_url or "").strip()
    if not wanted:
        return calendars
    for calendar in calendars:
        if calendar["url"].rstrip("/") == wanted.rstrip("/"):
            return [calendar]
    raise ValueError(_text(creds, "unknown_calendar"))


def _expand_unsupported(creds: dict[str, Any], calendar_url: str, exc: ValueError) -> bool:
    message = str(exc)
    blocked = {
        _text(creds, "auth_error"),
        _text(creds, "network_error"),
        _text(creds, "invalid_response"),
        _text(creds, "username_required"),
        _text(creds, "password_required"),
        _text(creds, "untrusted_url", host=urlsplit(calendar_url).netloc),
    }
    return message not in blocked


def _report_events(
    creds: dict[str, Any], calendar_url: str, start: datetime, end: datetime
) -> httpx.Response:
    try:
        return _request(
            creds,
            "REPORT",
            calendar_url,
            depth="1",
            body=_calendar_query(start, end, expand=True),
        )
    except ValueError as exc:
        if not _expand_unsupported(creds, calendar_url, exc):
            raise
        return _request(
            creds,
            "REPORT",
            calendar_url,
            depth="1",
            body=_calendar_query(start, end, expand=False),
        )


def _list_events(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    if not str(args.get("start") or "").strip() or not str(args.get("end") or "").strip():
        raise ValueError(_text(creds, "range_required"))
    start = _parse_time(creds, args.get("start"), "start")
    end = _parse_time(creds, args.get("end"), "end")
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(args.get("end") or "").strip()):
        end = end + timedelta(days=1)
    limit_raw = args.get("limit", 50)
    try:
        limit = int(limit_raw)
    except (TypeError, ValueError) as exc:
        raise ValueError(_text(creds, "invalid_time", field="limit")) from exc
    limit = max(1, min(limit, _MAX_EVENTS))
    calendars = _choose_calendars(creds, _list_calendars(creds), args.get("calendar_url"))
    events: list[dict[str, Any]] = []
    for calendar in calendars:
        response = _report_events(creds, calendar["url"], start, end)
        root = _xml(creds, response)
        base = str(response.extensions.get("octop_final_url") or calendar["url"])
        for item in _responses(root):
            href_node = _child(item, "href")
            if href_node is None or not href_node.text:
                continue
            try:
                event_url = _resolve_href(creds, base, href_node.text)
            except ValueError:
                continue
            etag, ics = _calendar_data(item)
            for event in _events_from_ics(ics):
                events.append(
                    _event_payload(event, url=event_url, etag=etag, calendar_url=calendar["url"])
                )
    events.sort(key=lambda item: str(item.get("start") or ""))
    clipped = events[:limit]
    return {"events": clipped, "truncated": len(events) > len(clipped)}


def _event_calendar(creds: dict[str, Any], event_url: str) -> str:
    calendars = _list_calendars(creds)
    for calendar in calendars:
        parent = calendar["url"].rstrip("/") + "/"
        if event_url.startswith(parent) or event_url.rstrip("/") == calendar["url"].rstrip("/"):
            return calendar["url"]
    raise ValueError(_text(creds, "unknown_event"))


def _require_event_url(creds: dict[str, Any], args: dict[str, Any]) -> tuple[str, str]:
    """Return the event URL and the URL of the account calendar that holds it."""
    raw = str(args.get("event_url") or "").strip()
    if not raw:
        raise ValueError(_text(creds, "event_required"))
    try:
        event_url = _checked_url(
            creds, _absolute(str(creds.get("url") or ""), raw), error_key="unknown_event"
        )
    except ValueError as exc:
        raise ValueError(_text(creds, "unknown_event")) from exc
    return event_url, _event_calendar(creds, event_url)


def _get_event(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    event_url, calendar_url = _require_event_url(creds, args)
    response = _request(creds, "GET", event_url)
    events = _events_from_ics(response.text)
    if not events:
        raise ValueError(_text(creds, "invalid_response"))
    return _event_payload(
        events[0],
        url=event_url,
        etag=response.headers.get("etag", ""),
        calendar_url=calendar_url,
    )


def _ics_time(creds: dict[str, Any], raw: Any, field: str) -> tuple[str, bool]:
    text = str(raw or "").strip()
    parsed = _parse_time(creds, text, field)
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        # Keep the written date: the UTC instant can fall on the previous day.
        return date.fromisoformat(text).strftime("%Y%m%d"), True
    return _stamp(parsed), False


def _build_ics(
    *,
    uid: str,
    summary: str,
    start: str,
    end: str,
    all_day: bool,
    description: str,
    location: str,
) -> str:
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    start_line = f"DTSTART;VALUE=DATE:{start}" if all_day else f"DTSTART:{start}"
    end_line = f"DTEND;VALUE=DATE:{end}" if all_day else f"DTEND:{end}"
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Octop//CalDAV//EN",
        "BEGIN:VEVENT",
        f"UID:{uid}",
        f"DTSTAMP:{stamp}",
        start_line,
        end_line,
        f"SUMMARY:{_escape(summary)}",
    ]
    if description:
        lines.append(f"DESCRIPTION:{_escape(description)}")
    if location:
        lines.append(f"LOCATION:{_escape(location)}")
    lines.extend(["END:VEVENT", "END:VCALENDAR", ""])
    return "\r\n".join(lines)


def _create_event(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    summary = str(args.get("summary") or "").strip()
    if not summary:
        raise ValueError(_text(creds, "summary_required"))
    calendars = _list_calendars(creds)
    chosen = _choose_calendars(creds, calendars, args.get("calendar_url"))
    if len(chosen) != 1:
        raise ValueError(_text(creds, "calendar_required"))
    start, start_day = _ics_time(creds, args.get("start"), "start")
    end, end_day = _ics_time(creds, args.get("end"), "end")
    if start_day != end_day:
        raise ValueError(_text(creds, "invalid_time", field="end"))
    if start_day:
        end_date = date.fromisoformat(str(args.get("end")).strip()) + timedelta(days=1)
        end = end_date.strftime("%Y%m%d")
    uid = uuid.uuid4().hex
    calendar_url = chosen[0]["url"].rstrip("/") + "/"
    event_url = _checked_url(
        creds, urljoin(calendar_url, f"{uid}.ics"), error_key="unknown_calendar"
    )
    body = _build_ics(
        uid=uid,
        summary=summary,
        start=start,
        end=end,
        all_day=start_day,
        description=str(args.get("description") or ""),
        location=str(args.get("location") or ""),
    )
    response = _request(
        creds,
        "PUT",
        event_url,
        body=body,
        content_type="text/calendar; charset=utf-8",
        create=True,
    )
    return {
        "uid": uid,
        "url": event_url,
        "etag": response.headers.get("etag", ""),
        "calendar_url": chosen[0]["url"],
    }


def _replace_prop(ics: str, name: str, line: str) -> str:
    """Set one property on the master VEVENT, leaving alarms and overrides alone."""
    lines = _unfold(ics)
    blocks: list[tuple[int, int]] = []
    begin = 0
    for index, current in enumerate(lines):
        upper = current.upper()
        if upper == "BEGIN:VEVENT":
            begin = index
        elif upper == "END:VEVENT":
            blocks.append((begin, index))
    if blocks:
        begin, end = next(
            (
                block
                for block in blocks
                if not any(
                    item.upper().startswith(("RECURRENCE-ID:", "RECURRENCE-ID;"))
                    for item in lines[block[0] : block[1]]
                )
            ),
            blocks[0],
        )
        body: list[str] = []
        nested = 0
        replaced = False
        insert_at: int | None = None
        for current in lines[begin + 1 : end]:
            upper = current.upper()
            if upper.startswith("BEGIN:"):
                if insert_at is None:
                    insert_at = len(body)
                nested += 1
            elif upper.startswith("END:"):
                nested -= 1
            elif not nested and upper.startswith((f"{name}:", f"{name};")):
                if not replaced:
                    body.append(line)
                    replaced = True
                continue
            body.append(current)
        if not replaced:
            body.insert(len(body) if insert_at is None else insert_at, line)
        lines[begin + 1 : end] = body
    return "\r\n".join(lines) + ("\r\n" if not ics.endswith("\n") else "")


def _update_event(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    event_url, calendar_url = _require_event_url(creds, args)
    current = _request(creds, "GET", event_url)
    ics = current.text
    etag = str(args.get("etag") or current.headers.get("etag") or "")
    if "summary" in args:
        summary = str(args.get("summary") or "").strip()
        if not summary:
            raise ValueError(_text(creds, "summary_required"))
        ics = _replace_prop(ics, "SUMMARY", f"SUMMARY:{_escape(summary)}")
    if "description" in args:
        ics = _replace_prop(
            ics, "DESCRIPTION", f"DESCRIPTION:{_escape(str(args.get('description') or ''))}"
        )
    if "location" in args:
        ics = _replace_prop(ics, "LOCATION", f"LOCATION:{_escape(str(args.get('location') or ''))}")
    if "start" in args:
        start, all_day = _ics_time(creds, args.get("start"), "start")
        line = f"DTSTART;VALUE=DATE:{start}" if all_day else f"DTSTART:{start}"
        ics = _replace_prop(ics, "DTSTART", line)
    if "end" in args:
        end, all_day = _ics_time(creds, args.get("end"), "end")
        if all_day:
            end_date = date.fromisoformat(str(args.get("end")).strip()) + timedelta(days=1)
            end = end_date.strftime("%Y%m%d")
        line = f"DTEND;VALUE=DATE:{end}" if all_day else f"DTEND:{end}"
        ics = _replace_prop(ics, "DTEND", line)
    response = _request(
        creds,
        "PUT",
        event_url,
        body=ics,
        content_type="text/calendar; charset=utf-8",
        etag=etag or None,
    )
    return {
        "url": event_url,
        "etag": response.headers.get("etag", etag),
        "calendar_url": calendar_url,
    }


def _delete_event(creds: dict[str, Any], args: dict[str, Any]) -> dict[str, Any]:
    event_url, _calendar_url = _require_event_url(creds, args)
    etag = str(args.get("etag") or "")
    if not etag:
        current = _request(creds, "GET", event_url)
        etag = current.headers.get("etag", "")
    _request(creds, "DELETE", event_url, etag=etag or None)
    return {"deleted": True, "url": event_url}
