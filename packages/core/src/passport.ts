// The agent passport: NANDA AgentFacts fields (vendor/agentfacts_schema.json, unchanged) plus
// Fabric's scores. One score per agent, model and task type, built only from capsules whose
// seal holds and whose own output re-grades to the claimed verdict. No global score: the
// AgentFacts `evaluations.performanceScore` field is left out on purpose.
import Ajv from "ajv";
import facts from "./vendor/agentfacts_schema.json" with { type: "json" };
import { EXAMS } from "./exams.ts";
import { examDigest, networkDigest, regrade, verifyCapsule, type Capsule } from "./index.ts";

const validateFacts = new Ajv({ allErrors: true, validateFormats: false, strict: false }).compile(facts);
// shortcut: formats (uri, date-time) are not checked, the values come from our own code; add ajv-formats if passports are imported.

export type Score = { agent: string; model: string; task: string; agent_fingerprint: string; passed: number; failed: number; cannot_check: number; score: number | null; capsules: string[] };

export function validatePassport(data: unknown): { ok: true } | { ok: false; errors: string[] } {
  if (validateFacts(data)) return { ok: true };
  return { ok: false, errors: (validateFacts.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
}

// Group trusted capsules of one agent into scores; say why each other capsule was left out.
export async function scoreCapsules(agent: string, files: unknown[], target?: { url: string; digest: string }): Promise<{ scores: Score[]; excluded: { capsule: string; reason: string }[] }> {
  const counted = new Set<string>();
  const groups = new Map<string, Score>();
  const excluded: { capsule: string; reason: string }[] = [];
  const currentExams = new Map(await Promise.all(EXAMS.map(async (exam) => [exam.id, await examDigest(exam)] as const)));
  for (const data of files) {
    const v = await verifyCapsule(data);
    const id = (data as any)?.digest ?? "unknown";
    if (!v.ok) { excluded.push({ capsule: id, reason: "not a valid capsule" }); continue; }
    const c: Capsule = v.capsule;
    if (c.check.kind !== "exam") { excluded.push({ capsule: id, reason: "not an exam check" }); continue; }
    if (c.check.network_url.replace(/\/+$/, "").split("/").pop() !== agent) { excluded.push({ capsule: id, reason: "another agent" }); continue; }
    if (!v.intact) { excluded.push({ capsule: id, reason: "changed after it was written" }); continue; }
    if (target && c.check.network_url.replace(/\/+$/, "") !== target.url) {
      excluded.push({ capsule: id, reason: "another site or path" });
      continue;
    }
    if (target && c.setup.network_digest !== target.digest) {
      excluded.push({ capsule: id, reason: "network digest does not match" });
      continue;
    }
    if (counted.has(c.digest)) { excluded.push({ capsule: id, reason: "duplicate capsule" }); continue; }
    if (currentExams.get(c.check.exam_id) !== c.check.exam_digest) { excluded.push({ capsule: id, reason: "the exam or its version is not available here" }); continue; }
    const g = await regrade(c);
    if (g.verdict !== c.result.verdict) { excluded.push({ capsule: id, reason: `claims ${c.result.verdict}, its own output re-grades ${g.verdict}` }); continue; }
    const key = [c.setup.model, c.check.exam_id, c.setup.agent_fingerprint].join("|");
    const s = groups.get(key) ?? { agent, model: c.setup.model, task: c.check.exam_id, agent_fingerprint: c.setup.agent_fingerprint, passed: 0, failed: 0, cannot_check: 0, score: null, capsules: [] };
    if (g.verdict === "PASS") s.passed++; else if (g.verdict === "FAIL") s.failed++; else s.cannot_check++;
    s.score = s.passed + s.failed ? s.passed / (s.passed + s.failed) : null;
    counted.add(c.digest);
    s.capsules.push(c.digest);
    groups.set(key, s);
  }
  const scores = [...groups.values()].sort((a, b) => (a.task + a.model).localeCompare(b.task + b.model));
  return { scores, excluded };
}

// The exams the scores refer to, pinned by digest: a reader re-runs an exam only if its digest matches.
export type PublishedExam = { id: string; version: number; title: string; prompt: string; digest: string };
const examsOf = async (scores: Score[]): Promise<PublishedExam[]> =>
  Promise.all(EXAMS.filter((e) => scores.some((s) => s.task === e.id)).map(async (e) => ({ id: e.id, version: e.version, title: e.title, prompt: e.prompt, digest: await examDigest(e) })));

// siteUrl ends with "/". The network is the agent a visitor talks to.
export async function buildPassport(o: { manifest: any; network: any; siteUrl: string; capsules: unknown[]; now?: string }) {
  const entry = o.manifest.networks[0];
  const digest = await networkDigest(o.network);
  const { scores, excluded } = await scoreCapsules(entry.name, o.capsules, { url: o.siteUrl + entry.name, digest });
  const audited = scores.length ? new Date().toISOString() : undefined;
  const passport = {
    id: o.siteUrl + entry.name,
    agent_name: entry.name,
    label: o.manifest.brand ?? entry.name,
    description: entry.description ?? "",
    version: digest.slice(0, 19), // "sha256:" + 12 hex: changes with the network
    provider: { name: o.manifest.brand ?? entry.name, url: o.siteUrl },
    endpoints: { static: [o.siteUrl + "agent-manifest.json", new URL(entry.hocon, o.siteUrl).href] },
    capabilities: { modalities: ["text"], streaming: true, authentication: { methods: ["none"] } }, // the visitor brings their own model key
    skills: (o.network.tools ?? []).filter((t: any) => t.function?.description).map((t: any) => ({ id: t.name, description: t.function.description, inputModes: ["text"], outputModes: ["text"] })),
    evaluations: { lastAudited: o.now ?? audited, auditTrail: "Fabric capsules, listed by digest in fabric.scores; each one can be re-graded and re-run." },
    fabric: { network_digest: digest, front_agent: entry.front_man, exams: await examsOf(scores), scores, excluded },
  };
  if (!passport.evaluations.lastAudited) delete (passport.evaluations as any).lastAudited;
  return passport;
}
