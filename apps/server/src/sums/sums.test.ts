import type { SportsResult, SumResult } from "@alfred/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeRequestContext } from "../agent/context";
import { sportsTool } from "../sports/tools";
import { fakeWeb } from "../testing/fake-web";
import { clearLive } from "../trips/live";
import { setWebOverride } from "../web/override";
import { calculateTool, convertMoneyTool, timeInTool } from "./tools";

const requestContext = makeRequestContext({
  threadId: "t1",
  modelId: "m",
  think: false,
  toolsets: ["sums", "sports"],
  timezone: "America/Chicago",
  now: new Date(),
});
const context = { requestContext } as never;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T13:20:00Z"), toFake: ["Date"] });
  clearLive();
  setWebOverride(fakeWeb);
});
afterEach(() => {
  vi.useRealTimers();
  setWebOverride({});
});

describe("sums", () => {
  const sum = async (expression: string) =>
    (await calculateTool.execute!({ expression }, context)) as SumResult;

  it("works out tips, splits, percentages and units", async () => {
    const answers = {
      "(247.60 + 18.5%) / 3": "97.802",
      "18.5% of $1,247.60": "230.806",
      "5 miles to km": "8.0467 km",
      "72 fahrenheit to celsius": "22.2222 celsius",
      "0.1 + 0.2": "0.3",
    };
    for (const [expression, answer] of Object.entries(answers)) {
      expect((await sum(expression)).answer).toBe(`${expression} = ${answer}`);
    }
  });

  it("takes sums only", async () => {
    for (const other of [
      "import({a: 1})",
      "evaluate('1')",
      "zeros(9999, 9999)",
      "f(x) = x",
      "3 +",
    ]) {
      const { answer, error } = await sum(other);
      expect(answer).toBeUndefined();
      expect(error).toBeTruthy();
    }
  });

  it("converts money, and says whose rate it is and from when", async () => {
    const convert = async (to: string) =>
      (await convertMoneyTool.execute!({ amount: 250, from: "eur", to }, context)) as SumResult;
    expect((await convert("USD")).answer).toMatch(
      /^EUR.250\.00 is USD.267\.25, at the European Central Bank's rate of 2026-12-22/,
    );
    expect((await convert("XXX")).error).toBe("There's no rate for XXX.");
  });

  it("tells the time elsewhere", async () => {
    const at = async (place: string) =>
      ((await timeInTool.execute!({ place }, context)) as SumResult).answer;
    expect(await at("LIS")).toMatch(/^It's Wednesday 1:20 PM in .*, 6 hours ahead of here\.$/);
    expect(await at("ORD")).toMatch(/^It's Wednesday 7:20 AM in .*, the same as here\.$/);
    expect(await at("LAX")).toMatch(/, 2 hours behind here\.$/);
  });
});

describe("sports", () => {
  it("says who beat whom, and puts a game with no time on its own day", async () => {
    const result = (await sportsTool.execute!({ team: "Bears" }, context)) as SportsResult;
    expect(result).toEqual({
      title: "Chicago Bears, NFL Team, 11-3 this season",
      games: [
        "Played Saturday, December 19 at 7:20 PM: Buffalo Bills beat Chicago Bears 34 to 28",
        "Coming up Sunday, January 10, time not set: Chicago Bears at Green Bay Packers",
      ],
    });
    const other = (await sportsTool.execute!(
      { team: "Bears", league: "nba" },
      context,
    )) as SportsResult;
    expect(other.error).toMatch(/no team called Bears/);
    const neither = (await sportsTool.execute!({}, context)) as SportsResult;
    expect(neither.error).toMatch(/Ask which team or league/);
  });
});
