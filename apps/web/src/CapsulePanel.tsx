import { agentsOf, compareRuns, regrade, verifyCapsule, type Capsule, type Grade, type Verdict } from "@fabric/core";
import { useEffect, useRef, useState } from "react";
import { Ledger } from "./Ledger.tsx";
import { CannotRerun, networkRef, rerunOnMyModel, siteNetworks, type SiteNetwork } from "./rerun.ts";
import { download as save } from "./download.ts";
import type { Entry } from "./store.ts";
import { modelDestination, workspace } from "./workspace.ts";
import { openTool, Tool } from "./Tool.tsx";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const short = (digest: string) => digest.replace("sha256:", "").slice(0, 12);
const version = (digest: string) => digest.slice(0, 19); // as Run and verify shows a network's version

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

const download = (capsule: Capsule) => save(`${capsule.id}.capsule.json`, capsule);

// Substitute one agent's model after your run fails. Nothing runs until the visitor approves
// exactly what changes.
function RepairForm({ entry, engine, target, onChange }: { entry: Entry; engine: any; target: SiteNetwork; onChange: () => void }) {
  const agents = agentsOf(target.network);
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
      await workspace.putCapsule({ ...entry, repaired: await rerunOnMyModel(entry.capsule, engine, target, { agent, model: model.trim(), parent: mine }) });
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
      <p className="note">For this run only, {agent || "the agent"} uses {model.trim() || "the substitute model"} instead of {mine.setup.model}. The other agents, the exam and its grading stay the same.{mine.setup.network_digest !== target.digest && " This site's network changed since that run: the repair uses the version shown above."}</p>
      <button disabled={running || !model.trim() || !engine}>{running ? "Running the repair…" : "Approve and run the repair"}</button>
      {problem && <p className="warn">{problem}</p>}
    </form>
  );
}

