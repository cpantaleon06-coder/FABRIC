"""Runs one job from start to finish, and answers the page. The only part that knows all the others."""
import json
import sys
import threading
import traceback
import uuid

from db import Db
from harness import LIMITS, Model, ModelError, Stopped, Team
from jobs import JobRepository, JobStatus, describe
from memory import NOTE, VISITOR, Memory

AGENTS, NAME, ROLE, GOAL, MODEL, DOCUMENT, REQUIRED = 8, 40, 2000, 8000, 160, 8_000_000, 2000
STARTER = [
    ("Lead", "Splits the goal, asks others for the parts they do better, and writes the final answer.", True),
    ("Analyst", "Works out facts, steps and numbers from what it is given, and says what is missing.", False),
    ("Critic", "Looks for errors, risks and gaps, and proposes a fix for each one.", False),
    ("Writer", "Turns material into short, clear text for the reader named in the task.", False),
]


def _text(value, most, what):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > most:
        raise ValueError(f"{what} needs 1 to {most} characters")
    try:
        value.encode()
    except UnicodeEncodeError:
        raise ValueError(f"{what} has a broken character") from None
    return value.strip()


def _maybe(value, most, what):
    return "" if value == "" else _text(value, most, what)


def _lacks(answer, options):
    """What a final answer does not have, decided by this code. The page shows the same."""
    missing = [p for p in options.get("required", []) if p not in answer]
    count, least = len(answer.split()), options.get("minimum", 1)
    if missing:
        return "Your answer must have these exact words: " + "; ".join(missing)
    return f"Your answer has {count} words. It needs {least} or more." if count < least else None


class Brain:
    def __init__(self, project, model=None):
        self.db = Db(project)
        self.jobs, self.memory = JobRepository(self.db), Memory(self.db)
        self.project, self._model = project, model
        self.worker_id, self.wake = str(uuid.uuid4()), threading.Event()
        self.running = (None, None)  # the job this process works on, and the event that stops it
        if not self._team():
            self._write_team([{"id": str(uuid.uuid4()), "name": n, "role": r, "delegates": d, "model": ""} for n, r, d in STARTER])

    def _get_model(self):
        return self._model or Model(self.project)

    # The team and what each agent remembers

    def _team(self):
        with self.db.tx() as c:
            return [{"id": r["id"], "name": r["name"], "role": r["role"], "delegates": bool(r["delegates"]), "model": r["model"]} for r in c.execute("SELECT * FROM agents ORDER BY position")]

    def _write_team(self, team):
        with self.db.tx() as c:
            marks = ",".join("?" * len(team))
            c.execute(f"DELETE FROM agents WHERE id NOT IN ({marks})", [a["id"] for a in team])  # their notes go too
            for i, a in enumerate(team):
                c.execute("INSERT INTO agents (id, position, name, role, delegates, model) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET position = excluded.position, name = excluded.name, role = excluded.role, delegates = excluded.delegates, model = excluded.model",
                          (a["id"], i, a["name"], a["role"], a["delegates"], a["model"]))

    def save_team(self, agents):
        if not isinstance(agents, list) or not 1 <= len(agents) <= AGENTS:
            raise ValueError(f"a team has 1 to {AGENTS} agents")
        team = [{"id": _text(a["id"], 100, "an id"), "name": _text(a["name"], NAME, "a name"), "role": _text(a["role"], ROLE, "what an agent does"), "delegates": a["delegates"] is True, "model": _maybe(a.get("model", ""), MODEL, "a model's name")} for a in agents]
        if len({a["name"].lower() for a in team}) < len(team) or len({a["id"] for a in team}) < len(team):
            raise ValueError("two agents have the same name")
        self._write_team(team)

    def add_note(self, agent, text):
        """agent: None for the whole team."""
        text = _text(text, NOTE, "a note")
        if not (self.memory.share(VISITOR, "person", text) if agent is None else self.memory.add(agent, "person", text)):
            raise ValueError("not saved: this note is already there, or it looks like a password or key")

    def forget(self, agent, note=None):
        if agent is None:
            self.memory.forget_shared(note)
        else:
            self.memory.forget(agent, note)

    def info(self):
        try:
            model = self._get_model()
            where = {"target": model.target, "model": model.model, "problem": None}
        except ModelError as error:
            where = {"target": None, "model": None, "problem": str(error)}
        return {**where, "agents": [{**a, "notes": self.memory.list(a["id"])} for a in self._team()], "shared": self.memory.list_shared(), "jobs": self.jobs.list_jobs()}

    # Jobs

    def start(self, goal, budget, allow, document="", required="", minimum=1, approve=False):
        """allow: the address the visitor agreed to. If it changed since, nothing is sent.
        required: exact words that the answer must have, one a line. approve: wait for the visitor before the final answer."""
        try:
            target = self._get_model().target
        except ModelError as error:
            raise ValueError(str(error)) from None
        if allow != target:
            raise ValueError("the model's address changed: agree to the new one")
        if type(budget) is not int or not 1 <= budget <= LIMITS["calls"]:
            raise ValueError(f"the limit is 1 to {LIMITS['calls']} model calls")
        if type(minimum) is not int or not 1 <= minimum <= 10_000:
            raise ValueError("the least number of words is 1 to 10000")
        phrases = list(dict.fromkeys(p.strip() for p in _maybe(required, REQUIRED, "the list of exact words").splitlines() if p.strip()))
        options = {"required": phrases, "minimum": minimum, "approve": approve is True}
        job_id = self.jobs.create_job(_text(goal, GOAL, "a goal"), budget, self._team(), target, _maybe(document, DOCUMENT, "the document"), options)
        self.wake.set()
        return job_id

    def job(self, id, document=False):
        """document: whether to send the visitor's document too. It can be long, and the page reads a job each second."""
        row, events = self.jobs.get_job(id, document)
        keys = ("id", "goal", "budget", "target", "status", "created_at") + (("document",) if document else ())
        return {**{"required": [], "minimum": 1, "approve": False}, **json.loads(row["options"]), **{k: row[k] for k in keys}, **describe(events), "events": events}

    def history(self):
        """The record of every job in the list, for the page to check and show."""
        return [self.job(j["id"]) for j in self.jobs.list_jobs()]

    def approve(self, id):
        self.jobs.approve(id)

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
                kept = self.memory.learn(agent, job["id"], task, reply["answer"], reply["remember"])
                log("output", "agent", {"step": step, "answer": reply["answer"], "remembered": kept})

        def gate():
            if not options.get("approve"):
                return
            log("review", "fabric", {"step": "1", "waiting": True})
            while self.jobs.waiting(job["id"]):
                if stop.wait(0.3):
                    raise Stopped()
            if not self.jobs.heartbeat(*mine):  # stopped while it waited, perhaps from another window
                raise Stopped()

        options = job["options"]
        rules = {k: v for k, v in (("answer_must_have_these_exact_words", options.get("required")), ("answer_needs_this_many_words", options.get("minimum", 1))) if v and v != 1}
        threading.Thread(target=beat, daemon=True).start()
        status = JobStatus.FAILED
        try:
            model = self._get_model()
            if model.target != job["target"]:
                return  # the visitor agreed to another address
            team = Team(job["team"], job["budget"], model.target, lambda a, prompt: model.chat(prompt, a.get("model", "")), lambda a, task: self.memory.recall(a["id"], task), learn, log, stop,
                        job["document"], rules, lambda answer: _lacks(answer, options), gate)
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
