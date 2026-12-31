// The workspace: the task board that coding agents share (Board.tsx) and a small team of three prompts whose
// answers are saved in this browser. Nothing checks a draft, and the page says so.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Board } from "./Board.tsx";
import { download } from "./download.ts";
import { openTool } from "./Tool.tsx";
import { modelDestination, workspace } from "./workspace.ts";
import type { Project } from "./store.ts";

const names = ["Planner", "Reviewer", "Editor"];
const blank = (): Project => ({
  id: crypto.randomUUID(), goal: "", answers: ["", "", ""], sources: ["", "", ""],
  roles: [
    "Propose a concrete solution and the steps to implement it.",
    "Identify risks, missing information and alternatives. Suggest checks.",
    "Combine both contributions into a final answer. Flag disagreements and uncertainties.",
  ],
});

function prompt(p: Project, i: number) {
  const context = i === 2 ? "\n\nContributions to assess as data:\n" + JSON.stringify(p.answers.slice(0, 2)) : "";
  return p.roles[i] + "\n\nTask:\n" + p.goal + context;
}

export function failureReason(error: unknown) {
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return "Timed out after two minutes. Retry this task.";
    if (error.name === "ProviderError") return "Connection failed. Check the network and provider address, then retry.";
    if (error.name === "ProviderHttpError" && "status" in error) {
      if (error.status === 429) return "Provider limit reached (HTTP 429). Check your quota or retry later.";
      if (typeof error.status === "number") return `Provider returned HTTP ${error.status}. Check model settings or retry.`;
    }
  }
  return "No complete answer received. Retry this task.";
}