// What a re-run uses, shown before it runs. A capsule's network runs only as this site publishes it,
// found by name, so its origin and version can differ from the author's.
function RerunTarget({ capsule, engine, target }: { capsule: Capsule; engine: any; target: SiteNetwork | string }) {
  if (capsule.check.kind !== "exam") return null;
  const asked = networkRef(capsule.check.network_url);
  const theirs = capsule.setup.network_digest;
  return (
    <div className="rerun">
      <h4>What a re-run uses</h4>
      <ul>
        <li>The author ran <code>{asked.name}</code> from <code>{asked.site}</code>, version {theirs ? <code>{version(theirs)}</code> : "not recorded"}.</li>
        {typeof target === "string" ? <li>{target}</li> : <li>A re-run here uses <code>{target.name}</code> from <code>{target.site}</code>, version <code>{version(target.digest)}</code>.</li>}
      </ul>
      {typeof target !== "string" && (
        <p>
          <strong>{!theirs ? "The versions cannot be compared." : theirs === target.digest ? "Same version of the network." : "Different version of the network: a different result may come from the network, not only from the model."}</strong>{" "}
          The tools and their data are this site's.{engine && ` The exam's text and that data go to ${modelDestination(engine)}.`}
        </p>
      )}
    </div>
  );
}

// networks: the ones this site publishes; a string says why they are not known.
function CapsuleCard({ entry, engine, startupFailed, networks, onChange }: { entry: Entry; engine: any; startupFailed: boolean; networks: SiteNetwork[] | string; onChange: () => void }) {
  const { capsule, mine } = entry;
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const cmp = mine ? compareRuns(capsule, mine) : null;
  const isExam = capsule.check.kind === "exam";
  const name = capsule.check.kind === "exam" ? networkRef(capsule.check.network_url).name : "";
  const target = typeof networks === "string" ? networks : networks.find((n) => n.name === name) ?? `This site publishes no network named ${name}, so it cannot re-run this check.`;

  async function run() {
    if (typeof target === "string") return;
    setRunning(true);
    setProblem(null);
    try {
      // A new run replaces the old one, so a repair of the old run no longer belongs to this card.
      const { repaired: _old, ...rest } = entry;
      await workspace.putCapsule({ ...rest, mine: await rerunOnMyModel(capsule, engine, target) });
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
        <Cell title="Your run" grade={yours} note={mine ? `on ${mine.setup.model}${mine.setup.provider ? ` via ${mine.setup.provider}` : ""}` : isExam ? "the same check, run in this browser" : "a command check runs where code can run"} />
        {entry.repaired && <Cell title="Repaired run" grade={entry.repaired.result} note={entry.repaired.claim.split(",")[0]} />}
      </div>

      {cmp && (
        <p className="compare" role="status">
          {cmp.agree == null ? "One side could not check, so the results cannot be compared." : cmp.agree ? "Your result agrees with the author's." : "Your result differs from the author's."}{" "}
          {cmp.sameNetwork === false && "This site's network differs from the one the author ran. "}
          {cmp.sameModel ? "Same model." : `Different model: ${capsule.setup.model} vs ${mine!.setup.model}.`}
        </p>
      )}

      {entry.intact && <RerunTarget capsule={capsule} engine={engine} target={target} />}
      <div className="actions">
        {isExam ? (
          <button onClick={run} disabled={running || !entry.intact || !engine || typeof target === "string"}>
            {running ? "Running the check…" : mine ? "Run the check here again" : "Run the check here"}
          </button>
        ) : (
          <code className="cmd">pnpm capsule rerun {capsule.id}.capsule.json --yes</code>
        )}
        {mine && <button className="ghost" onClick={() => download(mine)}>Download my capsule</button>}
        <button className="ghost" onClick={async () => { await workspace.deleteCapsule(entry.digest); onChange(); }}>Remove</button>
      </div>
      {isExam && entry.intact && !engine && <p className="note" role="status">{startupFailed ? "The assistant could not load, so nothing can run. Reload this page to try again." : "Connecting to the assistant before running checks…"}</p>}
      {mine && mine.result.verdict !== "PASS" && typeof target !== "string" && <RepairForm entry={entry} engine={engine} target={target} onChange={onChange} />}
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

// sent: a file another section opens here, imported like any other. saved: changes when another section saves a run.
export function CapsulePanel({ engine, startupFailed, sent, saved }: { engine: any; startupFailed: boolean; sent: { capsule: Capsule } | null; saved: number }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [messages, setMessages] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [networks, setNetworks] = useState<SiteNetwork[] | string>("Reading this site's networks…");
  useEffect(() => { siteNetworks().then(setNetworks).catch((e) => setNetworks(`This site's networks could not be read (${e.message}). Reload this page to try again.`)); }, []);
  const refresh = () => workspace.listCapsules().then(setEntries).catch((e) => setMessages([`Could not read saved capsules: ${e.message}`]));
  useEffect(() => void refresh(), [saved]);
  useEffect(() => {
    if (!sent) return;
    importFiles([new File([JSON.stringify(sent.capsule)], `${sent.capsule.id}.capsule.json`)]);
    openTool("capsules");
  }, [sent]);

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
      const known = await workspace.getCapsule(v.capsule.digest);
      if (known?.intact && !v.intact) { notes.push(`${file.name}: a changed copy of a capsule already here; the intact one is kept.`); continue; }
      const same = known?.intact && v.intact;
      try {
        await workspace.putCapsule({ ...(same ? known : {}), digest: v.capsule.digest, capsule: v.capsule, intact: v.intact, regraded: await regrade(v.capsule), imported_at: same ? known!.imported_at : new Date().toISOString() });
      } catch (err) { notes.push(`${file.name}: not saved (${(err as Error).message}).`); continue; }
      notes.push(`${file.name}: ${same ? "already here; your runs of it are kept" : "imported"}${v.intact ? "" : ", but it changed after it was written"}.`);
    }
    setMessages(notes);
    refresh();
  }

  return (
    <>
    <Tool id="capsules" title="Check a file" about="Did someone send you their agent's work? See if it holds up.">
      <p>
        This file is a capsule: an agent's work plus the check it must pass. Import one to compare three things: what its author says, what
        the check says about the author's own output, and what you get when you run it here.
      </p>
      <div
        className={`drop ${dragging ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); importFiles(e.dataTransfer.files); }}
      >
        <label htmlFor="capsule-files">Import capsule files</label>
        <input id="capsule-files" ref={input} type="file" accept=".json,application/json" multiple onChange={(e) => { const files = e.target.files ? [...e.target.files] : []; e.target.value = ""; if (files.length) importFiles(files); }} />
        <p className="note">Or drop them here. They stay in this browser.</p>
      </div>
      {messages.length > 0 && <ul className="messages" role="status">{messages.map((m, i) => <li key={i}>{m}</li>)}</ul>}
      {entries.map((e) => <CapsuleCard key={e.digest} entry={e} engine={engine} startupFailed={startupFailed} networks={networks} onChange={refresh} />)}
    </Tool>
    <Ledger capsules={entries.flatMap((e) => [e.capsule, e.mine, e.repaired].filter((c): c is Capsule => !!c))} />
    </>
  );
}
