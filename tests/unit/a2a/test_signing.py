"""Independent checks on the published A2A Agent Card and pinned key lifecycle."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest
from a2a.types import AgentCard
from a2a.utils.signing import SignatureVerificationError
from cryptography.hazmat.primitives.asymmetric import ec
from jwt import api_jws
from jwt.utils import base64url_decode, base64url_encode
from tests.support.a2a import certificate, expert, private_pem

from octop.api.a2a import build_a2a_app
from octop.infra.a2a.client import call
from octop.infra.a2a.signing import sign_card, verify_card

BASE = "https://peer.example"


def check_wire_signature(document, public):
    """These fixtures have only ASCII property names and no floats. Compact sorted
    UTF-8 independently gives the RFC 8785 bytes for this specific JSON domain.
    """
    unsigned = dict(document)
    signature = unsigned.pop("signatures")[0]
    header = json.loads(base64url_decode(signature["protected"].encode()))
    assert header["alg"] == "ES256" and header["kid"] and header["typ"] == "JOSE"
    assert "jku" not in header
    expected = json.dumps(
        unsigned, ensure_ascii=False, sort_keys=True, separators=(",", ":")
    ).encode()
    jws = ".".join(
        (signature["protected"], base64url_encode(expected).decode(), signature["signature"])
    )
    assert api_jws.decode(jws, public, algorithms=["ES256"]) == expected


async def test_published_card_jcs():
    key = ec.generate_private_key(ec.SECP256R1())
    executor, _, _ = expert()
    app = build_a2a_app(
        executor,
        name="专家 🐙",
        description="Résumé",
        base_url=BASE,
        token="test",
        signing_key=private_pem(key),
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url=BASE,
            headers={"Authorization": "Bearer test", "A2A-Version": "1.0"},
        ) as c,
    ):
        for url in ("/.well-known/agent-card.json", "/extendedAgentCard"):
            card = (await c.get(url)).raise_for_status().json()
            assert card["securityRequirements"] == [{"schemes": {"bearer": {}}}]
            check_wire_signature(card, key.public_key())


async def test_card_defaults_and_excluded_signatures():
    key = ec.generate_private_key(ec.SECP256R1())
    card = AgentCard(
        name="example",
        version="1",
        default_input_modes=["text/plain"],
        default_output_modes=["text/plain"],
    )
    card.supported_interfaces.add(url=BASE, protocol_binding="JSONRPC", protocol_version="1.0")
    card.capabilities.streaming = False
    card.signatures.add(protected="previous", signature="previous")
    sign_card(card, private_pem(key))
    new = card.signatures[1]
    check_wire_signature(
        {
            "name": "example",
            "version": "1",
            "description": "",
            "skills": [],
            "capabilities": {"streaming": False},
            "defaultInputModes": ["text/plain"],
            "defaultOutputModes": ["text/plain"],
            "supportedInterfaces": [
                {"url": BASE, "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}
            ],
            "signatures": [{"protected": new.protected, "signature": new.signature}],
        },
        key.public_key(),
    )
    await verify_card(card, certificate(key))


@pytest.mark.parametrize("interval", [(-3, -1), (1, 3)])
async def test_expired_or_future_pin(interval):
    key = ec.generate_private_key(ec.SECP256R1())
    card = AgentCard(name="time")
    sign_card(card, private_pem(key))
    with pytest.raises(SignatureVerificationError, match="validity"):
        await verify_card(card, certificate(key, *interval))


async def test_revoked_and_rotated_pins(monkeypatch, tmp_path):
    pin = tmp_path / "peer.pem"
    key = ec.generate_private_key(ec.SECP256R1())
    executor, _, _ = expert()
    app = build_a2a_app(
        executor,
        name="peer",
        description="extended",
        base_url=BASE,
        token="test",
        signing_key=private_pem(key),
    )
    original = httpx.AsyncClient
    transport = httpx.ASGITransport(app=app)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: original(transport=transport, **kw))

    async def fetch():
        return [v async for v in call(BASE, "test", "GetExtendedAgentCard", {}, verify_key=pin)]

    async with app.router.lifespan_context(app):
        await asyncio.to_thread(pin.write_bytes, certificate(key))
        assert (await fetch())[0]["description"] == "extended"
        await asyncio.to_thread(pin.unlink)
        with pytest.raises(SignatureVerificationError):
            await fetch()
        await asyncio.to_thread(
            pin.write_bytes, certificate(ec.generate_private_key(ec.SECP256R1()))
        )
        with pytest.raises(SignatureVerificationError):
            await fetch()
