import type { HistoryImport } from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeMcpServer } from "../testing/fake-mcp-server";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, type ScriptStep, scriptedModel } from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import { uploadRoutes } from "../uploads/routes";
import "../tools";
import { readHistory } from "./brokerage-file";
import { setMcpFetch } from "./http";
import { mcpRoutes } from "./routes";

/** As Fidelity writes it, with blank lines above and notes below. */
const FIDELITY = `

Run Date,Action,Symbol,Description,Type,Price ($),Quantity,Commission ($),Fees ($),Amount ($),Settlement Date
02/03/2026,"YOU BOUGHT EASTMAN KODAK CO, NEW (KODK) (Cash)", KODK,"EASTMAN KODAK CO, NEW",Cash,8.75,100,,,-875.00,02/04/2026
01/28/2026,"YOU SOLD ELEVANCE HEALTH INC (ELV) (Cash)", ELV,"ELEVANCE HEALTH INC",Cash,330.1,-3,,0.01,990.29,01/29/2026

"The data and information in this spreadsheet is provided to you solely for your use."

Date downloaded 12/23/2026 5:01 pm
`;

afterEach(() => {
  setModelOverride(null);
  setMcpFetch(null);
});

async function setup(script: ScriptStep[] = []) {
  const dashboard = createFakeMcpServer({ dashboard: true });
  setMcpFetch(dashboard.fetch);
  const h = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [chatRoutes, mcpRoutes, uploadRoutes],
  });
  const body = { name: "portfolio-dashboard", url: "http://dash.local/mcp" };
  const { server } = await (await h.request("/api/mcp/servers", json(body))).json();
  const form = new FormData();
  form.append("file", new Blob([FIDELITY], { type: "text/csv" }), "history.csv");
  const upload = await (await h.request("/api/uploads", { method: "POST", body: form })).json();
  const seen: { tools: string[]; prompt: string }[] = [];
  setModelOverride(
    scriptedModel((prompt, options) => {
      const tools = (options.tools ?? []).map((tool) => tool.name);
      seen.push({ tools, prompt: JSON.stringify(prompt) });
      return script.shift() ?? { text: "Done." };
    }),
    [FAKE_MODEL_INFO],
  );
  const chat = async (messages: UIMessage[], previous?: UIMessage) => {
    const request = {
      id: "t",
      messages,
      modelId: FAKE_MODEL_INFO.id,
      toolsets: [`mcp:${server.id}`, "memory"],
    };
    return toAssistantMessage(
      await readChunks(await h.request("/api/chat", json(request))),
      previous,
    );
  };
  return { h, id: server.id as string, file: upload.id as string, dashboard, seen, chat };
}

describe("reading a brokerage's file", () => {
  it("finds the table between the notes, whatever the columns are called", () => {
    const history = readHistory(FIDELITY)!;
    expect(history.dateOrder).toBe("MDY");
    expect(history.rows).toHaveLength(2);
    expect(history.rows[0]!.row).toEqual({
      date: "02/03/2026",
      action: "YOU BOUGHT EASTMAN KODAK CO, NEW (KODK) (Cash)",
      symbol: "KODK",
      name: "EASTMAN KODAK CO, NEW",
      price: "8.75",
      qty: "100",
      amount: "-875.00",
    });
    const other =
      "Trade Date;Side;Ticker;Units;Account\n13/02/2026;Buy;VTI;2;IRA\n14/02/2026;Buy;VTI;1;Main";
    expect(readHistory(other)).toMatchObject({ dateOrder: "DMY", accounts: ["IRA", "Main"] });
    expect(readHistory("Name,Phone,Note\nSam,1,hello")).toBeUndefined();
  });
});

describe("importing it", () => {
  it("starts with the import, shows every row, and brings in what was approved", async () => {
    const script: ScriptStep[] = [];
    const { h, id, file, dashboard, seen, chat } = await setup(script);
    const input = { file, account: "rb main" };
    script.push({ toolCalls: [{ toolName: `${id}_import_file`, input }] });
    const user = userMessage("this is the history for 2026, load these into portfolio dashboard");
    user.parts.unshift({
      type: "file",
      mediaType: "text/csv",
      filename: "history.csv",
      url: `/api/uploads/${file}/content`,
    });
    const asks = await chat([user]);
    // Nothing else is on offer at first, and the model isn't given the rows to copy.
    expect(seen[0]!.tools).toEqual([`${id}_import_file`]);
    expect(seen[0]!.prompt).toContain("The import reads the rest");
    const waiting = asks.parts.find((p) => "state" in p && p.state === "approval-requested");
    expect(waiting).toMatchObject({ input });
    expect(dashboard.imported).toEqual([]);

    const res = await h.request(`/api/mcp/servers/${id}/import-plan`, json(input));
    const plan = (await res.json()) as HistoryImport;
    expect(plan).toMatchObject({ account: "RB Main", builds: true, file: "history.csv" });
    expect(plan.rows.map((r) => [r.symbol, r.status, r.note])).toEqual([
      ["KODK", "in", ""],
      ["ELV", "problem", "The file only shows 0 held by then"],
    ]);

    const parts = asks.parts.map((p) =>
      p === waiting
        ? {
            ...p,
            state: "approval-responded",
            approval: { ...(p as never as { approval: object }).approval, approved: true },
          }
        : p,
    ) as UIMessage["parts"];
    const said = { ...asks, parts };
    const done = await chat([user, said], said);
    expect(dashboard.imported.map((row) => row.symbol)).toEqual(["KODK"]);
    const call = done.parts.find((p) => p.type === `tool-${id}_import_file`);
    expect(call).toMatchObject({ output: { imported: 1, notImported: 1 } });
  });

  it("asks for nothing when there's something in the way, and says what", async () => {
    const { h, id, file } = await setup();
    const why = async (input: object) => {
      const res = await h.request(`/api/mcp/servers/${id}/import-plan`, json(input));
      expect(res.status).toBe(409);
      return (await res.json()).error;
    };
    expect(await why({ file, account: "Savings" })).toMatch(/no account called "Savings".*RB Main/);
    expect(await why({ file: "upl_nope", account: "RB Main" })).toMatch(/no readable file/);
  });

  it("doesn't let a call that failed pass for the work", async () => {
    const { seen, chat } = await setup([
      {
        toolCalls: [
          { toolName: "remember", input: { fact: "Boots go back", category: "returns" } },
        ],
      },
      { text: "I've noted that. Is there anything else I can help you with?" },
      { text: "I haven't noted it." },
    ]);
    await chat([userMessage("I can return the boots until January 20")]);
    expect(seen).toHaveLength(3);
    expect(seen[2]!.prompt).toContain("isn't true");
  });

  it("doesn't let a promise pass for the work", async () => {
    const { id, seen, chat } = await setup([
      { toolCalls: [{ toolName: "use_tools", input: { groups: ["portfolio-dashboard"] } }] },
      {
        text: "I am now uploading these transactions. I will notify you once the sync is complete.",
      },
      { text: "I haven't recorded anything yet." },
    ]);
    const reply = await chat([userMessage("record my trades")]);
    expect(seen).toHaveLength(3);
    expect(seen[2]!.prompt).toContain("nothing has been done");
    expect(JSON.stringify(reply.parts)).toContain("I haven't recorded anything yet.");
    expect(JSON.stringify(reply.parts)).not.toContain("You loaded tools");
    expect(id).toBeTruthy();
  });
});
