"""Join the pinned A2A TCK report with independent local pytest evidence."""

from __future__ import annotations

import argparse
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

MATRIX = Path(__file__).resolve().parents[1] / "docs/dev/a2a-conformance.md"
# A subset of a parametrized test must never be enough to satisfy a row.
VARIANTS = {
    "test_authentication_and_owner_on_every_operation": 3,
    "test_authorization_stream": 9,
    "test_binding_operations": 9,
    "test_expired_or_future_pin": 2,
    "test_peer_url": 4,
    "test_tenant_and_version_from_selected_interface": 6,
}


def evidence(junit: Path) -> dict[str, set[str]]:
    cases: dict[str, set[str]] = defaultdict(set)
    for case in ET.parse(junit).iter("testcase"):
        module, name = case.attrib["classname"], case.attrib["name"]
        if not module.startswith("tests.unit.a2a."):
            continue
        if any(case.find(tag) is not None for tag in ("skipped", "failure", "error")):
            raise SystemExit(f"Unsuccessful local test {module}.{name}")
        cases[name.partition("[")[0]].add(f"{module}.{name}")
    return cases


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tck", type=Path)
    parser.add_argument("junit", type=Path)
    args = parser.parse_args()
    original = json.loads(args.tck.read_text(encoding="utf-8"))
    cases = evidence(args.junit)
    requirements = {
        key: {"level": row["level"], "tck": row["status"]}
        for key, row in original["per_requirement"].items()
    }
    pending = {key for key, row in requirements.items() if row["tck"] in {"MANUAL", "NOT TESTED"}}
    counts: Counter[str] = Counter()
    for line in MATRIX.read_text(encoding="utf-8").splitlines():
        if not re.match(r"^\| [A-Z]+-.*-\d{3} \|", line):
            continue
        key, level, tck, observation, references = (c.strip() for c in line.strip("|").split("|"))
        if key not in pending or requirements[key] != {"level": level, "tck": tck}:
            raise SystemExit(f"Review TCK classification or duplicate row for {key}")
        pending.remove(key)
        matches = []
        for name in re.findall(r"`(test_\w+)`", references):
            if len(cases[name]) != VARIANTS.get(name, 1):
                raise SystemExit(f"Incomplete evidence for {key} from {name}")
            matches.extend(sorted(cases[name]))
        if not matches:
            raise SystemExit(f"No local test for {key}")
        # The binding-set assertion guards applicability, never awards a pass.
        status = "N/A" if key == "BIND-CUSTOM-002" else "LOCAL PASS"
        counts[status] += 1
        requirements[key].update(local=status, observation=observation, tests=matches)
    if pending:
        raise SystemExit(f"Unmapped requirements {sorted(pending)}")
    report = {
        "tck_summary": original["summary"],
        "tck_counts": Counter(item["tck"] for item in requirements.values()),
        "independent_counts": counts,
        "requirements": requirements,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
