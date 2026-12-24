import type { HistoryImport, McpServerRecord } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import type { ToolMap } from "../agent/toolsets";
import { services } from "../services";
import { getUpload, readExtract } from "../uploads/store";
import { readHistory } from "./brokerage-file";
import { mcpFetch } from "./http";
import { needsApproval } from "./policy";

/** Portfolio Dashboard's importer: what its /import routes take and give back. */
type DashboardPlan = {
  account: { name: string; positions: number };
  rows: {
    index: number;
    status: "ok" | "warning" | "error" | "skipped" | "duplicate" | "excluded";
    messages: string[];
    symbol?: string;
    action?: string;
    qty?: number;
    price?: number;
    date?: string;
  }[];
  summary: { realizedGain: number; dividendIncome: number; positions: number };
  canCommit: boolean;
};

export const importInput = z.object({
  file: z.string().describe('The id of the attached document, such as "upl_..."'),
  account: z.string().describe("The account to put it in, as the owner calls it"),
  build_positions: z
    .boolean()
    .optional()
    .describe("Only if the owner says so: work out what they hold from these trades"),
  file_account: z
    .string()
    .optional()
    .describe("Which account in the file to take, when it has several"),
});
type ImportInput = z.output<typeof importInput>;

/** Leaving out a row that can't be read can show another that can't, so it's planned a few times. */
const MOST_PLANS = 6;

/**
 * Hands a brokerage's file to Portfolio Dashboard, which reads every row itself: no model copies a
 * number. Gives back its plan, and `commit` to carry out exactly that, or what's in the way.
 */
export async function planImport(
  server: McpServerRecord,
  tools: ToolMap,
  input: ImportInput,
): Promise<
  { problem: string } | { plan: HistoryImport; commit: () => Promise<string | undefined> }
