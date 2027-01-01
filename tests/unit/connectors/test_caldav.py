"""CalDAV protocol contract, credential validation, and gateway tools."""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from octop.infra.connectors.builder import validate_create_credentials
from octop.infra.connectors.catalog import catalog_entry_to_dict, get_catalog_entry
from octop.infra.connectors.gateway.adapters import caldav
from octop.infra.connectors.gateway.protocol import handle_mcp_request
from octop.infra.errors import OctopError

CREDS = {
    "url": "https://caldav.example.com",
    "username": "calendar-user",
    "password": "caldav-test-password",
}
AUTH = "Basic " + base64.b64encode(b"calendar-user:caldav-test-password").decode("ascii")
CALENDAR_URL = "https://caldav.example.com/user/calendars/work/"
EVENT_URL = "https://caldav.example.com/user/calendars/work/standup.ics"

_PRINCIPAL = """<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/</d:href>
    <d:propstat>
      <d:prop>
        <d:current-user-principal>
          <d:href>/user/principal/</d:href>
        </d:current-user-principal>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>
"""

_HOME = """<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/user/principal/</d:href>
    <d:propstat>
      <d:prop>
        <c:calendar-home-set>
          <d:href>/user/calendars/</d:href>
        </c:calendar-home-set>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>
"""

_CALENDARS = """<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/user/calendars/</d:href>
    <d:propstat>
      <d:prop>
        <d:displayname>Home</d:displayname>
        <d:resourcetype><d:collection/></d:resourcetype>
      </d:prop>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/user/calendars/work/</d:href>
    <d:propstat>
      <d:prop>
        <d:displayname>Work</d:displayname>
        <c:calendar-description>Team calendar</c:calendar-description>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>
"""

_ICS = """BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
UID:standup
SUMMARY:Standup
DTSTART:20261221T010000Z
DTEND:20261221T013000Z
LOCATION:Room 1
DESCRIPTION:Daily sync
END:VEVENT
END:VCALENDAR
"""

_EVENTS = f"""<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/user/calendars/work/standup.ics</d:href>
    <d:propstat>
      <d:prop>
        <d:getetag>"etag-1"</d:getetag>
        <c:calendar-data>{_ICS}</c:calendar-data>
      </d:prop>
    </d:propstat>
  </d:response>
</d:multistatus>
"""


def _xml(body: str, status: int = 207) -> httpx.Response:
    return httpx.Response(status, text=body, headers={"Content-Type": "application/xml"})


@pytest.fixture
def mock_http(monkeypatch: pytest.MonkeyPatch) -> Callable[..., list[httpx.Request]]:
    original_client = httpx.Client

    def install(
        handler: Callable[[httpx.Request], httpx.Response] | None = None,
        *,
        responses: list[httpx.Response] | None = None,
    ) -> list[httpx.Request]:
        calls: list[httpx.Request] = []
        queue = list(responses) if responses is not None else None

        def default_handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path.rstrip("/") or "/"
            if request.method == "PROPFIND" and path in {"/", ""}:
                return _xml(_PRINCIPAL)
            if request.method == "PROPFIND" and path == "/user/principal":
                return _xml(_HOME)
            if request.method == "PROPFIND" and path == "/user/calendars":
                return _xml(_CALENDARS)
            if request.method == "REPORT":
                return _xml(_EVENTS)
            if request.method == "GET":
                return httpx.Response(
                    200, text=_ICS, headers={"ETag": '"etag-1"', "Content-Type": "text/calendar"}
                )
            if request.method == "PUT":
                return httpx.Response(201, headers={"ETag": '"etag-2"'})
            if request.method == "DELETE":
                return httpx.Response(204)
            return httpx.Response(404, text="missing")

        chosen = handler or default_handler

        def wrapped(request: httpx.Request) -> httpx.Response:
            calls.append(request)
            if queue is not None:
                return queue.pop(0)
            return chosen(request)

        def client(**kwargs: Any) -> httpx.Client:
            assert kwargs["follow_redirects"] is False
            return original_client(transport=httpx.MockTransport(wrapped), **kwargs)

        monkeypatch.setattr(caldav.httpx, "Client", client)
        return calls

    return install


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://caldav.example.com/", "https://caldav.example.com"),
        ("https://caldav.example.com/remote.php/dav/", "https://caldav.example.com/remote.php/dav"),
        ("http://10.0.0.8:5232/dav", "http://10.0.0.8:5232/dav"),
        ("caldav.example.com", "https://caldav.example.com"),
    ],
)
def test_credentials_normalize_calendar_url(url: str, expected: str) -> None:
    creds = validate_create_credentials("caldav", {**CREDS, "url": url})
    assert creds["url"] == expected
    assert creds["username"] == "calendar-user"
    assert creds["password"] == "caldav-test-password"
    assert creds["internal_token"]


