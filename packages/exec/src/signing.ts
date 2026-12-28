// Receipt signatures: who issued a receipt, and that nobody changed it since. ECDSA P-256 with
// SHA-256 (WebCrypto, in pages and in Node). The signature covers receipt_hash, which covers the
// whole receipt, so recomputing the hash after an edit breaks the signature.
// A valid signature names a key, not a person: trust comes from knowing which key is whose.
import { canonicalJson, sha256 } from "@fabric/core";

export const SIGNATURE_ALGORITHM = "ECDSA-P256-SHA256";
export type PublicKey = { kty: "EC"; crv: "P-256"; x: string; y: string };
export type Signature = { algorithm: string; key_id: string; value: string; public_key?: PublicKey };
const KEY = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

const b64url = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

// extractable: false keeps the private key inside the browser's key store; a CLI that saves its
// key to a file needs true.
export const generateSigningKey = (extractable = false) => crypto.subtle.generateKey(KEY, extractable, ["sign", "verify"]) as Promise<CryptoKeyPair>;

export async function publicKeyOf(key: CryptoKey): Promise<PublicKey> {
  const j = await crypto.subtle.exportKey("jwk", key);
  return { kty: "EC", crv: "P-256", x: j.x!, y: j.y! };
}
export const keyIdOf = (pub: PublicKey) => sha256(canonicalJson(pub));

export async function signHash(hash: string, keys: CryptoKeyPair): Promise<Signature> {
  const public_key = await publicKeyOf(keys.publicKey);
  const value = b64url(await crypto.subtle.sign(SIGN, keys.privateKey, new TextEncoder().encode(hash)));
  return { algorithm: SIGNATURE_ALGORITHM, key_id: await keyIdOf(public_key), value, public_key };
}

// The signature is mathematically valid for this hash and its key id matches its public key.
export async function checkSignature(hash: string, sig: Signature): Promise<{ valid: boolean; problem?: string }> {
  if (sig.algorithm !== SIGNATURE_ALGORITHM) return { valid: false, problem: `unknown signature algorithm ${sig.algorithm}` };
  if (!sig.public_key) return { valid: false, problem: "the signature carries no public key" };
  if ((await keyIdOf(sig.public_key)) !== sig.key_id) return { valid: false, problem: "the key id does not match the public key" };
  try {
    const key = await crypto.subtle.importKey("jwk", { ...sig.public_key, ext: true }, KEY, false, ["verify"]);
    return (await crypto.subtle.verify(SIGN, key, fromB64url(sig.value), new TextEncoder().encode(hash))) ? { valid: true } : { valid: false, problem: "the signature is not valid" };
  } catch (err: any) {
    return { valid: false, problem: `the signature cannot be checked: ${err?.message ?? err}` };
  }
}
