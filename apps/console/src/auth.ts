import { passkey } from "@better-auth/passkey";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "./db/index";
import { verifyTurnstile } from "./auth/turnstile";
import * as schema from "./db/schema";

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema }),
  secret: process.env.BETTER_AUTH_SECRET ?? "development-only-secret-change-me",
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  emailAndPassword: {
    enabled: true,
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") return;
      const body = ctx.body as { turnstileToken?: string } | undefined;
      if (!(await verifyTurnstile(body?.turnstileToken))) {
        throw new APIError("BAD_REQUEST", { message: "Captcha verification failed" });
      }
    }),
  },
  plugins: [
    passkey({
      rpName: "Hilbras",
    }),
  ],
});
