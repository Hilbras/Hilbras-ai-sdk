const NODE_ONLY = new Set([
  "loadConfig",
  "RequestSigner",
  "signingMiddleware",
  "OpenTelemetryExporter",
  "RequestSignerConfig",
  "SignedRequest",
  "SignatureProfile",
  "SignableBody",
  "OpenTelemetryConfig",
]);

function nameOf(specifier: string): string {
  return specifier
    .replace(/^type\s+/, "")
    .split(/\s+as\s+/)[0]
    ?.trim() ?? "";
}

export function rewriteNodeImports(source: string): string {
  return source.replace(
    /import\s+(type\s+)?\{([^}]*)\}\s*from\s*["']@hilbras\/sdk["'];?/g,
    (statement, typePrefix: string | undefined, names: string) => {
      const specifiers = names
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);

      const node = specifiers.filter((specifier) => NODE_ONLY.has(nameOf(specifier)));
      if (node.length === 0) return statement;

      const prefix = typePrefix ? "type " : "";
      const root = specifiers.filter((specifier) => !node.includes(specifier));
      const lines: string[] = [];
      if (root.length > 0) lines.push(`import ${prefix}{ ${root.join(", ")} } from "@hilbras/sdk";`);
      lines.push(`import ${prefix}{ ${node.join(", ")} } from "@hilbras/sdk/node";`);
      return lines.join("\n");
    },
  );
}
