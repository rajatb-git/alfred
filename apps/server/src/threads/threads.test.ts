import { afterEach, describe, expect, it } from "vitest";
import { memoryRoutes } from "../memory/routes";
import { addFact } from "../memory/store";
import { setModelOverride } from "../models/registry";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { threadRoutes } from "./routes";
import { cleanTitle } from "./title";

const setup = () => createHarness({ routes: [threadRoutes, memoryRoutes] });

const message = (id: string, parent: string | null, role: string, text: string) => ({
  id,
  parent_id: parent,
  format: "ai-sdk/v6",
  content: { id, role, parts: [{ type: "text", text }] },
});

afterEach(() => setModelOverride(null));

describe("threads API", () => {
  it("creates, lists, renames, archives and deletes", async () => {
    const h = await setup();
    const created = await (await h.request("/api/threads", json({}))).json();
    expect(created.id).toMatch(/^thr_/);
    await h.request(`/api/threads/${created.id}`, json({ title: "Trip plans" }, "PATCH"));
    await h.request(`/api/threads/${created.id}`, json({ status: "archived" }, "PATCH"));
    const list = await (await h.request("/api/threads")).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: "Trip plans", status: "archived" });
    expect((await h.request(`/api/threads/${created.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await h.request("/api/threads")).json()).toEqual([]);
  });

  it("keeps one row per message id and cascades on delete", async () => {
    const h = await setup();
    const { id } = await (await h.request("/api/threads", json({}))).json();
    await h.request(`/api/threads/${id}/messages`, json(message("m1", null, "user", "hi")));
    await h.request(`/api/threads/${id}/messages`, json(message("m2", "m1", "assistant", "Hel")));
    await h.request(
      `/api/threads/${id}/messages`,
      json(message("m2", "m1", "assistant", "Hello!")),
    );
    const rows = await (await h.request(`/api/threads/${id}/messages`)).json();
    expect(rows.map((r: { id: string }) => r.id)).toEqual(["m1", "m2"]);
    expect(rows[1].content.parts[0].text).toBe("Hello!");
    await h.request(`/api/threads/${id}`, { method: "DELETE" });
    const left = await h.services.db.execute("SELECT count(*) AS n FROM messages");
    expect(Number(left.rows[0]?.n)).toBe(0);
  });

  it("creates the thread on first message if needed", async () => {
    const h = await setup();
    const res = await h.request(
      "/api/threads/thr_new/messages",
      json(message("m1", null, "user", "x")),
    );
    expect(res.status).toBe(204);
    expect((await h.request("/api/threads/thr_new")).status).toBe(200);
  });

  it("finds text inside messages", async () => {
    const h = await setup();
    const { id } = await (await h.request("/api/threads", json({ title: "Groceries" }))).json();
    await h.request(
      `/api/threads/${id}/messages`,
      json(message("m1", null, "user", "Remind me about the **dentist** appointment on Tuesday")),
    );
    const hits = await (await h.request("/api/threads/search?q=dentist")).json();
    expect(hits).toHaveLength(1);
    expect(hits[0].snippet).toBe("Remind me about the dentist appointment on Tuesday");
    expect(await (await h.request("/api/threads/search?q=100%25")).json()).toEqual([]);
  });

  it("generates and saves a title", async () => {
    setModelOverride(
      scriptedModel(() => ({ text: '"Planning A Weekend In Lisbon."' })),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    const { id } = await (await h.request("/api/threads", json({}))).json();
    const res = await h.request(
      `/api/threads/${id}/title`,
      json({ messages: [{ role: "user", parts: [{ type: "text", text: "Lisbon weekend?" }] }] }),
    );
    expect((await res.json()).title).toBe("Planning A Weekend In Lisbon");
    expect((await (await h.request(`/api/threads/${id}`)).json()).title).toBe(
      "Planning A Weekend In Lisbon",
    );
  });

  it("names the other chats' titles, so the model picks one that tells this chat apart", async () => {
    let prompt = "";
    setModelOverride(
      scriptedModel((sent) => {
        prompt = JSON.stringify(sent);
        return { text: "Lisbon weekend in March" };
      }),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    await h.request("/api/threads", json({ title: "Porto food tour" }));
    const { id } = await (await h.request("/api/threads", json({}))).json();
    const res = await h.request(
      `/api/threads/${id}/title`,
      json({ messages: [{ role: "user", parts: [{ type: "text", text: "Lisbon in March?" }] }] }),
    );
    expect((await res.json()).title).toBe("Lisbon weekend in March");
    expect(prompt).toContain("Porto food tour");
    // Small models copied an example title into chats that had nothing to do with it.
    expect(prompt).not.toContain("Lisbon weekend");
  });

  it("falls back to the first message when the title is one another chat has", async () => {
    setModelOverride(
      scriptedModel(() => ({ text: "Weekend plans" })),
      [FAKE_MODEL_INFO],
    );
    const h = await setup();
    await h.request("/api/threads", json({ title: "Weekend Plans" }));
    const { id } = await (await h.request("/api/threads", json({}))).json();
    const res = await h.request(
      `/api/threads/${id}/title`,
      json({
        messages: [{ role: "user", parts: [{ type: "text", text: "Camping at Big Bend?" }] }],
      }),
    );
    expect((await res.json()).title).toBe("Camping at Big Bend?");
  });
});

describe("cleanTitle", () => {
  it("drops thinking, quotes and extra words", () => {
    expect(
      cleanTitle("<think>hmm</think>\nTitle: “Quarterly budget review for the whole team.”"),
    ).toBe("Quarterly budget review for the whole");
    expect(cleanTitle("'What's new in my inbox'")).toBe("What's new in my inbox");
  });
});

describe("memory", () => {
  it("dedupes facts case-insensitively", async () => {
    const h = await setup();
    const a = await addFact(h.services.db, "The owner likes oat milk.");
    const b = await addFact(h.services.db, "the owner likes OAT milk");
    expect(b.created).toBe(false);
    expect(b.fact.id).toBe(a.fact.id);
  });

  it("supports CRUD over HTTP", async () => {
    const h = await setup();
    const fact = await (await h.request("/api/memory", json({ fact: "Works at Acme" }))).json();
    await h.request(`/api/memory/${fact.id}`, json({ fact: "Works at Acme Corp" }, "PATCH"));
    const list = await (await h.request("/api/memory")).json();
    expect(list[0].fact).toBe("Works at Acme Corp");
    expect((await h.request(`/api/memory/${fact.id}`, { method: "DELETE" })).status).toBe(204);
  });
});
