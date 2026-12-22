import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", cli: "src/cli.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  // The pretend services become files of their own, loaded only in demo mode.
  splitting: true,
  // Bundle the workspace package; keep real dependencies external (installed in node_modules).
  noExternal: ["@alfred/shared"],
  // Test packages, which a production install doesn't have.
  external: ["mailparser", "jszip"],
});
