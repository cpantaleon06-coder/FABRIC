// Usage: node verify-receipt.mjs receipt.json [expected-key-id]
import { readFile } from "node:fs/promises";
import { verifyReceipt } from "@fabric/exec";

const [, , file, expected] = process.argv;
try {
  if (!file) throw new Error("Supply a receipt JSON file");
  if (expected !== undefined && !/^sha256:[0-9a-f]{64}$/.test(expected)) {
    throw new Error("Expected a key ID in the form sha256:<64 lowercase hex digits>");
  }
  const receipt = JSON.parse(await readFile(file, "utf8"));
  const check = await verifyReceipt(receipt, expected ? { trustedKeys: [expected] } : {});
  console.log(JSON.stringify(check, null, 2));
  if (!check.valid || (expected && check.signer?.trusted !== true)) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
