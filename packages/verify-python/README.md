# A second reader for receipts, in Python

FABRIC writes and checks its receipts in TypeScript. These two programs read the same files with other
code, so a mistake in one reader does not hide in both. They need Python 3.11 or newer and work offline.

## Check a signature: `verify.py`

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r packages/verify-python/requirements.txt
python3 packages/verify-python/verify.py receipt.json --trust-key "$FABRIC_KEY_ID"
```

Set `FABRIC_KEY_ID` to the full `sha256:` identifier that the issuer's workspace shows under *Manage this
workspace*. Get it from that person through another channel, never from the receipt itself. If the key
changes, confirm the new one first.

| Output | Exit code | Meaning |
| --- | --- | --- |
| `VALID_PINNED` | 0 | Signature and content are intact, and the key is the one you named |
| `INVALID_OR_UNSUPPORTED` | 1 | The file or its format could not be validated |
| `VALID_UNTRUSTED` | 2 | The signature is valid, with another key or with no key to compare |

It checks the ECDSA P-256 signature of receipt format 1, the content hash, the order and links of the events,
the evidence references, the state and the result's digest. It accepts UTF-8 JSON up to 8 MiB with
integers that are safe in JavaScript, and rejects decimals and exponents, because the two languages could write them
differently. The signature belongs to a browser's key. It does not say who the person is, that the
provider took part, that the key is still in use, or that the data is right. There is no revocation service.

## Compare the partner answer: `check.py`

```sh
python3 packages/verify-python/check.py receipt.json
```

It needs no package. It reads only receipts of the LM-330 exercise (*Web agent handoffs* on the site) and
compares the answer with the partner's recorded result: SKU, days, permission and call identifiers. It prints
`FIELDS_MATCH` with exit code 0, or `NOT_CONFIRMED` with 1. It does not check signatures, and it does not see the
full trace, so use `verify.py` first and do not treat a match as an authorization. `example.json` is synthetic
and unsigned; `verify.py` must reject it.

## Tests

```sh
node packages/verify-python/interop.mjs
```

It makes receipts with FABRIC's own code and checks that both languages agree, including on damaged ones. CI runs it.
`bench.py` times the field comparison in memory.
