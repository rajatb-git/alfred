import type { DriveReadResult, DriveSearchResult } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_IDENTITIES, installFakeGoogle } from "../../testing/fake-google-world";
import { createHarness } from "../../testing/harness";
import { clearAccessTokens } from "../client";
import { setConsentOverride } from "../consent-override";
import { setGoogleFetch } from "../http";
import { googleRoutes } from "../routes";
import { driveReadTool, driveSearchTool } from "./tools";

const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];
// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) => tool.execute(input, {}) as Promise<T>;
const search = (input: object) => run<DriveSearchResult>(driveSearchTool, input);
const read = (input: object) => run<DriveReadResult>(driveReadTool, input);

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

/** Connects the home account, then the work account, the way Settings does. */
async function connectedWorld() {
  const h = await createHarness({ routes: [googleRoutes] });
  const { google } = installFakeGoogle(h.services.config);
  clearAccessTokens();
  for (let i = 0; i < 2; i++) {
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
  }
  return google;
}

describe("Google Drive", () => {
  it("searches every account, the best of each first", async () => {
    const google = await connectedWorld();
    const { files, errors } = await search({ query: "car" });
    expect(errors).toBeUndefined();
    expect(files.map((f) => f.name)).toEqual([
      "Car insurance 2026.pdf",
      "Company car policy",
      "Car in the snow.jpg",
    ]);
    expect(files[0]).toMatchObject({ account: HOME, kind: "PDF", id: "d-insurance" });
    expect(files[1]).toMatchObject({ account: WORK, kind: "Google Doc" });

    // Quotes are escaped, and a search can't also be sorted.
    await search({ query: "Alex's car", account: HOME });
    const asked = new URL(google.calls.at(-1)!.url).searchParams;
    expect(asked.get("q")).toMatch(/fullText contains 'Alex\\'s car'$/);
    expect(asked.has("orderBy")).toBe(false);
    await search({});
    expect(new URL(google.calls.at(-1)!.url).searchParams.get("orderBy")).toBe("modifiedTime desc");
  });

  it("reads a PDF, and a long Google Doc in parts", async () => {
    await connectedWorld();
    const pdf = await read({ id: "d-insurance", account: HOME });
    expect(pdf.text).toContain("renews on 14 March 2027");
    expect(pdf.next).toBeUndefined();
    const first = await read({ id: "d-plan", account: WORK });
    expect(first.text).toMatch(/^# Company car policy/);
    const rest = await read({ id: "d-plan", account: WORK, start: first.next });
    expect(rest.text).toMatch(/The end\.$/);
    expect(rest.next).toBeUndefined();
  });

  it("says what it can't read, still naming the file", async () => {
    await connectedWorld();
    const photo = await read({ id: "d-photo", account: HOME });
    expect(photo.file?.name).toBe("Car in the snow.jpg");
    expect(photo.error).toMatch(/isn't a document/);
    expect((await read({ id: "d-form", account: WORK })).error).toMatch(/can't read this kind/);
    expect((await read({ id: "nothing", account: HOME })).error).toMatch(/couldn't find that/);
  });

  it("asks for a reconnect when an account hasn't given access, and still searches the rest", async () => {
    const google = await connectedWorld();
    google.on("GET", /^\/drive\/v3\/files$/, ({ email }) =>
      email === HOME
        ? google.json(403, {
            error: {
              message: "Request had insufficient authentication scopes.",
              errors: [{ reason: "insufficientPermissions" }],
            },
          })
        : undefined,
    );
    const { files, errors } = await search({ query: "car" });
    expect(files.map((f) => f.account)).toEqual([WORK]);
    expect(errors).toEqual([
      { account: HOME, error: expect.stringMatching(/Reconnect it in Settings/) },
    ]);
  });
});
