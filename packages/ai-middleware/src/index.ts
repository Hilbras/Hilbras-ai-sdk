export interface PolicyMiddlewareOptions {
  readonly workspaceId?: string;
  readonly budgetUsd?: number;
}

export function withHilbrasPolicies<T>(
  model: T,
  options: PolicyMiddlewareOptions = {},
): T {
  void model;
  void options;
  throw new Error("M2: policy middleware is not implemented yet");
}
