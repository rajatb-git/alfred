import type { PackageRecord, PackagesListResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { isoDate, localParts } from "../lib/zoned-time";
import { services } from "../services";
import { getSetting, SETTING } from "../settings/store";
import { checkPackages, type PackageSettings } from "./check";
import { listPackages } from "./store";

const FRESH_MS = 10 * 60_000;
const WAIT_MS = 45_000;

/** "today", "tomorrow", "in 3 days" or "2 days late", so the model needn't count. */
function arrives({ status, expected }: PackageRecord, today: string): string | undefined {
  if (status === "delivered" || !expected) return undefined;
  const days = Math.round((Date.parse(expected) - Date.parse(today)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1) return `in ${days} days`;
  return days === -1 ? "a day late" : `${-days} days late`;
}

export const packagesListTool = createTool({
  id: TOOL.packagesList,
  description:
    "List the owner's parcels: what's on its way, when it should arrive, and what came in the last week. Looks for new shipping emails first.",
  inputSchema: z.object({}),
  execute: async (_input, { requestContext }): Promise<PackagesListResult> => {
    const { db } = services();
    const before = await getSetting<PackageSettings>(db, SETTING.packages);
    if (!before?.enabled) return { packages: [], error: "Package tracking is off in Settings." };
    let waiting = false;
    if (!before.checkedAt || Date.parse(before.checkedAt) < Date.now() - FRESH_MS) {
      // The first look can take minutes, so this answers with what's there by then.
      waiting = await Promise.race([
        checkPackages(db).then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), WAIT_MS)),
      ]);
    }
    const settings = await getSetting<PackageSettings>(db, SETTING.packages);
    const today = isoDate(localParts(Date.now(), readContext(requestContext).timezone));
    return {
      today,
      packages: (await listPackages(db)).map((p) => ({ ...p, arrives: arrives(p, today) })),
      ...(waiting
        ? { note: "Alfred is still reading shipping emails, so some may be missing." }
        : {}),
      ...(!waiting && settings?.error
        ? {
            note: `The last look for new emails didn't work, so this may be old: ${settings.error}`,
          }
        : {}),
    };
  },
});

registerToolset({
  id: "packages",
  summary:
    "parcels and deliveries on their way to the owner: what's arriving today, where a package or order is, and what was delivered",
  describe: () =>
    "packages_list: the owner's parcels, read from their shipping emails. Each has its status, and arrives says when it's due. Answer with the ones they asked about, soonest first.",
  tools: async () => {
    const settings = await getSetting<PackageSettings>(services().db, SETTING.packages);
    return settings?.enabled ? { [TOOL.packagesList]: packagesListTool } : {};
  },
});
