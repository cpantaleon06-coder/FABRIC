import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../partner/assistant.css"; // the challenge's own stylesheet, unchanged; fabric.css sets its colors
import { CapsulePanel } from "./CapsulePanel.tsx";
import { Discovery } from "./Discovery.tsx";
import { Passport } from "./Passport.tsx";
import { Team } from "./Team.tsx";
import { Workbench } from "./Workbench.tsx";
import { WorkspaceBar } from "./WorkspaceBar.tsx";
import "./fabric.css";

let booted = false; // the runtime fills the mount once; React may run effects twice in dev

function App() {
  const [status, setStatus] = useState("Connecting the assistant…");
  const [engine, setEngine] = useState<any>(null);
  const [startupFailed, setStartupFailed] = useState(false);
  const [target, setTarget] = useState<{ url: string; at: number } | null>(null);

  const [saved, setSaved] = useState(0); // runs the team saved, so Run and verify lists them

  useEffect(() => {
    if (booted) return;
    booted = true;
    const base = new URL("./", document.baseURI).href;
    // The runtime is a plain public module (public/runtime, copied from vendor/ at build), not part of the bundle.
    import(/* @vite-ignore */ new URL("runtime/index.js", base).href)
      .then(({ boot }) => boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href }))
      .then(({ engine }) => {
        setEngine(engine);
        const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
        setStatus(needsKey ? "Add your AI provider key in AI model settings below. It stays in this browser." : "Assistant connected.");
      })
      .catch((error) => {
        console.error("Assistant startup failed", error);
        setStartupFailed(true);
        setStatus("The assistant could not load.");
      });
  }, []);

  return (
    <main className="fabric">
      <header className="masthead">
      <h1>Fabric</h1>
      <p className="lead">
        An open execution-assurance layer for the Agentic Web: inspect published agent networks, check which runtime can run
        them, run them under control and verify the record of what happened.
      </p>
      <p>
        The agent site on this page is <strong>Kestrel Parts</strong>, a demonstration shop with synthetic data. Its network{" "}
        <code>fabric_bench</code> calls an independent partner site, <strong>Ostrava Belts</strong>, on another origin;{" "}
        <code>fabric_desk</code> is the same assistant without that call, so the two show different execution requirements.
      </p>
      <p className="go"><a href="#workbench">Run and verify an agent</a><a href="#assistant">Ask the assistant</a></p>
      </header>
      <nav className="sections" aria-label="Sections">
        <a href="#discovery">Discover</a><a href="#passport">Agent passport</a><a href="#capsules">Check a capsule</a>
        <a href="#ledger">Ledger</a><a href="#team">Agent team</a><a href="#workbench">Run and verify</a><a href="#assistant">Assistant</a>
      </nav>
      <WorkspaceBar engine={engine} />
      <Discovery onInspect={(url) => setTarget({ url, at: Date.now() })} />
      <Passport />
      <CapsulePanel engine={engine} startupFailed={startupFailed} />
      <Team engine={engine} startupFailed={startupFailed} onSaved={() => setSaved((n) => n + 1)} />
      <Workbench engine={engine} startupFailed={startupFailed} target={target} saved={saved} />
      <section id="assistant" className="assistant" aria-labelledby="assistant-heading">
        <h2 id="assistant-heading">Ask the Kestrel Parts assistant</h2>
        <p>
          This is the <code>fabric_bench</code> network, the one Fabric runs its exams on. It answers from the shop's own
          synthetic data, so a right answer shows the model used the tools. Ask about LM-330 and it asks Ostrava Belts, after
          you agree on a consent card.
        </p>
        {engine && <p className="assistant-note">
          {engine?.publisherFundedLLM
            ? "No key needed: this site pays for the model. Your messages and this page's data go through this site's own service to Cloudflare Workers AI. With your own key, they go to the AI provider you choose in the settings below."
            : "Your messages and this page's data go to the AI provider you choose in the settings below, with your own key."}
        </p>}
        <p id="assistant-status" role="status">{status}</p>
        <div id="agent-app">
          <div data-ns-slot="header"></div>
          <div className="assistant-panels">
            <div data-ns-slot="chat"></div>
            <div data-ns-slot="agents"></div>
          </div>
          <div data-ns-slot="settings"></div>
        </div>
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
