// This site's agent passport (agent-facts.json): who the agent is, and one score per model and
// task type, each backed by capsules a visitor can import and re-run.
import { useEffect, useState } from "react";
import { askOf } from "./Quick.tsx";
import { Deep, Tool } from "./Tool.tsx";

export function Passport() {
  const [p, setP] = useState<any>(null);
  useEffect(() => {
    fetch(new URL("agent-facts.json", document.baseURI)).then((r) => (r.ok ? r.json() : null)).then(setP).catch(() => setP(null));
  }, []);
  if (!p) return null;
  const scores: any[] = p.fabric?.scores ?? [];
  const titles: Record<string, string> = Object.fromEntries((p.fabric?.exams ?? []).map((e: any) => [e.id, e.title]));
  return (
    <Tool id="passport" title="Agent scores" about="How the shop's agent did in its tests.">
      <p>How many times the agent was right, for each question and AI model.</p>
      {scores.length ? (
        <div className="table-scroll"><table className="scores">
          <thead><tr><th scope="col">Question</th><th scope="col">AI model</th><th scope="col">Result</th></tr></thead>
          <tbody>
            {scores.map((s) => (
              <tr key={s.task + s.model + s.agent_fingerprint}>
                <td>{askOf(s.task) ?? titles[s.task] ?? s.task}</td><td>{s.model}</td><td>{s.passed} of {s.passed + s.failed + s.cannot_check} correct{s.cannot_check > 0 && `, ${s.cannot_check} could not be checked`}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : <p>No scores yet.</p>}
      {p.fabric?.excluded?.length > 0 && <p className="note">{p.fabric.excluded.length} files were left out: they were changed, or their answer does not match what they claim.</p>}
      <Deep>
        <p>{p.label}: {p.description} Version {p.version}. The fields follow NANDA AgentFacts (<a href="agent-facts.json">agent-facts.json</a>).</p>
        <p>Each score comes from sealed capsules, graded again by fixed code. Every exam is published with its digest, so another site can tell if it grades the same one. There is no overall score.</p>
        <ul>{scores.map((s) => <li key={s.task + s.model + s.agent_fingerprint}>{s.task}{titles[s.task] && ` (${titles[s.task]})`} on {s.model}: agent fingerprint <code>{s.agent_fingerprint.slice(7, 19)}</code></li>)}</ul>
      </Deep>
    </Tool>
  );
}
