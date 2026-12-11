import { z } from "zod";
import {
  ApiKeySchema,
  BudgetSchema,
  CreateApiKeyRequest,
  CreateApiKeyResponse,
  ProblemDetailsSchema,
  ProviderCredentialSchema,
  UsageEventSchema,
  WorkspaceSchema,
} from "./index.js";
import { ChatCompletionRequest } from "./openai.js";

const json = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { target: "draft-2020-12", io: "output" }) as Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const problem = { description: "RFC 9457 problem", content: { "application/problem+json": { schema: ref("ProblemDetails") } } };
const bearer = [{ bearerAuth: [] }];

export function createOpenAPIDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Hilbras API",
      version: "0.0.0",
      description: "OpenAI-compatible inference plus workspace and key management.",
    },
    servers: [{ url: "https://console.hilbras.com" }],
    paths: {
      "/v1/models": {
        get: {
          security: bearer,
          responses: {
            "200": {
              description: "Available models",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["object", "data"],
                    properties: {
                      object: { const: "list" },
                      data: { type: "array", items: ref("Model") },
                    },
                  },
                },
              },
            },
            "401": problem,
          },
        },
      },
      "/v1/chat/completions": {
        post: {
          security: bearer,
          requestBody: {
            required: true,
            content: { "application/json": { schema: ref("ChatCompletionRequest") } },
          },
          responses: {
            "200": { description: "Completion or SSE stream" },
            "400": problem,
            "401": problem,
            "403": problem,
            "502": problem,
            "503": problem,
          },
        },
      },
      "/api/keys": {
        get: {
          responses: {
            "200": {
              description: "Active keys",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["keys"],
                    properties: { keys: { type: "array", items: ref("ApiKey") } },
                  },
                },
              },
            },
            "401": problem,
          },
        },
        post: {
          requestBody: {
            required: true,
            content: { "application/json": { schema: ref("CreateApiKeyRequest") } },
          },
          responses: {
            "201": {
              description: "Created key with one-time secret",
              content: { "application/json": { schema: ref("CreateApiKeyResponse") } },
            },
            "400": problem,
            "401": problem,
          },
        },
      },
      "/api/keys/{id}": {
        delete: {
          parameters: [
            {
              name: "id",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          responses: {
            "200": {
              description: "Revoked key",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["key"],
                    properties: { key: ref("ApiKey") },
                  },
                },
              },
            },
            "400": problem,
            "401": problem,
            "404": problem,
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "hb_live_<prefix>_<secret>",
        },
      },
      schemas: {
        Workspace: json(WorkspaceSchema),
        ApiKey: json(ApiKeySchema),
        CreateApiKeyRequest: json(CreateApiKeyRequest),
        CreateApiKeyResponse: json(CreateApiKeyResponse),
        Budget: json(BudgetSchema),
        UsageEvent: json(UsageEventSchema),
        ProviderCredential: json(ProviderCredentialSchema),
        ProblemDetails: json(ProblemDetailsSchema),
        ChatCompletionRequest: json(ChatCompletionRequest),
        Model: {
          type: "object",
          required: ["id", "object", "created", "owned_by"],
          properties: {
            id: { type: "string" },
            object: { const: "model" },
            created: { type: "integer" },
            owned_by: { type: "string" },
          },
        },
      },
    },
  } as const;
}
