import { describe, expect, it } from "vitest";
import { filterCommands, slashCommands, startOfMessageMatcher } from "./commands";
import { mentionFormatter, mentionItems } from "./mentions";

const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe("slashCommands", () => {
  it("offers only research, remember and new when nothing is connected", () => {
    const list = slashCommands({ accounts: [], servers: [], hasMessages: false });
    expect(ids(list)).toEqual(["research", "remember", "new"]);
  });

  it("adds mail and calendar commands once a Google account is connected", () => {
    const list = slashCommands({
      accounts: [{ email: "a@example.com", status: "ok" }],
      servers: [],
      hasMessages: true,
    });
    expect(ids(list)).toEqual([
      "research",
      "inbox",
      "schedule",
      "draft",
      "summarize",
      "remember",
      "new",
    ]);
    expect(list.find((c) => c.id === "inbox")?.run.kind).toBe("send");
    expect(list.find((c) => c.id === "draft")?.run).toEqual({
      kind: "fill",
      text: "Draft an email to ",
    });
  });

  it("names each home when more than one Home Assistant is connected, and skips switched-off ones", () => {
    const servers = [
      { id: "mcp_a", name: "Flat", kind: "home-assistant" as const, enabled: true },
      { id: "mcp_b", name: "Cabin", kind: "home-assistant" as const, enabled: true },
      { id: "mcp_c", name: "Barn", kind: "home-assistant" as const, enabled: false },
      { id: "mcp_d", name: "Notes", kind: "generic" as const, enabled: true },
    ];
    const list = slashCommands({ accounts: [], servers, hasMessages: false });
    const homes = list.filter((c) => c.icon === "home");
    expect(homes.map((c) => c.label)).toEqual(["/home Flat", "/home Cabin"]);
    expect(homes[1]?.run).toMatchObject({ kind: "send", text: expect.stringContaining("Cabin") });
  });

  it("uses a plain /home for a single house", () => {
    const list = slashCommands({
      accounts: [],
      servers: [{ id: "mcp_a", name: "Flat", kind: "home-assistant", enabled: true }],
      hasMessages: false,
    });
    expect(list.find((c) => c.icon === "home")?.label).toBe("/home");
  });
});

describe("startOfMessageMatcher", () => {
  it("opens only for a slash at the very start", () => {
    expect(startOfMessageMatcher("/inb", "/", 4)).toEqual({
      query: "inb",
      offset: 0,
      endOffset: 4,
    });
    expect(startOfMessageMatcher("use and/or", "/", 10)).toBeNull();
    expect(startOfMessageMatcher(" /inbox", "/", 7)).toBeNull();
  });

  it("closes once the command is followed by a space", () => {
    expect(startOfMessageMatcher("/inbox now", "/", 10)).toBeNull();
  });
});

describe("mentions", () => {
  const items = mentionItems(
    [
      { id: "g1", email: "alex@work.example", label: "Work" },
      { id: "g2", email: "alex@home.example" },
    ],
    [
      { id: "mcp_a", name: "Home Assistant", kind: "home-assistant", enabled: true },
      { id: "mcp_b", name: "Home Assistant upstairs", kind: "home-assistant", enabled: true },
      { id: "mcp_c", name: "Off", kind: "generic", enabled: false },
    ],
  );

  it("lists accounts by label, falling back to the address, and leaves out switched-off servers", () => {
    expect(items.map((i) => [i.type, i.label, i.description])).toEqual([
      ["account", "Work", "alex@work.example"],
      ["account", "alex@home.example", "Google account"],
      ["home", "Home Assistant", "Home Assistant"],
      ["home", "Home Assistant upstairs", "Home Assistant"],
    ]);
  });

  it("writes a mention as @Label and reads it back, longest label first", () => {
    const f = mentionFormatter(items);
    expect(f.serialize(items[0] as (typeof items)[number])).toBe("@Work");
    expect(f.parse("Check @Work and @Home Assistant upstairs, please")).toEqual([
      { kind: "text", text: "Check " },
      { kind: "mention", type: "account", label: "Work", id: "g1" },
      { kind: "text", text: " and " },
      { kind: "mention", type: "home", label: "Home Assistant upstairs", id: "mcp_b" },
      { kind: "text", text: ", please" },
    ]);
  });

  it("leaves email addresses and unknown names alone", () => {
    const f = mentionFormatter(items);
    expect(f.parse("mail alex@work.example about @Workshop")).toEqual([
      { kind: "text", text: "mail alex@work.example about @Workshop" },
    ]);
  });
});

describe("model facts", () => {
  it("shows size and context, and leaves out a size Ollama didn't know", async () => {
    const { modelFacts, contextLabel, modelLabel } = await import("@/features/models/format");
    expect(modelFacts({ parameterSize: "12.2B", contextLength: 131072 })).toBe(
      "12.2B, 128K context",
    );
    expect(modelFacts({ parameterSize: "0B", contextLength: 32768 })).toBe("32K context");
    expect(contextLabel(undefined)).toBeNull();
    expect(contextLabel(1048576)).toBe("1M context");
    expect(modelLabel({ name: "gemma3:latest" })).toBe("gemma3");
    expect(modelLabel({ name: "qwen2.5vl:7b" })).toBe("qwen2.5vl:7b");
  });
});

describe("filterCommands", () => {
  const list = slashCommands({
    accounts: [{ email: "a@example.com", status: "ok" }],
    servers: [{ id: "mcp_a", name: "Flat", kind: "home-assistant", enabled: true }],
    hasMessages: true,
  });

  it("matches the start of a name before anything else", () => {
    expect(ids(filterCommands(list, "in"))).toEqual(["inbox"]);
    expect(ids(filterCommands(list, "s"))).toEqual(["schedule", "summarize", "research"]);
  });

  it("falls back to words in the description for three letters or more", () => {
    expect(ids(filterCommands(list, "mail"))).toEqual(["inbox", "draft"]);
    expect(filterCommands(list, "zz")).toEqual([]);
  });
});
