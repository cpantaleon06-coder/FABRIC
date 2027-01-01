"""Jobs and their events. A worker holds a job by a lease that it renews; whoever loses it can write nothing more."""
import hashlib
import json
import time
import uuid

from db import now

from ._log import canonical, next_event
from ._states import JobStatus, assert_transition

LEASE = 30  # seconds


class JobRepository:
    def __init__(self, db):
        self.db = db

    def create_job(self, goal, budget, team, target, document="", options=None):
        job_id = str(uuid.uuid4())
        with self.db.tx() as c:
            c.execute("INSERT INTO jobs (id, goal, budget, team, target, status, created_at, document, options) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                      (job_id, goal, budget, json.dumps(team), target, JobStatus.QUEUED.value, now(), document, json.dumps(options or {})))
            about = {"characters": len(document), "sha256": hashlib.sha256(document.encode()).hexdigest()} if document else None
            self._emit(c, job_id, "envelope", "fabric", {"goal": goal, "budget": budget, "agents": team, "document": about, **(options or {})})
            self._emit(c, job_id, "consent", "visitor", {"origin": target, "decision": "allow", "mode": "asked"})
        return job_id

    def _last(self, c, job_id):
        row = c.execute("SELECT body FROM job_events WHERE job_id = ? ORDER BY seq DESC LIMIT 1", (job_id,)).fetchone()
        return json.loads(row["body"]) if row else None

    def _emit(self, c, job_id, type_, actor, data):
        event = next_event(self._last(c, job_id), job_id, type_, actor, data)
        c.execute("INSERT INTO job_events VALUES (?, ?, ?)", (job_id, event["seq"], canonical(event)))

    def _transition(self, c, job_id, target):
        row = c.execute("SELECT status FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            raise ValueError("this work does not exist any more")
        assert_transition(JobStatus(row["status"]), target)
        c.execute("UPDATE jobs SET status = ? WHERE id = ?", (target.value, job_id))
        self._emit(c, job_id, "state", "fabric", {"status": target.value})

    def claim_next(self, worker_id):
        with self.db.tx() as c:
            for row in c.execute("SELECT id FROM jobs WHERE status = 'RUNNING' AND lease_expires_at < ?", (time.time(),)).fetchall():
                self._transition(c, row["id"], JobStatus.INTERRUPTED)
            row = c.execute("SELECT * FROM jobs WHERE status = 'QUEUED' ORDER BY created_at, rowid LIMIT 1").fetchone()
            if row is None:
                return None
            self._transition(c, row["id"], JobStatus.RUNNING)
            c.execute("UPDATE jobs SET worker_id = ?, lease_expires_at = ? WHERE id = ?", (worker_id, time.time() + LEASE, row["id"]))
            return {**dict(row), "team": json.loads(row["team"]), "options": json.loads(row["options"])}

    def heartbeat(self, job_id, worker_id):
        """False means that this worker lost the job: a person stopped it, or its lease ran out."""
        with self.db.tx() as c:
            return c.execute("UPDATE jobs SET lease_expires_at = ? WHERE id = ? AND worker_id = ? AND status = 'RUNNING'",
                             (time.time() + LEASE, job_id, worker_id)).rowcount == 1

    def emit(self, job_id, worker_id, type_, actor, data):
        """Adds to the log only while the worker holds the job."""
        with self.db.tx() as c:
            held = c.execute("SELECT 1 FROM jobs WHERE id = ? AND worker_id = ? AND status = 'RUNNING'", (job_id, worker_id)).fetchone()
            if held:
                self._emit(c, job_id, type_, actor, data)
            return held is not None

    def waiting(self, job_id):
        """True while the job waits for the person: nothing else is written meanwhile."""
        with self.db.tx() as c:
            last = self._last(c, job_id)
            return last is not None and last["data"].get("waiting") is True

    def approve(self, job_id):
        with self.db.tx() as c:
            if not self.waiting(job_id):
                raise ValueError("this work does not wait for you")
            self._emit(c, job_id, "review", "visitor", {"decision": "APPROVED", "waiting": False})

    def finish(self, job_id, worker_id, target):
        with self.db.tx() as c:
            if c.execute("SELECT 1 FROM jobs WHERE id = ? AND worker_id = ? AND status = 'RUNNING'", (job_id, worker_id)).fetchone():
                self._transition(c, job_id, target)

    def cancel(self, job_id):
        with self.db.tx() as c:
            self._transition(c, job_id, JobStatus.CANCELLED)

    def delete(self, job_id):
        with self.db.tx() as c:
            if c.execute("SELECT 1 FROM jobs WHERE id = ? AND status IN ('QUEUED', 'RUNNING')", (job_id,)).fetchone():
                raise ValueError("stop this work before you delete it")
            c.execute("DELETE FROM jobs WHERE id = ?", (job_id,))

    def get_job(self, job_id, document=False):
        """document: a long one is read only when it is asked for."""
        with self.db.tx() as c:
            row = c.execute(f"SELECT id, goal, budget, target, status, created_at, options{', document' if document else ''} FROM jobs WHERE id = ?", (job_id,)).fetchone()
            events = c.execute("SELECT body FROM job_events WHERE job_id = ? ORDER BY seq", (job_id,)).fetchall()
        if row is None:
            raise ValueError("this work does not exist any more")
        return dict(row), [json.loads(e["body"]) for e in events]

    def list_jobs(self):
        with self.db.tx() as c:
            return [dict(r) for r in c.execute("SELECT id, goal, status, created_at FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT 50")]
