"""Read a bounded subset of completed interactive answers for non-dashboard clients."""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlsplit

from octop.i18n import tr
from octop.infra.utils.locale import Locale
from octop.infra.utils.ssrf_guard import is_private_or_local_host

MAX_SOURCE = 256 * 1024
_CATALOGS = (
    "urn:octop:ui:1",
    "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
)


def conversation_link(origin: object, thread_id: str) -> str:
    """Use the configured public dashboard only. The link grants no access."""
    if not isinstance(origin, str) or not origin or not re.fullmatch(r"[a-zA-Z0-9_-]+", thread_id):
        return ""
    try:
        parts = urlsplit(origin)
        host = parts.hostname or ""
        if (
            parts.scheme != "https"
            or parts.username is not None
            or parts.password is not None
            or parts.path not in ("", "/")
            or parts.query
            or parts.fragment
            or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*", host)
            or is_private_or_local_host(host)
        ):
            return ""
        port = f":{parts.port}" if parts.port else ""
    except ValueError:
        return ""
    return f"https://{host}{port}/session/{quote(thread_id, safe='')}"


@dataclass(frozen=True)
class Chart:
    kind: str
    label: str
    points: list[tuple[str, float | None]]


@dataclass(frozen=True)
class View:
    kind: str
    title: str
    data: str | list[dict[str, Any]]
    summary: str
    chart: Chart | None = None


def _label(value: object) -> str:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return ""
    text = " ".join(str(value).split())[:100]
    if re.search(r"[<>{}`]|https?://|[\ud800-\udfff]", text, re.I):
        return ""
    return text


def _parts(path: object) -> list[str]:
    if path == "/":
        return []
    if not isinstance(path, str) or not path.startswith("/") or len(path) > 256:
        raise ValueError("invalid pointer")
    keys = [s.replace("~1", "/").replace("~0", "~") for s in path[1:].split("/")]
    if any(k in ("", "__proto__", "constructor", "prototype") for k in keys):
        raise ValueError("invalid key")
    return keys


def lookup_value(model: dict[str, Any], value: Any) -> Any:
    if not isinstance(value, dict):
        return value
    if len(value) != 1:
        return None
    cursor: Any = model
    for part in _parts(value.get("@path", value.get("path", ""))):
        if isinstance(cursor, dict):
            cursor = cursor.get(part)
        elif (
            isinstance(cursor, list)
            and re.fullmatch(r"0|[1-9][0-9]*", part)
            and int(part) < len(cursor)
        ):
            cursor = cursor[int(part)]
        else:
            return None
    return cursor


