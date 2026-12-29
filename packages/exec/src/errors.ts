// The structured error protocol. Every failure Fabric reports has a code, a category, whether
// retrying or recovering can help, and a machine-readable recovery action. Descriptions are
// scrubbed of secrets before they are stored.
import { scrub } from "@fabric/core";

export type ErrorCode =
  | "EXECUTION_ERROR" | "RUNTIME_INCOMPATIBLE" | "ARTIFACT_CHANGED" | "INTEGRITY_MISMATCH" | "POLICY_DENIED"
  | "CONSENT_REQUIRED" | "ORIGIN_BLOCKED" | "CAPABILITY_MISSING" | "TIMEOUT" | "TOOL_FAILURE" | "NETWORK_UNAVAILABLE"
  | "SCHEMA_VIOLATION" | "PROVENANCE_FAILURE" | "ORACLE_FAILURE" | "VERIFICATION_UNAVAILABLE" | "DUPLICATE_OPERATION"
  | "BUDGET_EXCEEDED" | "PARTIAL_RESULT" | "CANCELLED" | "UNKNOWN_OUTCOME";

export type RecoveryAction = "retry" | "reinspect" | "ask_consent" | "change_runtime" | "fix_input" | "reconcile" | "none" | "review";

type Spec = { category: "execution" | "artifact" | "policy" | "runtime" | "network" | "validation" | "reliability"; recoverable: boolean; retryable: boolean; action: RecoveryAction; suggestion: string };

export const ERROR_CODES: Record<ErrorCode, Spec> = {
  EXECUTION_ERROR: { category: "execution", recoverable: true, retryable: true, action: "retry", suggestion: "Run it again; if it fails the same way, read the evidence." },
  RUNTIME_INCOMPATIBLE: { category: "runtime", recoverable: true, retryable: false, action: "change_runtime", suggestion: "Pick a runtime that offers the missing capabilities." },
  ARTIFACT_CHANGED: { category: "artifact", recoverable: true, retryable: false, action: "reinspect", suggestion: "Inspect the artifact again and check compatibility before running it." },
  INTEGRITY_MISMATCH: { category: "artifact", recoverable: false, retryable: false, action: "reinspect", suggestion: "Do not trust this artifact or record until its hashes match." },
  POLICY_DENIED: { category: "policy", recoverable: false, retryable: false, action: "none", suggestion: "The policy forbids this operation." },
  CONSENT_REQUIRED: { category: "policy", recoverable: true, retryable: false, action: "ask_consent", suggestion: "Ask the person before contacting this origin." },
  ORIGIN_BLOCKED: { category: "policy", recoverable: false, retryable: false, action: "none", suggestion: "Use an allowed origin over HTTPS." },
  CAPABILITY_MISSING: { category: "runtime", recoverable: true, retryable: false, action: "change_runtime", suggestion: "The selected runtime does not offer this capability." },
  TIMEOUT: { category: "execution", recoverable: true, retryable: true, action: "retry", suggestion: "Try again, or allow more time." },
  TOOL_FAILURE: { category: "execution", recoverable: true, retryable: true, action: "retry", suggestion: "A tool failed; check its input and try again." },
  NETWORK_UNAVAILABLE: { category: "network", recoverable: true, retryable: true, action: "retry", suggestion: "The provider or site could not be reached or is busy; wait and retry." },
  SCHEMA_VIOLATION: { category: "validation", recoverable: true, retryable: false, action: "fix_input", suggestion: "The data does not match its schema." },
  PROVENANCE_FAILURE: { category: "validation", recoverable: true, retryable: true, action: "review", suggestion: "A source could not be retrieved or does not match." },
  ORACLE_FAILURE: { category: "validation", recoverable: true, retryable: true, action: "retry", suggestion: "The oracle could not give a verdict." },
  VERIFICATION_UNAVAILABLE: { category: "validation", recoverable: false, retryable: false, action: "review", suggestion: "No verifier exists for this claim; treat it as unverified." },
  DUPLICATE_OPERATION: { category: "reliability", recoverable: true, retryable: false, action: "none", suggestion: "This operation already completed; its first result was kept." },
  BUDGET_EXCEEDED: { category: "execution", recoverable: true, retryable: false, action: "none", suggestion: "Raise the limit or reduce the work." },
  PARTIAL_RESULT: { category: "execution", recoverable: true, retryable: false, action: "review", suggestion: "Only part of the work completed; the completed part is kept." },
  CANCELLED: { category: "execution", recoverable: false, retryable: false, action: "none", suggestion: "The execution was cancelled." },
  UNKNOWN_OUTCOME: { category: "reliability", recoverable: true, retryable: false, action: "reconcile", suggestion: "The operation may have happened; check its effect before running it again." },
};

export type FabricError = {
  code: ErrorCode;
  category: Spec["category"];
  description: string;
  origin: string; // the component or origin that raised it
  execution_id: string | null;
  timestamp: string;
  recoverable: boolean;
  retryable: boolean;
  evidence: string[]; // event hashes or references, never raw secrets
  recovery: { action: RecoveryAction; suggestion: string };
};

export function fabricError(code: ErrorCode, description: string, o: { origin: string; execution_id?: string | null; evidence?: string[]; secrets?: string[] }): FabricError {
  // Callers pass err.code from caught errors; a code that is not Fabric's must not break error reporting itself.
  if (!Object.hasOwn(ERROR_CODES, code)) code = "EXECUTION_ERROR";
  const s = ERROR_CODES[code];
  return {
    code, category: s.category, description: scrub(description, o.secrets ?? []), origin: o.origin, execution_id: o.execution_id ?? null,
    timestamp: new Date().toISOString(), recoverable: s.recoverable, retryable: s.retryable, evidence: o.evidence ?? [], recovery: { action: s.action, suggestion: s.suggestion },
  };
}

// Map a runtime failure message to an error code. Unknown messages stay EXECUTION_ERROR.
export function classifyRuntimeError(message: string): ErrorCode {
  if (/HTTP (429|5\d\d)|busy|unavailable|failed to fetch|network/i.test(message)) return "NETWORK_UNAVAILABLE";
  if (/declined|consent/i.test(message)) return "CONSENT_REQUIRED";
  if (/used all \d+ of its steps|depth limit|model call limit|larger than \d+ MB/i.test(message)) return "BUDGET_EXCEEDED";
  if (/timed? ?out/i.test(message)) return "TIMEOUT";
  if (/tool|action/i.test(message)) return "TOOL_FAILURE";
  return "EXECUTION_ERROR";
}
