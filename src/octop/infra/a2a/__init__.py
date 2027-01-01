"""Agent2Agent transport for Octop experts."""

import re

RUNNER = "octop-a2a"


def supports_v1(version: str) -> bool:
    """A2A §3.6 negotiates major.minor only, even for a patch-qualified peer."""
    return re.fullmatch(r"1\.0(?:\.[0-9]+)?", version) is not None


def is_remote(agent_id: str) -> bool:
    return re.fullmatch(r"a2a-[0-9a-f]{16}", agent_id) is not None
