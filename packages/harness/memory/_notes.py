"""What each agent remembers. Every read and write names one agent, so no agent gets another one's notes.

Three kinds: `person`, written by the visitor; `fact`, which the agent chose to keep; `work`, what the agent was
asked and what it answered, kept by this code after each finished step. Nobody has to approve them.
"""
import re

from db import now

NOTE = 300  # characters
KEEP = {"person": 20, "fact": 20, "work": 200}
RECALL = 3  # past works in one prompt
# shortcut: catches common forms of keys and passwords only; a person still must not write secrets in a goal.
SECRET = re.compile(r"-----BEGIN|\b(sk|ghp|gho|xox[bp]|npg|AKIA|AIza)[-_A-Za-z0-9]{8,}|(password|passwd|secret|token|api.?key|contraseña)\s*(is|es|[:=])|://[^/\s:]+:[^/\s@]+@|[A-Za-z0-9_+/-]{40,}", re.I)


def words(text):
    return {w for w in re.findall(r"\w+", text.lower()) if len(w) > 3}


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

    def learn(self, agent_id, job_id, task, answer, facts):
        """After a finished step. Returns the facts that were kept."""
        with self.db.tx():
            self.add(agent_id, "work", f"Asked: {task[:NOTE]}\nAnswered: {answer[:NOTE]}", job_id)
            return [f for f in (self.add(agent_id, "fact", f, job_id) for f in facts if len(f) <= NOTE) if f]

    def recall(self, agent_id, task):
        """Every note of the visitor and every fact, and the past works most like this task."""
        rows, wanted = self.list(agent_id), words(task)
        likeness = lambda r: len(wanted & words(r["text"]))
        works = sorted((r for r in rows if r["kind"] == "work" and likeness(r) >= 2), key=lambda r: (likeness(r), r["id"]), reverse=True)
        return [r for r in rows if r["kind"] != "work"] + works[:RECALL]

    def list(self, agent_id):
        with self.db.tx() as c:
            return [dict(r) for r in c.execute("SELECT id, kind, text, at FROM notes WHERE agent_id = ? ORDER BY id", (agent_id,))]

    def forget(self, agent_id, note_id=None):
        with self.db.tx() as c:
            c.execute("DELETE FROM notes WHERE agent_id = ? AND (? IS NULL OR id = ?)", (agent_id, note_id, note_id))

    def forget_job(self, job_id):
        with self.db.tx() as c:
            c.execute("DELETE FROM notes WHERE job_id = ? AND kind = 'work'", (job_id,))
