import { describe, expect, it } from "vitest";
import { firstName, welcomeSuggestions } from "./suggestions";

const at = (hour: number) => new Date(2026, 11, 19, hour, 0);
const titles = (list: { title: string }[]) => list.map((s) => s.title);

describe("welcomeSuggestions", () => {
  it("offers research, a photo and memory when nothing is connected", () => {
    expect(titles(welcomeSuggestions({ accounts: [], servers: [], date: at(10) }))).toEqual([
      "Research a question",
      "Look at a photo",
      "Tell Alfred about yourself",
    ]);
  });

  it("plans the day in the morning and looks at tomorrow in the evening", () => {
    const accounts = [{ email: "a@example.com" }];
    expect(titles(welcomeSuggestions({ accounts, servers: [], date: at(8) }))[0]).toBe(
      "Plan my day",
    );
    expect(titles(welcomeSuggestions({ accounts, servers: [], date: at(14) }))[0]).toBe(
      "Plan the rest of today",
    );
    expect(titles(welcomeSuggestions({ accounts, servers: [], date: at(21) }))[0]).toBe(
      "Look at tomorrow",
    );
  });

  it("adds the house when Home Assistant is on, and stops at four", () => {
    const list = welcomeSuggestions({
      accounts: [{ email: "a@example.com" }],
      servers: [{ kind: "home-assistant", enabled: true }],
      date: at(22),
    });
    expect(titles(list)).toEqual([
      "Look at tomorrow",
      "Catch up on email",
      "Settle the house for the night",
      "Research a question",
    ]);
    expect(list[3]?.custom).toEqual({ icon: "research", fill: true });
  });

  it("ignores a switched-off house", () => {
    const list = welcomeSuggestions({
      accounts: [],
      servers: [{ kind: "home-assistant", enabled: false }],
      date: at(10),
    });
    expect(list.some((s) => s.custom.icon === "home")).toBe(false);
  });
});

describe("firstName", () => {
  it("takes the first word of a name, and nothing from an address", () => {
    expect(firstName("Alex Morgan")).toBe("Alex");
    expect(firstName("  Sam ")).toBe("Sam");
    expect(firstName("alex@example.com")).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });
});
