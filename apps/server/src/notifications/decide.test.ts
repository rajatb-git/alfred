import type { NotificationSource } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { setModelOverride } from "../models/registry";
import { createHarness } from "../testing/harness";
import { FAKE_MODEL_INFO, lastUserText, scriptedModel } from "../testing/mock-model";
import { decide } from "./decide";

const source: NotificationSource = {
  id: "s1",
  name: "Frigate",
  topic: "frigate/reviews",
  kind: "frigate",
  rules: "Wake me for people at night; ignore cars.",
  homeAssistant: false,
};
const note = { title: "Front door: person", message: "In porch." };

async function answer(text: string) {
  let prompt = "";
  setModelOverride(
    scriptedModel((p) => {
      prompt = lastUserText(p);
      return { text };
    }),
    [FAKE_MODEL_INFO],
  );
  await createHarness();
  return { decision: await decide(note, source, "America/Chicago"), prompt };
}

afterEach(() => setModelOverride(null));

describe("decide", () => {
  it("reads the model's answer, even with words around it", async () => {
    const { decision, prompt } = await answer(
      'Sure: {"action":"drop","reason":"Cars are ignored."}',
    );
    expect(decision).toEqual({ action: "drop", reason: "Cars are ignored." });
    expect(prompt).toContain("ignore cars");
    expect(prompt).toContain("Front door: person");
  });

  it("takes a rewrite", async () => {
    const { decision } = await answer(
      '{"action":"rewrite","title":"Someone at the door","message":"A person on the porch.","reason":"Night."}',
    );
    expect(decision).toMatchObject({ action: "rewrite", title: "Someone at the door" });
  });

  it("sends the notification as it came when the answer can't be read", async () => {
    for (const text of [
      "I think you should send it",
      '{"action":"shout","reason":"x"}',
      '{"action":"rewrite","reason":"no message"}',
    ]) {
      const { decision } = await answer(text);
      expect(decision).toEqual({
        action: "send",
        reason: "Alfred couldn't read its decision, so it sent this as it came.",
      });
    }
  });
});
