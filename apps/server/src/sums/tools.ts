import { type SumResult, TOOL } from "@alfred/shared";
import { createTool } from "@mastra/core/tools";
import { all, create } from "mathjs";
import { z } from "zod";
import { readContext } from "../agent/context";
import { registerToolset } from "../agent/toolsets";
import { airportOf } from "../trips/airports";
import { live } from "../trips/live";
import { placeOf } from "../trips/weather";

const math = create(all!, {});
const evaluate = math.evaluate;
// What a sum never needs, and mathjs says to switch off for expressions that others write.
const off = () => {
  throw new Error("That isn't a sum.");
};
math.import(
  Object.fromEntries(
    "import createUnit evaluate parse compile simplify derivative resolve reviver ones zeros identity range"
      .split(" ")
      .map((name) => [name, off]),
  ),
  { override: true },
);

export const calculateTool = createTool({
  id: TOOL.calculate,
  description:
    "Work out a sum exactly, or convert units. Use it for any arithmetic: tips, splitting a bill, percentages, totals.",
  inputSchema: z.object({
    expression: z
      .string()
      .min(1)
      .max(300)
      .describe("Such as (80 + 15%) / 4, or 5 miles to km, or 72 degF to degC"),
  }),
  execute: async ({ expression }): Promise<SumResult> => {
    try {
      // Money signs and thousands commas aren't part of a sum.
      const sum = expression
        .replace(/[$€£]/g, "")
        .replace(/(\d),(?=\d{3}(\D|$))/g, "$1")
        .replace(/% of /gi, "% * ")
        .replace(/×/g, "*")
        .replace(/÷/g, "/");
      const value = evaluate(sum);
      if (value == null || typeof value === "function") return { error: "That isn't a sum." };
      const answer = math
        .format(value, { precision: 12 })
        .replace(/\d+\.\d{5,}/, (long) => String(Number(Number(long).toFixed(4))));
      return { answer: `${expression} = ${answer}` };
    } catch (error) {
      return { error: `That couldn't be worked out: ${(error as Error).message}` };
    }
  },
});

export const convertMoneyTool = createTool({
  id: TOOL.convertMoney,
  description: "Convert an amount of money between currencies, at the latest daily rate.",
  inputSchema: z.object({
    amount: z.number(),
    from: z.string().length(3).describe("Currency code, such as EUR"),
    to: z.string().length(3).describe("Currency code, such as USD"),
  }),
  execute: async ({ amount, from, to }): Promise<SumResult> => {
    const [base, target] = [from.toUpperCase(), to.toUpperCase()];
    if (base === target) return { answer: `${amount} ${base} is the same.` };
    try {
      const latest = "https://api.frankfurter.dev/v1/latest";
      const { rates, date } = JSON.parse(await live(`${latest}?base=${base}`, 3600)) as {
        rates: Record<string, number>;
        date: string;
      };
      const rate = rates[target];
      if (!rate) return { error: `There's no rate for ${target}.` };
      const money = (value: number, currency: string) =>
        value.toLocaleString("en-US", { style: "currency", currency, currencyDisplay: "code" });
      return {
        answer: `${money(amount, base)} is ${money(amount * rate, target)}, at the European Central Bank's rate of ${date}. Banks and cards charge a little more.`,
      };
    } catch {
      return { error: `There's no rate for ${base} just now.` };
    }
  },
});

export const timeInTool = createTool({
  id: TOOL.timeIn,
  description: "The time and day right now in another town or country, and how far ahead it is.",
  inputSchema: z.object({ place: z.string().min(2).max(100) }),
  execute: async ({ place }, { requestContext }): Promise<SumResult> => {
    const here = readContext(requestContext).timezone;
    try {
      const airport = /^[A-Z]{3}$/.test(place) ? airportOf(place) : undefined;
      const found = airport ?? (await placeOf(place));
      if (!found?.timezone) return { error: `There's no place called ${place}.` };
      const now = new Date();
      const on = (timeZone: string, options: Intl.DateTimeFormatOptions) =>
        now.toLocaleString("en-US", { timeZone, ...options });
      // The offset, as "GMT+5:30".
      const minutes = (timeZone: string) => {
        const [, sign, hours = "0", rest = "0"] =
          /GMT(?:([+-])(\d+)(?::(\d+))?)?/.exec(on(timeZone, { timeZoneName: "shortOffset" })) ??
          [];
        return (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(rest));
      };
      const ahead = (minutes(found.timezone) - minutes(here)) / 60;
      const name = [...new Set([found.name ?? place, found.country])].filter(Boolean).join(", ");
      const clock = on(found.timezone, { weekday: "long", hour: "numeric", minute: "2-digit" });
      const gap = ahead
        ? `${Math.abs(ahead)} hours ${ahead > 0 ? "ahead of" : "behind"} here`
        : "the same as here";
      return { answer: `It's ${clock} in ${name}, ${gap}.` };
    } catch {
      return { error: "The place couldn't be looked up just now." };
    }
  },
});

registerToolset({
  id: "sums",
  summary:
    "what time it is in another city or country, such as Tokyo; exact sums: tips, splitting a bill, percentages, totals; and converting units and currencies",
  describe: () =>
    "sums_calculate, sums_money and sums_time: use them for every sum, conversion and time elsewhere, never your own head, and give the answer as it comes, rounded for reading. A tip is on the whole bill unless they say otherwise, and a split bill includes the tip.",
  tools: () => ({
    [TOOL.calculate]: calculateTool,
    [TOOL.convertMoney]: convertMoneyTool,
    [TOOL.timeIn]: timeInTool,
  }),
});
