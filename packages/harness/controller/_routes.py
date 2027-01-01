"""Requests in, replies out. It checks nothing about the work itself: brain does."""
import json
import sqlite3
import sys
import traceback

from brain import Brain

METHODS = ("info", "save_team", "add_note", "forget", "start", "job", "approve", "cancel", "delete", "history")


def serve(project, lines, out):
    brain = Brain(project)
    brain.work_in_background()
    for line in lines:
        reply = {"id": None}
        try:
            request = json.loads(line)
            reply["id"] = request["id"]
            if request["method"] not in METHODS:
                raise ValueError("unknown request")
            reply["result"] = getattr(brain, request["method"])(**request.get("params", {}))
        except (ValueError, TypeError, KeyError, OverflowError, sqlite3.ProgrammingError) as error:  # what the page sent
            reply["error"] = str(error)
            if not isinstance(error, ValueError):
                reply["error"] = "the request is not complete"
                traceback.print_exc(file=sys.stderr)
        except Exception:
            reply["error"] = "The harness had a problem. The terminal of fabric open has the details."
            traceback.print_exc(file=sys.stderr)
        out.write(json.dumps(reply).encode() + b"\n")
        out.flush()
