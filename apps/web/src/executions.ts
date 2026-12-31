// One saved execution: what Run and verify needs to show a run again, and nothing more. It holds no
// key, no prompt (the receipt has its hash) and no chat. The receipt inside is the portable one, unchanged.
import { canonicalJson } from "@fabric/core";
import { buildReceipt, EventLog, lastStatus, verifyChain, verifyReceipt, type Envelope, type ExecEvent, type FabricError, type LifecycleRun, type Receipt, type VerificationReport } from "@fabric/exec";

export type RunMeta = {
  exam_id: string;
  manifest_url: string;
  network: string;
  created_at: string;
  completed_at: string | null; // null: this page never saw the run end
  imported?: boolean; // came in a backup file
};
export type ExecutionRecord = RunMeta & {
  execution_id: string;
  status: string | null; // the last state in the log
  artifact: { network_version: string; network_hash: string; artifact_hash: string } | null;
  runtime: { id: string; version: string } | null;
  verification: VerificationReport | null;
  receipt: Receipt | null;
  // Only without a receipt, which holds both.
  events: ExecEvent[];
  errors: FabricError[];
};
export type SavedRun = LifecycleRun & { meta: RunMeta };

export const toRecord = (run: LifecycleRun, meta: RunMeta): ExecutionRecord => {
  const env = run.envelope;
  return {
    ...meta, network: env?.network.name ?? meta.network, execution_id: run.execution_id, status: lastStatus(run.log.events) ?? null,
    artifact: env && { network_version: env.network_version, network_hash: env.network_hash, artifact_hash: env.artifact_hash }, runtime: env?.runtime ?? null,
    verification: run.verification, receipt: run.receipt, events: run.receipt ? [] : [...run.log.events], errors: run.receipt ? [] : [...run.errors],
  };
};

export function fromRecord(r: ExecutionRecord): SavedRun {
  const log = new EventLog(r.execution_id);
  log.events.push(...(r.receipt?.events ?? r.events));
  const envelope = r.receipt?.envelope ?? (log.events.find((e) => e.type === "envelope")?.data as Envelope | undefined) ?? null;
  const { exam_id, manifest_url, network, created_at, completed_at, imported } = r;
  return {
    execution_id: r.execution_id, inspection: null, compatibility: null, report_text: "", envelope, log, result: r.receipt?.result ?? null,
    verification: r.verification, receipt: r.receipt, errors: r.receipt?.result.errors ?? r.errors, meta: { exam_id, manifest_url, network, created_at, completed_at, ...(imported ? { imported } : {}) },
  };
}

// The color is what the code found: a person's approval does not turn it green.
const statusClass = (s?: string) => (!s ? "none" : s === "VERIFICATION_FAILED" ? "fail" : /^(DETERMINISTICALLY|INDEPENDENTLY)_VERIFIED$/.test(s) ? "pass" : "cannot");
// A run's result in the words of the page. A failed check can be about the answer or about the record, so it does not say "Wrong".
const PLAIN: Record<string, [string, string]> = { pass: ["pass", "Passed"], fail: ["fail", "Did not pass"] };
export const resultOf = (r: { completed_at: string | null; verification?: { technical_status?: string } | null }): [string, string] =>
  (!r.completed_at ? ["cannot", "Not finished"] : PLAIN[statusClass(r.verification?.technical_status)] ?? ["cannot", "Could not check"]);

const text = (...xs: unknown[]) => xs.every((x) => typeof x === "string");
const all = (xs: unknown, ok: (x: any) => boolean) => Array.isArray(xs) && xs.every((x) => !!x && ok(x));

// A record from a backup file is untrusted. Its shape, its log and its receipt must hold, the report
// must say what the receipt says, and every other field is derived again. Returns why it is refused.
export async function checkRecord(data: any): Promise<{ record: ExecutionRecord } | { problem: string }> {
  try {
    if (!text(data.execution_id, data.exam_id, data.manifest_url, data.network, data.created_at) || Number.isNaN(Date.parse(data.created_at)) || !(data.completed_at === null || text(data.completed_at))) return { problem: "a field is missing" };
    const run = fromRecord(data);
    if (!all(run.errors, (e) => text(e.code, e.description, e.recovery?.suggestion)) || !all(run.log.events, (e) => text(e.type, e.hash) && !!e.data && (e.type !== "state" || text(e.data.status))) || (run.envelope && !text(run.envelope.runtime?.id, run.envelope.network?.name, run.envelope.network.manifest_url))) return { problem: "its log or errors are malformed" };
    const { receipt, verification: v } = run;
    if (receipt) {
      const problems = (await verifyReceipt(receipt)).problems;
      if (receipt.execution_id !== data.execution_id) problems.push("the receipt is another execution's");
      if (problems.length) return { problem: problems[0] };
      if (!v || !text(v.status, v.technical_status) || !data.completed_at || !text(receipt.receipt_hash) || !all(receipt.uncertain, (u) => text(u))) return { problem: "its receipt is malformed" };
      if (!all(v.stages, (s) => text(s.stage) && all(s.detail, (d) => text(d))) || !all(v.claims, (c) => text(c.id, c.text, c.deterministic, c.independent, c.label))) return { problem: "its report is malformed" };
      const said = (await buildReceipt({ envelope: receipt.envelope, input: "", result: receipt.result, events: receipt.events, report: v })).verification;
      if (canonicalJson(said) !== canonicalJson(receipt.verification)) return { problem: "its report does not say what its receipt says" };
    } else {
      const problems = await verifyChain(run.log.events, data.execution_id);
      if (problems.length) return { problem: problems[0] };
      if (v) return { problem: "it has a report and no receipt" };
    }
    const named = run.envelope ? { manifest_url: run.envelope.network.manifest_url, network: run.envelope.network.name } : {};
    return { record: toRecord(run, { ...run.meta, ...named, imported: true }) };
  } catch {
    return { problem: "it is not a saved execution" };
  }
}
