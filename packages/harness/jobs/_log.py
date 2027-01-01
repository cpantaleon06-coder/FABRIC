"""The log of a job: each event's hash covers its content and the hash before it.

Same format as @fabric/exec, so the page checks with its own code what this code wrote. Only text, whole
numbers and ASCII keys go in: they are written the same way by Python and JavaScript.
"""
import hashlib
import json

from db import now


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def next_event(previous, job_id, type_, actor, data):
    at = now()
    event = {
        "seq": previous["seq"] + 1 if previous else 0, "execution_id": job_id, "type": type_, "actor": actor,
        "at": max(at, previous["at"]) if previous else at,  # a clock can go back
        "data": data, "prev_hash": previous["hash"] if previous else None,
    }
    return {**event, "hash": "sha256:" + hashlib.sha256(canonical(event).encode()).hexdigest()}


def describe(events):
    """What the page shows, worked out from the log alone."""
    team = {a["name"]: a for a in events[0]["data"]["agents"]}
    steps, use = {}, {"calls": 0, "prompt_tokens": 0, "completion_tokens": 0}
    for event in events:
        data = event["data"]
        if event["type"] == "output":
            steps[data["step"]].update(status="DONE", answer=data["answer"], remembered=data["remembered"])
        elif event["type"] == "error":
            steps[data["step"]].update(status="FAILED", problem=data["description"])
        elif event["type"] == "validation":
            steps[data["step"]]["refused"].append(data["refused"])
        elif data.get("kind") == "delegation":
            steps[data["step"]] = {"id": data["step"], "parent": data["parent"], "agent": data["to"], "task": data["task"], "status": "WORKING",
                                   "answer": None, "problem": None, "remembered": [], "refused": [], "calls": 0, "notes_read": 0}
        elif data.get("kind") == "model_call":
            steps[data["step"]]["calls"] += 1
            steps[data["step"]]["notes_read"] = len(data["notes"])
            use["calls"] += 1
            for key in ("prompt_tokens", "completion_tokens"):  # one unknown makes the total unknown
                use[key] = None if use[key] is None or data.get(key) is None else use[key] + data[key]
    assert all(s["agent"] in team for s in steps.values())
    return {"steps": list(steps.values()), "answer": steps.get("1", {}).get("answer"), "use": use, "waiting": events[-1]["data"].get("waiting") is True}