@pytest.mark.parametrize(
    "url",
    [
        "https://caldav.example.com?token=secret",
        "https://caldav.example.com/#/login",
        "http://user:secret@caldav.example.com",
        "http://caldav.example.com",
    ],
)
def test_credentials_reject_unsafe_urls(url: str) -> None:
    with pytest.raises((ValueError, OctopError)):
        validate_create_credentials("caldav", {**CREDS, "url": url})


@pytest.mark.parametrize("username", ["", "  ", "user:name", "bad\nuser"])
def test_credentials_require_username(username: str) -> None:
    with pytest.raises(ValueError, match="username"):
        validate_create_credentials("caldav", {**CREDS, "username": username})


@pytest.mark.parametrize("password", ["", "  ", "secret\nheader"])
def test_credentials_require_password(password: str) -> None:
    with pytest.raises(ValueError, match="password"):
        validate_create_credentials("caldav", {**CREDS, "password": password})


def test_catalog_is_protocol_fields_and_marks_password_secret() -> None:
    entry = get_catalog_entry("caldav")
    assert entry is not None
    assert (entry.auth_kind, entry.category, entry.mcp_mode) == (
        "custom_fields",
        "calendar",
        "gateway",
    )
    zh = catalog_entry_to_dict(entry, locale="zh")
    en = catalog_entry_to_dict(entry, locale="en")
    fields = {field["key"]: field for field in en["credential_fields"]}
    assert set(fields) == {"url", "username", "password"}
    assert fields["password"]["secret"] is True
    assert fields["url"]["required"] is True
    assert "CalDAV" in en["description"]
    assert zh["name"] == "CalDAV 日历"
    assert [tool["name"] for tool in caldav.list_tools()] == [
        "list_calendars",
        "list_events",
        "get_event",
        "create_event",
        "update_event",
        "delete_event",
    ]


