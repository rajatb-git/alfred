import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { WrenchIcon } from "lucide-react";
import { ToolRow } from "./web/parts";

const GROUP_NAMES: Record<string, string> = {
  gmail: "mail",
  tasks: "to-do",
  proxmox: "Proxmox",
  packages: "package",
  bills: "bill",
  spending: "spending",
  returns: "return",
  tax: "tax form",
  replies: "unanswered email",
  drive: "Drive",
  manuals: "manual",
  reminders: "reminder",
  trips: "trip",
  contacts: "contact",
  places: "place",
  sums: "sum",
};

/** "Used the mail tools", or "Using" while they load. */
export function useToolsLine(groups: string[], done: boolean): string {
  if (groups.length === 0) return `${done ? "Used" : "Using"} more tools`;
  const names = groups.map((group) => GROUP_NAMES[group] ?? group);
  return `${done ? "Used" : "Using"} the ${names.join(" and ")} tools`;
}

/** Alfred loading a group of tools: one quiet line, like reading a skill. */
export const UseToolsCard: ToolCallMessagePartComponent<{ groups?: string[] }, unknown> = (
  props,
) => {
  const done = props.result !== undefined || props.status.type !== "running";
  return (
    <div className="my-1">
      <ToolRow icon={<WrenchIcon />} busy={!done} open={false} onToggle={() => {}} disabled>
        {useToolsLine(props.args?.groups ?? [], done)}
      </ToolRow>
    </div>
  );
};
