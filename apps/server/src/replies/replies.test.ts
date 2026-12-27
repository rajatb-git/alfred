import type { RepliesState } from "@alfred/shared";
import { afterEach, describe, expect, it } from "vitest";
import { saveICloud, setImap } from "../icloud/imap";
import { setModelOverride } from "../models/registry";
import { createFakeImap, type FakeMail } from "../testing/fake-imap";
import { answerNeeded } from "../testing/fake-script-packages-manuals";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, lastUserText, scriptedModel } from "../testing/mock-model";
import { replyRoutes } from "./routes";

const ME = "alex@icloud.com";
const PRIYA = "Priya Nair <priya@example.com>";

afterEach(() => setImap(null));

async function setup(mails: FakeMail[]) {
  let asked = 0;
  setModelOverride(
    () =>
      scriptedModel((prompt) => {
        asked++;
        return { text: answerNeeded(lastUserText(prompt)) };
      }),
    [FAKE_MODEL_INFO],
  );
  const fake = createFakeImap(mails);
  setImap(fake.connect);
  const h = await createHarness({ routes: [replyRoutes] });
  await saveICloud(h.services.db, ME, "good-pass-word");
  await h.request("/api/replies", {
    ...json({ enabled: true, timezone: "America/Chicago" }),
    method: "PUT",
  });
  const check = async () =>
    (await (await h.request("/api/replies/check", { method: "POST" })).json()) as RepliesState;
  return { h, fake, check, asked: () => asked };
}

describe("who's waiting for an answer", () => {
  it("finds both sides, and leaves out machines, lists, news and what's answered", async () => {
    const { check } = await setup([
      { from: PRIYA, subject: "Hike", text: "Can you bring water?", daysAgo: 3, id: "hike" },
      { from: PRIYA, subject: "Re: Hike", text: "Also a map.", daysAgo: 2, inReplyTo: "hike" },
      { from: PRIYA, subject: "Thanks", text: "That was lovely.", daysAgo: 1 },
      { from: "Shop <no-reply@shop.example>", subject: "Hi", text: "How was it?", daysAgo: 1 },
      { from: PRIYA, subject: "Club", text: "Who's in?", daysAgo: 1, isNewsletter: true },
      { from: PRIYA, subject: "Lunch", text: "Lunch on Friday?", daysAgo: 5, id: "lunch" },
      {
        box: "Sent Messages",
        from: ME,
        to: PRIYA,
        subject: "Re: Lunch",
        text: "Yes.",
        daysAgo: 4,
        inReplyTo: "lunch",
      },
      {
        box: "Sent Messages",
        from: ME,
        to: "Dev <dev@example.com>",
        subject: "Quote",
        text: "When can you start?",
        daysAgo: 6,
      },
      {
        box: "Sent Messages",
        from: ME,
        to: "Ana <ana@example.com>",
        subject: "Keys",
        text: "Do you have my keys?",
        daysAgo: 1,
      },
    ]);
    expect((await check()).waiting.map(({ on, says }) => [on, says])).toEqual([
      ["me", "Priya Nair wrote 2 days ago: Can you bring water?"],
      ["them", "Dev hasn't answered what you wrote 6 days ago: When can you start?"],
    ]);
  });

  it("reads a conversation again only once it has a new email", async () => {
    const mails: FakeMail[] = [
      { from: PRIYA, subject: "Hike", text: "Can you bring water?", daysAgo: 3, id: "hike" },
    ];
    const { h, check, asked } = await setup(mails);
    const [hike] = (await check()).waiting;
    expect(asked()).toBe(1);
    const gone = await h.request(`/api/replies/${encodeURIComponent(hike!.id)}`, {
      method: "DELETE",
    });
    expect(((await gone.json()) as RepliesState).waiting).toEqual([]);
    expect((await check()).waiting).toEqual([]);
    expect(asked()).toBe(1);
  });
});
