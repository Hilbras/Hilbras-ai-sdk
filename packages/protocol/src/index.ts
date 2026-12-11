import { z } from "zod";

export const WorkspaceId = z.uuid();
export const ApiKeyId = z.uuid();
export const UsageEventId = z.uuid();
export const RequestId = z.string().min(8).max(64);

export const ApiScope = z.enum([
  "chat",
  "embeddings",
  "images",
  "audio",
  "rerank",
  /**
   * Video generation, added when the SDK gained `generateVideo`.
   *
   * Separate from `images` on purpose: a video clip costs orders of magnitude
   * more than an image, so a key trusted to generate images should not thereby
   * be trusted to generate video.
   */
  "video",
  "admin",
]);

export const WorkspaceSchema = z.object({
  id: WorkspaceId,
  name: z.string().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/),
  createdAt: z.iso.datetime(),
  plan: z.enum(["free", "pro", "enterprise"]).default("free"),
});

export const ApiKeySchema = z.object({
  id: ApiKeyId,
  workspaceId: WorkspaceId,
  name: z.string().min(1).max(80),
  prefix: z.string().regex(/^hb_(live|test)_[a-z0-9]{6}$/),
  scopes: z.array(ApiScope).min(1),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().optional(),
  expiresAt: z.iso.datetime().optional(),
  revokedAt: z.iso.datetime().optional(),
});

export const CreateApiKeyRequest = z.object({
  name: z.string().min(1).max(80),
  scopes: z.array(ApiScope).min(1).max(16),
  expiresAt: z.iso.datetime().optional(),
});

export const CreateApiKeyResponse = z.object({
  key: ApiKeySchema,
  secret: z.string().regex(/^hb_(live|test)_[a-z0-9]{6}_[A-Za-z0-9_-]{32,}$/),
});

export const BudgetPeriod = z.enum(["daily", "monthly"]);

export const BudgetSchema = z.object({
  workspaceId: WorkspaceId,
  period: BudgetPeriod,
  limitUsd: z.number().nonnegative(),
  reservedUsd: z.number().nonnegative(),
  spentUsd: z.number().nonnegative(),
  updatedAt: z.iso.datetime(),
});

export const UsageStatus = z.enum(["success", "error", "aborted"]);

export const UsageEventSchema = z.object({
  id: UsageEventId,
  workspaceId: WorkspaceId,
  apiKeyId: ApiKeyId.optional(),
  requestId: RequestId,
  provider: z.string().min(1),
  model: z.string().min(1),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
  status: UsageStatus,
  createdAt: z.iso.datetime(),
});

export const ProviderCredentialSchema = z.object({
  workspaceId: WorkspaceId,
  provider: z.string().min(1),
  keyVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  rotatedAt: z.iso.datetime().optional(),
});

export const CreateProviderCredentialRequest = z.object({
  provider: z.string().min(1).max(40),
  secret: z.string().min(8).max(4096),
});

export const SetBudgetRequest = z.object({
  // The column is numeric(12,6); reject values it cannot represent instead of
  // letting the insert fail later with a 500.
  limitUsd: z.number().nonnegative().max(999_999),
});

export const ProblemDetailsSchema = z.object({
  type: z.string().url(),
  title: z.string().min(1),
  status: z.number().int().min(400).max(599),
  detail: z.string().optional(),
  instance: z.string().optional(),
  requestId: RequestId.optional(),
});

export type Workspace = z.infer<typeof WorkspaceSchema>;
export type ApiScope = z.infer<typeof ApiScope>;
export type ApiKey = z.infer<typeof ApiKeySchema>;
export type CreateApiKeyRequest = z.infer<typeof CreateApiKeyRequest>;
export type CreateApiKeyResponse = z.infer<typeof CreateApiKeyResponse>;
export type Budget = z.infer<typeof BudgetSchema>;
export type UsageEvent = z.infer<typeof UsageEventSchema>;
export type ProviderCredential = z.infer<typeof ProviderCredentialSchema>;
export type CreateProviderCredentialRequest = z.infer<typeof CreateProviderCredentialRequest>;
export type SetBudgetRequest = z.infer<typeof SetBudgetRequest>;
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

export * from "./openai.js";
