// Discovery: find agent sites and what Fabric can check on them. All logic lives in @fabric/exec;
// this file renders it. Other origins are read only through the page's consent gate.
import { hostOrRaw, parseSiteList, probeSite, probeSites, SITE_LIST_URL, siteBase, type ListedSite, type SiteProbe } from "@fabric/exec";
import { useEffect, useState } from "react";
import { gate } from "./gate.ts";
import { Deep, Tool } from "./Tool.tsx";

const PASSPORT: Record<SiteProbe["passport"]["status"], string> = { valid: "valid AgentFacts", invalid: "does not meet AgentFacts", none: "none published", unreadable: "not readable from this page", declined: "not read: you declined" };
const MANIFEST: Record<SiteProbe["manifest"]["status"], string> = { read: "read", unreadable: "not readable from this page", declined: "not read: you declined" };

type Row = { name: string; url: string; probe?: SiteProbe | "checking" };
const READ: Record<SiteProbe["manifest"]["status"], string> = { read: "Yes", unreadable: "No, it is not public here", declined: "No, you did not allow it" };
const ours = (p: SiteProbe) => p.passport.exams.filter((e) => e.grading === "same as Fabric").length;

function PlainRow({ name, url, probe, onCheck, onInspect }: Row & { onCheck: () => void; onInspect: (manifestUrl: string) => void }) {
  if (!probe || probe === "checking") {
    return (
      <tr>
        <td><a href={url} rel="noreferrer noopener" target="_blank">{name}</a></td>
        <td colSpan={3} className="note">{probe ? "Checking…" : "Not checked"}</td>
        <td><button className="ghost" onClick={onCheck} disabled={!!probe}>Check</button></td>
      </tr>
    );
  }
  return (
    <tr>
      <td><a href={url} rel="noreferrer noopener" target="_blank">{name}</a>{!probe.https && <div className="warn">Not a secure address</div>}</td>
      <td>{READ[probe.manifest.status]}</td>
      <td>{probe.networks.length || "None found"}</td>
      <td>{ours(probe) || "None"}</td>
      <td>{probe.manifest.status === "read" && <button className="ghost" onClick={() => onInspect(probe.manifest.url)}>Look inside</button>}</td>
    </tr>
  );
}

function ProbeRow({ name, probe }: { name: string; probe: SiteProbe }) {
  return (
    <tr>
      <td>{name}</td>
      <td>{MANIFEST[probe.manifest.status]}{probe.manifest.reason && <div className="note">{probe.manifest.reason.slice(0, 120)}</div>}</td>
      <td>{probe.networks.map((n) => (
        <div key={n.name}><code>{n.name}</code> {n.valid ? "" : <span className="warn">(problems: {n.problems.slice(0, 2).join("; ")})</span>}
          {n.partners.length > 0 && <div className="note">calls {n.partners.map(hostOrRaw).join(", ")}</div>}
          {n.mcp.length > 0 && <div className="note">MCP {n.mcp.map(hostOrRaw).join(", ")}</div>}
        </div>
      ))}{probe.networks.length === 0 && "none"}</td>
      <td>{PASSPORT[probe.passport.status]}{probe.passport.scores.length > 0 && <div className="note">{probe.passport.scores.length} published scores (author says)</div>}</td>
      <td>{probe.passport.exams.length === 0 ? "none published" : (
        <>{ours(probe)} of {probe.passport.exams.length} graded by Fabric's code
          {probe.passport.exams.filter((e) => e.grading !== "same as Fabric").map((e) => <div key={e.id} className="note">{e.id}: {e.grading}</div>)}</>
      )}</td>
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
  const sites: Row[] = [
    { name: "This site", url: home, probe: mine },
    ...Object.entries(probes).filter(([k]) => k !== home && !rows.some((s) => siteBase(s.url) === k)).map(([k, probe]) => ({ name: new URL(k).host + new URL(k).pathname, url: k, probe })),
    ...rows.map((s) => ({ name: s.name, url: s.url, probe: probes[siteBase(s.url)] })),
  ];
  const read = rows.map((s) => probes[siteBase(s.url)]).filter((p): p is SiteProbe => !!p && p !== "checking");
  return (
    <Tool id="discovery" title="Find agents" about="See which sites have an AI agent.">
      <p>Write the address of a site to see if it has agents. Fabric asks you first, and reads only public files.</p>
      <form className="actions" onSubmit={(e) => { e.preventDefault(); if (url) check(url); }}>
        <label htmlFor="discover-url">Site address</label>
        <input id="discover-url" type="url" required placeholder="https://example.org/" value={url} onChange={(e) => setUrl(e.target.value)} size={40} />
        <button>Check</button>
        <button type="button" className="ghost" onClick={loadList} disabled={!!list}>Show the challenge's sites</button>
        {list && <button type="button" className="ghost" onClick={checkAll}>Check all {list.length} sites</button>}
      </form>
      <p className="note">The list comes from {new URL(SITE_LIST_URL).host}, if you allow it.</p>
      {problem && <p className="warn" role="alert">{problem}</p>}
      <div className="table-scroll"><table className="scores" id="discovery-table">
        <thead><tr><th scope="col">Site</th><th scope="col">Could Fabric read it?</th><th scope="col">Agents</th><th scope="col">Tests Fabric can check</th><th scope="col"></th></tr></thead>
        <tbody>{sites.map((r) => <PlainRow key={r.url} {...r} onCheck={() => check(r.url)} onInspect={onInspect} />)}</tbody>
      </table></div>
      <Deep>
      <div className="table-scroll"><table className="scores" id="discovery-details">
        <caption>Sites checked from this page. Their scores are what the author says: import their capsules to grade them again.</caption>
        <thead><tr><th scope="col">Site</th><th scope="col">Manifest</th><th scope="col">Networks</th><th scope="col">Passport</th><th scope="col">Exams</th></tr></thead>
        <tbody>{sites.map((r) => r.probe && r.probe !== "checking" && <ProbeRow key={r.url} name={r.name} probe={r.probe} />)}</tbody>
      </table></div>
      {list && read.length > 0 && (
        <p id="discovery-summary" role="status">
          Of {read.length} listed sites checked: {read.filter((p) => p.manifest.status === "read").length} manifests readable from this page,{" "}
          {read.filter((p) => p.networks.some((n) => n.valid)).length} with a network Fabric can inspect, {read.filter((p) => p.passport.status === "valid").length} with a valid passport,{" "}
          {read.filter((p) => p.passport.exams.some((e) => e.grading === "same as Fabric")).length} with exams Fabric can grade.
        </p>
      )}
      {contacted.length > 0 && <p className="note">Origins this page asked about: {contacted.map((c) => `${new URL(c.origin).host} (${c.allowed ? "allowed" : "declined"})`).join(", ")}.</p>}
      </Deep>
    </Tool>
  );
}
