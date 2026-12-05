module.exports = {
  forbidden: [
    {
      name: "sdk-root-no-node-builtins",
      severity: "error",
      comment:
        "The root entry must stay edge-safe. Node built-ins belong in src/node.ts or behind a guarded dynamic import.",
      from: { path: "^packages/sdk/src/index\\.ts$" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "sdk-no-workspace-leaks",
      severity: "error",
      from: { path: "^packages/sdk/src" },
      to: { path: "^packages/(?!sdk)" },
    },
    {
      name: "apps-no-vendor-imports",
      severity: "error",
      from: { path: "^apps/" },
      to: { path: "^vendor/" },
    },
    {
      name: "vendor-no-internal-imports",
      severity: "error",
      from: { path: "^vendor/" },
      to: { path: "^(apps|packages)/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(\\.test\\.ts$|/tests/|/dist/)" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "node"],
    },
  },
};
