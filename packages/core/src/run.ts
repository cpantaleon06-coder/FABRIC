// Run one exam on an engine from the official runtime (runtime/engine.js) and grade the
// answer with the exam's fixed code. The bench calls it in Node, the site in the browser,
// so both grade the same way. The caller builds the engine with its own key and model.
import type { Exam, Verdict } from "./exams.ts";
import { withNetwork } from "./team.ts";
import { canonicalJson } from "./index.ts";

export type PinnedNetwork = { name: string; url: string; document: unknown; manifest?: unknown };

// The reference Engine resolves the top network inside _compile and offers no instance fetch hook.
// Give this compile a private URL so other compiles and ordinary reads still see their own files.
export async function loadPinnedTop(engine: any, pin: PinnedNetwork) {
  const compile = engine._compile;
  if (typeof compile !== "function") {
    // An injected engine that only fetches. It chooses its own network, so a wrong one is an error, never a result.
    const loaded = await withNetwork(pin.url, pin.document, () => engine.loadTop());
    const ran = engine.top?.network?.name;
    if (ran && ran !== pin.name) throw new Error(`The runtime loaded network ${ran}, not ${pin.name}.`);
    return loaded;
  }
  const url = new URL(pin.url);
  url.searchParams.set("fabric-run", crypto.randomUUID());
  const reviewedManifest = pin.manifest == null ? null : canonicalJson(pin.manifest);
  engine._compile = (base: string, manifest: any, entry: any, options: { isTop?: boolean }) => {
    if (!options?.isTop) return compile.call(engine, base, manifest, entry, options);
    if (reviewedManifest !== null && canonicalJson(manifest) !== reviewedManifest) {
      throw new Error("The manifest changed after selection. Inspect it again.");
    }
    const selected = manifest.networks.find((network: { name: string }) => network.name === pin.name);
    if (!selected) throw new Error(`The manifest does not publish network ${pin.name}.`);
    return withNetwork(url.href, pin.document, () => compile.call(engine, base, manifest, { ...selected, hocon: url.href }, options));
  };
  try {
    return await engine.loadTop();
  } finally {
    engine._compile = compile;
  }
}

export type ExamRun = {
  exam: string;
  started_at: string;
  duration_ms: number;
  verdict: Verdict;
  reason: string;
  answer: string | null;
  error: string | null;
  model_calls: number;
  resp_models: string[];
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tool_calls: string[];
  trace_errors: string[];
};

export function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[key]");
  return out;
}

// register: for a host that loads the site's actions itself (Node cannot import them over HTTP).
// secrets: values to blank out of every recorded string, such as the key.
export async function runExamOnEngine(
  engine: any,
  exam: Exam,
  { register, secrets = [], pinned }: { register?: (engine: any) => void; secrets?: string[]; pinned?: PinnedNetwork } = {},
): Promise<ExamRun> {
  const startedAt = new Date();
  const t0 = performance.now();
  engine.onConsent ??= async () => "decline"; // an exam never contacts a partner unasked
  let answer: string | null = null;
  let error: string | null = null;
  try {
    if (pinned) await loadPinnedTop(engine, pinned);
    else await engine.loadTop();
    register?.(engine);
    const result = await engine.runTurn(exam.prompt);
    // No text is no answer (CANNOT CHECK); an empty "" would grade FAIL as if the model got it wrong.
    answer = result?.text == null ? null : String(result.text);
  } catch (err: any) {
    error = scrub(String(err?.message ?? err), secrets);
  }
  const ends = engine.trace.events.filter((e: any) => e.phase === "end");
  const calls = ends.filter((e: any) => e.kind === "model_call");
  const usages = calls.map((e: any) => e.usage).filter(Boolean);
  // Tokens are known only when every call reported them.
  const sum = (k: string) => (usages.length === calls.length && calls.length ? usages.reduce((n: number, u: any) => n + (u[k] ?? 0), 0) : null);
  const grade = answer == null ? { verdict: "CANNOT CHECK" as Verdict, reason: "no answer: " + (error ?? "the runtime returned no text") } : exam.grade(answer);
  return {
    exam: exam.id,
    started_at: startedAt.toISOString(),
    duration_ms: Math.round(performance.now() - t0),
    verdict: grade.verdict,
    reason: grade.reason,
    answer: answer == null ? null : scrub(answer, secrets),
    error,
    model_calls: calls.length,
    resp_models: [...new Set(calls.map((e: any) => e.respModel).filter(Boolean))] as string[],
    prompt_tokens: sum("prompt_tokens"),
    completion_tokens: sum("completion_tokens"),
    tool_calls: ends.filter((e: any) => e.kind === "tool").map((e: any) => String(e.name ?? e.tool ?? "?")),
    trace_errors: ends.filter((e: any) => e.status === "error").map((e: any) => scrub(`${e.kind}: ${e.error ?? e.responseText ?? ""}`.slice(0, 300), secrets)),
  };
}
