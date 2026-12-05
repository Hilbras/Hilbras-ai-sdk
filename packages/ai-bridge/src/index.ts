import type { AIProvider } from "@hilbras/sdk";

export interface LanguageModelV4 {
  readonly specificationVersion: "v4";
  readonly provider: string;
  readonly modelId: string;
  doGenerate(options: unknown): Promise<unknown>;
  doStream(options: unknown): Promise<unknown>;
}

export function createAiSdkProvider(model: LanguageModelV4): AIProvider {
  void model;
  throw new Error("M2: AI SDK bridge is not implemented yet");
}
