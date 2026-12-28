// Discovery: find agent sites and what Fabric can check on them. All logic lives in @fabric/exec;
// this file renders it. Other origins are read only through the page's consent gate.
import { hostOrRaw, parseSiteList, probeSite, probeSites, SITE_LIST_URL, siteBase, type ListedSite, type SiteProbe } from "@fabric/exec";
import { useEffect, useState } from "react";
import { gate } from "./gate.ts";

const PASSPORT: Record<SiteProbe["passport"]["status"], string> = { valid: "valid AgentFacts", invalid: "does not meet AgentFacts", none: "none published", unreadable: "not readable from this page", declined: "not read: you declined" };
const MANIFEST: Record<SiteProbe["manifest"]["status"], string> = { read: "read", unreadable: "not readable from this page", declined: "not read: you declined" };

function ProbeRow({ name, url, probe, onCheck, onInspect }: { name: string; url: string; probe?: SiteProbe | "checking"; onCheck: () => void; onInspect: (manifestUrl: string) => void }) {
  if (!probe || probe === "checking") {
    return (
      <tr>
        <td><a href={url} rel="noreferrer noopener" target="_blank">{name}</a></td>
        <td colSpan={4} className="note">{probe ? "Checking…" : "Not checked"}</td>
        <td><button className="ghost" onClick={onCheck} disabled={!!probe}>Check</button></td>
      </tr>
    );
  }
  const graded = probe.passport.exams.filter((e) => e.grading === "same as Fabric");
  return (
    <tr>
      <td><a href={url} rel="noreferrer noopener" target="_blank">{name}</a>{!probe.https && <div className="warn">not HTTPS</div>}</td>
      <td>{MANIFEST[probe.manifest.status]}{probe.manifest.reason && <div className="note">{probe.manifest.reason.slice(0, 120)}</div>}</td>
      <td>{probe.networks.map((n) => (
        <div key={n.name}><code>{n.name}</code> {n.valid ? "" : <span className="warn">(problems: {n.problems.slice(0, 2).join("; ")})</span>}
          {n.partners.length > 0 && <div className="note">calls {n.partners.map(hostOrRaw).join(", ")}</div>}
          {n.mcp.length > 0 && <div className="note">MCP {n.mcp.map(hostOrRaw).join(", ")}</div>}
        </div>
      ))}{probe.networks.length === 0 && "none"}</td>
      <td>{PASSPORT[probe.passport.status]}{probe.passport.scores.length > 0 && <div className="note">{probe.passport.scores.length} published scores (author says)</div>}</td>
      <td>{probe.passport.exams.length === 0 ? "none published" : (
        <>{graded.length} of {probe.passport.exams.length} graded by Fabric's code
          {probe.passport.exams.filter((e) => e.grading !== "same as Fabric").map((e) => <div key={e.id} className="note">{e.id}: {e.grading}</div>)}</>
      )}</td>
      <td>{probe.manifest.status === "read" && <button className="ghost" onClick={() => onInspect(probe.manifest.url)}>Inspect in Run and verify</button>}</td>
    </tr>
  );
}

