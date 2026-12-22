import os from "node:os";
import type { ProxmoxStatusResult } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { ScriptStep } from "./mock-model";

const call = (toolName: string, input: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

/** What the fake model does when the owner talks about the Proxmox server. */
export function proxmoxStep(text: string): ScriptStep | undefined {
  const lower = text.toLowerCase();
  if (/\brestart yourself\b/.test(lower)) {
    return call(TOOL.proxmoxPower, { guest: os.hostname(), action: "reboot" });
  }
  const power = /\b(start|shut down|stop|restart) the (\S+) (?:container|machine)\b/.exec(lower);
  if (power) {
    const action = { "shut down": "shutdown", restart: "reboot" }[power[1]!] ?? power[1];
    return call(TOOL.proxmoxPower, { guest: power[2], action });
  }
  const backup = /\bback up the (\S+) (?:container|machine)\b/.exec(lower);
  if (backup) return call(TOOL.proxmoxBackup, { guest: backup[1] });
  if (/\b(is anything down|proxmox|backup disk)\b/.test(lower)) return call(TOOL.proxmoxStatus, {});
  return undefined;
}

/** What the fake model says once a Proxmox tool has answered. */
export function proxmoxAnswer(
  toolName: string,
  value: Record<string, unknown>,
  declined: string | undefined,
): string | undefined {
  if (!toolName.startsWith("proxmox_")) return undefined;
  if (declined) return "Understood. I've left it running.";
  if (typeof value.error === "string") return `That didn't work: ${value.error}`;
  if (toolName === TOOL.proxmoxStatus) {
    const { guests } = value as ProxmoxStatusResult;
    const off = guests.filter((guest) => guest.status !== "running").map((guest) => guest.name);
    return off.length ? `Stopped right now: ${off.join(", ")}.` : "Everything is running.";
  }
  if (toolName === TOOL.proxmoxBackup) return `Backed up ${value.guest} to ${value.storage}.`;
  return `That's done for ${value.guest}.`;
}
