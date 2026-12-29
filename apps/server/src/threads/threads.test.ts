import { afterEach, describe, expect, it } from "vitest";
import { memoryRoutes } from "../memory/routes";
import { addFact } from "../memory/store";
import { setModelOverride } from "../models/registry";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { uploadRoutes } from "../uploads/routes";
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

  it("deletes the files of a chat with it, unless they're somewhere else too", async () => {
    const h = await createHarness({ routes: [threadRoutes, uploadRoutes] });
    const upload = async (name: string) => {
      const form = new FormData();
      form.append("file", new File(["Clause 7"], name, { type: "text/plain" }));
      return (await (await h.request("/api/uploads", { method: "POST", body: form })).json()).id;
    };
    const chat = async (files: string[]) => {
      const { id } = await (await h.request("/api/threads", json({}))).json();
      const parts = files.map((file) => ({ type: "file", url: `/api/uploads/${file}/content` }));
      const said = { ...message(`m-${id}`, null, "user", ""), content: { role: "user", parts } };
      await h.request(`/api/threads/${id}/messages`, json(said));
      return id;
    };
    const [only, shared] = [await upload("only.txt"), await upload("shared.txt")];
    const first = await chat([only, shared]);
    await chat([shared]);
    await h.request(`/api/threads/${first}`, { method: "DELETE" });
    const look = async (id: string) => (await h.request(`/api/uploads/${id}/content`)).status;
    expect([await look(only), await look(shared)]).toEqual([404, 200]);
  });

  it("exports a chat with its tool calls, timings and errors", async () => {
    const h = await setup();
    const { id } = await (
      await h.request("/api/threads", json({ title: "My trades, 2026" }))
    ).json();
    await h.request(`/api/threads/${id}/messages`, json(message("m1", null, "user", "Add it")));
    const reply = {
      id: "m2",
      role: "assistant",
      metadata: {
        modelId: "gemma",
        durationMs: 2900,
        firstTokenMs: 400,
        contextTokens: 31000,
        contextLength: 32000,
        finishReason: "stop",
        toolsets: ["bills"],
      },
      parts: [
        { type: "step-start" },
        { type: "reasoning", text: "Which day was it?" },
        {
          type: "tool-mcp_a1_record_buy",
          toolCallId: "call_1",
          state: "output-available",
          approval: { id: "x", approved: true },
          input: { symbol: "KODK" },
          output: { text: "```", picture: "A".repeat(5000), page: "word ".repeat(10_000) },
        },
        { type: "text", text: "Starting now." },
      ],
    };
    const row = { id: "m2", parent_id: "m1", format: "ai-sdk/v6", content: reply };
    await h.request(`/api/threads/${id}/messages`, json(row));
    await h.services.db.execute({
      sql: "INSERT INTO chat_errors (thread_id, at, error) VALUES (?, ?, ?)",
      args: [id, "2026-12-23T22:00:00Z", "Error: no room left"],
    });
    const res = await h.request(`/api/threads/${id}/export?timezone=America/Chicago`);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="alfred-my-trades-2026.md"',
    );
    const text = await res.text();
    for (const line of [
      "# My trades, 2026",
      "## 1. You, ",
      "## 2. Alfred, ",
      "- Model gemma, Think off",
      "- Took 2.9 s, first word after 0.4 s",
      "- Context 31000 of 32000 tokens (97%)",
      "- Ended because: stop",
      "- Tools on: bills",
      "**Tool mcp_a1_record_buy** (output-available, approved, call_1)",
      '"symbol": "KODK"',
      "[5000 characters of data]",
      "more characters]",
      "Which day was it?",
      "Starting now.",
      "Error: no room left",
    ]) {
      expect(text).toContain(line);
    }
    // What a tool gave back can't end the block it's in.
    expect(text).toContain("Gave back:\n\n````\n");
    expect((await h.request("/api/threads/nope/export")).status).toBe(404);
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
