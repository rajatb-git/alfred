import type { HomeEntityView } from "@alfred/shared";
import { TOOL } from "@alfred/shared";
import type { ScriptStep } from "./mock-model";

const DEVICES: Record<string, string> = {
  "lounge lamp": "light.lounge_lamp",
  "kitchen light": "light.kitchen",
  "desk lamp": "light.desk_lamp",
  "bedroom light": "light.bedroom",
  "hallway light": "light.hallway",
  "office fan": "fan.office",
  "coffee machine": "switch.coffee_machine",
};

const call = (toolName: string, input: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ toolName, input }],
});

const service = (
  domain: string,
  name: string,
  entityId: string,
  data?: Record<string, unknown>,
): ScriptStep =>
  call(TOOL.homeCallService, {
    domain,
    service: name,
    entity_id: entityId,
    ...(data ? { data } : {}),
  });

/** What the fake model does when the owner talks about the house. */
export function homeStep(text: string): ScriptStep | undefined {
  const lower = text.toLowerCase();

  if (/\bgood ?night\b/.test(lower)) return service("script", "turn_on", "script.good_night");
  // Two actions at once, which ask one after the other.
  if (/\bunlock the door and open the garage\b/.test(lower)) {
    return {
      toolCalls: [
        service("lock", "unlock", "lock.front_door"),
        service("cover", "open_cover", "cover.garage_door"),
      ].flatMap((step) => step.toolCalls ?? []),
    };
  }
  if (/\bunlock\b.*\bdoor\b/.test(lower)) return service("lock", "unlock", "lock.front_door");
  if (/\block\b.*\bdoor\b/.test(lower)) return service("lock", "lock", "lock.front_door");
  if (/\bopen\b.*\bgarage\b/.test(lower)) {
    return service("cover", "open_cover", "cover.garage_door");
  }
  if (/\bclose\b.*\bblinds\b/.test(lower)) {
    return service("cover", "close_cover", "cover.lounge_blinds");
  }
  if (/\bdisarm\b/.test(lower)) {
    return service("alarm_control_panel", "alarm_disarm", "alarm_control_panel.house");
  }
  const heat = /\b(?:heating|thermostat)\b.*?(\d{2}(?:\.\d)?)/.exec(lower);
  if (heat) {
    return service("climate", "set_temperature", "climate.hallway", {
      temperature: Number(heat[1]),
    });
  }
  const dim = /\bdim\b.*\bkitchen\b.*?(\d{1,3})/.exec(lower);
  if (dim) return service("light", "turn_on", "light.kitchen", { brightness_pct: Number(dim[1]) });
  if (/\b(pause|stop) the music\b/.test(lower)) {
    return service("media_player", "media_pause", "media_player.lounge_speaker");
  }
  const turn = new RegExp(`\\bturn (on|off) the (${Object.keys(DEVICES).join("|")})\\b`).exec(
    lower,
  );
  if (turn) {
    const id = DEVICES[turn[2]!]!;
    return service(id.split(".")[0]!, `turn_${turn[1]}`, id);
  }
  if (/\b(camera|at the door)\b/.test(lower)) {
    return call(TOOL.homeCameraSnapshot, { entity_id: "camera.front_door" });
  }
  if (/\b(notify me|send me a notification|notification)\b/.test(lower)) {
    return call(TOOL.homeNotify, { message: "The washing is done.", title: "Laundry" });
  }
  if (/\bhow (cold|warm) has it been\b|\btemperature today\b/.test(lower)) {
    return call(TOOL.homeHistory, { entity_id: "sensor.outdoor_temperature", hours: 24 });
  }
  if (/\b(what happened|logbook|while i was out)\b/.test(lower)) {
    return call(TOOL.homeLogbook, {});
  }
  if (/\b(make|add|create) an automation\b/.test(lower)) {
    return call(TOOL.homeSaveAutomation, {
      alias: "Coffee at seven",
      triggers: [{ trigger: "time", at: "07:00:00" }],
      actions: [{ action: "switch.turn_on", target: { entity_id: "switch.coffee_machine" } }],
    });
  }
  if (/\bporch\b.*\bautomation\b/.test(lower)) {
    return call(TOOL.homeGetAutomation, { entity_id: "automation.porch_light_at_sunset" });
  }
  if (/\bautomations\b/.test(lower)) return call(TOOL.homeStates, { domain: "automation" });
  if (/\b(at home|the house|home status|lights on|is it warm|temperature)\b/.test(lower)) {
    return call(TOOL.homeStates, {});
  }
  return undefined;
}

/** What the fake model says once a Home Assistant tool has answered. */
export function homeAnswer(
  toolName: string,
  value: Record<string, unknown>,
  declined: string | undefined,
): string | undefined {
  if (!toolName.startsWith("home_")) return undefined;
  if (declined) return "Understood. I've left it as it is.";
  if (typeof value.error === "string") return `Home Assistant said no: ${value.error}`;
  switch (toolName) {
    case TOOL.homeStates: {
      const entities = (value.entities as HomeEntityView[] | undefined) ?? [];
      if (entities.length && entities.every((e) => e.id.startsWith("automation."))) {
        return `You have ${entities.length} automations.`;
      }
      const on = entities.filter((e) => e.id.startsWith("light.") && e.state === "on");
      const lights = on.length
        ? `${on.map((e) => e.name).join(" and ")} ${on.length === 1 ? "is" : "are"} on`
        : "All the lights are off";
      const door = entities.find((e) => e.id === "lock.front_door")?.state ?? "locked";
      const outside = entities.find((e) => e.id === "sensor.outdoor_temperature")?.state;
      return `${lights}, the front door is ${door}${outside ? `, and it's ${outside} °C outside` : ""}.`;
    }
    case TOOL.homeCallService: {
      const first = (value.states as HomeEntityView[] | undefined)?.[0];
      if (!first) return "That's done.";
      if (first.id === "script.good_night") {
        return "Good night. The downstairs lights are off and the front door is locked.";
      }
      if (first.id.startsWith("climate.")) {
        return `The heating is set to ${String(first.attributes?.temperature)}°.`;
      }
      return `${first.name} is ${first.state.replace(/_/g, " ")}.`;
    }
    case TOOL.homeHistory:
      return "It was coldest just before dawn and warmest in the early afternoon.";
    case TOOL.homeLogbook: {
      const entries = (value.entries as { name: string; message: string }[] | undefined) ?? [];
      const latest = entries[0];
      return latest
        ? `${entries.length} things happened. Most recently, ${latest.name} ${latest.message}.`
        : "Nothing happened.";
    }
    case TOOL.homeCameraSnapshot:
      return value.seen ? `Here's the front door. ${String(value.seen)}` : "Here's the front door.";
    case TOOL.homeNotify:
      return "Sent it to your phone.";
    case TOOL.homeSaveAutomation:
      return `Saved “${String(value.alias)}”.`;
    case TOOL.homeGetAutomation:
      return `“${String(value.alias)}” turns on the hallway light at sunset.`;
    case TOOL.homeDeleteAutomation:
      return "Deleted it.";
    default:
      return "That's done.";
  }
}