export function Discovery({ onInspect }: { onInspect: (manifestUrl: string) => void }) {
  const home = siteBase(document.baseURI);
  const [probes, setProbes] = useState<Record<string, SiteProbe | "checking">>({});
  const [list, setList] = useState<ListedSite[] | null>(null);
  const [url, setUrl] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [contacted, setContacted] = useState<{ origin: string; allowed: boolean }[]>([]);

  const record = (p: SiteProbe) => setProbes((x) => ({ ...x, [p.site]: p }));
  // A probe that throws must not leave its row on "Checking…" with its button disabled.
  const unstick = (bases?: string[]) => setProbes((x) => Object.fromEntries(Object.entries(x).filter(([k, p]) => p !== "checking" || (bases && !bases.includes(k)))));
  async function check(site: string) {
    setProblem(null);
    let base: string | null = null;
    try {
      base = siteBase(site);
      setProbes((x) => ({ ...x, [base!]: "checking" }));
      record(await probeSite(site, gate.fetch));
    } catch (err) {
      setProblem(`Cannot check ${site}: ${(err as Error).message}`);
      if (base) unstick([base]);
    }
    setContacted(await gate.decided());
  }
  useEffect(() => { check(home); }, []);

  async function loadList() {
    setProblem(null);
    try {
      const res = await gate.fetch(SITE_LIST_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setList(parseSiteList(await res.text()));
    } catch (err) {
      setProblem(`Cannot read the public list: ${(err as Error).message}`);
    }
    setContacted(await gate.decided());
  }

  async function checkAll() {
    if (!list) return;
    const todo = list.filter((s) => !probes[siteBase(s.url)]);
    if (!todo.length) return;
    if (!window.confirm(`Read the public files of ${todo.length} listed sites? Fabric sends a plain request for each site's manifest, network and passport, with no key, no chat and no cookies.`)) return;
    gate.grant(todo.map((s) => s.url)); // one approval for the sites named in the list; any other origin still asks
    setProbes((x) => ({ ...x, ...Object.fromEntries(todo.map((s) => [siteBase(s.url), "checking" as const])) }));
    try {
      await probeSites(todo.map((s) => s.url), gate.fetch, { concurrency: 4, onProbe: record });
    } catch (err) {
      setProblem(`Checking the list stopped: ${(err as Error).message}`);
      unstick(todo.map((s) => siteBase(s.url)));
    }
    setContacted(await gate.decided());
  }

  const mine = probes[home];
  const rows = list ?? [];
  const read = rows.map((s) => probes[siteBase(s.url)]).filter((p): p is SiteProbe => !!p && p !== "checking");
  return (
    <section id="discovery" className="capsules" aria-labelledby="discovery-heading">
      <h2 id="discovery-heading">Discover</h2>
      <p>Find agent sites, see what they publish and which of their exams Fabric's fixed code can grade. Fabric only reads public files; it runs nothing a site serves.</p>
      <div className="table-scroll">
      <table className="scores" id="discovery-table">
        <caption>Sites checked from this page. Scores in a passport are what the author says; import their capsules to re-grade them.</caption>
        <thead><tr><th scope="col">Site</th><th scope="col">Manifest</th><th scope="col">Networks</th><th scope="col">Passport</th><th scope="col">Exams</th><th scope="col"></th></tr></thead>
        <tbody>
          <ProbeRow name="This site" url={home} probe={mine} onCheck={() => check(home)} onInspect={onInspect} />
          {Object.entries(probes).filter(([k]) => k !== home && !rows.some((s) => siteBase(s.url) === k)).map(([k, p]) => <ProbeRow key={k} name={new URL(k).host + new URL(k).pathname} url={k} probe={p} onCheck={() => check(k)} onInspect={onInspect} />)}
          {rows.map((s) => <ProbeRow key={s.url} name={s.name} url={s.url} probe={probes[siteBase(s.url)]} onCheck={() => check(s.url)} onInspect={onInspect} />)}
        </tbody>
      </table>
      </div>
      <form className="actions" onSubmit={(e) => { e.preventDefault(); if (url) check(url); }}>
        <label htmlFor="discover-url">Site URL</label>
        <input id="discover-url" type="url" required placeholder="https://example.org/" value={url} onChange={(e) => setUrl(e.target.value)} size={40} />
        <button>Check</button>
        <button type="button" className="ghost" onClick={loadList} disabled={!!list}>Load the challenge's public list</button>
        {list && <button type="button" className="ghost" onClick={checkAll}>Check all {list.length} listed sites</button>}
      </form>
      <p className="note">The list is read from {new URL(SITE_LIST_URL).host}, after you allow it.</p>
      {problem && <p className="warn" role="alert">{problem}</p>}
      {list && read.length > 0 && (
        <p id="discovery-summary" role="status">
          Of {read.length} listed sites checked: {read.filter((p) => p.manifest.status === "read").length} manifests readable from this page,{" "}
          {read.filter((p) => p.networks.some((n) => n.valid)).length} with a network Fabric can inspect, {read.filter((p) => p.passport.status === "valid").length} with a valid passport,{" "}
          {read.filter((p) => p.passport.exams.some((e) => e.grading === "same as Fabric")).length} with exams Fabric can grade.
        </p>
      )}
      {contacted.length > 0 && <p className="note">Origins this page asked about: {contacted.map((c) => `${new URL(c.origin).host} (${c.allowed ? "allowed" : "declined"})`).join(", ")}.</p>}
    </section>
  );
}
