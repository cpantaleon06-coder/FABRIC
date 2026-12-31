// This site's agent passport (agent-facts.json): who the agent is, and one score per model and
// task type, each backed by capsules a visitor can import and re-run.
import { useEffect, useState } from "react";
import { Tool } from "./Tool.tsx";

export function Passport() {
  const [p, setP] = useState<any>(null);
  useEffect(() => {
    fetch(new URL("agent-facts.json", document.baseURI)).then((r) => (r.ok ? r.json() : null)).then(setP).catch(() => setP(null));
  }, []);
  if (!p) return null;
  const scores: any[] = p.fabric?.scores ?? [];
  const titles: Record<string, string> = Object.fromEntries((p.fabric?.exams ?? []).map((e: any) => [e.id, e.title]));
  return (
    <Tool id="passport" title="Agent scores" about="How the shop's agent did in its tests, model by model.">
      <p>
        {p.label}: {p.description} Version {p.version}. The fields follow NANDA AgentFacts (<a href="agent-facts.json">agent-facts.json</a>).
        There is no overall score: each one below is for one model and one task type.
      </p>
      {scores.length ? (
        <div className="table-scroll"><table className="scores">
          <caption>Scores from sealed capsules whose own output re-grades to the claimed verdict. Each exam is published with its digest, so another site can tell whether its fixed code grades the same exam.</caption>
          <thead><tr><th scope="col">Task</th><th scope="col">Model</th><th scope="col">Pass</th><th scope="col">Fail</th><th scope="col">Cannot check</th><th scope="col">Fingerprint</th></tr></thead>
          <tbody>
            {scores.map((s) => (
              <tr key={s.task + s.model + s.agent_fingerprint}>
                <td>{s.task}{titles[s.task] && <div className="note">{titles[s.task]}</div>}</td><td>{s.model}</td><td>{s.passed}</td><td>{s.failed}</td><td>{s.cannot_check}</td><td><code>{s.agent_fingerprint.slice(7, 19)}</code></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : <p>No scores yet.</p>}
      {p.fabric?.excluded?.length > 0 && <p className="note">{p.fabric.excluded.length} capsules were left out (changed, or their output does not support their claim).</p>}
    </Tool>
  );
}
