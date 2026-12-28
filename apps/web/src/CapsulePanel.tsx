import { agentsOf, compareRuns, regrade, verifyCapsule, type Capsule, type Grade, type Verdict } from "@fabric/core";
import { useEffect, useRef, useState } from "react";
import { Ledger } from "./Ledger.tsx";
import { CannotRerun, rerunOnMyModel } from "./rerun.ts";
import { deleteEntry, getEntry, listEntries, putEntry, type Entry } from "./store.ts";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const short = (digest: string) => digest.replace("sha256:", "").slice(0, 12);

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  const cls = verdict === "PASS" ? "pass" : verdict === "FAIL" ? "fail" : "cannot";
  return <span className={`verdict ${cls}`}>{verdict}</span>;
}

function Cell({ title, grade, note }: { title: string; grade: Grade | null; note: string }) {
  return (
    <div className="cell">
      <h4>{title}</h4>
      {grade ? <VerdictBadge verdict={grade.verdict} /> : <span className="verdict none">Not run</span>}
      {grade && <p className="reason">{grade.reason}</p>}
      <p className="note">{note}</p>
    </div>
  );
}

function download(capsule: Capsule) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(capsule, null, 2) + "\n"], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${capsule.id}.capsule.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000); // revoking at once can cancel the download in some browsers
}

// Substitute one agent's model after your run fails. Nothing runs until the visitor approves
// exactly what changes.
function RepairForm({ entry, engine, agents, onChange }: { entry: Entry; engine: any; agents: string[]; onChange: () => void }) {
  const [agent, setAgent] = useState(agents[0] ?? "");
  const [model, setModel] = useState("");
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = entry.mine!;
  async function approve(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setProblem(null);
    try {
      await putEntry({ ...entry, repaired: await rerunOnMyModel(entry.capsule, engine, { agent, model: model.trim(), parent: mine }) });
      onChange();
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setRunning(false);
    }
  }
  return (
    <form className="repair" onSubmit={approve}>
      <h4>Repair</h4>
      <label>Agent <select value={agent} onChange={(e) => setAgent(e.target.value)}>{agents.map((a) => <option key={a}>{a}</option>)}</select></label>
      <label>Substitute model <input value={model} onChange={(e) => setModel(e.target.value)} required placeholder={engine?.publisherFundedLLM ? "@cf/openai/gpt-oss-120b" : "a model your provider offers"} /></label>
      <p className="note">For this run only, {agent || "the agent"} uses {model.trim() || "the substitute model"} instead of {mine.setup.model}. The other agents, the exam and its grading stay the same.</p>
      <button disabled={running || !model.trim() || !engine}>{running ? "Running the repair…" : "Approve and run the repair"}</button>
      {problem && <p className="warn">{problem}</p>}
    </form>
  );
}