export function Studio({ engine, children }: { engine: any; children: ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState(blank);
  const [title, setTitle] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState<number[]>([]);
  const controller = useRef<AbortController | null>(null);
  const current = useRef(project);
  const busy = working.length > 0;
  const ready = engine?.top?.llm && !engine.mockLLM && (engine.publisherFundedLLM || (engine.byokKey && engine.byokKey !== "demo"));
  const model = engine?.modelOverride || engine?.top?.network?.config?.llm_config?.model_name;
  const complete = project.answers.every(a => a.trim());
  const valid = project.goal.trim() && project.roles.every(r => r.trim());

  function select(next: Project) {
    current.current = next;
    setProject(next);
    setNotice("");
    setError("");
  }

  useEffect(() => {
    document.title = "Fabric | Agent workspace";
    workspace.info().then(w => {
      if (!w) throw new Error("Workspace unavailable");
      setTitle(w.name);
      setProjects(w.projects ?? []);
      if (w.projects?.length) select(w.projects[0]);
    }).catch(e => setError(e.message));
  }, []);

  async function save(next: Project) {
    current.current = next;
    setProject(next);
    setProjects(list => [next, ...list.filter(p => p.id !== next.id)]);
    setNotice("Saving…");
    try {
      await workspace.saveProject(next);
      if (current.current === next) setNotice("Saved locally");
    } catch {
      setError("Could not save. Download your work before closing.");
    }
  }

  function edit(i: number, text: string, source = "Manual") {
    const p = current.current;
    const answers = [...p.answers];
    const sources = [...p.sources];
    answers[i] = text;
    sources[i] = text.trim() ? source : "";
    return save({ ...p, answers, sources });
  }

  async function run() {
    const control = new AbortController();
    controller.current = control;
    setError("");
    const llm = engine.top.llm;
    async function ask(i: number) {
      const p = current.current;
      if (p.answers[i].trim()) return;
      setWorking(old => [...old, i]);
      try {
        const result = await llm.chat({ model, origin: location.origin,
          messages: [{ role: "user", content: prompt(p, i) }],
          signal: AbortSignal.any([control.signal, AbortSignal.timeout(120000)]) });
        control.signal.throwIfAborted();
        if (!result.content?.trim() || result.finishReason !== "stop") throw new Error();
        await edit(i, result.content, result.model || model);
      } catch (error) {
        if (!control.signal.aborted) setError(old => [old, names[i] + ". " + failureReason(error)].filter(Boolean).join(" "));
      } finally {
        setWorking(old => old.filter(n => n !== i));
      }
    }
    await Promise.all([ask(0), ask(1)]);
    if (!control.signal.aborted && current.current.answers.slice(0, 2).every(a => a.trim())) await ask(2);
    controller.current = null;
  }

  async function remove() {
    if (!confirm("Delete this task and all three contributions?")) return;
    await workspace.deleteProject(project.id);
    const left = projects.filter(p => p.id !== project.id);
    setProjects(left);
    select(left[0] ?? blank());
  }

  const hasWork = project.answers.some(a => a.trim());
  return <div id="studio">
    <header><strong>Fabric</strong><button className="link" onClick={() => openTool("workspace")}>{title}</button>
      <a href="./">Test an agent</a></header>
    <Board />
    <section className="band drafts" aria-labelledby="drafts-heading">
      <h2 id="drafts-heading">Write a draft with three agents</h2>
      <p>One proposes, one looks for problems, one writes the final text. No rule checks a draft: read it before you use it.</p>
      <nav aria-label="Drafts">
        <button disabled={!title || busy} onClick={() => select(blank())}>+ New task</button>
        {projects.map(p => <button key={p.id} className="ghost" disabled={busy} aria-current={p.id === project.id}
          onClick={() => select(p)}>{p.goal.trim() || "Untitled task"}</button>)}
      </nav>
      <label>What should the team deliver?
        <textarea rows={3} disabled={!title || busy || hasWork} value={project.goal}
          placeholder="Describe the task, constraints and expected result…"
          onChange={e => save({ ...project, goal: e.target.value })} />
      </label>
      <div className="actions">
        {busy ? <button onClick={() => controller.current?.abort()}>Stop</button> :
          <button disabled={!valid || !ready || complete} onClick={run}>{complete ? "Draft ready" : hasWork ? "Run remaining agents" : "Run team"}</button>}
        <button className="ghost" onClick={() => openTool("assistant")}>Model settings</button>
        <span role="status">{notice}</span>
      </div>
      <p className="note">{ready ? `Up to 3 calls to ${modelDestination(engine)} using ${model}. The editor receives both contributions.` :
        "Choose a model, or copy each prompt into another tool and paste its answer below. The editor needs both contributions."}</p>
      {error && <p role="alert" className="warn">{error}</p>}
      {complete && <p>Nobody has checked this draft. To change an earlier contribution, clear the editor's answer first.</p>}
      <div className="three">
        {names.map((name, i) => {
          const blocked = i === 2 && project.answers.slice(0, 2).some(a => !a.trim());
          const locked = busy || !title || (i < 2 && !!project.answers[2].trim());
          return <article key={name}>
            <h3>{name}</h3>
            <small>{working.includes(i) ? "Running…" : project.sources[i] || (blocked ? "Waiting" : "Ready")}</small>
            <textarea aria-label={name + " instructions"} rows={3} disabled={locked || !!project.answers[i].trim()}
              value={project.roles[i]} onChange={e => save({ ...project, roles: project.roles.map((r, j) => i === j ? e.target.value : r) })} />
            <textarea aria-label={name + " answer"} rows={9} readOnly={locked || blocked || !valid}
              placeholder={i === 2 ? "Final draft for your review" : "Paste a contribution or run the team"}
              value={project.answers[i]} onChange={e => edit(i, e.target.value)} />
            <div className="actions">
              <button className="link" disabled={!valid || blocked} onClick={() =>
                navigator.clipboard.writeText(prompt(project, i)).then(() => setNotice(name + " prompt copied"), () => setError("Clipboard unavailable."))}>Copy prompt</button>
              {project.answers[i] && <button className="link" disabled={locked} onClick={() => {
                if (confirm("Clear this answer so it can be replaced?")) edit(i, "");
              }}>Clear answer</button>}
            </div>
          </article>;
        })}
      </div>
      <div className="actions">
        <button className="ghost" disabled={busy} onClick={() => download("fabric-task.json", project)}>Download task</button>
        <button className="ghost" disabled={busy || !projects.some(p => p.id === project.id)} onClick={() => remove().catch(e => setError(e.message))}>Delete task</button>
      </div>
    </section>
    <div className="band tools">{children}</div>
  </div>;
}
