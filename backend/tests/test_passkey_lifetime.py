"""A passkey works only for who logged in at the identity provider lately."""

import hashlib
import json
import os
import struct
from datetime import UTC, datetime, timedelta

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from webauthn.helpers import bytes_to_base64url as b64

from bouwmeester.core.config import get_settings
from bouwmeester.models.webauthn_credential import WebAuthnCredential
from tests.factories import make_person

PRESENT, VERIFIED = 0x01, 0x04


@pytest.mark.parametrize(
    ("days_ago", "flags", "expected"),
    [
        (3, PRESENT | VERIFIED, 200),
        (200, PRESENT | VERIFIED, 403),
        (3, PRESENT, 400),  # Without the PIN or fingerprint.
    ],
)
async def test_passkey_login(client, db_session, days_ago, flags, expected):
    settings = get_settings()
    seen = datetime.now(UTC) - timedelta(days=days_ago)
    person = await make_person(db_session, "Collega")
    person.last_seen_at = seen
    key = ec.generate_private_key(ec.SECP256R1())
    point = key.public_key().public_numbers()
    x, y = (n.to_bytes(32, "big") for n in (point.x, point.y))
    credential_id = os.urandom(16)
    db_session.add(
        WebAuthnCredential(
            person_id=person.id,
            credential_id=credential_id,
            public_key=cbor2.dumps({1: 2, 3: -7, -1: 1, -2: x, -3: y}),
            sign_count=0,
            label="Laptop",
        )
    )
    await db_session.flush()

    options = await client.post(
        "/api/webauthn/authenticate/options", json={"person_id": str(person.id)}
    )
    client_data = json.dumps(
        {
            "type": "webauthn.get",
            "challenge": json.loads(options.json()["options_json"])["challenge"],
            "origin": settings.WEBAUTHN_ORIGIN,
        }
    ).encode()
    device_data = (
        hashlib.sha256(settings.WEBAUTHN_RP_ID.encode()).digest()
        + bytes([flags])
        + struct.pack(">I", 1)
    )
    signed = device_data + hashlib.sha256(client_data).digest()
    credential = {
        "id": b64(credential_id),
        "rawId": b64(credential_id),
        "type": "public-key",
        "response": {
            "clientDataJSON": b64(client_data),
            "authenticatorData": b64(device_data),
            "signature": b64(key.sign(signed, ec.ECDSA(hashes.SHA256()))),
        },
    }
    answer = await client.post(
        "/api/webauthn/authenticate/verify",
        json={"person_id": str(person.id), "credential": json.dumps(credential)},
    )
    assert answer.status_code == expected

    if expected == 200:
        # Using it does not count as being seen, or it would never end.
        assert (await client.get("/api/webauthn/credentials")).status_code == 200
        await db_session.refresh(person)
        assert person.last_seen_at == seen
