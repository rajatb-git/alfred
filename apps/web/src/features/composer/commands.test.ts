import { describe, expect, it } from "vitest";
import { filterCommands, slashCommands, startOfMessageMatcher } from "./commands";
import { mentionFormatter, mentionItems } from "./mentions";

const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe("slashCommands", () => {
  it("offers only research, remember and new when nothing is connected", () => {
    const list = slashCommands({ accounts: [], home: null, hasMessages: false });
    expect(ids(list)).toEqual(["research", "remember", "new"]);
  });

  it("adds mail and calendar commands once a Google account is connected", () => {
    const list = slashCommands({
      accounts: [{ email: "a@example.com", status: "ok" }],
      home: null,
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
    expect(list.find((c) => c.id === "inbox")?.run.kind).toBe("fill");
    expect(list.find((c) => c.id === "draft")?.run).toEqual({
      kind: "fill",
      text: "Draft an email to ",
    });
  });

  it("adds /home once Home Assistant is connected", () => {
    const list = slashCommands({ accounts: [], home: { name: "Flat" }, hasMessages: false });
    expect(list.find((c) => c.icon === "home")).toMatchObject({
      id: "home",
      label: "/home",
      run: { kind: "fill", text: expect.stringContaining("left on") },
    });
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
    { name: "Home Assistant" },
    [
      { id: "mcp_a", name: "Notes", enabled: true },
      { id: "mcp_b", name: "Notes upstairs", enabled: true },
      { id: "mcp_c", name: "Off", enabled: false },
    ],
  );

  it("lists accounts by label, falling back to the address, and leaves out switched-off servers", () => {
    expect(items.map((i) => [i.type, i.label, i.description])).toEqual([
      ["account", "Work", "alex@work.example"],
      ["account", "alex@home.example", "Google account"],
      ["home", "Home Assistant", "Home Assistant"],
      ["server", "Notes", "Connected server"],
      ["server", "Notes upstairs", "Connected server"],
    ]);
  });

  it("writes a mention as @Label and reads it back, longest label first", () => {
    const f = mentionFormatter(items);
    expect(f.serialize(items[0] as (typeof items)[number])).toBe("@Work");
    expect(f.parse("Check @Work and @Notes upstairs, then @Home Assistant")).toEqual([
      { kind: "text", text: "Check " },
      { kind: "mention", type: "account", label: "Work", id: "g1" },
      { kind: "text", text: " and " },
      { kind: "mention", type: "server", label: "Notes upstairs", id: "mcp_b" },
      { kind: "text", text: ", then " },
      { kind: "mention", type: "home", label: "Home Assistant", id: "home" },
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
    home: { name: "Flat" },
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
