import { execFileSync } from "node:child_process";
import { defineConfig } from "tsup";

/**
 * What this is built from, so the app can say which changes are live. The version is the last pull
 * request that was merged, then how many commits came after it: 0.12.1 is #12 and one more.
 */
function builtFrom(): Record<string, string> {
  let log: string;
  try {
    const format = "%h%x1f%cs%x1f%s%x1f%b%x1e";
    log = execFileSync("git", ["log", "--first-parent", "-60", `--format=${format}`], {
      stdio: ["ignore", "pipe", "ignore"],
    }).toString();
  } catch {
    // Not a git copy, such as in Docker: the version in package.json is all there is.
    return {};
  }
  let merged = 0;
  let after = 0;
  const changes = log
    .split("\x1e")
    .filter((entry) => entry.trim())
    .reverse()
    .map((entry) => {
      const [commit, date, subject, body] = entry.trim().split("\x1f") as [
        string,
        string,
        string,
        string?,
      ];
      const number = /^Merge pull request #(\d+)|\(#(\d+)\)$/.exec(subject);
      merged = Number(number?.[1] ?? number?.[2] ?? merged);
      after = number ? 0 : after + 1;
      // GitHub puts what a merge is about under its first line.
      const title = (number?.[1] && body?.split("\n")[0]) || subject;
      return { version: `0.${merged}.${after}`, commit, date, title };
    })
    .reverse();
  return {
    ALFRED_VERSION: changes[0]!.version,
    ALFRED_BUILD: `${changes[0]!.commit} of ${changes[0]!.date}`,
    ALFRED_CHANGES: JSON.stringify(changes.slice(0, 10)),
  };
}

export default defineConfig({
  entry: { index: "src/index.ts", cli: "src/cli.ts", checkup: "src/checkup/run.ts" },
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  // The install script and the updater build right before they start Alfred.
  env: { ...builtFrom(), ALFRED_DEPLOYED_AT: new Date().toISOString() },
  // The pretend services become files of their own, loaded only in demo mode.
  splitting: true,
  // Bundle the workspace package; keep real dependencies external (installed in node_modules).
  noExternal: ["@alfred/shared"],
});
