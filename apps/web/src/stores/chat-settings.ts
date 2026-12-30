import { BUILTIN_TOOLSETS, type ToolsetId } from "@alfred/shared";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { enabledMcpToolsets } from "@/features/connections/queries";
import { useUi } from "./ui";

type ChatSettingsState = {
  /** null means the server's default model. */
  modelId: string | null;
  toolsets: ToolsetId[];
  think: boolean;
  /** Connected servers switched off in the composer; Settings, Connections switches them off everywhere. */
  mcpOff: string[];
  setModelId: (modelId: string | null) => void;
  toggleToolset: (id: ToolsetId, on?: boolean) => void;
  setThink: (think: boolean) => void;
  toggleMcp: (serverId: string, on?: boolean) => void;
};

export const useChatSettings = create<ChatSettingsState>()(
  persist(
    (set) => ({
      modelId: null,
      toolsets: [...BUILTIN_TOOLSETS],
      think: false,
      mcpOff: [],
      setModelId: (modelId) => set({ modelId }),
      toggleToolset: (id, on) =>
        set((state) => {
          const enabled = on ?? !state.toolsets.includes(id);
          const rest = state.toolsets.filter((t) => t !== id);
          return { toolsets: enabled ? [...rest, id] : rest };
        }),
      setThink: (think) => set({ think }),
      toggleMcp: (serverId, on) =>
        set((state) => {
          const enabled = on ?? state.mcpOff.includes(serverId);
          const rest = state.mcpOff.filter((id) => id !== serverId);
          return { mcpOff: enabled ? rest : [...rest, serverId] };
        }),
    }),
    {
      name: "alfred.chat-settings",
      version: 13,
      // Version 2 added Google Tasks; version 3 added Home Assistant and took Google Keep away;
      // version 4 added Proxmox; version 5 added packages and manuals;
      // version 6 added Google Drive and took Paperless away; version 7
      // added reminders and trips; version 8 added the weather;
      // version 9 added places, contacts, sums and sports; version 10 added bills;
      // version 11 added spending; version 12 added returns, tax forms and unanswered email;
      // version 13 added films and series.
      migrate: (saved, version) => {
        const state = saved as ChatSettingsState;
        if (version < 2) state.toolsets = [...state.toolsets, "tasks"];
        if (version < 3) {
          state.toolsets = [...state.toolsets.filter((t) => (t as string) !== "keep"), "home"];
        }
        if (version < 4) state.toolsets = [...state.toolsets, "proxmox"];
        if (version < 5) state.toolsets = [...state.toolsets, "packages", "manuals"];
        if (version < 6) {
          const kept = state.toolsets.filter((t) => (t as string) !== "paperless");
          state.toolsets = [...kept, "drive"];
        }
        if (version < 7) state.toolsets = [...state.toolsets, "reminders", "trips"];
        if (version < 8) state.toolsets = [...state.toolsets, "weather"];
        if (version < 9) {
          state.toolsets = [...state.toolsets, "places", "contacts", "sums", "sports"];
        }
        if (version < 10) state.toolsets = [...state.toolsets, "bills"];
        if (version < 11) state.toolsets = [...state.toolsets, "spending"];
        if (version < 12) state.toolsets = [...state.toolsets, "returns", "tax", "replies"];
        if (version < 13) state.toolsets = [...state.toolsets, "shows"];
        return state;
      },
    },
  ),
);

export const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** Extra fields the server reads from each /api/chat request. */
export function chatRequestExtras() {
  const { modelId, toolsets, think, mcpOff } = useChatSettings.getState();
  const servers = enabledMcpToolsets().filter((id) => !mcpOff.includes(id.slice("mcp:".length)));
  const all = [...toolsets.filter((id) => !id.startsWith("mcp:")), ...servers];
  // Out loud, a quick answer beats a thought-out one.
  const voice = useUi.getState().isTalking;
  return {
    modelId: modelId ?? undefined,
    toolsets: all,
    think: think && !voice,
    voice,
    timezone: browserTimezone(),
  };
}
