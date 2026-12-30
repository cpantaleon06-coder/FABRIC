import { regrade, verifyCapsule, type Capsule } from "@fabric/core";
import { verifyReceipt, type ReceiptCheck } from "@fabric/exec";

// Keep schema, integrity and exam outcomes distinct. Do not run an imported command.
export async function checkCapsule(input: unknown) {
  const checked = await verifyCapsule(input);
  if (!checked.ok) return { status: "INVALID", errors: checked.errors } as const;
  if (!checked.intact) return { status: "CHANGED" } as const;
  const capsule: Capsule = checked.capsule;
  const grade = await regrade(capsule);
  return { status: grade.verdict, claimed: capsule.result.verdict, reason: grade.reason };
}

// The caller supplies the expected key ID through a separate trusted channel.
export async function checkIssuer(input: unknown, expectedKeyId: string): Promise<boolean> {
  const check: ReceiptCheck = await verifyReceipt(input, { trustedKeys: [expectedKeyId] });
  return check.valid && check.signer?.trusted === true;
}
