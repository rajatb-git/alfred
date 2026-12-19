import type { ScriptStep } from "./mock-model";

/** The connected Home Assistant's tool names, found by their suffix: `mcp_ab12CD34_HassTurnOn`. */
function homeTool(tools: string[], name: string): string | undefined {
  return tools.find((tool) => tool.startsWith("mcp_") && tool.endsWith(`_${name}`));
}

/** What the fake model does when the owner talks about the house and Home Assistant is on. */
export function homeStep(text: string, tools: string[]): ScriptStep | undefined {
  if (!homeTool(tools, "GetLiveContext")) return undefined;
  const lower = text.toLowerCase();
  const call = (name: string, input: Record<string, unknown>): ScriptStep | undefined => {
    const toolName = homeTool(tools, name);
    return toolName ? { toolCalls: [{ toolName, input }] } : undefined;
  };

  if (/\bgood ?night\b/.test(lower)) return call("good_night", {});
  if (/\bunlock\b.*\bdoor\b/.test(lower))
    return call("HassTurnOff", { name: "Front Door", domain: ["lock"] });
  if (/\block\b.*\bdoor\b/.test(lower))
    return call("HassTurnOn", { name: "Front Door", domain: ["lock"] });
  if (/\bopen\b.*\bgarage\b/.test(lower))
    return call("HassSetPosition", { name: "Garage Door", position: 100 });
  const heat = /\b(?:heating|thermostat)\b.*?(\d{2}(?:\.\d)?)/.exec(lower);
  if (heat) {
    return call("HassClimateSetTemperature", {
      name: "Hallway Thermostat",
      temperature: Number(heat[1]),
    });
  }
  const dim = /\bdim\b.*\bkitchen\b.*?(\d{1,3})/.exec(lower);
  if (dim) return call("HassLightSet", { name: "Kitchen Light", brightness: Number(dim[1]) });
  const add = /\badd (.+?) to the shopping list\b/.exec(lower);
  if (add) return call("HassListAddItem", { item: add[1], name: "Shopping List" });
  if (/\bshopping list\b/.test(lower))
    return call("todo_get_items", { todo_list: "Shopping List" });
  if (/\b(pause|stop) the music\b/.test(lower)) return call("HassMediaPause", { area: "Lounge" });
  const turn =
    /\bturn (on|off) the (lounge lamp|kitchen light|desk lamp|bedroom light|hallway light|office fan|coffee machine)\b/.exec(
      lower,
    );
  if (turn) {
    const name = turn[2]!.replace(/\b\w/g, (c) => c.toUpperCase());
    const domain = name.endsWith("Fan") ? "fan" : name.endsWith("Machine") ? "switch" : "light";
    return call(turn[1] === "on" ? "HassTurnOn" : "HassTurnOff", { name, domain: [domain] });
  }
  if (/\b(at home|the house|home status|lights on|is it warm|temperature)\b/.test(lower))
    return call("GetLiveContext", {});
  return undefined;
}

type HaResult = {
  response_type?: string;
  data?: { success?: { name: string }[] };
  success?: boolean;
  result?: unknown;
};

/** The JSON Home Assistant put in the tool result's text, if any. */
function parsed(value: Record<string, unknown>): { data?: HaResult; error?: string } {
  const content = value.content as { type: string; text?: string }[] | undefined;
  const text = content?.find((c) => c.type === "text")?.text ?? "";
  if (value.isError) return { error: text };
  try {
    return { data: JSON.parse(text) as HaResult };
  } catch {
    return { error: text || "no answer" };
  }
}

const names = (data?: HaResult) => (data?.data?.success ?? []).map((s) => s.name).join(" and ");

/** What the fake model says once a Home Assistant tool has answered. */
export function homeAnswer(
  toolName: string,
  value: Record<string, unknown>,
  declined: string | undefined,
): string | undefined {
  const tool = /^mcp_[A-Za-z0-9]+_(.+)$/.exec(toolName)?.[1];
  if (!tool) return undefined;
  if (declined) return "Understood. I've left it as it is.";
  const { data, error } = parsed(value);
  if (error) return `Home Assistant said no: ${error}`;
  switch (tool) {
    case "GetLiveContext": {
      const text = String(data?.result ?? "");
      const on = [...text.matchAll(/- names: (.+)\n {2}domain: light\n {2}state: 'on'/g)].map(
        (m) => m[1],
      );
      const outside = /Outdoor Temperature\n.*\n {2}state: '([\d.]+)'/.exec(text)?.[1];
      return `${on.length ? `${on.join(" and ")} ${on.length === 1 ? "is" : "are"} on` : "All the lights are off"}, the front door is ${/Front Door\n.*\n {2}state: '(\w+)'/.exec(text)?.[1] ?? "locked"}${outside ? `, and it's ${outside} °C outside` : ""}.`;
    }
    case "HassTurnOn":
      return `${names(data) || "It"} ${names(data) === "Front Door" ? "is locked" : "is on"}.`;
    case "HassTurnOff":
      return `${names(data) || "It"} ${names(data) === "Front Door" ? "is unlocked" : "is off"}.`;
    case "HassLightSet":
      return "The kitchen light is dimmed.";
    case "HassSetPosition":
      return "The garage door is opening.";
    case "HassClimateSetTemperature":
      return "The heating is set.";
    case "HassListAddItem":
      return "It's on the shopping list.";
    case "todo_get_items": {
      const items = (data?.result as { summary: string }[] | undefined) ?? [];
      return items.length
        ? `On the shopping list: ${items.map((i) => i.summary).join(", ")}.`
        : "The shopping list is empty.";
    }
    case "HassMediaPause":
      return "Paused.";
    case "good_night":
      return "Good night. The downstairs lights are off and the front door is locked.";
    default:
      return "That's done.";
  }
}
