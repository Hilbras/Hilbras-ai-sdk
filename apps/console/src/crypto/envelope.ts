import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

function masterKey(): Buffer {
  const raw = process.env.HILBRAS_MASTER_KEY;
  if (!raw) throw new Error("HILBRAS_MASTER_KEY is not set");
  const key = Buffer.from(raw, "base64");
  if (key.length !== KEY_BYTES) {
    throw new Error("HILBRAS_MASTER_KEY must decode to 32 bytes");
  }
  return key;
}

function kek(master: Buffer, workspaceId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      master,
      Buffer.from(workspaceId),
      Buffer.from("hilbras-dek"),
      KEY_BYTES,
    ),
  );
}

function seal(key: Buffer, plaintext: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [
    VERSION,
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
}

function open(key: Buffer, sealed: string): Buffer {
  const [version, iv, ciphertext, tag] = sealed.split(".");
  if (version !== VERSION || !iv || !ciphertext || !tag) {
    throw new Error("malformed sealed value");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64url")),
    decipher.final(),
  ]);
}

export function generateDek(): Buffer {
  return randomBytes(KEY_BYTES);
}

export function wrapDek(wrappedKey: Buffer, workspaceId: string): string {
  return seal(kek(masterKey(), workspaceId), wrappedKey);
}

export function unwrapDek(wrapped: string, workspaceId: string): Buffer {
  return open(kek(masterKey(), workspaceId), wrapped);
}

export function sealSecret(secret: string, dek: Buffer): string {
  return seal(dek, Buffer.from(secret, "utf8"));
}

export function openSecret(sealed: string, dek: Buffer): string {
  return open(dek, sealed).toString("utf8");
}
