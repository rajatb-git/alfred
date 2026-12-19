import { BUILTIN_TOOLSETS, type ToolsetId } from "@alfred/shared";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { enabledMcpToolsets } from "@/features/connections/queries";

type ChatSettingsState = {
  /** null means the server's default model. */
  modelId: string | null;
  toolsets: ToolsetId[];
  think: boolean;
  setModelId: (modelId: string | null) => void;
  toggleToolset: (id: ToolsetId, on?: boolean) => void;
  setThink: (think: boolean) => void;
};

export const useChatSettings = create<ChatSettingsState>()(
  persist(
    (set) => ({
      modelId: null,
      toolsets: [...BUILTIN_TOOLSETS],
      think: false,
      setModelId: (modelId) => set({ modelId }),
      toggleToolset: (id, on) =>
        set((state) => {
          const enabled = on ?? !state.toolsets.includes(id);
          const rest = state.toolsets.filter((t) => t !== id);
          return { toolsets: enabled ? [...rest, id] : rest };
        }),
      setThink: (think) => set({ think }),
    }),
    { name: "alfred.chat-settings", version: 1 },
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
  const { modelId, toolsets, think } = useChatSettings.getState();
  // Connected servers are on in every chat; Settings, Connections switches them off.
  const all = [...toolsets.filter((id) => !id.startsWith("mcp:")), ...enabledMcpToolsets()];
  return { modelId: modelId ?? undefined, toolsets: all, think, timezone: browserTimezone() };
}
