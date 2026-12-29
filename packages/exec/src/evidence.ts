// The execution's event log: each event's hash covers its canonical form and the previous hash.
// This detects a change, a removal or a reordering. It is not tamper-proof: whoever holds the log
// can rebuild the chain. Authenticated signing and independent audit are separate steps.
import { canonicalJson, sha256 } from "@fabric/core";
import { pooled } from "./limits.ts";

export type EventType = "inspected" | "compatibility" | "envelope" | "state" | "operation" | "consent" | "error" | "retry" | "cancel" | "output" | "validation" | "oracle" | "review" | "receipt";
export type ExecEvent = { seq: number; execution_id: string; type: EventType; actor: string; at: string; data: Record<string, unknown>; prev_hash: string | null; hash: string };

const hashOf = (e: Omit<ExecEvent, "hash">) => sha256(canonicalJson(e));

export class EventLog {
  readonly events: ExecEvent[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  readonly execution_id: string;
  constructor(execution_id: string) { this.execution_id = execution_id; }
  // Appends run one after another, so the chain order is the call order.
  append(type: EventType, actor: string, data: Record<string, unknown> = {}): Promise<ExecEvent> {
    const p = this.tail.then(async () => {
      const prev = this.events.at(-1);
      const base = { seq: this.events.length, execution_id: this.execution_id, type, actor, at: new Date().toISOString(), data: JSON.parse(JSON.stringify(data)), prev_hash: prev?.hash ?? null };
      const e = { ...base, hash: await hashOf(base) };
      this.events.push(e);
      return e;
    });
    this.tail = p.catch(() => {});
    return p;
  }
  flush() { return this.tail; }
}

export async function verifyChain(events: ExecEvent[], executionId?: string): Promise<string[]> {
  const problems: string[] = [];
  // Writing the chain is sequential: each event needs the hash before it. Checking is not: each event
  // stores that hash, so the contents are hashed together and the links compared in order below.
  const actual = await pooled(events, 32, ({ hash: _, ...rest }) => hashOf(rest));
  for (const [i, e] of events.entries()) {
    if (e.seq !== i) problems.push(`event ${i}: sequence ${e.seq}, so an event is missing or out of order`);
    if (executionId && e.execution_id !== executionId) problems.push(`event ${i}: belongs to execution ${e.execution_id}`);
    if (i > 0 && Date.parse(e.at) < Date.parse(events[i - 1].at)) problems.push(`event ${i}: earlier than the event before it`);
    if (e.prev_hash !== (i ? events[i - 1].hash : null)) problems.push(`event ${i}: previous hash does not match`);
    if (actual[i] !== e.hash) problems.push(`event ${i}: hash does not match its content`);
  }
  return problems;
}

// The execution status the log ends in, or undefined before any state event.
export function lastStatus(events: ExecEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === "state") return events[i].data.status as string;
}
