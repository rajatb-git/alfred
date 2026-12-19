import { describe, expect, it } from "vitest";
import {
  byArea,
  describeCall,
  isWarning,
  nameFromId,
  stateLabel,
  stepText,
  summarise,
  targetOf,
  whyItAsks,
} from "./format";

const entity = (id: string, state: string, more: Record<string, unknown> = {}) => ({
  id,
  name: nameFromId(id),
  state,
  ...more,
});

describe("Home Assistant states", () => {
  it("says states the way people do", () => {
    expect(stateLabel(entity("light.kitchen", "on", { attributes: { brightness: 80 } }))).toBe(
      "On, 80%",
    );
    expect(stateLabel(entity("sensor.outdoor_temperature", "6.2", { unit: "°C" }))).toBe("6.2 °C");
    expect(stateLabel(entity("binary_sensor.back_door", "on"))).toBe("Open");
    expect(
      stateLabel(
        entity("climate.hallway", "heat", {
          attributes: { current_temperature: 19, temperature: 21 },
        }),
      ),
    ).toBe("19° now, set to 21°");
    expect(stateLabel(entity("alarm_control_panel.house", "armed_away"))).toBe("Armed, away");
  });

  it("points out an unlocked door and an open garage, not open blinds", () => {
    expect(isWarning(entity("lock.front_door", "unlocked"))).toBe(true);
    expect(isWarning(entity("cover.garage_door", "open"))).toBe(true);
    expect(isWarning(entity("cover.lounge_blinds", "open"))).toBe(false);
  });

  it("puts rooms that need a look first", () => {
    const groups = byArea([
      entity("light.kitchen", "on", { area: "Kitchen" }),
      entity("lock.front_door", "unlocked", { area: "Hallway" }),
      entity("switch.coffee_machine", "off", { area: "Kitchen" }),
    ]);
    expect(groups.map((g) => [g.area, g.entities.length])).toEqual([
      ["Hallway", 1],
      ["Kitchen", 2],
    ]);
  });
});

describe("describeCall", () => {
  it("names what a call points at", () => {
    expect(targetOf({ domain: "light", service: "turn_on", entity_id: "light.lounge_lamp" })).toBe(
      "Lounge lamp",
    );
    expect(
      targetOf(
        { domain: "light", service: "turn_off", entity_id: ["light.a", "light.b", "light.c"] },
        { "light.a": "Desk" },
      ),
    ).toBe("Desk, B and C");
    expect(targetOf({ domain: "light", service: "turn_off", data: { area_id: "kitchen" } })).toBe(
      "the lights in Kitchen",
    );
  });

  it("words locks, garage doors and the alarm, red where they open the house up", () => {
    expect(
      describeCall({ domain: "lock", service: "unlock", entity_id: "lock.front_door" }),
    ).toMatchObject({ sentence: "Unlock Front door", verb: "Unlock", danger: true });
    expect(
      describeCall({ domain: "cover", service: "open_cover", entity_id: "cover.garage_door" }).done,
    ).toBe("Opened Garage door");
    expect(
      describeCall(
        {
          domain: "alarm_control_panel",
          service: "alarm_arm_away",
          entity_id: "alarm_control_panel.house",
        },
        { "alarm_control_panel.house": "House alarm" },
      ),
    ).toMatchObject({ sentence: "Arm House alarm (away)", danger: false });
  });

  it("words scripts, brightness and anything else", () => {
    expect(
      describeCall({ domain: "script", service: "turn_on", entity_id: "script.good_night" })
        .sentence,
    ).toBe("Run “Good night”");
    expect(describeCall({ domain: "script", service: "good_night" }).done).toBe("Ran “Good night”");
    expect(
      describeCall({
        domain: "light",
        service: "turn_on",
        entity_id: "light.kitchen",
        data: { brightness_pct: 40 },
      }).done,
    ).toBe("Set Kitchen to 40%");
    expect(
      describeCall({ domain: "fan", service: "set_percentage", entity_id: "fan.office" }).done,
    ).toBe("Set percentage: Office");
  });

  it("says why a call waits", () => {
    expect(whyItAsks({ domain: "lock", service: "unlock" })).toBe("Locks always wait for your OK.");
    expect(
      whyItAsks({ domain: "homeassistant", service: "turn_on", entity_id: "cover.garage_door" }),
    ).toBe("Garage doors always wait for your OK.");
  });
});

describe("summarise", () => {
  it("gives the range of numbers and the number of changes", () => {
    expect(summarise([{ state: "4.1" }, { state: "9.3" }, { state: "6.2" }])).toEqual({
      now: "6.2",
      low: 4.1,
      high: 9.3,
      changes: 2,
    });
    expect(summarise([{ state: "off" }, { state: "on" }, { state: "on" }])).toEqual({
      now: "on",
      changes: 1,
    });
  });
});

describe("stepText", () => {
  it("puts an automation step in a line", () => {
    expect(stepText({ trigger: "time", at: "07:00:00" })).toBe("time, at 07:00:00");
    expect(
      stepText({ action: "switch.turn_on", target: { entity_id: "switch.coffee_machine" } }),
    ).toBe('switch.turn_on, target {"entity_id":"switch.coffee_machine"}');
  });
});
