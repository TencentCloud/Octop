"""tests/unit/mobile/test_probe.py"""

from __future__ import annotations

from unittest.mock import patch

import pytest

from octop.infra.control.mobile.probe import (
    physical_device_available,
    probe_host_capability,
)


@pytest.mark.parametrize(
    ("system", "binder", "kvm", "enabled", "backend"),
    [
        ("Darwin", False, False, True, "physical"),
        ("Windows", False, False, True, "physical"),
        ("Linux", True, False, True, "redroid"),
        ("Linux", False, True, True, "emulator"),
        ("Linux", False, False, False, "none"),
    ],
)
def test_probe_host_matrix(
    system: str,
    binder: bool,
    kvm: bool,
    enabled: bool,
    backend: str,
) -> None:
    with (
        patch("octop.infra.control.mobile.probe.platform.system", return_value=system),
        patch("octop.infra.control.mobile.probe.physical_device_available", return_value=False),
        patch("octop.infra.control.mobile.probe.linux_binder_available", return_value=binder),
        patch("octop.infra.control.mobile.probe.kvm_available", return_value=kvm),
    ):
        result = probe_host_capability(probed_at="2026-01-01T00:00:00Z")
    assert result.enabled is enabled
    assert result.backend == backend
    assert result.probed_at == "2026-01-01T00:00:00Z"


@pytest.mark.parametrize("binder", [False, True])
@pytest.mark.parametrize("kvm", [False, True])
def test_linux_physical_device_wins_over_container_backends(binder: bool, kvm: bool) -> None:
    """A plugged-in phone is physical even when redroid/KVM are available."""
    with (
        patch("octop.infra.control.mobile.probe.platform.system", return_value="Linux"),
        patch("octop.infra.control.mobile.probe.physical_device_available", return_value=True),
        patch("octop.infra.control.mobile.probe.linux_binder_available", return_value=binder),
        patch("octop.infra.control.mobile.probe.kvm_available", return_value=kvm),
    ):
        result = probe_host_capability(probed_at="2026-01-01T00:00:00Z")

    assert result.enabled is True
    assert result.backend == "physical"


@pytest.mark.parametrize(
    ("states", "expected"),
    [
        ({"R58M123ABC": "device"}, True),
        ({"R58M123ABC": "unauthorized"}, True),
        ({"emulator-5554": "device"}, False),
        ({"emulator-5554": "unauthorized"}, False),
        ({"127.0.0.1:5555": "device"}, False),
        ({}, False),
    ],
)
def test_physical_device_available(
    states: dict[str, str],
    expected: bool,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from octop.infra.control.mobile import adb

    monkeypatch.setattr(adb, "find_adb", lambda: "/usr/bin/adb")
    monkeypatch.setattr(adb, "list_device_states", lambda adb=None: states)
    monkeypatch.setattr(
        adb,
        "is_emulator_device",
        lambda device, adb=None: device.startswith("emulator-"),
    )

    assert physical_device_available() is expected
