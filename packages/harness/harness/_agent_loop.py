"""Agents that share work out while they work. The models choose who does what; this code decides what they may do.

It knows nothing of jobs or the database: brain gives it what it needs, as functions.
"""
import threading
from concurrent.futures import ThreadPoolExecutor, wait

from ._llm_client import ModelError
from ._prompt import build_prompt, read_reply

LIMITS = {"calls": 30, "levels": 3, "rounds": 4, "parts": 4, "parallel": 3, "task": 4000}

LAST = "Your last answer, which was refused"


class Stopped(Exception):
    pass


class NoAnswer(Exception):
    pass


class Team:
    """chat(agent, prompt); recall(agent, task) -> notes; learn(agent, step, task, reply): saves the answer;
    log(type, actor, data): raises Stopped when the job is no longer ours; stop: a threading.Event;
    check(answer): what the final answer lacks, or None; gate(): waits for the person before the lead reads the parts."""

    def __init__(self, agents, budget, target, chat, recall, learn, log, stop, document="", rules=None, check=lambda _: None, gate=lambda: None):
        self.document, self.rules, self.check, self.gate = document, rules, check, gate
        self.agents, self.budget, self.target = agents, budget, target
        self.chat, self.recall, self.learn, self.log, self.stop = chat, recall, learn, log, stop
        self.lock = threading.Lock()
        self.used = self.held = 0  # every open step holds one call, for its answer
        self.given = set()

    def run(self, goal):
        self.calls = ThreadPoolExecutor(LIMITS["parallel"])
        self.held = 1
        try:
            self.log("operation", "fabric", {"kind": "delegation", "step": "1", "parent": None, "from": None, "to": self.agents[0]["name"], "task": goal})
            return self._work("1", self.agents[0], goal, [self.agents[0]["id"]])
        finally:
            self.calls.shutdown(wait=False, cancel_futures=True)

    def _free(self):
        return self.budget - self.used - self.held

    def _call(self, step, agent, prompt, notes):
        entry = {"kind": "model_call", "target": self.target, "effect": "read", "step": step, "notes": [n["id"] for n in notes]}
        call = self.calls.submit(self.chat, agent, prompt)
        while not wait([call], timeout=0.2).done:
            if self.stop.is_set():
                raise Stopped()
        try:
            reply = call.result()
        except ModelError:
            self.log("operation", "fabric", {**entry, "outcome": "failed"})
            raise
        self.log("operation", "fabric", {**entry, "outcome": "confirmed", **{k: reply[k] for k in ("model", "prompt_tokens", "completion_tokens")}})
        return reply["content"]

    def _work(self, step, agent, task, chain):
        """chain: the agents that wait for this step, and this one."""
        results, refused, parts, holding = [], [], 0, True
        try:
            notes = self.recall(agent, task)
            for turn in range(1, LIMITS["rounds"] + 1):
                with self.lock:
                    last = turn == LIMITS["rounds"] or self._free() < 1
                    may_ask = not last and agent["delegates"] and len(chain) < LIMITS["levels"] and self._free() >= 2
                    self.used += 1
                    if last:  # the call set aside for it
                        self.held -= 1
                        holding = False
                others = [a for a in self.agents if a["id"] not in chain] if may_ask else []
                reply = read_reply(self._call(step, agent, build_prompt(agent, task, notes, others, results, refused, self.document, self.rules if step == "1" else None), notes))
                lacks = reply and "answer" in reply and step == "1" and not last and self.check(reply["answer"])
                if lacks:
                    self._refuse(step, refused, lacks)
                    results = [r for r in results if r["task"] != LAST] + [{"agent": agent["name"], "task": LAST, "answer": reply["answer"]}]
                    continue
                if reply and "answer" in reply:
                    self.learn(agent, step, task, reply)
                    return {"agent": agent["name"], "task": task, "answer": reply["answer"]}
                if last:
                    raise NoAnswer("It asked for more help when it had to answer." if reply else "It gave no answer that could be read.")
                if not reply or not others:
                    # A model sometimes thinks and writes nothing: it is asked again while calls are left.
                    self._refuse(step, refused, "You cannot ask others now. Do the work yourself." if reply else "Your last reply was empty, cut, or not in the form asked for.")
                    continue
                todo = []
                for i, part in enumerate(reply["delegate"]):
                    to = next((a for a in self.agents if a["name"].lower() == part["to"].lower()), None)
                    reason = self._accept(i, to, part, chain)
                    if reason:
                        self._refuse(step, refused, reason)
                        if i >= LIMITS["parts"]:
                            break
                        continue
                    parts += 1
                    todo.append((f"{step}.{parts}", to, part["task"]))
                results += self._share(step, agent, todo, chain)
                if todo and step == "1":
                    self.gate()
        except (ModelError, NoAnswer) as error:
            self.log("error", "fabric", {"step": step, "description": str(error)})
            return {"agent": agent["name"], "task": task, "problem": str(error)}
        finally:
            if holding:
                with self.lock:
                    self.held -= 1

    def _accept(self, i, to, part, chain):
        """Sets a call aside for the part, or says why not."""
        if i >= LIMITS["parts"]:
            return f"Only {LIMITS['parts']} parts at a time."
        if not to:
            return f"There is no agent \"{part['to'][:40]}\"."
        if to["id"] in chain:
            return f"{to['name']} is already waiting for this work."
        if not 0 < len(part["task"]) <= LIMITS["task"]:
            return f"A task has 1 to {LIMITS['task']} characters."
        same = (to["id"], part["task"].lower())
        with self.lock:  # two agents must not take the same call
            if same in self.given:
                return f"{to['name']} already has this task."
            if self._free() < 1:
                return "There are no model calls left for another part."
            self.held += 1
            self.given.add(same)

    def _refuse(self, step, refused, reason):
        refused.append(reason)
        self.log("validation", "fabric", {"step": step, "refused": reason})

    def _share(self, step, agent, todo, chain):
        if not todo:
            return []

        def do(part):
            id_, to, task = part
            result = self._work(id_, to, task, chain + [to["id"]])
            if "problem" in result:
                with self.lock:
                    self.given.discard((to["id"], task.lower()))  # what failed can be asked again
            return result

        for id_, to, task in todo:
            self.log("operation", "agent", {"kind": "delegation", "step": id_, "parent": step, "from": agent["name"], "to": to["name"], "task": task})
        with ThreadPoolExecutor(len(todo)) as pool:
            return list(pool.map(do, todo))
