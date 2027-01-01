// Check documents: an agent answers from the visitor's own documents, and @fabric/exec finds each quote
// in its original, shows where the documents differ, and says what waits for a person. This file renders it.
import { useEffect, useRef, useState } from "react";
import { ASK_ALWAYS, decideDocumentReview, documentPrompt, keyIdOf, MAX_DOCUMENT_TEXT, publicKeyOf, runDocumentReview, verifyDocumentReview, type Approvals, type Decision, type DocumentReview } from "@fabric/exec";
import { download } from "./download.ts";
import { t } from "./lang.ts";
import { lookOf } from "./Machine.tsx";
import { canAsk } from "./Quick.tsx";
import type { SavedReview } from "./store.ts";
import { failureReason } from "./Studio.tsx";
import { Deep, openTool, Tool } from "./Tool.tsx";
import { modelDestination, workspace } from "./workspace.ts";

const RULES: [keyof Approvals, string][] = [["send", "before my documents go to the AI model"], ["conflict", "when two documents do not agree"], ["final", "before an answer counts as approved"]];
const WORDS = { PASS: "Quotes found", FAIL: "Quote problem", "CANNOT CHECK": "Needs a look" };
const APPROVAL = { WAITING: "Waiting for a person", APPROVED: "Approved by a person", REJECTED: "Rejected by a person", "NOT NEEDED": "No approval asked for" };
const FREE_MODEL_BYTES = 31_000; // the site's own model service takes 32,000 for a whole request (model-service.js)
const EXAMPLE = {
  question: "How often must the coolant filter be replaced?",
  documents: [
    { name: "pump-manual.txt", text: "Pump P-4 manual (made-up example)\n\nThe coolant filter must be replaced every 640 operating hours.\nThe spindle must be inspected every 200 operating hours." },
    { name: "service-bulletin.txt", text: "Service bulletin 7 for pump P-4 (made-up example)\n\nThe coolant filter must be replaced every 500 operating hours.\nUse only original filters." },
  ],
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const failed = (e: unknown) => (["TimeoutError", "ProviderError", "ProviderHttpError"].includes((e as Error)?.name) ? failureReason(e) : String((e as Error)?.message ?? e));
export const usage = (u: { prompt_tokens: number | null; completion_tokens: number | null; usd: number | null }) =>
  `${u.prompt_tokens === null || u.completion_tokens === null ? "tokens not known" : `${(u.prompt_tokens + u.completion_tokens).toLocaleString("en")} tokens`}, ${u.usd === null ? "cost not known" : u.usd === 0 ? "no cost to you" : `$${u.usd.toFixed(4)}`}`;

export function Documents({ engine, saved, onSaved }: { engine: any; saved: number; onSaved: () => void }) {
  const [list, setList] = useState<SavedReview[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [documents, setDocuments] = useState<{ name: string; text: string }[]>([]);
  const [parent, setParent] = useState<DocumentReview["parent"]>(null);
  const [approvals, setApprovals] = useState(ASK_ALWAYS);
  const [price, setPrice] = useState({ input: "", output: "" });
  const [note, setNote] = useState("");
  const [place, setPlace] = useState<{ document: string; start: number; end: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [deciding, setDeciding] = useState(false); // one at a time: two would start from the same record
  const [running, setRunning] = useState<AbortController | null>(null);
  const mark = useRef<HTMLElement>(null);

  const load = () => workspace.info().then((w) => setList(w?.reviews ?? [])).catch((e) => setProblems([`Could not read your saved checks: ${e.message}`]));
  useEffect(() => void load(), [saved]);
  useEffect(() => {
    workspace.info().then((w) => {
      if (w?.settings.approvals) setApprovals(w.settings.approvals);
      if (w?.settings.price) setPrice({ input: String(w.settings.price.input), output: String(w.settings.price.output) });
    }).catch(() => {});
  }, []);
  useEffect(() => mark.current?.scrollIntoView({ block: "nearest" }), [place]);

  useEffect(()=>{
    const receive=(e:Event)=>{
      const data=(e as CustomEvent).detail;
      if(!data || typeof data.text!=="string" || typeof data.question!=="string")return;
      if(running || documents.length || question.trim()){
        setProblems(["La revisión actual se conserva. Quita las fuentes y borra la pregunta antes de traer otro cuaderno."]);
        return;
      }
      setQuestion(data.question);setDocuments([{name:t("Sources of the notebook","Fuentes del cuaderno"),text:data.text}]);
      setParent(null);setOpenId(null);setProblems([]);setPlace(null);
    };
    window.addEventListener("fabric:review",receive);
    return ()=>window.removeEventListener("fabric:review",receive);
  },[documents,question,running]);

  const funded = !!engine?.publisherFundedLLM;
  const model = engine?.modelOverride || engine?.top?.network?.config?.llm_config?.model_name;
  const size = bytes(JSON.stringify(documentPrompt(question, documents.map((d, i) => ({ id: `D${i + 1}`, sha256: "", ...d })))));
  const long = documents.reduce((n, d) => n + d.text.length, 0) > MAX_DOCUMENT_TEXT ? "These documents are too long to check together. Remove one, or keep only the part you need."
    : funded && size > FREE_MODEL_BYTES ? `These documents are too long for the free model (${Math.ceil(size / 1000)} KB of ${FREE_MODEL_BYTES / 1000}). Remove one, or add your own key in the assistant's settings.` : null;
  const cost = price.input !== "" && price.output !== "" && Number(price.input) >= 0 && Number(price.output) >= 0 ? { input: Number(price.input), output: Number(price.output) } : null;
  const keys = () => workspace.signingKey().catch(() => undefined); // without storage the file stays unsigned
  const save = async (review: DocumentReview) => { await workspace.saveReview({ review }); };
  const say = (e: unknown) => setProblems([(e as Error).message]);

  async function addFiles(files: File[]) {
    const bad: string[] = [];
    const good: typeof documents = [];
    for (const f of files) {
      try {
        if (f.size > MAX_DOCUMENT_TEXT * 4) throw new Error("it is too long");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
        if (!text.trim() || text.includes("\0")) throw new Error("it has no text");
        good.push({ name: f.name, text });
      } catch (e) { bad.push(`${f.name} was not added: ${e instanceof TypeError ? "it is not a text file. Save it as .txt first" : (e as Error).message}.`); }
    }
    setDocuments((d) => [...d, ...good]);
    setProblems(bad);
  }

  async function run() {
    const control = new AbortController();
    setRunning(control);
    setProblems([]);
    setPlace(null);
    setOpenId(null); // the last result is not about this question
    try {
      const target = modelDestination(engine);
      const r = await runDocumentReview({
        question, documents, approvals, parent, target, price: funded ? { input: 0, output: 0 } : cost, keys: await keys(), signal: control.signal, explain: failed, keep: save,
        ask: () => window.confirm(`Send ${documents.length === 1 ? "this document" : `these ${documents.length} documents`} (${documents.map((d) => d.name).join(", ")}) and your question to ${target}? About ${Math.ceil(size / 4).toLocaleString("en")} tokens.`),
        chat: (prompt) => engine.top.llm.chat({ model, origin: location.origin, messages: [{ role: "user", content: prompt }], signal: AbortSignal.any([control.signal, AbortSignal.timeout(120_000)]) }),
      });
      setOpenId(r.id);
      setParent(null);
    } catch (e) { say(e); } finally { setRunning(null); await load(); onSaved(); }
  }

  async function decide(r: DocumentReview, d: Decision) {
    setDeciding(true);
    try { await save(await decideDocumentReview(r, { ...d, note }, await keys())); setNote(""); setProblems([]); await load(); } catch (e) { say(e); } finally { setDeciding(false); }
    onSaved();
  }

  // Someone else's file: nothing it says is believed, and it never replaces a check made here.
  async function openFile(file: File) {
    try {
      const data = JSON.parse(await file.text()) as DocumentReview;
      const mine = await keys();
      const c = await verifyDocumentReview(data, { trustedKeys: mine ? [await keyIdOf(await publicKeyOf(mine.publicKey))] : [] });
      if (!c.valid) return setProblems([`${file.name} was not opened: ${c.problems[0]}.`]);
      const held = list.find((x) => x.review.id === data.id);
      if (!held) await workspace.saveReview({ review: data, imported: true });
      setOpenId(data.id);
      setPlace(null);
      setProblems(held ? ["This check is already in your workspace, so yours is kept."] : []);
      onSaved();
    } catch (e) { setProblems([`${file.name} was not opened: ${e instanceof SyntaxError ? "it is not a Fabric file" : (e as Error).message}.`]); }
  }

  const reuse = (r: Pick<DocumentReview, "question" | "documents">, from: DocumentReview["parent"]) => { setQuestion(r.question); setDocuments(r.documents.map(({ name, text }) => ({ name, text }))); setParent(from); document.getElementById("documents")!.scrollIntoView(); };
  const entry = list.find((x) => x.review.id === openId);
  const r = entry?.review;
  const a = r?.assessment;
  const before = r?.parent && list.find((x) => x.review.id === r.parent!.id)?.review;
  const nameOf = (id: string) => r?.documents.find((d) => d.id === id)?.name ?? id;
  const shown = place && r?.documents.find((d) => d.id === place.document);
  const error = r?.events.find((e) => e.type === "error")?.data.description;
  const See = ({ at }: { at: { document: string; start: number; end: number; line: number } }) => <button className="link" onClick={() => setPlace({ ...at })}>{nameOf(at.document)}, line {at.line}</button>;

  return (
    <Tool id="documents" title="Check documents" about="Ask about your documents, and see where each answer comes from.">
      <p>Add your documents and ask. The agent must quote them. Fabric finds each quote in the original and shows you where two documents do not agree.</p>
      <div className="actions">
        <label htmlFor="document-files">Add text documents</label>
        <input id="document-files" type="file" multiple accept=".txt,.md,.csv,.json,.html,text/*" disabled={!!running} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void addFiles(f); }} />
        {!documents.length && <button className="ghost" onClick={() => reuse(EXAMPLE as DocumentReview, null)}>Try an example</button>}
      </div>
      {documents.length > 0 && <ul id="document-list">{documents.map((d, i) => <li key={i}>{d.name} <button className="link" disabled={!!running} aria-label={`Remove ${d.name}`} onClick={() => setDocuments(documents.filter((_, j) => j !== i))}>Remove</button></li>)}</ul>}
      <div className="ask">
        <label htmlFor="document-question">Your question</label>
        <input id="document-question" value={question} disabled={!!running} onChange={(e) => setQuestion(e.target.value)} />
      </div>
      <fieldset disabled={!!running}>
        <legend>Ask me first</legend>
        {RULES.map(([k, words]) => <label key={k} className="tick"><input type="checkbox" checked={approvals[k]} onChange={(e) => { const next = { ...approvals, [k]: e.target.checked }; setApprovals(next); workspace.saveSettings({ approvals: next }).catch(say); }} />{words}</label>)}
      </fieldset>
      <div className="actions">
        {running ? <button onClick={() => running.abort()}>Stop</button> : <button disabled={!canAsk(engine) || !engine?.top?.llm || !documents.length || !question.trim() || !!long} onClick={run}>Check my documents</button>}
        {running && <span role="status">Reading and checking…</span>}
      </div>
      {long && documents.length > 0 && <p className="warn" role="alert">{long}</p>}
      <p className="note">{canAsk(engine) ? `Your documents and question go to ${modelDestination(engine)}. The result stays in this browser.` : <>This needs a key from an AI provider. <button className="link" onClick={() => openTool("assistant")}>Add it in the assistant's settings</button></>}</p>
      {problems.length > 0 && <ul className="messages warn" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}

      <div className="actions">
        {list.length > 0 && <><label htmlFor="review-pick">Saved checks</label>
          <select id="review-pick" value={r?.id ?? ""} onChange={(e) => { setOpenId(e.target.value); setPlace(null); }}><option value="" disabled>Choose one</option>{list.map(({ review: x, imported }) => <option key={x.id} value={x.id}>{imported ? "From a file: " : ""}{x.question}</option>)}</select></>}
        <label htmlFor="review-file">Open someone's check</label>
        <input id="review-file" type="file" accept=".json,application/json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void openFile(f); }} />
      </div>

      {r && a && <article className="capsule" id="review" aria-labelledby="review-heading">
        <h3 id="review-heading">{r.question}</h3>
        <p><span className={`verdict ${lookOf(a.verdict)}`}>{WORDS[a.verdict]}</span> <span className="verdict none">{entry.imported && a.approval !== "NOT NEEDED" ? `Its author: ${APPROVAL[a.approval].toLowerCase()}` : APPROVAL[a.approval]}</span></p>
        <ul>{a.reasons.map((x) => <li key={x}>{x}</li>)}{!!error && <li className="warn">{String(error)}</li>}{r.events[1]?.data.decision === "decline" && <li>You said no, so nothing was sent.</li>}</ul>
        {a.answer && <p id="review-answer">{a.answer}</p>}
        {before && <p className="compare">The other agent said: {before.assessment.answer ?? "nothing"} ({WORDS[before.assessment.verdict].toLowerCase()})</p>}

        {a.conflicts.length > 0 && <><h4>Your documents do not agree</h4>
          {a.conflicts.map((c) => <div key={c.id} className="cell conflict">
            <p><strong>{c.fact}</strong>{!c.in_answer && <span className="note"> The answer does not use this.</span>}</p>
            <ul>{c.sides.map((s, i) => <li key={i}>{c.decided && c.keep === i && <span className="verdict none">Chosen</span>} <q>{s.quote}</q> <See at={s} />
              {!entry.imported && !c.decided && <button className="ghost" disabled={deciding} aria-label={`Use ${nameOf(s.document)}, line ${s.line}`} onClick={() => decide(r, { step: "conflict", conflict: c.id, keep: i })}>Use this one</button>}</li>)}</ul>
            {c.decided && c.keep === null && <p>A person said this is not a problem.</p>}
            {!entry.imported && !c.decided && <button className="link" disabled={deciding} onClick={() => decide(r, { step: "conflict", conflict: c.id, keep: null })}>This is not a problem</button>}
          </div>)}</>}
        {!a.compared_all && <p className="note">These documents have too many numbers to compare every sentence. Only the first ones were compared.</p>}

        {a.citations.length > 0 && <><h4>Where it comes from</h4>
          <ul id="citations">{a.citations.map((c, i) => <li key={i}><span className={`verdict ${c.problem ? "fail" : "pass"}`}>{c.problem ? "Problem" : "Found"}</span> <strong>{c.fact}: {c.value}</strong><br /><q>{c.quote}</q> {c.place && <See at={c.place} />}{c.problem && <span className="warn"> {c.problem}.</span>}</li>)}</ul></>}
        {shown && <div id="original"><h4>{shown.name}</h4><pre tabIndex={0}>{shown.text.slice(0, place.start)}<mark ref={mark}>{shown.text.slice(place.start, place.end)}</mark>{shown.text.slice(place.end)}</pre></div>}

        {!entry.imported && a.answer !== null && (a.waiting.length > 0 || a.approval !== "NOT NEEDED") && <div className="repair">
          <label>Why (optional)<input value={note} disabled={deciding} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
          <button disabled={deciding || a.waiting.includes("conflict")} onClick={() => decide(r, { step: "final", decision: "APPROVED" })}>Approve</button>
          <button className="ghost" disabled={deciding || a.waiting.includes("conflict")} onClick={() => decide(r, { step: "final", decision: "REJECTED" })}>Reject</button>
          <p className="note">{a.waiting.includes("conflict") ? "First choose what to do where your documents do not agree." : "Your decision is saved next to the result. It does not change it."}</p>
        </div>}

        <p className="note">Used: {a.use.calls} model call{a.use.calls === 1 ? "" : "s"}{a.use.calls > 0 && `, ${usage(a.use)}`}.</p>
        <div className="actions">
          <button onClick={() => { if (confirm("This file includes your documents, the answer and your decisions. Share it only with people who may read them.")) download(`document-check-${r.id.slice(0, 8)}.json`, r); }}>Save the evidence</button>
          <button className="ghost" disabled={!!running} onClick={() => reuse(r, { id: r.id, review_hash: r.review_hash })}>Ask again on my agent</button>
          <button className="ghost" onClick={async () => { if (confirm("Delete this check and its record?")) { await workspace.deleteReview(r.id).catch(say); setOpenId(null); onSaved(); } }}>Delete</button>
        </div>
        <Deep title="Every step">
          <ol className="log">{r.events.map((e) => <li key={e.hash}>{new Date(e.at).toLocaleString()} · {e.actor} · {e.type} · <code>{e.type === "envelope" ? `documents ${r.documents.map((d) => `${d.name} ${d.sha256.slice(7, 19)}`).join(", ")}` : Object.entries(e.data).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")}</code></li>)}</ol>
        </Deep>
      </article>}

      <p className="note">Fabric checks that a quote is in the document, not that the document is right. It finds numbers that differ in nearly equal sentences, and differences the agent quotes. It can miss others.</p>
      <Deep>
        <p>The evidence file has the documents, the answer, every step and every decision, chained by hash and signed by this workspace. Whoever opens it gets the same result worked out again, with no AI.</p>
        <div className="fields">
          {(["input", "output"] as const).map((k) => <label key={k}>{k === "input" ? "Dollars per million tokens sent" : "Dollars per million tokens received"}<input type="number" min={0} step="any" value={price[k]} onChange={(e) => setPrice({ ...price, [k]: e.target.value })} onBlur={() => workspace.saveSettings({ price: cost ?? undefined }).catch(say)} /></label>)}
        </div>
        <p className="note">Your provider's price, to work out the cost of your own key. Fabric does not know it.</p>
      </Deep>
    </Tool>
  );
}
