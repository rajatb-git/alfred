// A small model sometimes writes a tool call out in its reply instead of making it, so nothing
// runs and no approval card appears. Spot the usual shapes and say what happened instead.

const TAGGED = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
const FENCED = /```(?:json)?\s*(\{[\s\S]*?\})\s*```/g;
const BARE = /^\s*(\{[\s\S]*\})\s*$/;

/** The tool's name if the JSON is a call ({"name", "arguments" or "parameters"}). */
function callName(json: string): string | undefined {
  try {
    const value = JSON.parse(json) as { name?: unknown; arguments?: unknown; parameters?: unknown };
    const hasInput = value.arguments !== undefined || value.parameters !== undefined;
    return typeof value.name === "string" && hasInput ? value.name : undefined;
  } catch {
    return undefined;
  }
}

const note = (name: string) =>
  `> Alfred wrote out a call to \`${name}\` instead of making it, so nothing was done. Ask again, or pick a model that's better with tools.`;

/** The reply with each written-out tool call replaced by a note saying nothing was done. */
export function catchWrittenToolCalls(text: string): string {
  if (!text.includes('"name"')) return text;
  const replace = (whole: string, json: string) => {
    const name = callName(json);
    return name ? note(name) : whole;
  };
  const caught = text.replace(TAGGED, replace).replace(FENCED, replace);
  return caught.replace(BARE, replace);
}
