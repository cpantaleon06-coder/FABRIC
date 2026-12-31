"""Offline FABRIC v1 receipt integrity and signer pinning."""
import argparse
import base64
import hashlib
import json
from datetime import datetime
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils
from check import unique


def require(ok):
    if not ok:
        raise ValueError("invalid receipt")


def unsupported(_):
    raise ValueError("unsupported number")


def ordered(value):
    # Match JS Object.keys(...).sort() by UTF-16 code units.
    if isinstance(value, dict):
        return {k: ordered(value[k]) for k in sorted(value, key=lambda k: k.encode("utf-16-be"))}
    if isinstance(value, list):
        return [ordered(x) for x in value]
    if type(value) is int:
        require(abs(value) < 2**53)
    return value


def digest(text):
    return "sha256:" + hashlib.sha256(text.encode()).hexdigest()


def fingerprint(obj):
    return digest(json.dumps(ordered(obj), ensure_ascii=False, separators=(",", ":")))


def decode(value, size):
    require(isinstance(value, str) and len(value) == (size * 8 + 5) // 6)
    raw = base64.urlsafe_b64decode(value + "==")
    require(len(raw) == size and base64.urlsafe_b64encode(raw).rstrip(b"=").decode() == value)
    return raw


def verify(data):
    r = json.loads(data.decode("utf-8"), object_pairs_hook=unique,
                   parse_float=unsupported, parse_constant=unsupported)
    require(isinstance(r, dict) and r["schema"] == "fabric.receipt/1")
    sig = r.pop("signature")
    recorded = r.pop("receipt_hash")
    require(recorded == fingerprint(r))
    require(sig["algorithm"] == "ECDSA-P256-SHA256")
    pub = sig["public_key"]
    require(set(pub) == {"kty", "crv", "x", "y"} and pub["kty"] == "EC" and pub["crv"] == "P-256")
    key_id = fingerprint(pub)
    require(sig["key_id"] == key_id)
    point = b"\x04" + decode(pub["x"], 32) + decode(pub["y"], 32)
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)
    raw = decode(sig["value"], 64)
    der = utils.encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    key.verify(der, recorded.encode(), ec.ECDSA(hashes.SHA256()))

    run = r["execution_id"]
    result, env = r["result"], r["envelope"]
    require(isinstance(run, str) and run and run == result["execution_id"] == env["execution_id"])
    require(isinstance(r["events"], list) and r["events"])
    previous = timestamp = status = network = None
    seen = set()
    for i, event in enumerate(r["events"]):
        require(isinstance(event, dict) and type(event["seq"]) is int and event["seq"] == i)
        require(event["execution_id"] == run and event["prev_hash"] == previous)
        at = datetime.fromisoformat(event["at"].replace("Z", "+00:00"))
        require(at.tzinfo and (timestamp is None or at >= timestamp))
        timestamp = at
        previous = event.pop("hash")
        require(previous == fingerprint(event))
        seen.add(previous)
        if event["type"] == "state":
            status = event["data"]["status"]
        if event["type"] == "envelope":
            require(network is None)
            network = event["data"]["network_hash"]
    require(previous == r["chain_head"])
    require(isinstance(status, str) and status == result["status"] == r["outcome"]["status"])
    require(isinstance(network, str) and network == env["network_hash"] ==
            r["executed"]["network_hash"] == result["artifact"]["hash"])
    require(isinstance(result["evidence"], list) and all(h in seen for h in result["evidence"]))
    payload = None if result["payload"] is None else digest(result["payload"]["text"])
    require(payload == result["payload_hash"] == r["outcome"]["payload_hash"])
    return key_id


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--trust-key", help="Full sha256: identifier obtained independently")
    args = parser.parse_args()
    try:
        with args.receipt.open("rb") as f:
            data = f.read(8388609)
        require(len(data) <= 8388608)
        signer = verify(data)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError,
            OverflowError, InvalidSignature):
        print("INVALID_OR_UNSUPPORTED")
        return 1
    if signer != args.trust_key:
        print("VALID_UNTRUSTED", signer)
        return 2
    print("VALID_PINNED", signer)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
