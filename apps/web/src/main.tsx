import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Capsule } from "@fabric/core";
import "../../partner/assistant.css"; // the challenge's own stylesheet, unchanged; fabric.css sets its colors
import { Activity } from "./Activity.tsx";
import { token } from "./Board.tsx";
import { CapsulePanel } from "./CapsulePanel.tsx";
import { Documents } from "./Documents.tsx";
import { Discovery } from "./Discovery.tsx";
import { Landing, Notice } from "./Landing.tsx";
import { t } from "./lang.ts";
import { Passport } from "./Passport.tsx";
import { Studio } from "./Studio.tsx";
import { Team } from "./Team.tsx";
import { openTool, Tool } from "./Tool.tsx";
import { Workbench } from "./Workbench.tsx";
import { WorkspaceBar } from "./WorkspaceBar.tsx";
import { modelDestination } from "./workspace.ts";
import "./fabric.css";

declare const WORKSPACE_BUILD: boolean;
const studio = WORKSPACE_BUILD || !(["localhost", "127.0.0.1", "web.fabric.test"].includes(location.hostname) && new URLSearchParams(location.search).has("lab"));
// The address alone is the start page. "?app", or a link to one of the tools, is the workspace. The installed Fabric opens the workspace.
const has = (name: string) => new URLSearchParams(location.search).has(name);
const START = ["", "#install", "#guides", "#questions", "#terms", "#assistant"];
const landing = studio && !token && !["app", "studio", "advanced", "new"].some(has) && START.includes(location.hash);
let booted = false; // the runtime fills the mount once; React may run effects twice in dev

function App() {
  const [status, setStatus] = useState("Connecting the assistant…");
  const [engine, setEngine] = useState<any>(null);
  const [startupFailed, setStartupFailed] = useState(false);
  const [target, setTarget] = useState<{ url: string; at: number } | null>(null);

  const [saved, setSaved] = useState(0); // runs another section saved, so the tools list them
  const [sent, setSent] = useState<{ capsule: Capsule } | null>(null); // the example file, for Check a file

  useEffect(() => { if (location.hash) openTool(location.hash.slice(1)); }, []); // a link to one tool opens it

  useEffect(() => {
    if (booted) return;
    booted = true;
    const base = new URL("./", document.baseURI).href;
    // The runtime is a plain public module (public/runtime, copied from vendor/ at build), not part of the bundle.
    import(/* @vite-ignore */ new URL("runtime/index.js", base).href)
      .then(async ({ boot }) => {
        // The runtime fills the model from its provider list when it recognizes a new key.
        const { API_KEY_PROVIDERS } = await import(/* @vite-ignore */ new URL("runtime/ui.js", base).href);
        const google = API_KEY_PROVIDERS.find((provider: { name: string }) => provider.name === "Google AI Studio");
        if (google) google.model = "gemini-3.5-flash-lite";
        return boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
      })
      .then(({ engine }) => {
        setEngine(engine);
        const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
        setStatus(needsKey ? "Add your AI provider key in the settings below. It stays in this browser." : "Assistant connected.");
      })
      .catch((error) => {
        console.error("Assistant startup failed", error);
        setStartupFailed(true);
        setStatus("The assistant could not load.");
      });
  }, []);

  const assistant = (
    <Tool expanded={WORKSPACE_BUILD || undefined} id="assistant" title={WORKSPACE_BUILD ? (landing ? t("Ask Fabric", "Pregúntale a Fabric") : "Review a document") : studio ? "Model connection" : "Ask the assistant"} about={WORKSPACE_BUILD ? landing ? t("An agent answers what is not on this page.", "Un agente responde lo que no está en esta página.") : "Paste text for a separate review, or change model settings." : studio ? "Choose a provider and manage your key." : "Chat with the shop's agent, or choose another AI model."}>
      {!studio && <p>
        It knows the shop's made-up data. Ask when part LM-330 can arrive: if you agree, it asks <strong>Ostrava Belts</strong>, another site.
      </p>}
      {engine && <p className="note">
        {engine?.publisherFundedLLM
          ? `No key needed: the model is paid for you. Your messages and this page's data go to ${modelDestination(engine)}. With your own key, they go to the provider you choose below.`
          : "Your messages and this page's data go to the AI provider you choose below, with your own key."}
      </p>}
      <p id="assistant-status" role="status">{status}</p>
      <div id="agent-app" data-workspace={WORKSPACE_BUILD}>
        <div data-ns-slot="header"></div>
        <div className="assistant-panels">
          <div data-ns-slot="chat"></div>
          <div data-ns-slot="agents"></div>
        </div>
        <div data-ns-slot="settings"></div>
      </div>
    </Tool>
  );
  const onSaved = () => setSaved((n) => n + 1);
  const documents = <Documents engine={engine} saved={saved} onSaved={onSaved} />;
  const shopTools = (
    <>
      <Team engine={engine} startupFailed={startupFailed} onSaved={onSaved} />
      <CapsulePanel engine={engine} startupFailed={startupFailed} sent={sent} saved={saved} />
      <Discovery onInspect={(url) => setTarget({ url, at: Date.now() })} />
      <Tool id="partner-desk" title="Ask another site" about="Let the agent ask a supplier, only if you allow it."><div id="desk-slot" /></Tool>
      <Passport />
    </>
  );
  if (landing) return <main className="fabric"><Landing assistant={assistant} /><Notice /></main>;
  if (studio) return (
    <main className="fabric">
      {!token && <Notice />}
      <Studio engine={engine} onSaved={onSaved}>
        {WORKSPACE_BUILD ? (
          <>
            {assistant}
            {documents}
            <Tool id="history" title="History" about="What was done, who decided and what it cost."><Activity saved={saved} /></Tool>
            <WorkspaceBar engine={engine} />
          </>
        ) : (
          <>
            {documents}
            {token && <Tool id="history" title="History" about="What your team, the coding agents and you did, and who decided."><Activity saved={saved} /></Tool>}
            <Tool id="check" title="Check an agent's work" about="Test an agent, open its files and see its scores.">
              <p>Most of these use the agent of Kestrel Parts, a made-up shop. Fixed rules check its answers, not another AI.</p>
              <div className="tools">
                <Workbench toolsOnly engine={engine} startupFailed={startupFailed} target={target} saved={saved} onSaved={onSaved}>{shopTools}</Workbench>
              </div>
            </Tool>
            <Tool id="settings" title="Settings" about="Choose the AI model, and save or delete your data.">
              <div className="tools">
                {assistant}
                <WorkspaceBar engine={engine} />
              </div>
            </Tool>
          </>
        )}
      </Studio>
    </main>
  );
  return (
    <main className="fabric">
      <Workbench engine={engine} startupFailed={startupFailed} target={target} saved={saved} onOpen={(capsule) => setSent({ capsule })} onSaved={onSaved}>
        <h2 className="more">More tools</h2>
        {assistant}
        {documents}
        {shopTools}
        <WorkspaceBar engine={engine} />
      </Workbench>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
