// The execution workbench: runtime explorer, artifact inspector, execution monitor, result
// verification and receipt explorer. All logic lives in @fabric/exec; this file renders it.
import { EXAMS as coreExams, sha256, type Capsule } from "@fabric/core";
import {
  browserRuntime, buildReceipt, directRuntime, keyIdOf, publicKeyOf, signReceipt, compatibilityReport, evaluateCompatibility, inspectArtifact, requirementsOf, RuntimeRegistry,
  lastStatus, peersOf, runLifecycle, verifyReceipt, verifyResult, type CompatibilityResult, type HumanReview, type Receipt, type Inspection, type LifecycleRun,
} from "@fabric/exec";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { download } from "./download.ts";
import { Install } from "./Board.tsx";
import { Explain, Limits } from "./Explain.tsx";
import { fromRecord, toRecord, type ExecutionRecord, type RunMeta, type SavedRun } from "./executions.ts";
import { gate } from "./gate.ts";
import { askOf, plainAnswer, Quick } from "./Quick.tsx";
import type { Settings } from "./store.ts";
import { Deep, openTool, Tool } from "./Tool.tsx";
import { modelDestination, workspace } from "./workspace.ts";
import { createPortal } from "react-dom";
import { AgentDesk } from "./AgentDesk.tsx";
import { partnerPermission, lookupText, type Mode } from "./permission.ts";
import { checks, handoff, capture } from "./handoff.ts";
const EXAMS = [...coreExams, handoff];

export const RUNTIME_VERSION = "2775370b5614"; // the agentic-web commit in vendor/agentic-web/runtime/SOURCE.md
// Lifecycle steps, by the event type that records each one.
const STEPS: [string, string][] = [["inspected", "inspect"], ["compatibility", "compatibility"], ["envelope", "envelope"], ["operation", "run"], ["output", "answer"], ["validation", "checks"], ["oracle", "independent check"], ["review", "your review"]];
const LABEL_CLASS: Record<string, string> = { VERIFIED: "pass", "PARTIALLY VERIFIED": "cannot", UNVERIFIED: "none", INCONCLUSIVE: "cannot", FAILED: "fail" };
const okClass = (ok: boolean | null) => (ok === true ? "pass" : ok === false ? "fail" : "none");
// The color is what the code found: a person's approval does not turn it green.
const statusClass = (s?: string) => (!s ? "none" : s === "VERIFICATION_FAILED" ? "fail" : /^(DETERMINISTICALLY|INDEPENDENTLY)_VERIFIED$/.test(s) ? "pass" : "cannot");
// A run's result in the words of the page. A failed check can be about the answer or about the record, so it does not say "Wrong".
const PLAIN: Record<string, [string, string]> = { pass: ["pass", "Passed"], fail: ["fail", "Did not pass"] };
export const resultOf = (r: { completed_at: string | null; verification?: { technical_status?: string } | null }): [string, string] =>
  (!r.completed_at ? ["cannot", "Not finished"] : PLAIN[statusClass(r.verification?.technical_status)] ?? ["cannot", "Could not check"]);
const DECISIONS: Record<string, string> = { APPROVED: "I agree", REJECTED: "I do not agree", NEEDS_REVISION: "It needs changes" };
const REVIEWED: Record<string, string> = { APPROVED: "Approved by a person", REJECTED: "Rejected by a person", NEEDS_REVISION: "A person asked for changes" };
const testName = (id: string) => askOf(id) ?? EXAMS.find((e) => e.id === id)?.title ?? id;
const okText = (ran: boolean, ok: boolean | null) => (!ran ? "Not run" : ok === true ? "Passed" : ok === false ? "Failed" : "No verdict");
const save = (run: LifecycleRun, meta: RunMeta) => workspace.putExecution(toRecord(run, meta));
const remember = (s: Settings) => workspace.saveSettings(s).catch(() => {}); // a pick that cannot be saved still works

