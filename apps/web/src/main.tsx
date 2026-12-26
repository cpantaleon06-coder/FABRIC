import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./assistant.css";
import { CapsulePanel } from "./CapsulePanel.tsx";
import { Discovery } from "./Discovery.tsx";
import { Passport } from "./Passport.tsx";
import { Workbench } from "./Workbench.tsx";
import "./fabric.css";

let booted = false; // the runtime fills the mount once; React may run effects twice in dev

function App() {
  const [status, setStatus] = useState("Connecting the assistant…");
  const [engine, setEngine] = useState<any>(null);
  const [target, setTarget] = useState<{ url: string; at: number } | null>(null);

  useEffect(() => {
    if (booted) return;
    booted = true;
    const base = new URL("./", document.baseURI).href;
    // The runtime is a plain public module (public/runtime), not part of the bundle.
    import(/* @vite-ignore */ new URL("runtime/index.js", base).href)
      .then(({ boot }) => boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href }))
      .then(({ engine }) => {
        setEngine(engine);
        const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
        setStatus(needsKey ? "Add your AI provider key in AI model settings below. It stays in this browser." : "Assistant connected.");
      })
      .catch((error) => {
        console.error("Assistant startup failed", error);
        setStatus("The assistant could not load.");
      });
  }, []);

  return (
    <main className="fabric">
      <h1>Fabric</h1>
      <p className="lead">Agent work that arrives with its own check, so you can run it again on your own model.</p>
      <Discovery onInspect={(url) => setTarget({ url, at: Date.now() })} />
      <Passport />
      <CapsulePanel engine={engine} />
      <Workbench engine={engine} target={target} />
      <section id="assistant" className="assistant" aria-labelledby="assistant-heading">
        <h2 id="assistant-heading">Ask the Kestrel Parts bench network</h2>
        <p>
          This is the network Fabric uses for its exams. It answers from the shop's own data, which is made up, so a
          right answer shows the model used the tools.
        </p>
        <p className="assistant-note">
          Your messages and this page's data go to the AI provider you choose in the settings below, with your own key.
        </p>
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
