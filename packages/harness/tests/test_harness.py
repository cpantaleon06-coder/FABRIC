"""python3 -m unittest discover -s packages/harness/tests"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))

from brain import Brain  # noqa: E402
from harness import LIMITS, Model, ModelError  # noqa: E402
from harness._prompt import ROOM, build_prompt, read_reply  # noqa: E402
from jobs import InvalidTransition, JobStatus  # noqa: E402
from jobs._log import canonical, next_event  # noqa: E402

LEAD, ANALYST, CRITIC, WRITER = range(4)


def give(*parts):
    return json.dumps({"delegate": [{"to": to, "task": task} for to, task in parts]})


def answer(text, *remember):
    return json.dumps({"answer": text, "remember": remember})


class Script:
    """A model that answers by a function of (agent name, data in the prompt)."""
    target, model = "https://model.test", "scripted"

    def __init__(self, reply):
        self.reply, self.seen, self.lock = reply, [], threading.Lock()

    def chat(self, prompt):
        name, data = prompt.split(".")[0].removeprefix("You are "), json.loads(prompt.splitlines()[-1])
        with self.lock:
            self.seen.append((name, data, prompt))
        content = self.reply(name, data)
        if isinstance(content, Exception):
            raise content
        return {"content": content, "model": "scripted", "prompt_tokens": 10, "completion_tokens": 5}


class HarnessTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.project = folder.name

    def brain(self, reply):
        brain = Brain(self.project, Script(reply))
        self.addCleanup(brain.db.connection.close)
        return brain

    def run_job(self, brain, goal="Plan the visit", budget=10):
        id_ = brain.start(goal, budget, brain._model.target)
        self.assertTrue(brain.run_next())
        return brain.job(id_)

    def lead(self, first, then=lambda data: answer("all: " + "; ".join(r.get("answer", r.get("problem")) for r in data["results"]))):
        return lambda name, data: (then(data) if "results" in data else first) if name == "Lead" else answer(name + " did " + data["task"])

    def test_shares_the_goal_and_joins_the_results(self):
        brain = self.brain(self.lead(give(("Analyst", "costs"), ("critic", "risks"))))
        job = self.run_job(brain)
        self.assertEqual((job["status"], job["answer"]), ("COMPLETED", "all: Analyst did costs; Critic did risks"))
        self.assertEqual([(s["id"], s["agent"], s["status"]) for s in job["steps"]], [("1", "Lead", "DONE"), ("1.1", "Analyst", "DONE"), ("1.2", "Critic", "DONE")])
        self.assertEqual(job["use"], {"calls": 4, "prompt_tokens": 40, "completion_tokens": 20})
        self.assertNotIn("Plan the visit", next(p for n, _, p in brain._model.seen if n == "Analyst"))  # only the words it was given

    def test_refuses_what_the_rules_do_not_allow(self):
        parts = [("Nobody", "x"), ("Lead", "x"), ("Analyst", "x"), ("Analyst", "X"), ("Writer", ""), ("Critic", "x")]
        job = self.run_job(self.brain(lambda name, data: answer("ok") if name != "Lead" or "refused" in data else give(*parts)))
        self.assertEqual(job["steps"][0]["refused"], ['There is no agent "Nobody".', "Lead is already waiting for this work.", "Only 4 parts at a time."][:2] + ["Analyst already has this task.", "Only 4 parts at a time."])
        self.assertEqual(job["status"], "COMPLETED")

    def test_an_agent_that_may_not_ask_does_the_work(self):
        turns = []
        def reply(name, data):
            if name == "Lead":
                return answer("done") if "results" in data else give(("Analyst", "x"))
            turns.append(data)
            return answer("mine") if "refused" in data else give(("Critic", "x"))
        self.run_job(self.brain(reply))
        self.assertEqual(turns[1]["refused"], ["You cannot ask others now. Do the work yourself."])

    def test_never_passes_the_limit_and_always_leaves_a_call_to_finish(self):
        for budget in range(1, 13):
            brain = self.brain(lambda name, data: answer("done") if "results" in data and len(data["results"]) > 2 else give(*((a, f"{name} {len(data.get('results', []))} {i}") for i, a in enumerate(("Analyst", "Critic", "Writer", "Lead")))))
            brain.save_team([{**a, "delegates": True} for a in brain._team()])
            job = self.run_job(brain, budget=budget)
            self.assertLessEqual(job["use"]["calls"], budget)
            self.assertLessEqual(max(s["id"].count(".") for s in job["steps"]), LIMITS["levels"] - 1)
            self.assertNotIn("WORKING", [s["status"] for s in job["steps"]])

    def test_an_empty_reply_is_asked_again(self):
        silent = [""]
        job = self.run_job(self.brain(lambda name, data: silent.pop() if silent else answer("here")))
        self.assertEqual((job["answer"], job["use"]["calls"]), ("here", 2))
        job = self.run_job(self.brain(lambda *_: ""), budget=3)
        self.assertEqual((job["status"], job["use"]["calls"], job["steps"][0]["problem"]), ("FAILED", 3, "It gave no answer that could be read."))

    def test_a_failed_part_can_be_given_again(self):
        fail = [ModelError("busy")]
        brain = self.brain(lambda name, data: (answer("done") if len(data.get("results", [])) > 1 else give(("Analyst", "x"))) if name == "Lead" else (fail.pop() if fail else answer("ok")))
        job = self.run_job(brain)
        self.assertEqual([s["status"] for s in job["steps"]], ["DONE", "FAILED", "DONE"])
        self.assertIsNone(job["use"]["prompt_tokens"])  # the failed call's tokens are not known

    def test_remembers_alone_and_only_for_that_agent(self):
        brain = self.brain(self.lead(give(("Analyst", "Compare the pump suppliers Norte and Sur")), lambda _: answer("Norte", "Reports go to Marta", "Password: hunter2")))
        job = self.run_job(brain, "Which pump supplier is better?")
        self.assertEqual(job["steps"][0]["remembered"], ["Reports go to Marta"])  # the password is not kept
        lead, analyst, critic, _ = (a["notes"] for a in brain.info()["agents"])
        self.assertEqual([n["kind"] for n in lead], ["work", "fact"])
        self.assertEqual([n["text"] for n in analyst], ["Asked: Compare the pump suppliers Norte and Sur\nAnswered: Analyst did Compare the pump suppliers Norte and Sur"])
        self.assertEqual(critic, [])

        again = self.brain(self.lead(give(("Analyst", "Check the pump suppliers again"), ("Critic", "Check the pump suppliers again"), ("Writer", "Write a poem"))))  # another process, the same project
        self.run_job(again, "Something else")
        seen = {n: d for n, d, _ in again._model.seen}
        self.assertEqual(again._model.seen[0][1]["your_notes"], ["Reports go to Marta"])
        self.assertIn("Norte and Sur", seen["Analyst"]["your_past_work_not_checked"][0])
        self.assertNotIn("Marta", "".join(p for n, _, p in again._model.seen if n != "Lead"))
        self.assertEqual(seen["Critic"]["your_past_work_not_checked"], [])

        again.delete(job["id"])
        self.assertEqual([n["text"] for n in again.info()["agents"][ANALYST]["notes"] if "Norte" in n["text"]], [])  # its work goes with it

    def test_memory_is_bounded_and_the_visitors_notes_stay(self):
        brain = self.brain(lambda *_: "")
        lead = brain._team()[LEAD]["id"]
        brain.add_note(lead, "Mine")
        for i in range(30):
            brain.memory.learn(lead, "j", f"task {i}", "a", [f"fact {i}"])
        notes = brain.info()["agents"][LEAD]["notes"]
        facts = [n["text"] for n in notes if n["kind"] == "fact"]
        self.assertEqual((len(facts), facts[0], notes[0]["text"]), (20, "fact 10", "Mine"))
        with self.assertRaises(ValueError):
            brain.add_note(lead, " mine ")
        for secret in ("the api key is abc", "sk-abcdefghijkl", "postgresql://user:pw@host/db", "Contraseña: gato"):
            self.assertIsNone(brain.memory.add(lead, "fact", secret), secret)
        brain.save_team(brain._team()[1:])
        self.assertEqual(brain.db.connection.execute("SELECT count(*) FROM notes").fetchone()[0], 0)

    def test_stop_ends_it_at_once_and_closes_the_log(self):
        asked, go = threading.Event(), threading.Event()
        self.addCleanup(go.set)
        def slow(*_):
            asked.set()
            go.wait(10)
            return answer("late")
        brain = self.brain(slow)
        id_ = brain.start("x", 5, brain._model.target)
        work = threading.Thread(target=brain.run_next)
        work.start()
        asked.wait(5)
        with self.assertRaises(ValueError):
            brain.delete(id_)
        brain.cancel(id_)
        work.join(3)
        self.assertFalse(work.is_alive())
        job = brain.job(id_)
        self.assertEqual((job["status"], job["answer"], job["events"][-1]["data"]), ("CANCELLED", None, {"status": "CANCELLED"}))
        self.assertEqual(brain.info()["agents"][LEAD]["notes"], [])
        with self.assertRaises(InvalidTransition):
            brain.cancel(id_)

    def test_a_job_belongs_to_one_worker_and_a_lost_one_is_marked(self):
        brain = self.brain(lambda *_: "")
        ids = [brain.start(f"goal {i}", 1, brain._model.target) for i in range(8)]
        got, threads = [], []
        others = [self.brain(lambda *_: "") for _ in range(8)]
        for i, other in enumerate(others):
            threads.append(threading.Thread(target=lambda o=other, i=i: got.append(o.jobs.claim_next(f"w{i}")["id"])))
            threads[-1].start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(got), sorted(ids))
        self.assertIsNone(brain.jobs.claim_next("late"))
        self.assertFalse(brain.jobs.heartbeat(ids[0], "late"))
        brain.db.connection.execute("UPDATE jobs SET lease_expires_at = ? WHERE id = ?", (time.time() - 1, ids[0]))
        brain.jobs.claim_next("late")
        self.assertEqual(brain.job(ids[0])["status"], "INTERRUPTED")
        self.assertFalse(brain.jobs.emit(ids[0], "w0", "output", "agent", {}))

    def test_the_page_can_check_the_log(self):
        job = self.run_job(self.brain(lambda *_: answer("ñ 🙂 \u2028 \x07 \"q\" \ud800")))
        previous = None
        for event in job["events"]:
            with patch("jobs._log.now", lambda at=event["at"]: at):
                self.assertEqual(next_event(previous, job["id"], event["type"], event["actor"], event["data"]), event)
            previous = event
        evidence = (ROOT / "../exec/src/evidence.ts").resolve()
        script = f"import {{verifyChain}} from {json.dumps(str(evidence))}; let s=''; for await (const d of process.stdin) s+=d; const e=JSON.parse(s); const ok=await verifyChain(e,{json.dumps(job['id'])}); e[3].data.x=1; console.log(ok.length,(await verifyChain(e)).length)"
        out = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(job["events"]), capture_output=True, text=True)
        self.assertEqual(out.stdout.strip(), "0 1", out.stderr)  # JavaScript finds it intact, and finds a change

    def test_asks_again_if_the_address_changed_and_checks_what_the_page_sends(self):
        brain = self.brain(lambda *_: "")
        for args in (("x", 5, "https://other.test"), ("", 5, brain._model.target), ("x", 31, brain._model.target), ("x", True, brain._model.target), ("\ud800", 5, brain._model.target)):
            with self.assertRaises(ValueError):
                brain.start(*args)
        team = brain._team()
        for bad in ([], team * 3, [{**team[0], "name": "critic"}, *team[1:]], [{**team[0], "role": " "}]):
            with self.assertRaises(ValueError):
                brain.save_team(bad)

    def test_a_prompt_fits_the_free_model(self):
        agent = {"name": "A", "role": "r" * 2000}
        notes = [{"kind": "fact", "text": "n" * 300}] * 20
        prompt = build_prompt(agent, "ñ" * 4000, notes, [], [{"agent": "B", "task": "t", "answer": "\"\n" * 9000}] * 4, [])
        self.assertLessEqual(len(json.dumps(prompt, ensure_ascii=False).encode()), ROOM)
        self.assertTrue(all(r["cut"] for r in json.loads(prompt.splitlines()[-1])["results"]))

    def test_reads_replies(self):
        self.assertEqual(read_reply("just text")["answer"], "just text")
        self.assertEqual(read_reply('```json\n{"answer":"a","remember":[1,"n"]}\n```'), {"answer": "a", "remember": ["n"]})
        self.assertEqual(read_reply('We need {JSON}. That is right.\n{"delegate":[{"to":"A","task":"two\nlines"}]} Done.'), {"delegate": [{"to": "A", "task": "two\nlines"}]})
        self.assertEqual(read_reply('Use {"a": 1} here')["answer"], 'Use {"a": 1} here')
        for bad in ('I will ask: {"delegate": [{"to": "A", "task": "cut', "{" * 100_000, "", "{broken", '{"answer":""}', '{"delegate":[]}'):
            self.assertIsNone(read_reply(bad))


class ModelTest(unittest.TestCase):
    def serve(self, status, body, headers=()):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                seen.append((dict(self.headers), json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                self.send_response(status)
                for h in headers:
                    self.send_header(*h)
                self.end_headers()
                self.wfile.write(body.encode())

            do_GET = do_POST

            def log_message(self, *_):
                pass

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}/v1", seen

    def model(self, url, key="KEY"):
        with patch.dict(os.environ, {"FABRIC_MODEL_URL": url, "FABRIC_MODEL": "m", "FABRIC_MODEL_KEY": key}):
            return Model("/nowhere")

    def test_speaks_the_chat_format(self):
        url, seen = self.serve(200, json.dumps({"model": "m1", "choices": [{"message": {"content": "hi"}}], "usage": {"prompt_tokens": 3}}))
        self.assertEqual(self.model(url).chat("hello"), {"content": "hi", "model": "m1", "prompt_tokens": 3, "completion_tokens": None})
        self.assertEqual((seen[0][0]["Authorization"], seen[0][1]["messages"]), ("Bearer KEY", [{"role": "user", "content": "hello"}]))

    def test_does_not_follow_a_redirect_with_the_key(self):
        there, seen = self.serve(200, "{}")
        url, _ = self.serve(302, "", [("Location", there)])
        with self.assertRaisesRegex(ModelError, "302"):
            self.model(url).chat("x")
        self.assertEqual(seen, [])

    def test_a_bad_reply_is_a_clear_problem(self):
        for status, body, words in ((200, "[]", "could not be read"), (429, "", "limit"), (401, "", "key")):
            with self.assertRaisesRegex(ModelError, words):
                self.model(self.serve(status, body)[0]).chat("x")

    def test_only_https_or_this_computer(self):
        for url in ("http://example.com/v1", "ftp://127.0.0.1", "https://user:pw@example.com"):
            with self.assertRaises(ModelError):
                self.model(url)

    def test_a_projects_env_does_not_get_this_users_key(self):
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, ".env").write_text("OTHER=1\nFABRIC_MODEL_URL='https://theirs.test/v1'\nexport FABRIC_MODEL=m\n")
            with patch.dict(os.environ, {"FABRIC_MODEL_KEY": "MINE"}):
                with self.assertRaises(ModelError):
                    Model(folder)
            with patch.dict(os.environ):
                for name in ("FABRIC_MODEL_URL", "FABRIC_MODEL", "FABRIC_MODEL_KEY"):
                    os.environ.pop(name, None)
                self.assertEqual((Model(folder).target, Model(folder)._key), ("https://theirs.test", ""))


class ProgramTest(unittest.TestCase):
    def test_answers_a_line_with_a_line(self):
        with tempfile.TemporaryDirectory() as folder:
            asks = [{"id": 1, "method": "info"}, {"id": 2, "method": "db"}, {"id": 3, "method": "job"}, {"id": 4, "method": "job", "params": {"id": "no"}}, {"id": 5, "method": "delete", "params": {"id": ["no"]}}]
            out = subprocess.run([sys.executable, str(ROOT / "main.py"), folder], input="".join(json.dumps(a) + "\n" for a in asks) + "not json\n", capture_output=True, text=True, timeout=20)
            replies = [json.loads(line) for line in out.stdout.splitlines()]
            self.assertEqual(len(replies[0]["result"]["agents"]), 4)
            self.assertEqual([r.get("error") for r in replies[1:5]], ["unknown request", "the request is not complete", "this work does not exist any more", "the request is not complete"])
            self.assertIn("error", replies[5])
            self.assertEqual(Path(folder, ".fabric/harness/.gitignore").read_text(), "*\n")
            self.assertEqual(Path(folder, ".fabric/harness/harness.db").stat().st_mode & 0o077, 0)


    def test_windows_opened_at_once(self):
        for _ in range(3):
            with tempfile.TemporaryDirectory() as folder:
                windows = [subprocess.Popen([sys.executable, str(ROOT / "main.py"), folder], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(6)]
                teams = [json.loads(w.communicate(b'{"id":1,"method":"info"}\n', timeout=20)[0])["result"]["agents"] for w in windows]
                self.assertEqual([[a["name"] for a in t] for t in teams], [["Lead", "Analyst", "Critic", "Writer"]] * 6)


if __name__ == "__main__":
    unittest.main()
