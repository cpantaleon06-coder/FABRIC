"""What the team remembers. Nobody has to approve it.

Of one agent, and never given to another: `person`, notes that the visitor wrote for it, and `work`, what it was asked
and what it answered, kept by this code after each finished step. Older projects also have a `fact` here.
Of the whole team (table `shared`): facts that an agent chose to keep, and notes of the visitor, each with its author and job.
"""
import re

from db import now
from harness import words

NOTE = 300  # characters
KEEP = {"person": 20, "fact": 20, "work": 200}
RECALL = 3  # past works in one prompt
VISITOR = "You"
# shortcut: catches common forms of keys and passwords only; a person still must not write secrets in a goal.
SECRET = re.compile(r"-----BEGIN|\b(sk|ghp|gho|xox[bp]|npg|AKIA|AIza)[-_A-Za-z0-9]{8,}|(password|passwd|secret|token|api.?key|contraseña)\s*(is|es|[:=])|://[^/\s:]+:[^/\s@]+@|[A-Za-z0-9_+/-]{40,}", re.I)


class Memory:
    def __init__(self, db):
        self.db = db

    def add(self, agent_id, kind, text, job_id=None):
        """Returns the note, or None if it looks like a secret or the agent already has it."""
        text = text.strip()
        if not text or SECRET.search(text):
            return None
        with self.db.tx() as c:
            if not c.execute("SELECT 1 FROM agents WHERE id = ?", (agent_id,)).fetchone():
                return None  # removed while it worked
            if any(r["text"].lower() == text.lower() for r in c.execute("SELECT text FROM notes WHERE agent_id = ?", (agent_id,))):
                return None
            c.execute("INSERT INTO notes (agent_id, job_id, kind, text, at) VALUES (?, ?, ?, ?, ?)", (agent_id, job_id, kind, text, now()))
            c.execute("DELETE FROM notes WHERE agent_id = ? AND kind = ? AND id NOT IN (SELECT id FROM notes WHERE agent_id = ? AND kind = ? ORDER BY id DESC LIMIT ?)",
                      (agent_id, kind, agent_id, kind, KEEP[kind]))  # the oldest go first
        return text

    def share(self, author, kind, text, job_id=None):
        """For the whole team. Returns the note, or None if it looks like a secret or the team already has it."""
        text = text.strip()
        if not text or SECRET.search(text):
            return None
        with self.db.tx() as c:
            if any(r["text"].lower() == text.lower() for r in c.execute("SELECT text FROM shared")):
                return None
            c.execute("INSERT INTO shared (author, kind, job_id, text, at) VALUES (?, ?, ?, ?, ?)", (author, kind, job_id, text, now()))
            c.execute("DELETE FROM shared WHERE kind = ? AND id NOT IN (SELECT id FROM shared WHERE kind = ? ORDER BY id DESC LIMIT ?)", (kind, kind, KEEP[kind]))
        return text

    def learn(self, agent, job_id, task, answer, facts):
        """After a finished step. Returns the facts that were kept."""
        with self.db.tx():
            self.add(agent["id"], "work", f"Asked: {task[:NOTE]}\nAnswered: {answer[:NOTE]}", job_id)
            return [f for f in (self.share(agent["name"], "fact", f, job_id) for f in facts if len(f) <= NOTE) if f]

    def recall(self, agent_id, task):
        """Every note of the visitor and every fact, and the past works most like this task. What matters least is last."""
        rows, wanted = self.list(agent_id), words(task)
        likeness = lambda r: len(wanted & words(r["text"]))
        works = sorted((r for r in rows if r["kind"] == "work" and likeness(r) >= 2), key=lambda r: (likeness(r), r["id"]), reverse=True)
        team = [{**r, "id": f"team-{r['id']}", "kind": "team"} for r in sorted(self.list_shared(), key=lambda r: (r["kind"] != "person", -r["id"]))]
        return [r for r in rows if r["kind"] == "person"] + team + [r for r in rows if r["kind"] == "fact"] + works[:RECALL]

    def list_shared(self):
        """goal: of the job it was learned in, or None if that job was deleted or the visitor wrote the note."""
        with self.db.tx() as c:
            return [dict(r) for r in c.execute("SELECT shared.id, author, kind, text, at, jobs.goal FROM shared LEFT JOIN jobs ON jobs.id = job_id ORDER BY shared.id")]

    def forget_shared(self, note_id):
        with self.db.tx() as c:
            c.execute("DELETE FROM shared WHERE id = ?", (note_id,))

    def list(self, agent_id):
        with self.db.tx() as c:
            return [dict(r) for r in c.execute("SELECT id, kind, text, at FROM notes WHERE agent_id = ? ORDER BY id", (agent_id,))]

    def forget(self, agent_id, note_id=None):
        with self.db.tx() as c:
            c.execute("DELETE FROM notes WHERE agent_id = ? AND (? IS NULL OR id = ?)", (agent_id, note_id, note_id))

    def forget_job(self, job_id):
        with self.db.tx() as c:
            c.execute("DELETE FROM notes WHERE job_id = ? AND kind = 'work'", (job_id,))
