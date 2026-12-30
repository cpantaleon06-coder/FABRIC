// Offline fixture. No agent, credentials, network access or model fees.
import assert from "node:assert/strict";
import { EXAMS, capsuleFromExamRun, regrade, verifyCapsule } from "@fabric/core";
import { checkSignature, generateSigningKey, signHash } from "@fabric/exec";

const exam = EXAMS.find(e => e.id === "E2-lookup" && e.version === 2);
assert.ok(exam, "This example needs E2 v2");
const answer = JSON.stringify({ sku: "QK-12", unit_price_cents: 4250, supplier: "Brannock & Vale" });
const capsule = await capsuleFromExamRun(exam, {
  exam: exam.id, started_at: new Date().toISOString(), duration_ms: 0,
  answer, ...exam.grade(answer), error: null, model_calls: 0, resp_models: [],
  prompt_tokens: null, completion_tokens: null, tool_calls: [], trace_errors: [],
}, { network: { tools: [] }, networkUrl: "https://example.test/catalog", model: "fixture" });

// A receiver checks the seal before grading the output.
const checked = await verifyCapsule(capsule);
assert.ok(checked.ok && checked.intact);
const grade = await regrade(checked.capsule);
assert.equal(grade.verdict, "PASS");
console.log("E2 v2:", grade.verdict);

// This separate signature authenticates the digest with an ephemeral key.
const keys = await generateSigningKey();
const signature = await signHash(capsule.digest, keys);
assert.ok((await checkSignature(checked.capsule.digest, signature)).valid);
console.log("Signature verified");

const edited = { ...capsule, output: { text: answer.replace("4250", "4251") } };
const changed = await verifyCapsule(edited);
assert.ok(changed.ok && !changed.intact);
assert.equal((await regrade(edited)).verdict, "FAIL");
console.log("Changed price detected");
