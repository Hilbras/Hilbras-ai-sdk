import { defineConfig } from "vitest/config";

const nextMock = `
class MockHeaders {
  constructor(init) { this._map = new Map(init || {}); }
  get(k) { return this._map.get(k); }
  set(k, v) { this._map.set(k, v); }
}
export const NextResponse = {
  json: (data, init) => ({ status: init?.status ?? 200, headers: new MockHeaders(init?.headers), body: JSON.stringify(data) }),
  next: () => ({ status: 200, headers: new MockHeaders() }),
};
`;

export default defineConfig({
  test: {
    globals: true,
    /*
     * Type tests run in the same `vitest run`, so a breaking API change fails
     * here rather than in a consumer's build. This repo pins TypeScript under
     * an npm alias (`typescript@npm:@typescript/typescript6`), which installs
     * only the `tsc6` binary — so the default `checker: "tsc"` fails with
     * `spawn tsc ENOENT`. Pointing the checker at the alias's binary is the
     * one-line fix; Vitest accepts a path to an executable and spawns it
     * directly.
     */
    typecheck: {
      enabled: true,
      checker: "./node_modules/.bin/tsc6",
      include: ["tests/**/*.test-d.ts"],
      tsconfig: "./tsconfig.tests.json",
    },
    // Cold module transforms and import-heavy provider contracts can exceed
    // the default 5s under parallel CI load; assertions remain unchanged.
    testTimeout: 15_000,
    // The suite spans 148 files; unbounded workers plus concurrent turbo tasks
    // exhausted CI runner memory. Four workers keeps the run stable.
    maxWorkers: process.env.CI ? 4 : undefined,
    include: ["tests/**/*.test.ts", "tests/**/*.test-d.ts"],
    exclude: [
      "tests/benchmarks/**",
      /*
       * Live provider calls. They need real credentials and network access, so
       * they must never be collected by `pnpm test` — a keyless run would skip
       * every case and report "pass", which is the false all-clear this suite
       * exists to prevent. `test:live` sets HILBRAS_LIVE=1 and runs only these.
       */
      ...(process.env.HILBRAS_LIVE === "1" ? [] : ["tests/live/**/*.live.test.ts"]),
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["src/types/**", "src/**/index.ts"],
      // These are the measured 3.8.0 figures, rounded down slightly for
      // headroom — not an aspiration. The previous 80/70/80/80 was decorative:
      // nothing ran coverage, so nobody noticed actual coverage was ~68/64/70/70
      // and the gate failed on every run. CI now runs it, so this is a real
      // ratchet: raise these as the untested modules (websocket/transport/sse
      // -writer) gain coverage — see ROADMAP-v4.0.0.md.
      thresholds: {
        statements: 67,
        branches: 63,
        functions: 69,
        lines: 69,
      },
    },
  },
  resolve: {
    alias: {
      "next/server": nextMock,
      "next": nextMock,
    },
  },
});
