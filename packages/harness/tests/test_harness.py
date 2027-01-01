"""python3 -m unittest discover -s packages/harness/tests"""
import json
import os
import sqlite3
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

    def chat(self, prompt, model=""):
        name, data = prompt.split(".")[0].removeprefix("You are "), json.loads(prompt.splitlines()[-1])
        with self.lock:
            self.seen.append((name, data, prompt))
            self.models = {**getattr(self, "models", {}), name: model}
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

    def run_job(self, brain, goal="Plan the visit", budget=10, **more):
        id_ = brain.start(goal, budget, brain._model.target, **more)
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

    def test_remembers_its_work_alone_and_shares_facts_with_their_origin(self):
        brain = self.brain(self.lead(give(("Analyst", "Compare the pump suppliers Norte and Sur")), lambda _: answer("Norte", "Reports go to Marta", "Password: hunter2")))
        job = self.run_job(brain, "Which pump supplier is better?")
        self.assertEqual(job["steps"][0]["remembered"], ["Reports go to Marta"])  # the password is not kept
        lead, analyst, critic, _ = (a["notes"] for a in brain.info()["agents"])
        self.assertEqual([n["kind"] for n in lead], ["work"])
        self.assertEqual([(n["author"], n["kind"], n["text"], n["goal"]) for n in brain.info()["shared"]], [("Lead", "fact", "Reports go to Marta", "Which pump supplier is better?")])
        self.assertEqual([n["text"] for n in analyst], ["Asked: Compare the pump suppliers Norte and Sur\nAnswered: Analyst did Compare the pump suppliers Norte and Sur"])
        self.assertEqual(critic, [])

        again = self.brain(self.lead(give(("Analyst", "Check the pump suppliers again"), ("Critic", "Check the pump suppliers again"), ("Writer", "Write a poem"))))  # another process, the same project
        self.run_job(again, "Something else")
        seen = {n: d for n, d, _ in again._model.seen}
        self.assertTrue(all(d["team_notes_not_checked"] == [{"from": "Lead", "note": "Reports go to Marta"}] and d["your_notes"] == [] for _, d, _ in again._model.seen))
        self.assertIn("Norte and Sur", seen["Analyst"]["your_past_work_not_checked"][0])
        self.assertNotIn("Norte", "".join(p for n, _, p in again._model.seen if n != "Analyst"))  # past work is not shared
        self.assertEqual(seen["Critic"]["your_past_work_not_checked"], [])

        again.delete(job["id"])
        self.assertEqual([n["text"] for n in again.info()["agents"][ANALYST]["notes"] if "Norte" in n["text"]], [])  # its work goes with it
        self.assertEqual([(n["text"], n["goal"]) for n in again.info()["shared"]], [("Reports go to Marta", None)])  # a fact stays, without its origin
        again.forget(None, again.info()["shared"][0]["id"])
        self.assertEqual(again.info()["shared"], [])

    def test_memory_is_bounded_and_the_visitors_notes_stay(self):
        brain = self.brain(lambda *_: "")
        lead = brain._team()[LEAD]["id"]
        brain.add_note(lead, "Mine")
        brain.add_note(None, "Ours")
        for i in range(210):
            brain.memory.learn(brain._team()[LEAD], "j", f"task {i}", "a", [f"fact {i}"])
        notes, shared = brain.info()["agents"][LEAD]["notes"], brain.info()["shared"]
        self.assertEqual((len(notes), notes[0]["text"]), (201, "Mine"))
        self.assertEqual((len(shared), shared[0]["author"], shared[0]["text"], shared[1]["text"]), (21, "You", "Ours", "fact 190"))
        for who, text in ((lead, " mine "), (None, "OURS")):
            with self.assertRaises(ValueError):
                brain.add_note(who, text)
        for secret in ("the api key is abc", "sk-abcdefghijkl", "postgresql://user:pw@host/db", "Contraseña: gato"):
            self.assertIsNone(brain.memory.add(lead, "person", secret), secret)
            self.assertIsNone(brain.memory.share("Lead", "fact", secret), secret)
        brain.save_team(brain._team()[1:])
        self.assertEqual(brain.db.connection.execute("SELECT count(*) FROM notes").fetchone()[0], 0)

    def test_an_answer_that_breaks_the_visitors_rules_is_asked_again(self):
        turns = ["short", "now it has QK-12 in it"]
        brain = self.brain(lambda name, data: answer(turns.pop(0)))
        job = self.run_job(brain, required="QK-12\n\nQK-12", minimum=4)
        self.assertEqual((job["answer"], job["required"], job["steps"][0]["refused"]), ("now it has QK-12 in it", ["QK-12"], ["Your answer must have these exact words: QK-12"]))
        self.assertEqual(brain._model.seen[1][1]["results"][0]["answer"], "short")
        self.assertEqual([n["text"] for n in brain.info()["agents"][LEAD]["notes"]], ["Asked: Plan the visit\nAnswered: now it has QK-12 in it"])
        job = self.run_job(self.brain(lambda *_: answer("no")), budget=2, minimum=5)  # it never obeys: the limit holds
        self.assertEqual((job["status"], job["answer"], job["use"]["calls"]), ("COMPLETED", "no", 2))

    def test_waits_for_the_visitor_before_the_final_answer(self):
        for choice in ("approve", "cancel"):
            brain, window = self.brain(self.lead(give(("Analyst", "costs")))), self.brain(lambda *_: "")
            id_ = brain.start("Plan", 10, brain._model.target, approve=True)
            work = threading.Thread(target=brain.run_next)
            work.start()
            for _ in range(100):
                if brain.job(id_)["waiting"]:
                    break
                time.sleep(0.05)
            self.assertEqual(len(brain._model.seen), 2)
            getattr(window, choice)(id_)  # from another window of the same project
            work.join(5)
            self.assertFalse(work.is_alive())
            job = brain.job(id_)
            self.assertEqual((job["status"], len(brain._model.seen), job["waiting"]), ("COMPLETED", 3, False) if choice == "approve" else ("CANCELLED", 2, False))
            with self.assertRaises(ValueError):
                brain.approve(id_)

    def test_each_agent_can_use_another_model_of_the_same_service(self):
        brain = self.brain(self.lead(give(("Analyst", "costs"))))
        brain.save_team([{**a, "model": "big" if a["name"] == "Analyst" else ""} for a in brain._team()])
        self.run_job(brain)
        self.assertEqual(brain._model.models, {"Lead": "", "Analyst": "big"})

    def test_every_agent_reads_the_document_and_the_record_has_only_its_hash(self):
        brain = self.brain(self.lead(give(("Analyst", "costs"))))
        job = self.run_job(brain, document="The bus is 300 euros.")
        self.assertTrue(all(d["document"] == "The bus is 300 euros." for _, d, _ in brain._model.seen))
        self.assertNotIn("300", json.dumps(job))
        self.assertEqual(job["events"][0]["data"]["document"]["characters"], 21)
        self.assertEqual(brain.job(job["id"], True)["document"], "The bus is 300 euros.")
        self.assertEqual([j["id"] for j in brain.history()], [job["id"]])

    def test_a_project_of_before_opens_with_its_memory(self):
        folder = Path(self.project, ".fabric/harness")
        folder.mkdir(parents=True)
        old = sqlite3.connect(folder / "harness.db")
        old.executescript("""
CREATE TABLE agents (id TEXT PRIMARY KEY, position INTEGER NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, delegates INTEGER NOT NULL);
CREATE TABLE notes (id INTEGER PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE, job_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('person', 'fact', 'work')), text TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE jobs (id TEXT PRIMARY KEY, goal TEXT NOT NULL, budget INTEGER NOT NULL, team TEXT NOT NULL, target TEXT NOT NULL, status TEXT NOT NULL, worker_id TEXT, lease_expires_at REAL, created_at TEXT NOT NULL);
INSERT INTO agents VALUES ('a', 0, 'Solo', 'Works.', 1);
INSERT INTO notes VALUES (1, 'a', 'j', 'fact', 'Reports go to Marta', 'x');
INSERT INTO jobs VALUES ('j', 'Old goal', 5, '[{"id":"a","name":"Solo","role":"Works.","delegates":true}]', 'https://model.test', 'QUEUED', NULL, NULL, 'x');""")
        old.close()
        brain = self.brain(lambda *_: answer("done"))
        brain.jobs._emit(brain.db.connection, "j", "envelope", "fabric", {"goal": "Old goal", "budget": 5, "agents": [{"id": "a", "name": "Solo"}]})
        self.assertTrue(brain.run_next())  # one that was waiting goes on
        self.assertEqual((brain.job("j")["answer"], brain._model.seen[0][1]["your_notes"]), ("done", ["Reports go to Marta"]))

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

        lines = [f"line {i} \"ñ\" nothing to see" for i in range(20_000)]
        lines[0], lines[12_345] = "part,price", "QK-12,42.50"
        notes = [{"kind": "team", "author": "Lead", "text": "ñ" * 300}] * 40 + [{"kind": "work", "text": "w" * 600}] * 3
        prompt = build_prompt(agent, "Price of QK-12? " + "ñ" * 3900, notes, [], [{"agent": "B", "task": "t", "answer": "\"\n" * 9000}] * 4, [], "\n".join(lines))
        data = json.loads(prompt.splitlines()[-1])
        self.assertLessEqual(len(json.dumps(prompt, ensure_ascii=False).encode()), ROOM)
        self.assertTrue(data["document"].startswith("part,price\n") and "\n[...]\n" in data["document"] and "QK-12,42.50\n" in data["document"] and data["document_is_cut"])
        self.assertGreater(len(data["document"]), 5000)
        self.assertGreater(len(data["team_notes_not_checked"]), 3)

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
