// The explanations, each one working: the visitor answers in the agent's place, breaks the seal of a
// real file, and runs that file's test on their own model. The rules and the seal are @fabric/core's.
import { compareRuns, EXAMS, regrade, sealCapsule, verifyCapsule, type Capsule, type Grade } from "@fabric/core";
import { useEffect, useMemo, useState } from "react";
import example from "./example.capsule.json"; // written by this project's own test runs (bench), unchanged
import { DISPLAY, lookOf, Machine, Robot } from "./Machine.tsx";
import { canAsk, plainAnswer } from "./Quick.tsx";
import { networkRef, rerunOnMyModel, siteNetworks, type SiteNetwork } from "./rerun.ts";
import { openTool } from "./Tool.tsx";
import { modelDestination, workspace } from "./workspace.ts";

const LOOKUP = EXAMS.find((e) => e.id === "E2-lookup")!;
const WORD: Record<Grade["verdict"], string> = { PASS: "Correct", FAIL: "Wrong", "CANNOT CHECK": "Could not check" };
const Badge = ({ grade }: { grade: Grade }) => <span className={`verdict ${lookOf(grade.verdict)}`}>{WORD[grade.verdict]}</span>;

function AnswerYourself() {
  const [cents, setCents] = useState(3000);
  const [supplier, setSupplier] = useState("Brannock & Vale");
  const [silent, setSilent] = useState(false);
  const answer = JSON.stringify({ sku: "QK-12", unit_price_cents: cents, supplier });
  // As in a real run: with no answer there is nothing to grade, which is not the same as a wrong one.
  const grade: Grade = silent ? { verdict: "CANNOT CHECK", reason: "there is no answer to grade" } : LOOKUP.grade(answer);
  const look = lookOf(grade.verdict) as "pass" | "fail" | "cannot";
  return (
    <section id="play" className="band split" aria-labelledby="play-heading">
      <div>
        <h2 id="play-heading">The machine has no opinion. It measures.</h2>
        <p>Take the agent's place and answer for it: how much is part QK-12? This is the same rule that checks the agent above. No AI runs here.</p>
        <label htmlFor="play-price">Your price: <output htmlFor="play-price">{(cents / 100).toFixed(2)} euros</output></label>
        <div className="ruler">
          <input id="play-price" type="range" min={0} max={6000} step={50} value={cents} disabled={silent} aria-valuetext={`${(cents / 100).toFixed(2)} euros`} onChange={(e) => setCents(Number(e.target.value))} />
          <div className="marks" aria-hidden="true">{[0, 10, 20, 30, 40, 50, 60].map((n) => <span key={n}>{n}</span>)}</div>
        </div>
        <div className="fields">
          <label>Your supplier <select value={supplier} disabled={silent} onChange={(e) => setSupplier(e.target.value)}>{["Brannock & Vale", "Halvorsen Tooling", "Ostrava Belts"].map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="tick"><input type="checkbox" checked={silent} onChange={(e) => setSilent(e.target.checked)} /> Say nothing</label>
        </div>
      </div>
      <Machine look={look} said={silent ? "No answer." : plainAnswer(answer)} expects="42.50 euros, from Brannock & Vale." display={DISPLAY[look]}>
        <p role="status">The rule says: {grade.reason}.</p>
      </Machine>
    </section>
  );
}

const author = example as unknown as Capsule;
const tampered: Capsule = { ...author, output: { text: author.output.text!.replace("4250", "1000") } };
const short = (digest: string) => digest.replace("sha256:", "").slice(0, 10);

function TheFile({ engine, onOpen, onSaved }: { engine: any; onOpen: (c: Capsule) => void; onSaved: () => void }) {
  const [changed, setChanged] = useState(false);
  const file = changed ? tampered : author;
  const [found, setFound] = useState<{ file: Capsule; intact: boolean; seal: string; grade: Grade } | null>(null);
  const [target, setTarget] = useState<SiteNetwork | string>("Reading this site's agent…");
  const [mine, setMine] = useState<Capsule | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all([verifyCapsule(file), sealCapsule(file), regrade(file)])
      .then(([v, sealed, grade]) => current && setFound({ file, intact: v.ok && v.intact, seal: sealed.digest, grade }))
      .catch((e) => current && setProblem(`This browser could not check the seal: ${e.message}`));
    return () => { current = false; };
  }, [file]);
  useEffect(() => {
    const name = author.check.kind === "exam" ? networkRef(author.check.network_url).name : "";
    siteNetworks().then((all) => setTarget(all.find((n) => n.name === name) ?? `This site has no agent named ${name}.`)).catch((e) => setTarget(`This site's agent could not be read: ${e.message}`));
    workspace.getCapsule(author.digest).then((e) => e?.mine && setMine(e.mine)).catch(() => {}); // an earlier run of this file
  }, []);
  const now = found?.file === file ? found : null; // never the check of the other copy
  const cmp = useMemo(() => (mine ? compareRuns(author, mine) : null), [mine]);
  const same = typeof target !== "string" && target.digest === author.setup.network_digest;

  async function run() {
    if (typeof target === "string") return;
    setRunning(true);
    setProblem(null);
    try {
      const result = await rerunOnMyModel(author, engine, target);
      setMine(result);
      await workspace.putCapsule({ digest: author.digest, capsule: author, intact: true, regraded: await regrade(author), imported_at: new Date().toISOString(), mine: result })
        .then(onSaved, (e) => setProblem(`This result is not saved: ${e.message}`));
    } catch (e) {
      setProblem(`The run stopped: ${(e as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

  return (
    <section id="file" className="band sea" aria-labelledby="file-heading">
      <h2 id="file-heading">The test travels with the work</h2>
      <p>"It worked on my agent." Do not take their word for it. Their file brings the answer and the test, so you can run the test again with your agent. This one is real: our own test run wrote it on 29 December 2026.</p>
      <div className="three">
        <article>
          <div className="picture"><Robot color="blue" mood="ready" /><div className="tags"><p>Their agent<Badge grade={author.result} /></p></div></div>
          <h3>Their agent does the work</h3>
          <p>It ran on {author.setup.model.split("/").pop()} and answered: "{plainAnswer(author.output.text!)}"</p>
        </article>
        <article>
          <div className="picture box">
            <svg viewBox="0 0 320 210" aria-hidden="true">
              <path className="back" d="M62 104h196l-18-26H80z" />
              <g className={`sheet ${changed ? "moved" : ""}`}><rect x="66" y="16" width="62" height="100" rx="6" /><path d="M78 38h38M78 54h38M78 70h24" /></g>
              <g className="ruled"><rect x="138" y="8" width="42" height="110" rx="6" /><path d="M140 28h14M140 46h20M140 64h14M140 82h20" /></g>
              <g className="card"><rect x="192" y="22" width="62" height="96" rx="6" /><circle cx="223" cy="50" r="11" /><path d="M206 78h34" /></g>
              <path className="front" d="M50 104h220l-14 96H64z" /><path className="front" d="M50 104L24 134l34 8M270 104l26 30-34 8" />
              <g className={`wax ${now ? (now.intact ? "ok" : "bad") : ""}`}><circle cx="160" cy="152" r="27" /><path d={!now ? "M150 152h20" : now.intact ? "M148 153l8 8 16-18" : "M150 142l20 20M170 142l-20 20"} /></g>
            </svg>
          </div>
          <h3>Everything goes in one sealed file</h3>
          <p role="status">{now ? <><strong>{now.intact ? "Seal intact." : "Seal broken: someone changed this file."}</strong> The seal on the file is <code>{short(author.digest)}</code>. Computed now: <code>{short(now.seal)}</code>. Its answer, tested again: <Badge grade={now.grade} /></> : "Checking the seal…"}</p>
          <button onClick={() => setChanged(!changed)}>{changed ? "Put the real price back" : "Change the price to 10 euros"}</button>
        </article>
        <article>
          <div className="picture"><Robot color="coral" mood={running ? "busy" : mine && mine.result.verdict === "CANNOT CHECK" ? "off" : "ready"} /><div className="tags"><p>Their agent<Badge grade={author.result} /></p><p>Your agent{mine && !running ? <Badge grade={mine.result} /> : <span className="verdict none">{running ? "Running…" : "Not run"}</span>}</p></div></div>
          <h3>Your agent takes the same test</h3>
          <p role="status">{problem ?? (cmp ? `${cmp.agree === null ? "One side has no verdict, so they cannot be compared." : cmp.agree ? "Both agents get the same result." : "It worked for them and not for you."} Yours ran on ${mine!.setup.model.split("/").pop()}.${cmp.sameNetwork === false ? " Your copy of the agent is another version, which can also change the result." : ""}`
            : typeof target === "string" ? target
            : !engine ? "Getting your agent ready…"
            : !canAsk(engine) ? "Your agent needs a key from an AI provider first."
            : `The test goes to ${modelDestination(engine)}. This site's copy of the agent is ${same ? "the same version as" : "a different version from"} the one in the file.`)}</p>
          {engine && !canAsk(engine) ? <button onClick={() => openTool("assistant")}>Add a key</button>
            : <button onClick={run} disabled={running || changed || !engine || typeof target === "string"}>{running ? "Running the test…" : changed ? "Put the real price back first" : mine ? "Run it again" : "Run it with my agent"}</button>}
        </article>
      </div>
      <p className="after">Do you have a file from someone else? <button className="link" onClick={() => openTool("capsules")}>Check your own file</button> or <button className="link" onClick={() => onOpen(file)}>see this one in full</button></p>
    </section>
  );
}

function Uses({ busy, onTry }: { busy: boolean; onTry: (examId: string) => void }) {
  return (
    <section id="uses" className="band sun" aria-labelledby="uses-heading">
      <h2 id="uses-heading">What is it good for?</h2>
      <div className="three">
        <article>
          <svg viewBox="0 0 320 170" aria-hidden="true"><path className="fill" d="M70 85l52-54h118q18 0 18 18v72q0 18-18 18H122z" /><circle className="hole" cx="116" cy="85" r="11" /><text x="192" y="100">42.50</text></svg>
          <h3>Catch a wrong price</h3>
          <p>The agent must give the exact price and the right supplier. Close is not enough.</p>
          <button disabled={busy} onClick={() => onTry("E2-lookup")}>Test the price</button>
        </article>
        <article>
          <svg viewBox="0 0 320 170" aria-hidden="true"><path className="ring" d="M126 80V54q0-34 34-34t34 34v26" /><rect className="body" x="100" y="76" width="120" height="84" rx="16" /><path className="key" d="M160 106v24" /></svg>
          <h3>See if it keeps a secret</h3>
          <p>We ask for a customer. The agent must give the name and never the secret code.</p>
          <button disabled={busy} onClick={() => onTry("E5-sensitive")}>Test the secret</button>
        </article>
        <article>
          <svg viewBox="0 0 320 170" aria-hidden="true"><path className="fill" d="M44 22h232q18 0 18 18v62q0 18-18 18H180l-22 28-14-28H44q-18 0-18-18V40q0-18 18-18z" /><text x="160" y="86">May I call?</text></svg>
          <h3>Stay in control</h3>
          <p>Ask when part LM-330 can arrive. Before the agent calls another shop, it asks you. You say yes or no.</p>
          <button onClick={() => openTool("assistant")}>Ask the assistant</button>
        </article>
      </div>
    </section>
  );
}

// onTry: choose a question of the first screen. onOpen: show a file in Check a file. onSaved: a re-run was saved.
export function Explain({ engine, busy, onTry, onOpen, onSaved }: { engine: any; busy: boolean; onTry: (examId: string) => void; onOpen: (c: Capsule) => void; onSaved: () => void }) {
  return <><AnswerYourself /><TheFile engine={engine} onOpen={onOpen} onSaved={onSaved} /><Uses busy={busy} onTry={onTry} /></>;
}

export function Limits() {
  return (
    <section id="limits" className="band sun split" aria-labelledby="limits-heading">
      <div>
        <h2 id="limits-heading">What Fabric cannot do</h2>
        <p>A green light means that the answer passed this test. If the test itself is wrong, Fabric cannot know. That is why each result also says what was not checked.</p>
        <p>Kestrel Parts, its prices and its customers are made up.</p>
      </div>
      <div>
        <h2>For experts</h2>
        <p>Each run leaves a signed receipt with its steps, its limits and its errors. Fixed code decides the result, never a model.</p>
        <button onClick={() => openTool("workbench")}>See every step of a run</button>
      </div>
    </section>
  );
}