function CapsuleCard({ entry, engine, agents, onChange }: { entry: Entry; engine: any; agents: string[]; onChange: () => void }) {
  const { capsule, mine } = entry;
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cmp = mine ? compareRuns(capsule, mine) : null;
  const isExam = capsule.check.kind === "exam";

  async function run() {
    setRunning(true);
    setProblem(null);
    try {
      // A new run replaces the old one, so a repair of the old run no longer belongs to this card.
      const { repaired: _old, ...rest } = entry;
      await putEntry({ ...rest, mine: await rerunOnMyModel(capsule, engine) });
      onChange();
    } catch (err) {
      setProblem(err instanceof CannotRerun ? err.message : `the run failed: ${(err as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

  const yours: Grade | null = mine ? mine.result : problem ? { verdict: "CANNOT CHECK", reason: problem } : null;
  return (
    <article className="capsule" aria-labelledby={`c-${short(capsule.digest)}`}>
      <header>
        <h3 id={`c-${short(capsule.digest)}`}>{capsule.claim}</h3>
        <p className="meta">
          From {capsule.author?.agent ?? "an unnamed agent"} · {new Date(capsule.created_at).toLocaleString()} · capsule {short(capsule.digest)} ·{" "}
          {entry.intact ? <span className="seal ok">Seal intact</span> : <span className="seal bad">Changed after it was written</span>}
        </p>
      </header>

      <div className="cells">
        <Cell title="Author says" grade={capsule.result} note={`on ${capsule.setup.model}${capsule.setup.provider ? ` via ${capsule.setup.provider}` : ""}`} />
        <Cell title="Re-graded here" grade={entry.regraded} note="the check's fixed code on the author's own output, no model" />
        <Cell title="Your run" grade={yours} note={mine ? `on ${mine.setup.model}${mine.setup.provider ? ` via ${mine.setup.provider}` : ""}` : isExam ? (engine?.publisherFundedLLM ? "on the model this site pays for, or yours with your key" : "on your model, with your key") : "a command check runs where code can run"} />
        {entry.repaired && <Cell title="Repaired run" grade={entry.repaired.result} note={entry.repaired.claim.split(",")[0]} />}
      </div>

      {cmp && (
        <p className="compare" role="status">
          {cmp.agree == null ? "One side could not check, so the results cannot be compared." : cmp.agree ? "Your result agrees with the author's." : "Your result differs from the author's."}{" "}
          {cmp.sameNetwork === false && "This site's network differs from the one the author ran. "}
          {cmp.sameModel ? "Same model." : `Different model: ${capsule.setup.model} vs ${mine!.setup.model}.`}
        </p>
      )}

      <div className="actions">
        {isExam ? (
          <button onClick={run} disabled={running || !entry.intact || !engine}>
            {!engine ? "Starting the assistant…" : running ? "Running on your model…" : mine ? "Run again on my model" : "Run on my model"}
          </button>
        ) : (
          <code className="cmd">pnpm capsule rerun {capsule.id}.capsule.json --yes</code>
        )}
        {mine && <button className="ghost" onClick={() => download(mine)}>Download my capsule</button>}
        <button className="ghost" onClick={async () => { await deleteEntry(entry.digest); onChange(); }}>Remove</button>
      </div>
      {mine && mine.result.verdict !== "PASS" && agents.length > 0 && <RepairForm entry={entry} engine={engine} agents={agents} onChange={onChange} />}
      {entry.repaired && <button className="ghost" onClick={() => download(entry.repaired!)}>Download the repair capsule</button>}
      {!entry.intact && <p className="warn">This capsule changed after it was written, so Fabric does not re-run it.</p>}

      <details>
        <summary>Output, evidence and setup</summary>
        <h4>Author's output</h4>
        <pre>{capsule.output.text || "(empty)"}</pre>
        <h4>Check</h4>
        <pre>{capsule.check.kind === "exam" ? `exam ${capsule.check.exam_id} on ${capsule.check.network_url}` : `command: ${capsule.check.command}`}</pre>
        <h4>Evidence</h4>
        <ul>{capsule.evidence.map((e, i) => <li key={i}>{e.kind}: {e.ref}</li>)}</ul>
        <h4>Setup</h4>
        <pre>{JSON.stringify(capsule.setup, null, 2)}</pre>
        {mine && (<><h4>Your output</h4><pre>{mine.output.text || "(empty)"}</pre></>)}
      </details>
    </article>
  );
}

export function CapsulePanel({ engine }: { engine: any }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [messages, setMessages] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [agents, setAgents] = useState<string[]>([]);
  useEffect(() => {
    const base = new URL("./", document.baseURI);
    fetch(new URL("agent-manifest.json", base)).then((r) => r.json())
      .then((m) => fetch(new URL(m.networks[0].hocon, base))).then((r) => r.json())
      .then((n) => setAgents(agentsOf(n))).catch(() => setAgents([]));
  }, []);
  const refresh = () => listEntries().then(setEntries).catch((e) => setMessages([`Could not read saved capsules: ${e.message}`]));
  useEffect(() => void refresh(), []);

  // Each file is untrusted: size limit, JSON parse, schema, then the seal.
  async function importFiles(files: FileList | File[]) {
    const notes: string[] = [];
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_BYTES) { notes.push(`${file.name}: larger than 2 MB, not imported.`); continue; }
      let data: unknown;
      try { data = JSON.parse(await file.text()); } catch { notes.push(`${file.name}: not JSON.`); continue; }
      const v = await verifyCapsule(data);
      if (!v.ok) { notes.push(`${file.name}: not a valid capsule (${v.errors.slice(0, 3).join("; ")}).`); continue; }
      // The same capsule again keeps the visitor's run and repair of it. A changed copy that names an
      // intact capsule's digest never replaces it.
      const known = await getEntry(v.capsule.digest);
      if (known?.intact && !v.intact) { notes.push(`${file.name}: a changed copy of a capsule already here; the intact one is kept.`); continue; }
      const same = known?.intact && v.intact;
      await putEntry({ ...(same ? known : {}), digest: v.capsule.digest, capsule: v.capsule, intact: v.intact, regraded: await regrade(v.capsule), imported_at: same ? known!.imported_at : new Date().toISOString() });
      notes.push(`${file.name}: ${same ? "already here; your runs of it are kept" : "imported"}${v.intact ? "" : ", but it changed after it was written"}.`);
    }
    setMessages(notes);
    refresh();
  }

  return (
    <>
    <section id="capsules" className="capsules" aria-labelledby="capsules-heading">
      <h2 id="capsules-heading">Check a capsule</h2>
      <p>
        A capsule is a piece of agent work with the check that proves it. Import one to see what its author claims, what the check's
        fixed code says about the author's own output, and what you get when you run the check on your own model.
      </p>
      <div
        className={`drop ${dragging ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); importFiles(e.dataTransfer.files); }}
      >
        <label htmlFor="capsule-files">Import capsule files</label>
        <input id="capsule-files" ref={input} type="file" accept=".json,application/json" multiple onChange={(e) => { const files = e.target.files ? [...e.target.files] : []; e.target.value = ""; if (files.length) importFiles(files); }} />
        <p className="note">or drop them here. They stay in this browser.</p>
      </div>
      {messages.length > 0 && <ul className="messages" role="status">{messages.map((m, i) => <li key={i}>{m}</li>)}</ul>}
      {entries.map((e) => <CapsuleCard key={e.digest} entry={e} engine={engine} agents={agents} onChange={refresh} />)}
    </section>
    <Ledger capsules={entries.flatMap((e) => [e.capsule, e.mine, e.repaired].filter((c): c is Capsule => !!c))} />
    </>
  );
}
