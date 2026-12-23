import type { ContactsResult, SentMailResult } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { FAKE_IDENTITIES, installFakeGoogle } from "../../testing/fake-google-world";
import { createHarness, json } from "../../testing/harness";
import { clearAccessTokens } from "../client";
import { setConsentOverride } from "../consent-override";
import { gmailSendTool } from "../gmail/tools";
import { setGoogleFetch } from "../http";
import { googlePreviewRoutes } from "../preview-routes";
import { googleRoutes } from "../routes";
import { contactsFindTool } from "./tools";

const [HOME, WORK] = FAKE_IDENTITIES.map((i) => i.email) as [string, string];
const find = (name: string) =>
  contactsFindTool.execute!({ name }, {} as never) as Promise<ContactsResult>;

afterEach(() => {
  setGoogleFetch(null);
  setConsentOverride(null);
});

describe("contacts", () => {
  it("finds people by any part of their name, in every account, and nobody else", async () => {
    const h = await createHarness({ routes: [googleRoutes] });
    const { google } = installFakeGoogle(h.services.config);
    clearAccessTokens();
    for (let i = 0; i < 2; i++) {
      const { url } = await (await h.request("/api/google/connect")).json();
      await h.request(url);
    }
    expect((await find("priya s")).contacts).toEqual([
      {
        name: "Priya Shah",
        phones: ["+1 555 010 0199 (mobile)"],
        emails: ["priya@example.com"],
        birthday: "March 9",
        account: HOME,
      },
    ]);
    // Without the accents, by nickname, and by where they work.
    for (const name of ["jose nunez", "Pepe", "fernhill dental"]) {
      expect((await find(name)).contacts.map((c) => c.name)).toEqual(["José Núñez"]);
    }
    // "Riya" isn't Priya, and a stranger's surname isn't enough.
    for (const name of ["riya", "Priya Patel"]) {
      const { contacts, note } = await find(name);
      expect(contacts).toEqual([]);
      expect(note).toMatch(/Nobody called .* search their mail/);
    }

    // An account that hasn't been given the permission says so, and doesn't sound empty.
    google.on("GET", /\/people\/me\/connections$/, ({ email }) =>
      email === WORK
        ? google.json(403, {
            error: { message: "Request had insufficient authentication scopes." },
          })
        : { connections: [] },
    );
    const refused = await find("Priya");
    expect(refused.note).toBeUndefined();
    expect(refused.errors?.[0]?.account).toBe(WORK);
    expect(refused.errors?.[0]?.error).toMatch(/permission|reconnect/i);
  });

  it("sends to a name only when it's one person, whose address the owner sees first", async () => {
    const h = await createHarness({ routes: [googleRoutes, googlePreviewRoutes] });
    const { google } = installFakeGoogle(h.services.config);
    clearAccessTokens();
    const { url } = await (await h.request("/api/google/connect")).json();
    await h.request(url);
    const mail = { subject: "Running late", body: "Sorry" };
    const send = (to: string | string[]) =>
      gmailSendTool.execute!({ ...mail, to }, {} as never) as Promise<SentMailResult>;
    const asks = gmailSendTool.requireApproval as unknown as (input: object) => Promise<boolean>;
    const sent = () => google.calls.filter((call) => call.url.includes("/send"));

    // Nobody by that name, or more than one address: nothing to approve, and nothing goes.
    for (const to of ["Quentin", ["alex@example.com", "Quentin"], "Pepe, alex@example.com"]) {
      expect(await asks({ ...mail, to })).toBe(false);
      expect((await send(to)).error).toMatch(/^NOT SENT\..*isn't an email address/);
    }
    google.on("GET", /\/people\/me\/connections$/, () => ({
      connections: [
        {
          names: [{ displayName: "Priya Shah" }],
          emailAddresses: [{ value: "priya@example.com", type: "work" }],
        },
        { names: [{ displayName: "Priya Rao" }], emailAddresses: [{ value: "rao@example.com" }] },
      ],
    }));
    expect(await asks({ ...mail, to: "Priya" })).toBe(false);
    expect((await send("Priya")).error).toMatch(/Ask which one.*priya@example\.com.*rao@example/);
    expect(sent()).toEqual([]);

    // One match is put to the owner with its address, and goes to that address.
    expect(await asks({ ...mail, to: "Priya S" })).toBe(true);
    const seen = await h.request("/api/google/recipients", json({ to: "Priya S" }));
    expect((await seen.json()).to).toEqual(['"Priya Shah" <priya@example.com>']);
    expect((await send("Priya S")).to).toEqual(['"Priya Shah" <priya@example.com>']);
    expect(sent()).toHaveLength(1);
    expect(await asks({ ...mail, to: "sam@example.com" })).toBe(true);
  });
});