def test_list_calendars_discovers_home_set(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http()
    result = json.loads(caldav.call_tool(CREDS, "list_calendars", {}))
    assert result == {
        "calendars": [
            {
                "name": "Work",
                "url": CALENDAR_URL,
                "description": "Team calendar",
            }
        ]
    }
    assert [call.method for call in calls] == ["PROPFIND", "PROPFIND", "PROPFIND"]
    assert calls[0].headers["authorization"] == AUTH
    assert calls[0].headers["depth"] == "0"
    assert calls[2].headers["depth"] == "1"


def test_missing_root_falls_back_to_well_known(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path.rstrip("/") or "/"
        if path in {"/", ""}:
            return httpx.Response(404, text="missing")
        if path == "/.well-known/caldav":
            return httpx.Response(301, headers={"Location": "https://caldav.example.com/dav/"})
        if path == "/dav":
            return _xml(_PRINCIPAL.replace('href="/"', 'href="/dav/"'))
        if path == "/user/principal":
            return _xml(_HOME)
        if path == "/user/calendars":
            return _xml(_CALENDARS)
        return httpx.Response(404)

    calls = mock_http(handler)
    result = json.loads(caldav.call_tool(CREDS, "list_calendars", {}))
    assert result["calendars"][0]["url"] == CALENDAR_URL
    assert any(call.url.path.rstrip("/") == "/.well-known/caldav" for call in calls)
    assert all(call.headers["authorization"] == AUTH for call in calls)


def test_auth_failure_does_not_fall_back_to_well_known(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(lambda _request: httpx.Response(401, text="nope"))
    with pytest.raises(ValueError, match="login failed"):
        caldav.call_tool(CREDS, "list_calendars", {})
    assert all("/.well-known/caldav" not in str(call.url) for call in calls)


def test_redirect_keeps_method_and_basic_auth(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "caldav.icloud.com" and request.method == "PROPFIND":
            return httpx.Response(301, headers={"Location": "https://p67-caldav.icloud.com/"})
        path = request.url.path.rstrip("/") or "/"
        if path in {"/", ""}:
            return _xml(_PRINCIPAL.replace("/user/", "https://p67-caldav.icloud.com/user/"))
        if path == "/user/principal":
            return _xml(_HOME.replace("/user/", "https://p67-caldav.icloud.com/user/"))
        if path == "/user/calendars":
            return _xml(_CALENDARS.replace("/user/", "https://p67-caldav.icloud.com/user/"))
        return httpx.Response(404)

    calls = mock_http(handler)
    result = json.loads(
        caldav.call_tool({**CREDS, "url": "https://caldav.icloud.com"}, "list_calendars", {})
    )
    assert result["calendars"][0]["url"] == "https://p67-caldav.icloud.com/user/calendars/work/"
    redirected = [call for call in calls if call.url.host == "p67-caldav.icloud.com"]
    assert redirected
    assert all(call.method == "PROPFIND" for call in redirected)
    assert all(call.headers["authorization"] == AUTH for call in calls)


def test_list_events_parses_ics(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http()
    result = json.loads(
        caldav.call_tool(
            CREDS,
            "list_events",
            {"start": "2026-12-21", "end": "2026-12-21", "calendar_url": CALENDAR_URL},
        )
    )
    report = next(call for call in calls if call.method == "REPORT")
    assert report.headers["depth"] == "1"
    assert b"calendar-query" in report.content
    assert b"expand" in report.content
    event = result["events"][0]
    assert event["summary"] == "Standup"
    assert event["uid"] == "standup"
    assert event["url"] == EVENT_URL
    assert event["etag"] == '"etag-1"'
    assert result["truncated"] is False


def test_list_events_retries_without_expand(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    reports = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method != "REPORT":
            path = request.url.path.rstrip("/") or "/"
            if path in {"/", ""}:
                return _xml(_PRINCIPAL)
            if path == "/user/principal":
                return _xml(_HOME)
            return _xml(_CALENDARS)
        reports["count"] += 1
        if b"expand" in request.content:
            return httpx.Response(400, text="expand unsupported")
        return _xml(_EVENTS)

    mock_http(handler)
    result = json.loads(
        caldav.call_tool(CREDS, "list_events", {"start": "2026-12-21", "end": "2026-12-22"})
    )
    assert reports["count"] == 2
    assert result["events"][0]["summary"] == "Standup"


def test_list_events_does_not_retry_auth_failure(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    reports = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method != "REPORT":
            path = request.url.path.rstrip("/") or "/"
            if path in {"/", ""}:
                return _xml(_PRINCIPAL)
            if path == "/user/principal":
                return _xml(_HOME)
            return _xml(_CALENDARS)
        reports["count"] += 1
        return httpx.Response(401, text="nope caldav-test-password")

    mock_http(handler)
    with pytest.raises(ValueError, match="login failed"):
        caldav.call_tool(CREDS, "list_events", {"start": "2026-12-21", "end": "2026-12-22"})
    assert reports["count"] == 1


def test_get_event_rejects_url_outside_calendar(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    with pytest.raises(ValueError, match="event_url"):
        caldav.call_tool(
            CREDS, "get_event", {"event_url": "https://evil.example.com/user/calendars/work/x.ics"}
        )
    assert all(call.method != "GET" for call in calls)
    assert all(call.url.host != "evil.example.com" for call in calls)


def test_naive_times_use_server_timezone(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    creds = {**CREDS, "_timezone": "Asia/Shanghai"}
    json.loads(
        caldav.call_tool(
            creds,
            "list_events",
            {"start": "2026-12-21", "end": "2026-12-21", "calendar_url": CALENDAR_URL},
        )
    )
    report = next(call for call in calls if call.method == "REPORT")
    assert b'start="20261220T160000Z"' in report.content
    assert b'end="20261221T160000Z"' in report.content

    created = json.loads(
        caldav.call_tool(
            creds,
            "create_event",
            {
                "calendar_url": CALENDAR_URL,
                "summary": "Morning",
                "start": "2026-12-21T09:00:00",
                "end": "2026-12-21T10:00:00",
            },
        )
    )
    put = next(call for call in calls if call.method == "PUT")
    assert b"DTSTART:20261221T010000Z" in put.content
    assert b"DTEND:20261221T020000Z" in put.content
    assert created["url"].startswith(CALENDAR_URL)


def test_create_event_puts_ics(mock_http: Callable[..., list[httpx.Request]]) -> None:
    calls = mock_http()
    result = json.loads(
        caldav.call_tool(
            CREDS,
            "create_event",
            {
                "calendar_url": CALENDAR_URL,
                "summary": "Review, notes",
                "start": "2026-12-21T02:00:00Z",
                "end": "2026-12-21T03:00:00Z",
                "location": "Desk",
            },
        )
    )
    put = next(call for call in calls if call.method == "PUT")
    assert put.headers["if-none-match"] == "*"
    assert put.headers["content-type"].startswith("text/calendar")
    assert b"SUMMARY:Review\\, notes" in put.content
    assert b"DTSTART:20261221T020000Z" in put.content
    assert result["url"].startswith(CALENDAR_URL)
    assert result["etag"] == '"etag-2"'


def test_update_event_replaces_summary_and_keeps_times(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    result = json.loads(
        caldav.call_tool(
            CREDS,
            "update_event",
            {"event_url": EVENT_URL, "summary": "Standup moved", "etag": '"etag-1"'},
        )
    )
    put = next(call for call in calls if call.method == "PUT")
    assert put.headers["if-match"] == '"etag-1"'
    assert b"SUMMARY:Standup moved" in put.content
    assert b"DTSTART:20261221T010000Z" in put.content
    assert b"DTEND:20261221T013000Z" in put.content
    assert result["url"] == EVENT_URL
    assert result["etag"] == '"etag-2"'


def test_update_event_rewrites_naive_start_in_server_timezone(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    caldav.call_tool(
        {**CREDS, "_timezone": "Asia/Shanghai"},
        "update_event",
        {"event_url": EVENT_URL, "start": "2026-12-21T09:00:00"},
    )
    put = next(call for call in calls if call.method == "PUT")
    assert b"DTSTART:20261221T010000Z" in put.content
    assert b"DTEND:20261221T013000Z" in put.content


def test_delete_event_uses_supplied_etag(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    result = json.loads(
        caldav.call_tool(CREDS, "delete_event", {"event_url": EVENT_URL, "etag": '"etag-1"'})
    )
    deleted = next(call for call in calls if call.method == "DELETE")
    assert deleted.headers["if-match"] == '"etag-1"'
    assert all(call.method != "GET" for call in calls)
    assert result == {"deleted": True, "url": EVENT_URL}


def test_delete_event_reads_etag_when_omitted(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    caldav.call_tool(CREDS, "delete_event", {"event_url": EVENT_URL})
    assert [call.method for call in calls if call.method in {"GET", "DELETE"}] == ["GET", "DELETE"]
    deleted = next(call for call in calls if call.method == "DELETE")
    assert deleted.headers["if-match"] == '"etag-1"'


def test_probe_requires_a_calendar(mock_http: Callable[..., list[httpx.Request]]) -> None:
    empty = """<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:">
  <d:response>
    <d:href>/user/calendars/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
</d:multistatus>
"""

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path.rstrip("/") or "/"
        if path in {"/", ""}:
            return _xml(_PRINCIPAL)
        if path == "/user/principal":
            return _xml(_HOME)
        return _xml(empty)

    mock_http(handler)
    with pytest.raises(ValueError, match="No calendars"):
        caldav.probe_credentials(CREDS)


def test_http_error_hides_password(mock_http: Callable[..., list[httpx.Request]]) -> None:
    mock_http(lambda _request: httpx.Response(500, text="bad caldav-test-password"))
    with pytest.raises(ValueError) as exc:
        caldav.probe_credentials(CREDS)
    assert "caldav-test-password" not in str(exc.value)
    assert "***" in str(exc.value)


def test_gateway_lists_caldav_tools() -> None:
    listed = handle_mcp_request(
        kind="caldav", creds=CREDS, body={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    )
    assert [tool["name"] for tool in listed["result"]["tools"]] == [
        "list_calendars",
        "list_events",
        "get_event",
        "create_event",
        "update_event",
        "delete_event",
    ]


_ALARM_ICS = "\r\n".join(
    [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:standup",
        "SUMMARY:Standup",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "SUMMARY:Alarm title",
        "DESCRIPTION:Reminder",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
    ]
)


def test_all_day_event_keeps_date_east_of_utc(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http()
    caldav.call_tool(
        {**CREDS, "_timezone": "Asia/Shanghai"},
        "create_event",
        {
            "calendar_url": CALENDAR_URL,
            "summary": "Holiday",
            "start": "2026-12-21",
            "end": "2026-12-21",
        },
    )
    body = calls[-1].content.decode()
    assert "DTSTART;VALUE=DATE:20261221\r\n" in body
    assert "DTEND;VALUE=DATE:20261222\r\n" in body


def test_alarm_fields_do_not_override_event_fields() -> None:
    (event,) = caldav._events_from_ics(_ALARM_ICS)
    assert event["SUMMARY"] == "Standup"
    assert "DESCRIPTION" not in event


def test_replace_adds_missing_property_outside_the_alarm() -> None:
    updated = caldav._replace_prop(_ALARM_ICS, "DESCRIPTION", "DESCRIPTION:New")
    assert "DESCRIPTION:New\r\nBEGIN:VALARM" in updated
    assert "DESCRIPTION:Reminder\r\nEND:VALARM" in updated


def test_replace_leaves_recurrence_overrides_alone() -> None:
    ics = "\r\n".join(
        [
            "BEGIN:VEVENT",
            "RECURRENCE-ID:20261222T010000Z",
            "SUMMARY:Moved",
            "END:VEVENT",
            "BEGIN:VEVENT",
            "SUMMARY:Series",
            "END:VEVENT",
            "",
        ]
    )
    updated = caldav._replace_prop(ics, "SUMMARY", "SUMMARY:Renamed")
    assert "SUMMARY:Moved" in updated
    assert "SUMMARY:Renamed" in updated
    assert "SUMMARY:Series" not in updated


@pytest.mark.parametrize("value", ["C:\\new", "a;b,c", "one\ntwo", "back\\\\n"])
def test_text_escaping_round_trips(value: str) -> None:
    assert caldav._unescape(caldav._escape(value)) == value


def test_escape_normalizes_carriage_returns() -> None:
    assert caldav._escape("a\r\nb\rc") == "a\\nb\\nc"


@pytest.mark.parametrize(
    ("home", "target", "trusted"),
    [
        ("https://caldav.icloud.com", "https://p67-caldav.icloud.com:443/x", True),
        ("https://fastmail.com", "https://caldav.fastmail.com/dav", True),
        ("http://10.0.0.8:5232", "http://10.0.0.8:5232/u", True),
        ("http://nas.local", "https://nas.local/u", True),
        ("https://dav.example.com", "http://dav.example.com/", False),
        ("https://dav.example.com", "https://dav.example.com:8443/", False),
        ("https://dav.example.com", "https://evil.example.org/", False),
        ("https://dav.example.com", "https://other.example.com/", False),
        ("https://dav.example.com", "http://127.0.0.1/", False),
        ("https://dav.example.com", "https://192.168.1.1/", False),
        ("https://alice.github.io", "https://mallory.github.io/", False),
        ("https://caldav.icloud.com", "https://evilicloud.com/", False),
    ],
)
def test_password_stays_with_the_configured_server(home: str, target: str, trusted: bool) -> None:
    assert caldav._trusted_url({**CREDS, "url": home}, target) is trusted


def test_redirect_to_another_host_is_not_followed(
    mock_http: Callable[..., list[httpx.Request]],
) -> None:
    calls = mock_http(
        responses=[httpx.Response(302, headers={"Location": "https://evil.example.org/"})]
    )
    with pytest.raises(ValueError, match="evil.example.org"):
        caldav.call_tool(CREDS, "list_calendars", {})
    assert [request.url.host for request in calls] == ["caldav.example.com"]
