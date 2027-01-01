"""A2A §8.4 detached JWS, with an operator-pinned verification key."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from pathlib import Path

import rfc8785
from a2a.types import AgentCard
from a2a.utils.signing import InvalidSignaturesError, NoSignatureError
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from google.protobuf.json_format import MessageToDict
from jwt import PyJWTError, api_jws
from jwt.utils import base64url_encode


def _payload(card: AgentCard) -> bytes:
    # Preserve populated protobuf maps even when their values are empty messages
    # (e.g. the bearer requirement). SDK 1.4.1 recursively drops those entries.
    data = MessageToDict(card)
    data.pop("signatures", None)
    # Proto3 drops default scalar and repeated values, including REQUIRED ones.
    for name in ("name", "description", "version"):
        data.setdefault(name, "")
    for name in ("supportedInterfaces", "defaultInputModes", "defaultOutputModes", "skills"):
        data.setdefault(name, [])
    data.setdefault("capabilities", {})
    for skill in data["skills"]:
        for name in ("id", "name", "description"):
            skill.setdefault(name, "")
        skill.setdefault("tags", [])
    return rfc8785.dumps(data)


def sign_card(card: AgentCard, pem: bytes) -> None:
    key = serialization.load_pem_private_key(pem, password=None)
    if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
        raise ValueError("ES256 signing key")
    kid = x509.SubjectKeyIdentifier.from_public_key(key.public_key()).digest.hex()
    token = api_jws.encode(
        _payload(card), key, algorithm="ES256", headers={"typ": "JOSE", "kid": kid}
    )
    protected, _, signature = token.split(".")
    card.signatures.add(protected=protected, signature=signature)


def _trusted_key(pin: bytes | Path) -> ec.EllipticCurvePublicKey:
    # Re-read on every check, including extended cards and long-lived MCP sessions.
    # Removal or replacement withdraws the previous pin without restarting Octop.
    try:
        pem = pin.read_bytes() if isinstance(pin, Path) else pin
        if pem.lstrip().startswith(b"-----BEGIN CERTIFICATE-----"):
            cert = x509.load_pem_x509_certificate(pem)
            now = datetime.now(UTC)
            if hasattr(cert, "not_valid_after_utc"):
                before, after = cert.not_valid_before_utc, cert.not_valid_after_utc
            else:  # cryptography 41
                before = cert.not_valid_before.replace(tzinfo=UTC)
                after = cert.not_valid_after.replace(tzinfo=UTC)
            if not before <= now <= after:
                raise InvalidSignaturesError("Card certificate outside its validity interval")
            key: object = cert.public_key()
        else:
            key = serialization.load_pem_public_key(pem)
    except (OSError, ValueError) as exc:
        raise InvalidSignaturesError("Card key unavailable") from exc
    if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1):
        raise InvalidSignaturesError("Expected an ES256 card key")
    return key


async def verify_card(card: AgentCard, pin: bytes | Path) -> None:
    if not card.signatures:
        raise NoSignatureError("Missing card signature")
    key = await asyncio.to_thread(_trusted_key, pin)
    payload = _payload(card)
    encoded = base64url_encode(payload).decode("ascii")
    for sig in card.signatures:
        token = f"{sig.protected}.{encoded}.{sig.signature}"
        try:
            result = api_jws.decode_complete(token, key, algorithms=["ES256"])
        except PyJWTError:
            continue
        kid = result["header"].get("kid")
        if isinstance(kid, str) and kid.strip() and result["payload"] == payload:
            return
    raise InvalidSignaturesError("No signature matches the pinned key")
