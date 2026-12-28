// Discovery: find agent sites and what Fabric can check on them. A site is read only from its
// public files (agent manifest, network definitions, passport); nothing it serves is run here.
// Every origin outside the page goes through one OriginGate, which asks once per origin.
import { EXAMS, examDigest, validatePassport } from "@fabric/core";
import { inspectArtifact, secureOrigin } from "./inspect.ts";

// The challenge's public list of sites that follow the Open Agentic Web principles.
export const SITE_LIST_URL = "https://raw.githubusercontent.com/cognizant-ai-labs/agentic-web/main/docs/agentic_websites.md";

export type ListedSite = { url: string; name: string; description: string; team: string; agent_url: string | null };

// The list is a Markdown table: | URL | Name | Description | DevPost Team | Agent URL |.
export function parseSiteList(markdown: string): ListedSite[] {
  const sites: ListedSite[] = [];
  for (const line of markdown.split("\n")) {
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.length < 5 || !/^https?:\/\//.test(cells[0])) continue; // header, separator and prose
    try { new URL(cells[0]); } catch { continue; }
    const team = cells.at(-2)!.replace(/`/g, "");
    sites.push({ url: cells[0], name: cells[1], description: cells.slice(2, -2).join(" | "), team: team === "-" ? "" : team, agent_url: cells.at(-1)!.match(/\((https?:\/\/[^)\s]+)\)/)?.[1] ?? null });
  }
  return sites;
}

export class DeclinedError extends Error {
  readonly origin: string;
  constructor(origin: string) { super(`the visitor declined contact with ${origin}`); this.origin = origin; }
}

// Consent before each external origin. A plain GET for public files: no cookies, no referrer.
export class OriginGate {
  private decisions = new Map<string, Promise<boolean>>();
  private ask: (origin: string) => boolean | Promise<boolean>;
  private f: typeof fetch;
  readonly home: string | null;
  // Plain fields, not parameter properties: Node runs these sources by stripping types only.
  constructor(ask: (origin: string) => boolean | Promise<boolean>, f: typeof fetch = (...a) => fetch(...a), home: string | null = null) {
    this.ask = ask; this.f = f; this.home = home;
  }
  grant(origins: string[]) { for (const o of origins) this.decisions.set(new URL(o).origin, Promise.resolve(true)); }
  decided() { return Promise.all([...this.decisions].map(async ([origin, d]) => ({ origin, allowed: await d }))); }
  fetch: typeof fetch = async (input, init) => {
    const origin = new URL(String((input as Request)?.url ?? input)).origin;
    if (origin !== this.home) {
      if (!this.decisions.has(origin)) this.decisions.set(origin, Promise.resolve(this.ask(origin)).catch(() => false));
      if (!(await this.decisions.get(origin))) throw new DeclinedError(origin);
    }
    return this.f(input, { ...init, credentials: "omit", referrerPolicy: "no-referrer" });
  };
}

export type ExamMatch = { id: string; version: number; title: string; digest: string; grading: "same as Fabric" | "another version" | "unknown to Fabric" };
export type SiteProbe = {
  schema: "fabric.discovery/1";
  site: string;
  checked_at: string;
  https: boolean;
  manifest: { url: string; status: "read" | "unreadable" | "declined"; reason: string | null; artifact_hash: string | null; actions_readable: boolean | null };
  networks: { name: string; front_man: string; version: string; url: string; valid: boolean; problems: string[]; partners: string[]; mcp: string[] }[];
  passport: { url: string; status: "valid" | "invalid" | "none" | "unreadable" | "declined"; problems: string[]; label: string | null; exams: ExamMatch[]; scores: { model: string; task: string; passed: number; failed: number; cannot_check: number }[] };
};

// A listed URL is a page; the manifest sits at its derived site base (the directory of the page).
export const siteBase = (url: string) => { const u = new URL(url); return u.pathname.split("/").pop()!.includes(".") ? new URL("./", u.origin + u.pathname).href : u.origin + u.pathname.replace(/\/?$/, "/"); };

const why = (err: unknown) => (err instanceof DeclinedError ? "declined" : "unreadable");
const isObject = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
// A host to show for a partner or MCP reference another site published; one that is not a URL is shown as written.
export const hostOrRaw = (ref: unknown) => { try { return new URL(String(ref)).host; } catch { return String(ref); } };

export async function probeSite(siteUrl: string, f: typeof fetch): Promise<SiteProbe> {
  const base = siteBase(siteUrl);
  const probe: SiteProbe = {
    schema: "fabric.discovery/1", site: base, checked_at: new Date().toISOString(), https: secureOrigin(base),
    manifest: { url: base + "agent-manifest.json", status: "unreadable", reason: null, artifact_hash: null, actions_readable: null },
    networks: [], passport: { url: base + "agent-facts.json", status: "none", problems: [], label: null, exams: [], scores: [] },
  };
  const [inspection, passport] = await Promise.all([
    inspectArtifact(probe.manifest.url, f).catch((err: Error) => { probe.manifest.status = why(err); probe.manifest.reason = err.message; return null; }),
    f(probe.passport.url).then(async (r) => (r.ok ? r.json() : r.status === 404 ? null : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch((err: Error) => { probe.passport.status = why(err); probe.passport.problems = [err.message]; return undefined; }),
  ]);
  if (inspection) {
    probe.manifest = { ...probe.manifest, status: "read", artifact_hash: inspection.artifact_hash, actions_readable: inspection.actions.module_url ? !inspection.actions.module_error : null };
    if (!inspection.manifest_validation.ok) probe.manifest.reason = inspection.manifest_validation.errors.join("; ");
    probe.networks = inspection.networks.map((n) => ({ name: n.name, front_man: n.front_man, version: n.version, url: n.url, valid: n.validation.ok, problems: [...n.validation.errors, ...n.validation.warnings], partners: n.dependencies.remote, mcp: n.dependencies.mcp }));
  }
  if (passport) {
    const v = validatePassport(passport);
    probe.passport.status = v.ok ? "valid" : "invalid";
    if (!v.ok) probe.passport.problems = v.errors.slice(0, 5);
    probe.passport.label = typeof passport.label === "string" ? passport.label : null;
    const fab = passport.fabric ?? {};
    // A passport is another site's file: entries that are not objects are skipped, never read.
    probe.passport.scores = (Array.isArray(fab.scores) ? fab.scores : []).filter(isObject).map((s: any) => ({ model: String(s.model), task: String(s.task), passed: Number(s.passed) || 0, failed: Number(s.failed) || 0, cannot_check: Number(s.cannot_check) || 0 }));
    probe.passport.exams = await Promise.all((Array.isArray(fab.exams) ? fab.exams : []).filter(isObject).map(async (e: any): Promise<ExamMatch> => {
      const mine = EXAMS.find((x) => x.id === e.id);
      // The digest covers id, version and prompt; the grade is Fabric's code at that version.
      const grading = !mine ? "unknown to Fabric" : (await examDigest(mine)) === e.digest ? "same as Fabric" : "another version";
      return { id: String(e.id), version: Number(e.version), title: String(e.title ?? ""), digest: String(e.digest), grading };
    }));
  }
  return probe;
}

// Probe several sites, a few at a time, in the order given.
export async function probeSites(urls: string[], f: typeof fetch, o: { concurrency?: number; onProbe?: (p: SiteProbe) => void } = {}): Promise<SiteProbe[]> {
  const out: SiteProbe[] = new Array(urls.length);
  let next = 0;
  const worker = async () => { while (next < urls.length) { const i = next++; out[i] = await probeSite(urls[i], f); o.onProbe?.(out[i]); } };
  await Promise.all(Array.from({ length: Math.min(o.concurrency ?? 4, urls.length) }, worker));
  return out;
}
