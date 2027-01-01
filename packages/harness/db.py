"""One SQLite file for each project: .fabric/harness/harness.db. Git ignores the folder."""
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, delegates INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  job_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('person', 'fact', 'work')), text TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shared (id INTEGER PRIMARY KEY, author TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('person', 'fact')), job_id TEXT, text TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS notes_agent ON notes (agent_id, kind, id);
CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, goal TEXT NOT NULL, budget INTEGER NOT NULL, team TEXT NOT NULL, target TEXT NOT NULL,
  status TEXT NOT NULL, worker_id TEXT, lease_expires_at REAL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS job_events (job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (job_id, seq));
"""

# Columns that a harness.db of before does not have.
ADDED = (("agents", "model TEXT NOT NULL DEFAULT ''"), ("jobs", "document TEXT NOT NULL DEFAULT ''"), ("jobs", "options TEXT NOT NULL DEFAULT '{}'"))


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Db:
    def __init__(self, project):
        folder = Path(project) / ".fabric" / "harness"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / ".gitignore").write_text("*\n")
        self.connection = sqlite3.connect(folder / "harness.db", check_same_thread=False, isolation_level=None, timeout=10)
        self.connection.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        for left in range(50, -1, -1):
            try:
                for pragma in ("journal_mode = WAL", "foreign_keys = ON", "secure_delete = ON"):
                    self.connection.execute("PRAGMA " + pragma)
                self.connection.executescript(SCHEMA)
                with self.tx() as c:
                    for table, column in ADDED:
                        if column.split()[0] not in [r["name"] for r in c.execute(f"PRAGMA table_info({table})")]:
                            c.execute(f"ALTER TABLE {table} ADD COLUMN {column}")
                break
            except sqlite3.OperationalError:  # SQLite does not wait when two windows make the file at once
                if not left:
                    raise
                time.sleep(0.1)

    @contextmanager
    def tx(self):
        """All or nothing. A transaction inside another one of the same thread joins it."""
        with self.lock:
            if self.connection.in_transaction:
                yield self.connection
                return
            self.connection.execute("BEGIN IMMEDIATE")
            try:
                yield self.connection
            except BaseException:
                self.connection.execute("ROLLBACK")
                raise
            self.connection.execute("COMMIT")
