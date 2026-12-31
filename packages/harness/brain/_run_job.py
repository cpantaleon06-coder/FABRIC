"""Runs one job from start to finish, and answers the page. The only part that knows all the others."""
import sys
import threading
import traceback
import uuid

from db import Db
from harness import LIMITS, Model, ModelError, Stopped, Team
from jobs import JobRepository, JobStatus, describe
from memory import NOTE, Memory

AGENTS, NAME, ROLE, GOAL = 8, 40, 2000, 8000
STARTER = [
    ("Lead", "Splits the goal, asks others for the parts they do better, and writes the final answer.", True),
    ("Analyst", "Works out facts, steps and numbers from what it is given, and says what is missing.", False),
    ("Critic", "Looks for errors, risks and gaps, and proposes a fix for each one.", False),
    ("Writer", "Turns material into short, clear text for the reader named in the task.", False),
]


def _text(value, most, what):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > most:
        raise ValueError(f"{what} needs 1 to {most} characters")
    if any(0xD800 <= ord(ch) < 0xE000 for ch in value):
        raise ValueError(f"{what} has a broken character")
    return value.strip()


class Brain:
    def __init__(self, project, model=None):
        self.db = Db(project)
        self.jobs, self.memory = JobRepository(self.db), Memory(self.db)
        self.project, self._model = project, model
        self.worker_id, self.wake = str(uuid.uuid4()), threading.Event()
        self.running = (None, None)  # the job this process works on, and the event that stops it
        if not self._team():
            self._write_team([{"id": str(uuid.uuid4()), "name": n, "role": r, "delegates": d} for n, r, d in STARTER])

    def _get_model(self):
        return self._model or Model(self.project)

    # The team and what each agent remembers

    def _team(self):
        with self.db.tx() as c:
            return [{"id": r["id"], "name": r["name"], "role": r["role"], "delegates": bool(r["delegates"])} for r in c.execute("SELECT * FROM agents ORDER BY position")]

    def _write_team(self, team):
        with self.db.tx() as c:
            marks = ",".join("?" * len(team))
            c.execute(f"DELETE FROM agents WHERE id NOT IN ({marks})", [a["id"] for a in team])  # their notes go too
            for i, a in enumerate(team):
                c.execute("INSERT INTO agents VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET position = excluded.position, name = excluded.name, role = excluded.role, delegates = excluded.delegates",
                          (a["id"], i, a["name"], a["role"], a["delegates"]))

    def save_team(self, agents):
        if not isinstance(agents, list) or not 1 <= len(agents) <= AGENTS:
            raise ValueError(f"a team has 1 to {AGENTS} agents")
        team = [{"id": _text(a["id"], 100, "an id"), "name": _text(a["name"], NAME, "a name"), "role": _text(a["role"], ROLE, "what an agent does"), "delegates": a["delegates"] is True} for a in agents]
        if len({a["name"].lower() for a in team}) < len(team) or len({a["id"] for a in team}) < len(team):
            raise ValueError("two agents have the same name")
        self._write_team(team)

    def add_note(self, agent, text):
        if not self.memory.add(agent, "person", _text(text, NOTE, "a note")):
            raise ValueError("not saved: the agent already has this note, or it looks like a password or key")

    def forget(self, agent, note=None):
        self.memory.forget(agent, note)

    def info(self):
        try:
            model = self._get_model()
            where = {"target": model.target, "model": model.model, "problem": None}
        except ModelError as error:
            where = {"target": None, "model": None, "problem": str(error)}
        return {**where, "agents": [{**a, "notes": self.memory.list(a["id"])} for a in self._team()], "jobs": self.jobs.list_jobs()}

    # Jobs

    def start(self, goal, budget, allow):
        """allow: the address the visitor agreed to. If it changed since, nothing is sent."""
        try:
            target = self._get_model().target
        except ModelError as error:
            raise ValueError(str(error)) from None
        if allow != target:
            raise ValueError("the model's address changed: agree to the new one")
        if type(budget) is not int or not 1 <= budget <= LIMITS["calls"]:
            raise ValueError(f"the limit is 1 to {LIMITS['calls']} model calls")
        job_id = self.jobs.create_job(_text(goal, GOAL, "a goal"), budget, self._team(), target)
        self.wake.set()
        return job_id

    def job(self, id):
        row, events = self.jobs.get_job(id)
        return {**{k: row[k] for k in ("id", "goal", "budget", "target", "status", "created_at")}, **describe(events), "events": events}

    def cancel(self, id):
        self.jobs.cancel(id)
        job_id, stop = self.running
        if job_id == id:
            stop.set()

    def delete(self, id):
        with self.db.tx():
            self.jobs.delete(id)
            self.memory.forget_job(id)

    # Work

    def work_in_background(self):
        def loop():
            while True:
                try:
                    if self.run_next():
                        continue
                except Exception:
                    traceback.print_exc(file=sys.stderr)
                self.wake.wait(2)  # another window of this project can add jobs too
                self.wake.clear()
        threading.Thread(target=loop, daemon=True).start()

    def run_next(self):
        job = self.jobs.claim_next(self.worker_id)
        if job:
            self._run(job)
        return job is not None

    def _run(self, job):
        stop, done, mine = threading.Event(), threading.Event(), (job["id"], self.worker_id)
        self.running = (job["id"], stop)

        def beat():
            while not done.wait(5):
                if not self.jobs.heartbeat(*mine):
                    return stop.set()

        def log(type_, actor, data):
            if not self.jobs.emit(*mine, type_, actor, data):
                stop.set()
                raise Stopped()

        def learn(agent, step, task, reply):
            with self.db.tx():  # the log and the memory say the same
                kept = self.memory.learn(agent["id"], job["id"], task, reply["answer"], reply["remember"])
                log("output", "agent", {"step": step, "answer": reply["answer"], "remembered": kept})

        threading.Thread(target=beat, daemon=True).start()
        status = JobStatus.FAILED
        try:
            model = self._get_model()
            if model.target != job["target"]:
                return  # the visitor agreed to another address
            team = Team(job["team"], job["budget"], model.target, lambda _, prompt: model.chat(prompt), lambda a, task: self.memory.recall(a["id"], task), learn, log, stop)
            if "answer" in team.run(job["goal"]):
                status = JobStatus.COMPLETED
        except Stopped:
            pass  # the job already has its last state
        except ModelError:
            pass
        finally:
            done.set()
            self.running = (None, None)
            self.jobs.finish(*mine, status)
