import { agentsOf, compareRuns, regrade, verifyCapsule, type Capsule, type Grade, type Verdict } from "@fabric/core";
import { useEffect, useRef, useState } from "react";
import { Ledger } from "./Ledger.tsx";
import { CannotRerun, networkRef, rerunOnMyModel, siteNetworks, type SiteNetwork } from "./rerun.ts";
import { download as save } from "./download.ts";
import type { Entry } from "./store.ts";
import { modelDestination, workspace } from "./workspace.ts";
import { askOf } from "./Quick.tsx";
import { lookOf, WORD } from "./Machine.tsx";
import { Deep, openTool, Tool } from "./Tool.tsx";

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const short = (digest: string) => digest.replace("sha256:", "").slice(0, 12);
const version = (digest: string) => digest.slice(0, 19); // as Run and verify shows a network's version

function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict ${lookOf(verdict)}`}>{WORD[verdict]}</span>;
}

function Cell({ title, grade, note }: { title: string; grade: Grade | null; note: string }) {
  return (
    <div className="cell">
      <h4>{title}</h4>
      {grade ? <VerdictBadge verdict={grade.verdict} /> : <span className="verdict none">Not run</span>}
      {grade && grade.verdict !== "PASS" && <p className="reason">{grade.reason}</p>}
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
      <h4>Try another AI model</h4>
      <label>Agent <select value={agent} onChange={(e) => setAgent(e.target.value)}>{agents.map((a) => <option key={a}>{a}</option>)}</select></label>
      <label>Model to use <input value={model} onChange={(e) => setModel(e.target.value)} required placeholder={engine?.publisherFundedLLM ? "@cf/openai/gpt-oss-120b" : "a model your provider offers"} /></label>
      <p className="note">Only this time, {agent || "the agent"} uses {model.trim() || "that model"} instead of {mine.setup.model}. The question and the rule stay the same.{mine.setup.network_digest !== target.digest && " This site's agent changed since your run: the new version is used."}</p>
      <button disabled={running || !model.trim() || !engine}>{running ? "Running…" : "Approve and run"}</button>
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
      {typeof target === "string" ? <p>{target}</p> : (
        <p>
          Your run uses the agent of {new URL(target.site).host}: {!theirs ? "the file does not say if it is the same version" : theirs === target.digest ? "the same version as the author's" : "a different version from the author's"}.
          {engine && ` The question and the shop's data go to ${modelDestination(engine)}.`}
        </p>
      )}
      <Deep title="Which version, exactly">
      <ul>
        <li>The author ran <code>{asked.name}</code> from <code>{asked.site}</code>, version {theirs ? <code>{version(theirs)}</code> : "not recorded"}.</li>
        {typeof target !== "string" && <li>A re-run here uses <code>{target.name}</code> from <code>{target.site}</code>, version <code>{version(target.digest)}</code>.</li>}
      </ul>
      </Deep>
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
  const target = typeof networks === "string" ? networks : networks.find((n) => n.name === name) ?? `This site has no agent named ${name}, so it cannot run this test.`;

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
        <h3 id={`c-${short(capsule.digest)}`}>{(capsule.check.kind === "exam" && askOf(capsule.check.exam_id)) || capsule.claim}</h3>
        <p className="meta">
          From {capsule.author?.agent ?? "an unnamed agent"} · {new Date(capsule.created_at).toLocaleDateString()} ·{" "}
          {entry.intact ? <span className="seal ok">Seal intact</span> : <span className="seal bad">Changed after it was written</span>}
        </p>
      </header>

      <div className="cells">
        <Cell title="Author says" grade={capsule.result} note="What the file says." />
        <Cell title="Checked here" grade={entry.regraded} note="The same answer, tested by Fabric. No AI." />
        <Cell title="Your result" grade={yours} note={mine ? "Your agent's answer to the same question." : isExam ? "Run it to see what your agent says." : "This test runs in a terminal, not here."} />
        {entry.repaired && <Cell title="With the other model" grade={entry.repaired.result} note={`It used ${entry.repaired.setup.model}.`} />}
      </div>

      {cmp && (
        <p className="compare" role="status">
          {cmp.agree == null ? "One of the two could not be checked, so they cannot be compared." : cmp.agree ? "Your result agrees with the author's." : "Your result differs from the author's."}{" "}
          {cmp.sameNetwork === false && "This site's agent is a different version. "}
          {cmp.sameModel ? "Both used the same AI model." : `The AI models are different: ${capsule.setup.model} and ${mine!.setup.model}.`}
        </p>
      )}

      {entry.intact && <RerunTarget capsule={capsule} engine={engine} target={target} />}
      <div className="actions">
        {isExam ? (
          <button onClick={run} disabled={running || !entry.intact || !engine || typeof target === "string"}>
            {running ? "Running…" : mine ? "Run it again" : "Run it with my agent"}
          </button>
        ) : (
          <code className="cmd">pnpm capsule rerun {capsule.id}.capsule.json --yes</code>
        )}
        {mine && <button className="ghost" onClick={() => download(mine)}>Download my result</button>}
        <button className="ghost" onClick={async () => { await workspace.deleteCapsule(entry.digest); onChange(); }}>Remove</button>
      </div>
      {isExam && entry.intact && !engine && <p className="note" role="status">{startupFailed ? "The agent could not load. Reload this page to try again." : "Getting the agent ready…"}</p>}
      {mine && mine.result.verdict !== "PASS" && typeof target !== "string" && <RepairForm entry={entry} engine={engine} target={target} onChange={onChange} />}
      {entry.repaired && <button className="ghost" onClick={() => download(entry.repaired!)}>Download that result</button>}
      {!entry.intact && <p className="warn">Someone changed this file after it was written, so Fabric does not run it.</p>}

      <Deep>
        <p>{capsule.claim} Capsule <code>{short(capsule.digest)}</code>, {new Date(capsule.created_at).toLocaleString()}.</p>
        <p>The rule: {entry.regraded.reason}.</p>
        <h4>Author's output</h4>
        <pre>{capsule.output.text || "(empty)"}</pre>
        <h4>Check</h4>
        <pre>{capsule.check.kind === "exam" ? `exam ${capsule.check.exam_id} on ${capsule.check.network_url}` : `command: ${capsule.check.command}`}</pre>
        <h4>Evidence</h4>
        <ul>{capsule.evidence.map((e, i) => <li key={i}>{e.kind}: {e.ref}</li>)}</ul>
        <h4>Setup</h4>
        <pre>{JSON.stringify(capsule.setup, null, 2)}</pre>
        {mine && (<><h4>Your output</h4><pre>{mine.output.text || "(empty)"}</pre></>)}
      </Deep>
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
  const refresh = () => workspace.listCapsules().then(setEntries).catch((e) => setMessages([`Could not read your saved files: ${e.message}`]));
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
      if (!v.ok) { notes.push(`${file.name}: not a Fabric file (${v.errors.slice(0, 3).join("; ")}).`); continue; }
      // The same capsule again keeps the visitor's run and repair of it. A changed copy that names an
      // intact capsule's digest never replaces it.
      const known = await workspace.getCapsule(v.capsule.digest);
      if (known?.intact && !v.intact) { notes.push(`${file.name}: a changed copy of a file already here; the original is kept.`); continue; }
      const same = known?.intact && v.intact;
      try {
        await workspace.putCapsule({ ...(same ? known : {}), digest: v.capsule.digest, capsule: v.capsule, intact: v.intact, regraded: await regrade(v.capsule), imported_at: same ? known!.imported_at : new Date().toISOString() });
      } catch (err) { notes.push(`${file.name}: not saved (${(err as Error).message}).`); continue; }
      notes.push(`${file.name}: ${same ? "already here; your results are kept" : "added"}${v.intact ? "" : ", but it changed after it was written"}.`);
    }
    setMessages(notes);
    refresh();
  }

  return (
    <>
    <Tool id="capsules" title="Check a file" about="Did someone send you their agent's work? See if it is right.">
      <p>
        Open the file. Fabric tests its answer again, and you can ask your own agent the same question.
      </p>
      <div
        className={`drop ${dragging ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); importFiles(e.dataTransfer.files); }}
      >
        <label htmlFor="capsule-files">Choose a file</label>
        <input id="capsule-files" ref={input} type="file" accept=".json,application/json" multiple onChange={(e) => { const files = e.target.files ? [...e.target.files] : []; e.target.value = ""; if (files.length) importFiles(files); }} />
        <p className="note">Or drop it here. It stays in this browser.</p>
      </div>
      {messages.length > 0 && <ul className="messages" role="status">{messages.map((m, i) => <li key={i}>{m}</li>)}</ul>}
      {entries.map((e) => <CapsuleCard key={e.digest} entry={e} engine={engine} startupFailed={startupFailed} networks={networks} onChange={refresh} />)}
    </Tool>
    <Ledger saved={saved} capsules={entries.flatMap((e) => [e.capsule, e.mine, e.repaired].filter((c): c is Capsule => !!c))} />
    </>
  );
}
