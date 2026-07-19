import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM for Plaid access tokens at rest. PLAID_ENC_KEY is 64 hex chars
// (32 bytes). Stored format: iv.ciphertext.authTag, all base64.

function key(): Buffer {
  const hex = process.env.PLAID_ENC_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("PLAID_ENC_KEY must be set to 64 hex characters");
  }
  return Buffer.from(hex, "hex");
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [iv.toString("base64"), enc.toString("base64"), cipher.getAuthTag().toString("base64")].join(".");
}

export function decryptSecret(stored: string): string {
  const [ivB64, encB64, tagB64] = stored.split(".");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encB64, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
