import type { ToolCallMessagePartComponent } from "@assistant-ui/react";
import { BookOpenIcon } from "lucide-react";
import { ToolRow } from "./web/parts";

/** Mastra's own tools for reading Alfred's skills. */
export const SKILL_TOOLS = ["skill", "skill_read", "skill_search"] as const;

const SKILL_NAMES: Record<string, string> = {
  "us-stock-analysis": "stock analysis",
  "market-news-analyst": "market news",
  "us-market-bubble-detector": "bubble risk",
};

const skillName = (name: unknown) => {
  const last =
    String(name ?? "")
      .split("/")
      .filter(Boolean)
      .at(-1) ?? "";
  return SKILL_NAMES[last] ?? last.replace(/[-_]/g, " ");
};

/** "Read the stock analysis skill", or what's being read while it runs. */
export function skillLine(toolName: string, args: Record<string, unknown>, done: boolean): string {
  if (toolName === "skill_search") {
    return `${done ? "Looked" : "Looking"} through the skills for "${String(args.query ?? "")}"`;
  }
  const skill = skillName(toolName === "skill" ? args.name : args.skillName);
  const verb = done ? "Read" : "Reading";
  if (toolName === "skill") return `${verb} the ${skill} skill`;
  const file = String(args.path ?? "")
    .split("/")
    .at(-1)
    ?.replace(/\.md$/, "")
    .replace(/[-_]/g, " ");
  return `${verb} the ${skill} skill's notes on ${file}`;
}

/** A skill being read: one quiet line, like the other tools' rows. */
export const SkillCard: ToolCallMessagePartComponent<Record<string, unknown>, unknown> = (
  props,
) => {
  const done = props.result !== undefined || props.status.type !== "running";
  return (
    <div className="my-1">
      <ToolRow icon={<BookOpenIcon />} busy={!done} open={false} onToggle={() => {}} disabled>
        {skillLine(props.toolName, props.args ?? {}, done)}
      </ToolRow>
    </div>
  );
};
