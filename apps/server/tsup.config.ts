import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", cli: "src/cli.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  splitting: false,
  // Bundle the workspace package; keep real dependencies external (installed in node_modules).
  noExternal: ["@alfred/shared"],
});
