"""Second opinion on WEB-LM330 fields only. Verify signatures in FABRIC separately."""
import json
import sys
from pathlib import Path

def unique(fields):
    obj = dict(fields)
    if len(obj) != len(fields):
        raise ValueError("duplicate field")
    return obj

def load(data):
    return json.loads(data, object_pairs_hook=unique)

def audit(r):
    try:
        if r["schema"] != "fabric.receipt/1" or r["result"]["status"] != "COMPLETED":
            return False
        answer = load(r["result"]["payload"]["text"])
        if answer != {"sku":"LM-330", "lead_time_days":9} or type(answer["lead_time_days"]) is not int:
            return False
        actions = []
        for i, event in enumerate(r["events"]):
            if event["seq"] != i or event["execution_id"] != r["execution_id"]:
                return False
            kind, data = event["type"], event["data"]
            if kind == "consent" or (kind == "operation" and data["kind"] == "remote_agent"):
                actions.append((kind, data))
        (first, grant), (second, op) = actions
        evidence = op["evidence"]
        partners = {"localhost:4174":"http://localhost:4174/ostrava_belts",
                    "ostrava-belts.pages.dev":"https://ostrava-belts.pages.dev/ostrava_belts"}
        return all((first == "consent", second == "operation", grant["decision"] == "allow",
                    isinstance(grant["grant_id"], str), grant["grant_id"], grant["grant_id"] == op["grant_id"],
                    partners[grant["origin"]] == op["target"], op["outcome"] == "confirmed",
                    all(isinstance(evidence[k], str) and evidence[k] for k in ("call","tool")),
                    evidence["call"] != evidence["tool"], evidence["sku"] == answer["sku"],
                    type(evidence["days"]) is int, evidence["days"] == answer["lead_time_days"]))
    except (KeyError, TypeError, ValueError, RecursionError):
        return False

def check(path):
    try:
        with Path(path).open("rb") as f:
            data = f.read(8_388_609)
        return len(data) <= 8_388_608 and audit(load(data))
    except (OSError, ValueError, RecursionError):
        return False

if __name__ == "__main__":
    if not sys.argv[1:]:
        sys.exit("python3 packages/verify-python/check.py receipt.json [...]")
    passed = True
    for name in sys.argv[1:]:
        ok = check(name)
        print(repr(name), "FIELDS_MATCH" if ok else "NOT_CONFIRMED", "(signature unchecked)")
        passed &= ok
    sys.exit(0 if passed else 1)