> {
  /** One of the dashboard's own routes, through its call_api tool. */
  const ask = async (method: string, path: string, body?: unknown) => {
    const result = await tools[`${server.id}_call_api`].execute({ method, path, body }, {});
    const text: string = result?.content?.[0]?.text ?? "";
    const [, status, answer = ""] = /^HTTP (\d+)\n([\s\S]*)$/.exec(text) ?? [];
    if (!status) throw new Error(text || "Portfolio Dashboard didn't answer.");
    return { ok: status.startsWith("2"), answer };
  };

  const { db, config } = services();
  const record = await getUpload(db, input.file);
  const text = record && (await readExtract(config.dataDir, input.file))?.text;
  if (!record || !text) return { problem: `There's no readable file with the id ${input.file}.` };
  const history = readHistory(text);
  if (!history) {
    return {
      problem: `"${record.name}" isn't a list of transactions with a date and an action in each row. Ask for the brokerage's history or activity export, as a CSV file.`,
    };
  }

  const accounts = JSON.parse((await ask("GET", "/accounts")).answer) as {
    id: string;
    name: string;
  }[];
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const account = accounts.find(
    ({ id, name }) => same(name, input.account) || id === input.account,
  );
  if (!account) {
    return {
      problem: `There's no account called "${input.account}". Ask which it is: ${accounts.map(({ name }) => name).join(", ")}.`,
    };
  }
  let { rows } = history;
  if (history.accounts.length > 1) {
    const wanted = history.accounts.find((name) => same(name, input.file_account ?? account.name));
    if (!wanted) {
      return {
        problem: `The file has several accounts: ${history.accounts.join(", ")}. Ask which one goes into ${account.name}, and give it as file_account.`,
      };
    }
    rows = rows.filter((row) => row.account === wanted);
  }

  // Trades added to positions that already count them would count twice, so by default those stay.
  const request = {
    accountId: account.id,
    kind: "history",
    rows: rows.map(({ row }) => row),
    options: { historyMode: "record", dateOrder: history.dateOrder },
    excluded: [] as number[],
    fileName: record.name,
  };
  const preview = async (): Promise<DashboardPlan> => {
    const { ok, answer } = await ask("POST", "/import/preview", request);
    if (!ok) throw new Error(answer);
    try {
      return JSON.parse(answer);
    } catch {
      // call_api cuts a long answer short. The route itself doesn't, when the dashboard has no lock.
      const url = new URL(server.url.replace(/\/mcp\/?$/, "/import/preview"));
      const response = await mcpFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      if (response.ok) return (await response.json()) as DashboardPlan;
      throw new Error(
        `The file has ${rows.length} rows, and the dashboard cuts its answer short above about 150. Ask for a file for a shorter time, or turn the dashboard's lock off for this.`,
      );
    }
  };

  try {
    let found = await preview();
    if (input.build_positions ?? found.account.positions === 0) {
      request.options.historyMode = "build";
      found = await preview();
    }
    const problems = new Map<number, string>();
    for (let i = 0; i < MOST_PLANS; i++) {
      const bad = found.rows.filter(({ status }) => status === "error");
      if (!bad.length) break;
      for (const { index, messages } of bad) problems.set(index, messages.join(". "));
      request.excluded = [...problems.keys()];
      found = await preview();
    }
    const plan: HistoryImport = {
      file: record.name,
      account: account.name,
      builds: request.options.historyMode === "build",
      positionsBefore: found.account.positions,
      realizedGain: found.summary.realizedGain,
      dividendIncome: found.summary.dividendIncome,
      rows: found.rows.map((row) => {
        const raw = request.rows[row.index]!;
        const problem = problems.get(row.index);
        const goesIn = !problem && ["ok", "warning"].includes(row.status);
        return {
          status: goesIn
            ? "in"
            : problem
              ? "problem"
              : row.status === "duplicate"
                ? "there"
                : "out",
          date: row.date ?? raw.date ?? "",
          action: goesIn && row.action ? row.action : (raw.action ?? ""),
          symbol: row.symbol ?? raw.symbol ?? "",
          qty: row.qty,
          price: row.price,
          note: problem ?? row.messages.join(". "),
        };
      }),
    };
    if (!plan.rows.some(({ status }) => status === "in")) {
      const reasons = [...new Set(plan.rows.map(({ note }) => note))].slice(0, 3).join(" ");
      return { problem: `Nothing in "${record.name}" is new to ${account.name}. ${reasons}` };
    }
    return {
      plan,
      commit: async () => {
        const { ok, answer } = await ask("POST", "/import/commit", request);
        return ok ? undefined : answer;
      },
    };
  } catch (error) {
    return { problem: (error as Error).message };
  }
}

export const importFileTool = (server: McpServerRecord, tools: ToolMap) =>
  createTool({
    id: `${server.id}_import_file`,
    description:
      "Import a file of brokerage transactions that the owner attached, such as a year's history, into one of their accounts. ALWAYS use this for an attached file. It reads the file itself and shows them every row to approve: don't copy anything out of it, and never use the record_ tools for it.",
    inputSchema: importInput,
    // With a problem there's nothing to approve: the call is turned down below.
    requireApproval: async (input) =>
      needsApproval(server, "import_file") && "plan" in (await planImport(server, tools, input)),
    execute: async (input) => {
      const found = await planImport(server, tools, input);
      if ("problem" in found) return { error: `NOTHING WAS IMPORTED. ${found.problem}` };
      const failure = await found.commit();
      if (failure) return { error: `NOTHING WAS IMPORTED. The dashboard said: ${failure}` };
      const count = (status: string) => found.plan.rows.filter((r) => r.status === status).length;
      const { account, builds } = found.plan;
      return {
        account,
        imported: count("in"),
        alreadyThere: count("there"),
        notImported: count("out") + count("problem"),
        note: `${count("in")} transactions are now in ${account}${builds ? ", with the positions they add up to" : "'s history. Its positions were left as they are"}. Cash wasn't changed.`,
      };
    },
  });