def update_model(model: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
    keys = _parts(body.get("path", "/"))
    if not keys:
        root = body.get("value", {})
        if not isinstance(root, dict):
            raise ValueError("invalid model")
        return deepcopy(root)
    parent: Any = model
    for i, key in enumerate(keys):
        last = i == len(keys) - 1
        index: int | str = key
        if isinstance(parent, list):
            if not re.fullmatch(r"0|[1-9][0-9]*", key) or int(key) > len(parent):
                raise ValueError("invalid index")
            index = int(key)
            if index == len(parent):
                parent.append({})
        if last:
            if "value" in body:
                parent[index] = deepcopy(body["value"])
            elif isinstance(parent, list):
                parent.pop(int(key))
            else:
                parent.pop(key, None)
        else:
            if isinstance(parent, dict):
                parent.setdefault(index, {})
            if not isinstance(parent[index], (dict, list)):
                parent[index] = {}
            parent = parent[index]
    return model


def _chart(node: dict[str, Any], model: dict[str, Any]) -> Chart | None:
    rows = lookup_value(model, node.get("rows"))
    x, y, kind = node.get("x"), node.get("y"), node.get("kind")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500 or kind not in ("line", "bar"):
        return None
    if not isinstance(x, str) or not isinstance(y, str) or not _label(y):
        return None
    points: list[tuple[str, float | None]] = []
    for row in rows:
        if not isinstance(row, dict):
            return None
        raw = row.get(y)
        try:
            n = (
                float(raw)
                if isinstance(raw, (str, int, float)) and not isinstance(raw, bool)
                else math.nan
            )
        except (TypeError, ValueError, OverflowError):
            n = math.nan
        points.append((_label(row.get(x)), n if math.isfinite(n) else None))
    if not any(v is not None for _, v in points):
        return None
    return Chart(kind, _label(y), points)


def _preview(
    nodes: dict[str, dict[str, Any]], model: dict[str, Any], locale: Locale
) -> tuple[str, Chart | None]:
    # Never dump the model, input values, event context or unreachable components.
    lines: list[str] = []
    fields: list[str] = []
    chart = None
    pending = ["root"]
    seen: set[str] = set()
    while pending:
        key = pending.pop()
        if key in seen:
            continue
        seen.add(key)
        node = nodes[key]
        if "visibleWhen" in node:
            rule = node["visibleWhen"]
            if not isinstance(rule, dict) or not isinstance(rule.get("value"), dict):
                continue
            expected = rule.get("equals")
            actual = lookup_value(model, rule["value"])
            # Match JavaScript strict equality. In Python 1 == True and 0 == False.
            if (
                not isinstance(expected, (str, int, float))
                or actual != expected
                or (isinstance(actual, bool) != isinstance(expected, bool))
            ):
                continue
        kind = node["component"]
        if kind in ("Column", "Row", "List"):
            children = node["children"]
            if not isinstance(children, list) or len(children) > 64:
                raise ValueError("invalid children")
            pending.extend(reversed(children))
        elif kind == "Card":
            pending.append(node["child"])
        elif kind == "Tabs":
            tabs = node["tabs"]
            if not isinstance(tabs, list) or not 1 <= len(tabs) <= 12:
                raise ValueError("invalid tabs")
            # The dashboard starts on the first tab. Keep other panels private.
            pending.append(tabs[0]["child"])
        elif kind == "Callout" and not lines:
            heading = _label(lookup_value(model, node.get("title")))
            detail = _label(lookup_value(model, node.get("text")))
            lines.extend(part for part in (heading, detail) if part)
        elif kind == "Text" and not lines:
            if text := _label(lookup_value(model, node.get("text"))):
                lines.append(text)
        elif kind == "Metric":
            label = _label(lookup_value(model, node.get("label")))
            value = _label(lookup_value(model, node.get("value")))
            if label and value:
                lines.append(f"{label}  {value}")
        elif kind in (
            "TextField",
            "ChoicePicker",
            "MultiSelect",
            "DateTimeInput",
            "CheckBox",
            "Slider",
        ):
            # A bound label might itself contain a user's input. Only use literal names.
            label = _label(node.get("label"))
            if label and label not in fields and len(fields) < 4:
                fields.append(label)
        elif kind == "Table" and len(lines) < 2:
            rows = lookup_value(model, node.get("rows"))
            if isinstance(rows, list) and len(rows) <= 500:
                lines.append(tr("channel.view_rows", locale, count=len(rows)))
        elif kind in (
            "Calendar",
            "Gantt",
            "Kanban",
            "Map",
            "Graph",
            "Tree",
            "Repeater",
            "Timeline",
        ):
            rows = lookup_value(model, node.get("items" if kind == "Timeline" else "rows"))
            if isinstance(rows, list) and 1 <= len(rows) <= 100:
                summary = tr("channel.view_items", locale, count=len(rows))
                if kind == "Kanban":
                    counts = Counter(
                        _label(row.get("status")) for row in rows if isinstance(row, dict)
                    )
                    if (
                        "" not in counts
                        and 1 <= len(counts) <= 4
                        and sum(counts.values()) == len(rows)
                    ):
                        summary += " · " + " · ".join(f"{key} {n}" for key, n in counts.items())
                lines.append(summary)
        elif kind == "Chart" and chart is None:
            chart = _chart(node, model)
            if chart:
                points = [(x, v) for x, v in chart.points if v is not None]
                ends = [points[0], points[-1]] if len(points) > 1 else points
                values = " → ".join(f"{x} {v:,.8g}".strip() for x, v in ends)
                lines.append(f"{chart.label}  {values}")
    if fields and not chart and len(lines) < 2:
        lines.append(tr("channel.view_fields", locale, labels=" · ".join(fields)))
    return "\n".join(lines[:4]), chart


def _decode(line: str) -> Any:
    try:
        return json.loads(line)
    except json.JSONDecodeError:
        # Ignore trailing separators only outside strings. Some models also
        # transpose the final closers of an otherwise complete operation.
        line = re.sub(
            r'"(?:[^"\\]|\\.)*"|,(?=\s*[\]}])', lambda m: "" if m[0] == "," else m[0], line
        )
        stack: list[str] = []
        for token in re.finditer(r'"(?:[^"\\]|\\.)*"|[{}\[\]]', line):
            char = token[0]
            if char.startswith('"'):
                continue
            if char in ("{", "["):
                stack.append("}" if char == "{" else "]")
            elif stack and char == stack[-1]:
                stack.pop()
            else:
                tail = "".join(line[token.start() :].split())
                if len(stack) <= 64 and len(tail) == len(stack) and sorted(tail) == sorted(stack):
                    line = line[: token.start()] + "".join(reversed(stack))
                break
        return json.loads(line)


def _messages(source: str) -> list[dict[str, Any]]:
    try:
        parsed = _decode(source)
        batch = parsed if isinstance(parsed, list) else [parsed]
    except json.JSONDecodeError:
        lines = [line for line in source.splitlines() if line.strip()]
        if len(lines) > 128:
            raise ValueError("too many updates") from None
        batch = [_decode(line) for line in lines]
    if not 1 <= len(batch) <= 128 or not all(isinstance(m, dict) for m in batch):
        raise ValueError("invalid batch")
    # Reject non-finite numbers and unpaired surrogates before serializing SSE.
    json.dumps(batch, allow_nan=False, ensure_ascii=False).encode("utf-8")
    return batch


def read_view(
    kind: str,
    title: str,
    source: str,
    locale: Locale,
    *,
    surfaces: dict[str, dict[str, Any]] | None = None,
) -> View | None:
    """Read one complete view. Never execute markup or follow external catalogs."""
    if not source.strip() or len(source) > MAX_SOURCE:
        return None
    title = _label(title)
    if kind == "artifact":
        return View(kind, title, source, title)
    try:
        messages = _messages(source)
        batch = messages
        if surfaces is not None and "createSurface" not in messages[0]:
            first = next((v for k, v in messages[0].items() if k != "version"), None)
            previous = surfaces.get(first["surfaceId"]) if isinstance(first, dict) else None
            if previous:
                batch = [{"version": "1.0", "createSurface": previous}, *messages]
        nodes: dict[str, dict[str, Any]] = {}
        model: dict[str, Any] = {}
        surface = None
        catalog = ""
        for message in batch:
            if message.get("version") != "1.0" or len(message) != 2:
                return None
            op = next(k for k in message if k != "version")
            body = message[op]
            if (
                not isinstance(body, dict)
                or not isinstance(body.get("surfaceId"), str)
                or not 1 <= len(body["surfaceId"]) <= 128
            ):
                return None
            if op == "createSurface":
                if surface or body.get("catalogId") not in _CATALOGS:
                    return None
                surface = body["surfaceId"]
                catalog = body["catalogId"]
                model = update_model({}, {"value": body.get("dataModel", {})})
            elif not surface or body["surfaceId"] != surface:
                return None
            if op in ("createSurface", "updateComponents"):
                components = body.get("components", [])
                if not isinstance(components, list) or len(components) > 128:
                    return None
                for node in components:
                    if (
                        not isinstance(node, dict)
                        or not isinstance(node.get("id"), str)
                        or not 1 <= len(node["id"]) <= 128
                    ):
                        return None
                    nodes[node["id"]] = node
                if len(nodes) > 128:
                    return None
            elif op == "updateDataModel":
                model = update_model(model, body)
            elif op == "deleteSurface":
                nodes.clear()
                model = {}
                surface = None
            else:
                return None
        if not surface:
            if surfaces is not None:
                surfaces.pop(body["surfaceId"], None)
            return View(kind, title, messages, "")
        summary, chart = _preview(nodes, model, locale)
        if surfaces is not None:
            snapshot = {
                "surfaceId": surface,
                "catalogId": catalog,
                "components": list(nodes.values()),
                "dataModel": model,
            }
            if len(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"))) > MAX_SOURCE:
                return None
            surfaces.pop(surface, None)
            if len(surfaces) >= 16:
                del surfaces[next(iter(surfaces))]
            surfaces[surface] = snapshot
        return View(kind, title, messages, summary or title, chart)
    except (KeyError, ValueError, TypeError, AttributeError, RecursionError, OverflowError):
        return None
