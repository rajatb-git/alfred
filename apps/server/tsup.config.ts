import { execSync } from "node:child_process";
import { defineConfig } from "tsup";

/** The commit this is built from, which a chat's export shows. */
function commit(): string {
  try {
    return execSync("git log -1 --format='%h of %cs'", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  entry: { index: "src/index.ts", cli: "src/cli.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  env: { ALFRED_BUILD: commit() },
  // The pretend services become files of their own, loaded only in demo mode.
  splitting: true,
  // Bundle the workspace package; keep real dependencies external (installed in node_modules).
  noExternal: ["@alfred/shared"],
  // A test package, which a production install doesn't have.
  external: ["mailparser"],
});
