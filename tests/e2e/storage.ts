// What workspace.e2e.mjs loads in a page: the app's own storage code, not a copy.
export * from "../../apps/web/src/store.ts";
export * from "../../apps/web/src/backup.ts";
export { checkSignature, keyIdOf, publicKeyOf, generateSigningKey, signReceipt, verifyReceipt } from "../../packages/exec/src/index.ts";
