// The structured result contract. Every execution yields one, also when it fails or is partial.
import Ajv from "ajv";
import type { FabricError } from "./errors.ts";

export type Claim = { id: string; text: string };
export type Source = { uri: string; origin: string; declared_by: "agent" | "runtime" };
export type CompletionStatus = "COMPLETED" | "PARTIALLY_COMPLETED" | "FAILED" | "CANCELLED" | "OUTCOME_UNKNOWN";

export type ResultContract = {
  schema: "fabric.result/1";
  execution_id: string;
  result_id: string;
  agent: { network: string; front_man: string; origin: string };
  artifact: { manifest_url: string; version: string; hash: string };
  runtime: { id: string; version: string };
  executed_at: string;
  status: CompletionStatus;
  output_schema: string;
  payload: { text: string } | null;
  payload_hash: string | null;
  claims: Claim[];
  sources: Source[];
  evidence: string[]; // hashes of events in the execution log
  errors: FabricError[];
  provenance: { model: string | null; operations: { id: string; kind: string; target: string; outcome: string }[] };
};

export const RESULT_SCHEMA = {
  type: "object",
  required: ["schema", "execution_id", "result_id", "agent", "artifact", "runtime", "executed_at", "status", "output_schema", "payload", "payload_hash", "claims", "sources", "evidence", "errors", "provenance"],
  properties: {
    schema: { const: "fabric.result/1" },
    execution_id: { type: "string", minLength: 1 },
    result_id: { type: "string", minLength: 1 },
    agent: { type: "object", required: ["network", "front_man", "origin"] },
    artifact: { type: "object", required: ["manifest_url", "version", "hash"], properties: { hash: { type: "string", pattern: "^sha256:[0-9a-f]{64}$" } } },
    runtime: { type: "object", required: ["id", "version"] },
    executed_at: { type: "string" },
    status: { enum: ["COMPLETED", "PARTIALLY_COMPLETED", "FAILED", "CANCELLED", "OUTCOME_UNKNOWN"] },
    payload: { anyOf: [{ type: "null" }, { type: "object", required: ["text"], properties: { text: { type: "string" } } }] },
    payload_hash: { anyOf: [{ type: "null" }, { type: "string", pattern: "^sha256:[0-9a-f]{64}$" }] },
    claims: { type: "array", items: { type: "object", required: ["id", "text"] } },
    sources: { type: "array", items: { type: "object", required: ["uri", "origin", "declared_by"] } },
    evidence: { type: "array", items: { type: "string" } },
    errors: { type: "array", items: { type: "object", required: ["code", "category", "description"] } },
  },
};

export const validateResultShape = new Ajv({ allErrors: true, strict: false }).compile(RESULT_SCHEMA);
