import { createHash, randomBytes } from "node:crypto";

export interface GeneratedApiKey {
  secret: string;
  prefix: string;
  hash: string;
}

export function generateApiKey(environment: "live" | "test" = "live"): GeneratedApiKey {
  const id = randomBytes(3).toString("hex");
  const body = randomBytes(32).toString("base64url");
  const secret = `hb_${environment}_${id}_${body}`;
  return {
    secret,
    prefix: `hb_${environment}_${id}`,
    hash: hashApiKey(secret),
  };
}

export function hashApiKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}