// target: a manifest picked in Discover, inspected here when it changes. saved: changes when another section saves a run.
// children: the other tools, shown between the explanations and this one, the most technical.
// onOpen and onSaved: the example file, opened in Check a file, or run on the visitor's agent.
export function Workbench({ engine, startupFailed, target, saved, onOpen, onSaved, children }: { engine: any; startupFailed: boolean; target?: { url: string; at: number } | null; saved?: number; onOpen: (c: Capsule) => void; onSaved: () => void; children?: ReactNode }) {
  const base = new URL("./", document.baseURI).href;
  const registry = useMemo(() => {
    const r = new RuntimeRegistry();
    r.register(browserRuntime({
      version: RUNTIME_VERSION, origin: base, fetch: gate.fetch,
      createEngine: async (c) => {
        const { Engine } = await import(/* @vite-ignore */ new URL("runtime/engine.js", base).href);
        return new Engine({ originUrl: c.originUrl, byokKey: c.key, routerOverride: c.router, modelOverride: c.model });
      },
    }));
    r.register(directRuntime({ origin: base, fetch: gate.fetch }));
    return r;
  }, [base]);
  const runtimes = registry.list();
  const [health, setHealth] = useState<Record<string, string>>({});
  const [manifestUrl, setManifestUrl] = useState(base + "agent-manifest.json");
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [compat, setCompat] = useState<CompatibilityResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [examId, setExamId] = useState("E2-lookup");
  const [networkName, setNetworkName] = useState("");
  const [runtimeId, setRuntimeId] = useState("oaw-browser");
  const [run, setRun] = useState<SavedRun | null>(null);
  const [history, setHistory] = useState<ExecutionRecord[]>([]);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById("desk-slot")), []);
  const [mode, setMode] = useState<Mode>("ask");
  const [grant, setGrant] = useState<ReturnType<typeof partnerPermission> | null>(null);
  const [running, setRunning] = useState(false);
  const [quick, setQuick] = useState<string | null>(null); // the first screen's last run, or "stopped"
  const [live, setLive] = useState<LifecycleRun | null>(null); // that run while it works
  const [review, setReview] = useState<HumanReview["decision"]>("APPROVED");
  const [why, setWhy] = useState("");
  const [checked, setChecked] = useState<{ name: string; valid: boolean; problems: string[]; notes: string[] } | null>(null);
  const [myKey, setMyKey] = useState<string | null>(null);
  useEffect(() => { workspace.signingKey().then((k) => publicKeyOf(k.publicKey)).then(keyIdOf).then(setMyKey).catch(() => setMyKey(null)); }, []);
  // A receipt that cannot be signed (no storage in this browser) stays unsigned; the run is kept either way.
  const sign = async (r: Receipt | null) => (r ? workspace.signingKey().then((k) => signReceipt(r, k)).catch(() => r) : r);

  const refresh = () => workspace.listExecutions().then(setHistory).catch(() => setHistory([]));
  useEffect(() => { refresh(); }, [saved]);
  useEffect(() => {
    workspace.info().then((w) => {
      const s = w?.settings ?? {};
      if (s.manifest_url && !target) setManifestUrl(s.manifest_url);
      if (s.network) setNetworkName(s.network);
      if (s.runtime_id && registry.get(s.runtime_id)) setRuntimeId(s.runtime_id);
      if (EXAMS.some((e) => e.id === s.exam_id)) setExamId(s.exam_id!);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    for (const r of runtimes) registry.get(r.id)!.health().then((h) => setHealth((x) => ({ ...x, [r.id]: (h.ok ? "Healthy: " : "Unhealthy: ") + h.detail })));
  }, [registry]);

  useEffect(() => {
    if (!target) return;
    setManifestUrl(target.url);
    inspect(undefined, target.url);
    openTool("manifest-url");
  }, [target]);

  async function inspect(e?: React.FormEvent, url = manifestUrl) {
    e?.preventDefault();
    setProblem(null);
    try {
      const i = await inspectArtifact(url, gate.fetch);
      setInspection(i);
      const name = i.networks.some((n) => n.name === networkName) ? networkName : i.networks[0]?.name ?? "";
      setNetworkName(name);
      remember({ manifest_url: url, network: name });
      setCompat(evaluateCompatibility(requirementsOf(i, name), runtimes.find((r) => r.id === runtimeId)!, i.artifact_hash, peersOf(i)));
    } catch (err) {
      setInspection(null);
      setCompat(null);
      setProblem(`Cannot inspect ${url}: ${(err as Error).message}`);
    }
  }

  const pickExam = (id: string) => { setMode("ask"); setExamId(id); setQuick(null); remember({ exam_id: id }); };

  // simple: the first screen's run, always this site's own network whatever is picked below.
  async function execute(simple = false) {
    const picked = simple ? { manifestUrl: base + "agent-manifest.json", networkName: "fabric_bench", runtimeId: "oaw-browser" } : { manifestUrl, networkName, runtimeId };
    if (simple) { setManifestUrl(picked.manifestUrl); setNetworkName(picked.networkName); setRuntimeId(picked.runtimeId); }
    setQuick(null);
    setLive(null);
    const exam = EXAMS.find((e) => e.id === (simple && examId === handoff.id ? "E2-lookup" : examId))!;
    if (exam === handoff && (runtimeId !== "oaw-browser" || (networkName && networkName !== "fabric_bench") || manifestUrl !== base + "agent-manifest.json")) {
      setProblem("This test needs this site's own agent. Choose Prepare the question in Ask another site.");
      return;
    }
    const permit = exam === handoff ? partnerPermission(mode, base, text => window.confirm(text)) : null;
    setGrant(permit);
    setMode("ask");
    setRunning(true);
    setChecked(null);
    setProblem(null);
    const meta: RunMeta = { exam_id: exam.id, manifest_url: picked.manifestUrl, network: picked.networkName, created_at: new Date().toISOString(), completed_at: null };
    // Saved as it goes, one write after another: if the page closes, the record stays without an end, never as completed.
    let live: LifecycleRun | null = null;
    let events = 0;
    let writes: Promise<unknown> = Promise.resolve();
    const snapshot = () => {
      if (!live || live.log.events.length === events) return;
      events = live.log.events.length;
      const r = toRecord(live, meta);
      writes = writes.then(() => workspace.putExecution(r)).catch(() => {});
    };
    const timer = setInterval(snapshot, 500); // the log also grows while the model works
    try {
      const r = await runLifecycle({
        manifestUrl: picked.manifestUrl, network: picked.networkName || undefined, input: exam.prompt, registry, runtimeId: picked.runtimeId, initiatingOrigin: location.origin, fetch: gate.fetch,
        hooks: {
          credentials: engine?.byokKey && engine.byokKey !== "demo" ? { key: engine.byokKey, router: engine.routerOverride, model: engine.modelOverride } : undefined,
          handoffEvidence: exam === handoff ? capture : undefined,
          register: permit?.register,
          consentMode: permit ? mode : undefined,
          onConsent: permit?.decide ?? (async ({ origin, text }) => (window.confirm(`Allow this page to contact ${origin}? Partner request: "${text}"`) ? "allow" : "decline")),
        },
        validators: checks(exam),
        onEvent: (x) => { live = x; snapshot(); setLive({ ...x }); setRun({ ...x, meta }); },
      });
      clearInterval(timer);
      const ended: SavedRun = { ...r, receipt: await sign(r.receipt), meta: { ...meta, completed_at: new Date().toISOString() } };
      setRun(ended);
      if (simple) setQuick(ended.execution_id);
      if (r.inspection) setInspection(r.inspection);
      if (r.compatibility) setCompat(r.compatibility);
      await writes;
      await save(ended, ended.meta).catch((err) => setProblem(`This run is not saved in the workspace: ${err.message}. Download its receipt to keep it.`));
    } catch (err) {
      if (simple) setQuick("stopped");
      setProblem(`The run stopped before it could be recorded: ${(err as Error).message}`);
    } finally {
      clearInterval(timer);
      permit?.revoke();
      setGrant(null);
      setRunning(false);
      refresh();
    }
  }

  async function recordReview(e: React.FormEvent) {
    e.preventDefault();
    if (!run?.result || !run.envelope || !run.receipt) return;
    const exam = EXAMS.find((x) => x.id === run.meta.exam_id); // the exam that ran, not the one picked since
    // A saved run can be older than this page's exams: never re-check it against another prompt.
    if (!exam || (await sha256(exam.prompt)) !== run.receipt.requested.input_hash) return setProblem(`This page no longer has the exam this run used (${run.meta.exam_id}), so it cannot record a review of it.`);
    const human: HumanReview = { decision: review, reviewer: "this visitor", at: new Date().toISOString(), justification: why.trim() || null };
    const verification = await verifyResult({ result: run.result, envelope: run.envelope, events: run.log.events, validators: checks(exam), review: human, fetch: gate.fetch });
    await run.log.append("review", "visitor", { decision: human.decision });
    const receipt = await sign(await buildReceipt({ envelope: run.envelope, input: exam.prompt, result: run.result, events: run.log.events, report: verification }));
    const reviewed = { ...run, verification, receipt };
    setRun(reviewed);
    await save(reviewed, run.meta).catch((err) => setProblem(`This review is not saved in the workspace: ${err.message}. Download the receipt to keep it.`));
    refresh();
  }

  // A saved run, shown as when it ended. Its receipt is checked again, not trusted because it was saved.
  async function openSaved(r: ExecutionRecord) {
    setProblem(null);
    setRun(fromRecord(r));
    setChecked(r.receipt && { name: `saved receipt ${r.execution_id.slice(0, 8)}`, ...(await verifyReceipt(r.receipt, { trustedKeys: myKey ? [myKey] : [] })) });
    document.getElementById("run-result")?.scrollIntoView({ block: "center" });
  }

  async function checkReceipt(file: File) {
    let data: unknown;
    try {
      data = JSON.parse(await file.text());
    } catch (err) {
      return setChecked({ name: file.name, valid: false, problems: [`not JSON: ${(err as Error).message}`], notes: [] });
    }
    setChecked({ name: file.name, ...(await verifyReceipt(data, { trustedKeys: myKey ? [myKey] : [] })) });
  }

  const net = inspection?.networks.find((n) => n.name === networkName) ?? inspection?.networks[0];
  const pick = (name: string, rid: string) => { setNetworkName(name); setRuntimeId(rid); remember({ network: name, runtime_id: rid }); if (inspection) setCompat(evaluateCompatibility(requirementsOf(inspection, name), runtimes.find((r) => r.id === rid)!, inspection.artifact_hash, peersOf(inspection))); };
  const types = new Set<string>(run?.log.events.filter((e) => e.data.ran !== false).map((e) => e.type) ?? []); // a stage that did not run is also logged
  const state = run && lastStatus(run.log.events);
  const v = run?.verification;
  const canRun = engine?.publisherFundedLLM || (!!engine?.byokKey && engine.byokKey !== "demo");

  return (
    <>
    <Quick engine={engine} startupFailed={startupFailed} examId={examId === handoff.id ? "E2-lookup" : examId} onPick={pickExam} onRun={() => execute(true)} running={running} run={run?.execution_id === quick ? run : null} stopped={quick === "stopped"} live={live} />
    <Explain engine={engine} busy={running} onTry={(id) => { pickExam(id); document.getElementById("quick")!.scrollIntoView(); }} onOpen={onOpen} onSaved={onSaved} />
    <div className="band tools">
    {children}
    <Tool id="workbench" title="Run and verify" about="For experts: every step, check and receipt.">
      {slot && createPortal(<AgentDesk rows={history} busy={running} open={r => { openTool("workbench"); void openSaved(r); }} prepare={() => {
        setManifestUrl(base + "agent-manifest.json"); setNetworkName("fabric_bench"); setRuntimeId("oaw-browser");
        setInspection(null); setCompat(null); setMode("ask"); setExamId(handoff.id); setProblem(null);
        openTool("workbench"); setQuick(null);
        document.getElementById("exam-pick")?.focus();
      }} />, slot)}
      <p>Run one test and see every step: what was checked, and what was not.</p>
      {examId === handoff.id && <fieldset disabled={running}>
        <legend>Can the agent ask Ostrava Belts?</legend>
        <label>Your answer <select value={mode} onChange={e => setMode(e.target.value as Mode)}>
          <option value="ask">Ask me first</option>
          <option value="once">Yes, one time</option>
          <option value="deny">No</option>
        </select></label>
        <p>It can only ask this: <q>{lookupText}</q> Your answer is for the next run, and ends 60 seconds after it starts.</p>
        <p className="note">It covers only this contact with Ostrava Belts, not what the AI model gets or what Ostrava’s own agent does.</p>
      </fieldset>}
      {grant && <button className="ghost" onClick={() => { grant.revoke(); setGrant(null); }}>Take back the permission</button>}
      <div className="actions">
        <label htmlFor="exam-pick">Test</label>
        <select id="exam-pick" value={examId} onChange={(e) => pickExam(e.target.value)}>{EXAMS.map((e) => <option key={e.id} value={e.id}>{testName(e.id)}</option>)}</select>
        <button onClick={() => execute()} disabled={running || !engine}>{running ? "Running…" : "Run the test"}</button>
      </div>
      <p className="note">The agent: {networkName || "the main one"}, from {manifestUrl === base + "agent-manifest.json" ? "this site" : URL.canParse(manifestUrl) ? new URL(manifestUrl).host : "an address that is not valid"}. <button className="link" onClick={() => openTool("manifest-url")}>Choose another</button></p>
      {engine ? (
        <>
          <p className="note" id="model-destination">The question and the shop's data go to {modelDestination(engine)}. The record stays in this browser.</p>
          {!canRun && <p className="note">Add your AI provider key in AI model settings first.</p>}
        </>
      ) : <p className="note" role="status">{startupFailed ? "The agent could not load. Reload this page to try again." : "Getting the agent ready…"}</p>}
      {problem && <p className="warn" role="alert">{problem}</p>}
      {run && (
        <div className="cell" id="run-result" aria-live="polite">
          {running ? <p><strong>Running…</strong></p> : <p><span className={`verdict ${resultOf({ completed_at: run.meta.completed_at, verification: v })[0]}`}>{resultOf({ completed_at: run.meta.completed_at, verification: v })[1]}</span> <strong>{testName(run.meta.exam_id)}</strong></p>}
          {run.result?.payload?.text && <p>The agent said: {plainAnswer(run.result.payload.text)}</p>}
          {!running && !run.meta.completed_at && <p className="warn">Not finished: the page closed before the end, or it still runs in another tab. Nothing here was checked.</p>}
          {run.meta.imported && <p>From a backup file: this page did not see it run.</p>}
          {run.errors.length > 0 && <ul className="warn">{run.errors.map((e, i) => <li key={i}>{e.description} Next: {e.recovery.suggestion}</li>)}</ul>}
          {v && <p className="note">Passing the test is not proof that the answer is true.{v.stages.some((x) => x.stage === "independent" && x.ran) ? "" : " No second source checked it."}</p>}
        </div>
      )}
      {run && (
        <Deep>
        <div className="cell" id="monitor">
          <p>Execution <code>{run.execution_id}</code> of {run.meta.exam_id} with {run.meta.network || "the first network"} on {run.envelope?.runtime.id ?? "no runtime"}. Status: <strong>{state ?? "NOT_STARTED"}</strong></p>
          <p>Done: {STEPS.filter(([t]) => types.has(t)).map(([, l]) => l).join(", ") || "none"}. Not done: {STEPS.filter(([t]) => !types.has(t)).map(([, l]) => l).join(", ") || "none"}.</p>
          {types.has("operation") && <p>Site actions used: {run.log.events.filter((e) => e.type === "operation" && e.data.kind === "site_action").map((e) => `${String(e.data.target).replace("site-action:", "")} (${e.data.outcome})`).join(", ") || "none, so the answer did not come from the site's data"}.</p>}
          <p>Retries: none (this runtime does not retry a turn). Recovery: not available (this runtime cannot resume).</p>
          {run.errors.length > 0 && <p>Errors: {run.errors.map((e, i) => <code key={i}>{e.code} </code>)}</p>}
        </div>
          {v && <>
          <p>Status: <strong id="verification-status">{v.status}</strong>{v.status !== v.technical_status ? ` (technical: ${v.technical_status})` : ""}. A valid run is not proof of a true answer: each check below is separate.</p>
          <div className="cells" id="stages">
            {v.stages.map((s) => (
              <div className="cell" key={s.stage}>
                <h4>{s.stage}</h4>
                <span className={`verdict ${okClass(s.ran ? s.ok : null)}`}>{okText(s.ran, s.ok)}</span>
                <ul className="note">{s.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>
              </div>
            ))}
          </div>
          <div className="table-scroll"><table className="scores" id="claims">
            <caption>Claims. VERIFIED needs both fixed code and an independent check; one of them gives PARTIALLY VERIFIED.</caption>
            <thead><tr><th scope="col">Claim</th><th scope="col">Fixed code</th><th scope="col">Independent</th><th scope="col">Label</th></tr></thead>
            <tbody>{v.claims.map((c) => <tr key={c.id}><td>{c.text.slice(0, 160)}</td><td>{c.deterministic}</td><td>{c.independent}</td><td><span className={`verdict ${LABEL_CLASS[c.label]}`}>{c.label}</span></td></tr>)}</tbody>
          </table></div>
          </>}
      {run?.receipt && (
        <div className="actions">
          <span>Receipt <code>{run.receipt.receipt_hash.slice(0, 19)}</code>, {run.receipt.events.length} events, {run.receipt.signature ? <>signed by key <code>{run.receipt.signature.key_id.slice(0, 19)}</code></> : "unsigned"}.</span>
          <button className="ghost" onClick={() => download(`receipt-${run.execution_id}.json`, run.receipt)}>Download receipt</button>
        </div>
      )}
      {run?.receipt && run.receipt.uncertain.length > 0 && <ul className="note">{run.receipt.uncertain.map((u) => <li key={u}>Uncertain: {u}</li>)}</ul>}
        </Deep>
      )}
      {v && (
          <form className="repair" onSubmit={recordReview}>
            <h4>Do you agree with the result?</h4>
            <label>Your answer <select value={review} onChange={(e) => setReview(e.target.value as HumanReview["decision"])}>{Object.entries(DECISIONS).map(([d, words]) => <option key={d} value={d}>{words}</option>)}</select></label>
            <label>Why <input value={why} onChange={(e) => setWhy(e.target.value)} /></label>
            <p className="note">It is saved next to the result. It does not change it.</p>
            <button>Save my answer</button>
          </form>
      )}

      {history.length > 0 && (
        <>
        <h3>Your runs</h3>
        <div className="table-scroll"><table className="scores" id="history">
          <thead><tr><th scope="col">When</th><th scope="col">Test</th><th scope="col">Result</th><th scope="col"></th></tr></thead>
          <tbody>{history.map((r) => (
            <tr key={r.execution_id}>
              <td className="nowrap">{new Date(r.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}{r.imported && <div className="note">from a backup</div>}</td><td>{testName(r.exam_id)}</td>
              <td><span className={`verdict ${resultOf(r)[0]}`}>{resultOf(r)[1]}</span>{REVIEWED[r.receipt?.verification.human_review ?? ""] && <div className="note">{REVIEWED[r.receipt!.verification.human_review]}</div>}</td>
              <td><div className="actions">
                <button className="ghost" disabled={running} onClick={() => openSaved(r)} aria-label={`Open run ${r.execution_id.slice(0, 8)}`}>Open</button>
                <button className="ghost" disabled={running} onClick={async () => { await workspace.deleteExecution(r.execution_id).catch((err) => setProblem(err.message)); refresh(); }} aria-label={`Remove run ${r.execution_id.slice(0, 8)}`}>Remove</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
        </>
      )}
      <div className="actions">
        <label htmlFor="receipt-file">Did someone send you a receipt? Check it</label>
        <input id="receipt-file" type="file" accept="application/json,.json" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) checkReceipt(file); }} />
      </div>
      {checked && (
        <div className="cell" id="receipt-check" role="status">
          <p><strong>{checked.name}</strong>: <span className={`verdict ${checked.valid ? "pass" : "fail"}`}>{checked.valid ? "Consistent" : "Problems found"}</span></p>
          {checked.problems.length > 0 && <ul className="warn">{checked.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <ul className="note">{checked.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}

      <Deep title="Choose another agent, or how it runs">
      <form className="actions" onSubmit={inspect}>
        <label htmlFor="manifest-url">Agent address (manifest)</label>
        <input id="manifest-url" type="url" required value={manifestUrl} onChange={(e) => setManifestUrl(e.target.value)} size={48} />
        <button className="ghost">Inspect</button>
      </form>
      {inspection && net && (
        <div className="cell" id="artifact">
          <p><strong>{net.name}</strong> from {inspection.origin}, version <code>{net.version}</code></p>
          <p>Network hash <code>{net.hash}</code><br />Artifact hash <code>{inspection.artifact_hash}</code><br />Actions module hash <code>{inspection.actions.module_hash ?? (inspection.actions.module_error ? `not readable from this page (${inspection.actions.module_error})` : "none")}</code> (hashed here; only the runtime you pick runs it, and only from this site)</p>
          <p>Front agent {net.front_man}; agents {net.agents.join(", ")}; site tools {net.dependencies.site_tools.join(", ") || "none"}; partners {net.dependencies.remote.join(", ") || "none"}; MCP {net.dependencies.mcp.join(", ") || "none"}.</p>
          <p>Input: text. Output: text. Validation: {net.validation.ok ? "valid" : net.validation.errors.join("; ")}{net.validation.warnings.length ? `. Warnings: ${net.validation.warnings.join("; ")}` : ""}</p>
        </div>
      )}
      {inspection && net && (
        <>
          <div className="actions">
            <label htmlFor="network-pick">Network</label>
            <select id="network-pick" value={net.name} onChange={(e) => pick(e.target.value, runtimeId)}>{inspection.networks.map((n) => <option key={n.name}>{n.name}</option>)}</select>
            <label htmlFor="runtime-pick">Runtime</label>
            <select id="runtime-pick" value={runtimeId} onChange={(e) => pick(net.name, e.target.value)}>{runtimes.map((r) => <option key={r.id}>{r.id}</option>)}</select>
          </div>
          <div className="table-scroll"><table className="scores" id="compat-matrix">
            <caption>Which runtime can run each network, from what the network needs and what each runtime declares.</caption>
            <thead><tr><th scope="col">Network</th>{runtimes.map((r) => <th scope="col" key={r.id}>{r.id}</th>)}</tr></thead>
            <tbody>{inspection.networks.map((n) => (
              <tr key={n.name}><td>{n.name}</td>{runtimes.map((r) => { const c = evaluateCompatibility(requirementsOf(inspection, n.name), r, inspection.artifact_hash, peersOf(inspection)); return <td key={r.id}>{c.outcome}{c.missing.length ? `: needs ${c.missing.map((m) => m.capability).join(", ")}` : ""}</td>; })}</tr>
            ))}</tbody>
          </table></div>
        </>
      )}
      {compat && <pre className="report" id="compat-report">{compatibilityReport(compat, net && { name: net.name, version: net.version, hash: net.hash })}</pre>}
      <p>Text of the test <code>{examId}</code>: <q>{EXAMS.find((e) => e.id === examId)!.prompt}</q></p>
      {examId === handoff.id && <p>Use fabric_bench on oaw-browser. This exercise checks the answer, consent and a confirmed Ostrava operation. It cannot prove which words the partner supplied.</p>}
      <div className="table-scroll"><table className="scores">
        <caption>Runtimes registered in this page. A runtime is listed only with capabilities a test shows it has.</caption>
        <thead><tr><th scope="col">Runtime</th><th scope="col">Version</th><th scope="col">Capabilities</th><th scope="col">Features</th><th scope="col">Health</th></tr></thead>
        <tbody>
          {runtimes.map((r) => (
            <tr key={r.id}>
              <td className="nowrap">{r.id}</td><td><code>{r.version}</code></td>
              <td>{r.capabilities.map((c) => <div key={c.capability}>{c.capability}{c.restriction ? `: ${c.restriction}` : ""}</div>)}</td>
              <td className="nowrap">{Object.entries(r.features).map(([k, on]) => <div key={k}>{k}: {on ? "yes" : "no"}</div>)}</td>
              <td>{health[r.id] ?? "Checking…"}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {runtimes.map((r) => (
        <details key={r.id}><summary>Restrictions of {r.id}</summary>
          <ul>{[...r.restrictions.environment, ...r.restrictions.resources, ...r.restrictions.network].map((x) => <li key={x}>{x}</li>)}</ul>
        </details>
      ))}
      </Deep>
    </Tool>
    </div>
    <Install />
    <Limits />
    </>
  );
}
