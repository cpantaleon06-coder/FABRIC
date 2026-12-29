// What one execution may take, each limit in one place, and the helpers that apply them.
// A limit that is reached is always reported in the record; nothing is cut silently.

export const LIMITS = {
  body_bytes: 16 * 2 ** 20, // one response: a manifest, a module, a model reply or a cited source
  wait_ms: 120_000, // one read or one verifier; the same as an envelope's default timeout
  at_once: 4, // verifiers, sources or sites being checked at the same time
};

// Run jobs a few at a time. The results come in the order of the items, whichever ends first.
export async function pooled<T, R>(items: readonly T[], limit: number, job: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await job(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

// Wait for work, for at most ms, or until the signal. "stopped" says only that Fabric stopped
// waiting: the work itself may still be running, and only its own end can show otherwise.
export async function waitFor<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<{ value: T } | { stopped: "timeout" | "cancelled" }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<{ stopped: "timeout" | "cancelled" }>((ok) => {
    timer = setTimeout(() => ok({ stopped: "timeout" }), ms);
    onAbort = () => setTimeout(() => ok({ stopped: "cancelled" })); // after work that is already done, so its value wins
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([work.then((value) => ({ value })), stop]); }
  finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort!); }
}

// The same for work that takes a signal: at the limit the signal is aborted and this rejects.
export async function withDeadline<T>(work: (signal: AbortSignal) => Promise<T>, ms = LIMITS.wait_ms, signal?: AbortSignal): Promise<T> {
  const own = new AbortController();
  const r = await waitFor(work(own.signal), ms, signal);
  if ("value" in r) return r.value;
  own.abort();
  throw new Error(r.stopped === "timeout" ? `no answer within ${ms} ms` : "cancelled");
}

// A response's text, as res.text() gives it, but never more than max bytes in memory.
export async function readText(res: Response, max = LIMITS.body_bytes): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { reader.cancel().catch(() => {}); throw new Error(`the response is larger than ${max / 2 ** 20} MB`); }
    chunks.push(value);
  }
  const all = chunks.length === 1 ? chunks[0] : new Uint8Array(size);
  if (chunks.length > 1) { let at = 0; for (const c of chunks) { all.set(c, at); at += c.byteLength; } }
  return new TextDecoder().decode(all);
}
