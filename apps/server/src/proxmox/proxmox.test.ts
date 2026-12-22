import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type {
  ProxmoxBackupResult,
  ProxmoxPowerResult,
  ProxmoxStatusResult,
  ToolsetId,
} from "@alfred/shared";
import type { UIMessage } from "ai";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAlfredAgent } from "../agent/alfred";
import { chatRoutes } from "../chat/route";
import { setModelOverride } from "../models/registry";
import { createFakeProxmox } from "../testing/fake-proxmox";
import { defaultFakeScript } from "../testing/fake-script";
import { createHarness, json } from "../testing/harness";
import { FAKE_MODEL_INFO, scriptedModel } from "../testing/mock-model";
import { readChunks, toAssistantMessage, userMessage } from "../testing/stream";
import "../tools";
import { voiceKeyRoutes } from "../voice/routes";
import { callProxmox, getProxmox, proxmoxAddress, setProxmoxNetwork } from "./connection";
import { proxmoxRoutes } from "./routes";
import { proxmoxBackupTool, proxmoxPowerTool, proxmoxStatusTool } from "./tools";

const SECRET = "11111111-2222-3333-4444-555555555555";
const LOGIN = { url: "pve.local", tokenId: "alfred@pve!alfred", secret: SECRET };
let pve: ReturnType<typeof createFakeProxmox>;

// biome-ignore lint/suspicious/noExplicitAny: tools are called directly, as Mastra would
const run = <T>(tool: { execute?: any }, input: unknown) => tool.execute(input, {}) as Promise<T>;

beforeEach(() => {
  pve = createFakeProxmox({ secret: SECRET });
  setProxmoxNetwork(pve.network);
  setModelOverride(scriptedModel(defaultFakeScript), [FAKE_MODEL_INFO]);
});

afterEach(() => {
  setProxmoxNetwork(null);
  setModelOverride(null);
});

async function setup() {
  const h = await createHarness({
    agents: { alfred: createAlfredAgent() },
    routes: [proxmoxRoutes, chatRoutes, voiceKeyRoutes],
  });
  const put = (body: unknown) => h.request("/api/proxmox", { ...json(body), method: "PUT" });
  return { h, put };
}

async function connected() {
  const { h, put } = await setup();
  expect((await put(LOGIN)).status).toBe(200);
  return h;
}

describe("connecting Proxmox", () => {
  it("reads the address people type", () => {
    expect(proxmoxAddress("192.168.1.10")).toBe("https://192.168.1.10:8006");
    expect(proxmoxAddress("https://pve.local:8006/#v1:0")).toBe("https://pve.local:8006");
    // An address with https:// is used as it is, for one behind a proxy.
    expect(proxmoxAddress("https://pve.example.com")).toBe("https://pve.example.com");
    expect(() => proxmoxAddress("http://pve.local:8006")).toThrow(/https/);
  });

  it("seals the secret, keeps it from the browser, and says what it found", async () => {
    const { h, put } = await setup();
    const saved = await (await put(LOGIN)).json();
    expect(saved.proxmox).toMatchObject({ url: "https://pve.local:8006", tokenId: LOGIN.tokenId });
    expect(saved.status).toMatchObject({ ok: true, version: "9.1.2", guests: 6 });

    const stored = await getProxmox(h.services.db);
    expect(stored?.secret).toMatch(/^v1\./);
    const shown = await (await h.request("/api/proxmox")).json();
    expect(Object.keys(shown.proxmox).sort()).toEqual(["connectedAt", "tokenId", "url"]);

    expect((await h.request("/api/proxmox", { method: "DELETE" })).status).toBe(204);
    expect(await (await h.request("/api/proxmox")).json()).toEqual({ proxmox: null });
  });

  it("saves nothing until it works, and keeps the connection that does", async () => {
    const { h, put } = await setup();
    const error = async (body: unknown) => {
      const res = await put(body);
      expect(res.status).toBe(400);
      return (await res.json()).error as string;
    };
    expect(await error({ ...LOGIN, secret: undefined })).toMatch(/secret/);
    expect(await error({ ...LOGIN, tokenId: "alfred" })).toMatch(/looks like alfred@pve!alfred/);
    expect(await error({ ...LOGIN, secret: "typo" })).toMatch(/turned the token down/);
    expect(await getProxmox(h.services.db)).toBeUndefined();

    await put(LOGIN);
    expect(await error({ ...LOGIN, secret: "typo" })).toMatch(/turned the token down/);
    // The saved secret still works, and is used when none is typed.
    expect((await put({ ...LOGIN, secret: undefined })).status).toBe(200);
  });

  it("says so when the token isn't allowed to see anything", async () => {
    const { put } = await setup();
    setProxmoxNetwork({
      ...pve.network,
      request: async (url) => Response.json({ data: url.endsWith("/version") ? {} : [] }),
    });
    const res = await put(LOGIN);
    expect((await res.json()).error).toMatch(/isn't allowed to see anything/);
  });
});

describe("the Proxmox tools", () => {
  it("shows servers, machines, storage and backups", async () => {
    await connected();
    const status = await run<ProxmoxStatusResult>(proxmoxStatusTool, {});
    expect(status.nodes).toEqual([
      expect.objectContaining({ name: "pve", status: "online", memoryPercent: 31 }),
    ]);
    const frigate = status.guests.find((guest) => guest.name === "frigate");
    expect(frigate).toMatchObject({
      id: 101,
      type: "container",
      status: "running",
      cpuPercent: 12,
      memoryPercent: 25,
      uptime: "3 days",
      lastBackup: { storage: "backups" },
    });
    // Off, so it uses nothing.
    expect(status.guests.find((g) => g.name === "broken")).not.toHaveProperty("cpuPercent");
    expect(status.storage).toContainEqual(
      expect.objectContaining({ name: "backups", usedPercent: 85, holdsBackups: true }),
    );
    expect(status.backupRuns[0]).toMatchObject({ node: "pve", result: "job errors" });
  });

  it("still shows the rest when the backups can't be read, and says so", async () => {
    await connected();
    setProxmoxNetwork({
      ...pve.network,
      request: (url, input) =>
        url.includes("/content")
          ? Promise.resolve(new Response("{}", { status: 403, statusText: "Permission denied" }))
          : pve.network.request(url, input),
    });
    const status = await run<ProxmoxStatusResult>(proxmoxStatusTool, {});
    expect(status.guests).toHaveLength(6);
    expect(status.problems?.join(" ")).toMatch(/backups on local.*isn't allowed/);
  });

  it("starts a machine, and passes on why one wouldn't start", async () => {
    await connected();
    const started = await run<ProxmoxPowerResult>(proxmoxPowerTool, {
      guest: 104,
      action: "start",
    });
    expect(started).toEqual({ guest: "test", finished: true });
    expect(pve.calls[0]?.path).toBe("/nodes/pve/lxc/104/status/start");
    const failed = await run<ProxmoxPowerResult>(proxmoxPowerTool, {
      guest: "broken",
      action: "start",
    });
    expect(failed).toEqual({ error: "Proxmox said: startup for container failed" });
  });

  it("never guesses which machine is meant", async () => {
    await connected();
    const act = (guest: string) =>
      run<ProxmoxPowerResult>(proxmoxPowerTool, { guest, action: "stop" });
    expect((await act("test")).error).toMatch(/test \(104\), test \(105\)\. Use the number/);
    expect((await act("friga")).error).toMatch(/no machine called "friga".*frigate \(101\)/);
    expect(pve.calls).toHaveLength(0);
  });

  it("backs up to the same place as last time, and asks where when there's no last time", async () => {
    await connected();
    const done = await run<ProxmoxBackupResult>(proxmoxBackupTool, { guest: "Frigate" });
    expect(done).toEqual({ guest: "frigate", storage: "backups", finished: true });
    // Older backups stay.
    expect(pve.calls[0]).toMatchObject({
      path: "/nodes/pve/vzdump",
      body: { vmid: "101", storage: "backups", mode: "snapshot", remove: "0" },
    });
    const which = await run<ProxmoxBackupResult>(proxmoxBackupTool, { guest: "homeassistant" });
    expect(which.error).toBe("Say where to keep it: local or backups.");
  });
});

type ToolPart = { type: string; state: string; approval?: Record<string, unknown> };

describe("asking first", () => {
  const ask = async (h: Awaited<ReturnType<typeof connected>>, messages: UIMessage[]) => {
    const toolsets: ToolsetId[] = ["proxmox"];
    const res = await h.request("/api/chat", json({ id: "t1", messages, toolsets }));
    return readChunks(res);
  };

  it("starts and backs up at once, and waits before anything that turns a machine off", async () => {
    const h = await connected();
    for (const [text, waits] of [
      ["back up the frigate container", false],
      ["start the broken container", false],
      ["shut down the frigate container", true],
      ["stop the frigate container", true],
      ["restart the frigate container", true],
    ] as const) {
      const chunks = await ask(h, [userMessage(text)]);
      expect(chunks.some((c) => c.type === "tool-approval-request")).toBe(waits);
    }
    expect(pve.calls.map((call) => call.path)).toEqual([
      "/nodes/pve/vzdump",
      "/nodes/pve/lxc/103/status/start",
    ]);
  });

  it("reboots once the owner says yes", async () => {
    const h = await connected();
    const question = userMessage("restart the frigate container");
    const waiting = await toAssistantMessage(await ask(h, [question]));
    const parts = (waiting.parts as ToolPart[]).map((part) =>
      part.state === "approval-requested"
        ? { ...part, state: "approval-responded", approval: { ...part.approval, approved: true } }
        : part,
    );
    await ask(h, [question, { ...waiting, parts } as UIMessage]);
    expect(pve.calls.map((call) => call.path)).toEqual(["/nodes/pve/lxc/101/status/reboot"]);
  });

  it("says which machine it is, and that Alfred will go quiet when it's his own", async () => {
    const h = await connected();
    const preview = async (guest: string, action: string) =>
      (await h.request(`/api/proxmox/power-preview?guest=${guest}&action=${action}`)).json();
    expect(await preview("101", "stop")).toEqual({ id: 101, name: "frigate" });
    expect((await preview("110", "reboot")).warning).toMatch(/go quiet until it's back/);
    expect((await preview("110", "stop")).warning).toMatch(/until you start it again in Proxmox/);
    expect((await preview("nothing", "stop")).error).toMatch(/no machine called/);
  });

  it("warns and asks over voice, and a yes does it", async () => {
    const h = await connected();
    const { key } = (await (await h.request("/api/voice-key", { method: "POST" })).json()) as {
      key: string;
    };
    const say = async (text: string, conversationId: string) => {
      const res = await h.anonymous("/api/voice/turn", {
        ...json({ text, conversationId }),
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      });
      return (await res.json()) as { speech: string; continueConversation: boolean };
    };
    expect(await say("restart the frigate container", "one")).toEqual({
      speech: "Should I reboot frigate?",
      continueConversation: true,
    });
    const own = await say("restart yourself", "two");
    expect(own.speech).toMatch(/^Alfred runs on this one, so it will go quiet.*Should I reboot/);
    expect(pve.calls).toHaveLength(0);
    await say("yes", "two");
    expect(pve.calls.map((call) => call.path)).toEqual(["/nodes/pve/lxc/110/status/reboot"]);
  });
});

describe("Proxmox's own certificate", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "alfred-pve-"));
  const servers: https.Server[] = [];
  /** What each server was sent, to show that a stranger never sees the token. */
  const heard: (string | undefined)[] = [];
  const urls: string[] = [];

  beforeAll(async () => {
    const openssl = (...args: string[]) =>
      execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
    // As Proxmox does it: an authority of its own, which signs the certificate it shows.
    const subject = ["-newkey", "rsa:2048", "-nodes", "-subj"];
    openssl("req", "-x509", ...subject, "/CN=PVE", "-keyout", "ca.key", "-out", "ca.pem");
    for (const name of ["one", "two"]) {
      openssl("req", ...subject, "/CN=pve.local", "-keyout", `${name}.key`, "-out", `${name}.csr`);
      const sign = ["-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", `${name}.pem`];
      openssl("x509", "-req", "-in", `${name}.csr`, ...sign);
      const file = (end: string) => readFileSync(path.join(dir, `${name}.${end}`));
      const server = https.createServer({ key: file("key"), cert: file("pem") }, (req, res) => {
        heard.push(req.headers.authorization);
        const data = req.url?.endsWith("/version") ? { version: "9.1.2" } : [{ type: "storage" }];
        res.end(JSON.stringify({ data }));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      servers.push(server);
      urls.push(`https://127.0.0.1:${(server.address() as AddressInfo).port}`);
    }
  });

  afterAll(() => {
    for (const server of servers) server.close();
    rmSync(dir, { recursive: true });
  });

  it("trusts the one it was shown when connecting, and never sends the token to another", async () => {
    const { h, put } = await setup();
    setProxmoxNetwork(null);
    expect((await put({ ...LOGIN, url: urls[0] })).status).toBe(200);
    expect(heard).toEqual(Array(2).fill(`PVEAPIToken=${LOGIN.tokenId}=${SECRET}`));

    // Another certificate from the same authority isn't good enough.
    const saved = (await getProxmox(h.services.db))!;
    heard.length = 0;
    await expect(callProxmox({ ...saved, url: urls[1]! }, "/version")).rejects.toThrow(
      /isn't the one Alfred trusts/,
    );
    // Nor is one that was never looked at.
    await expect(callProxmox({ ...saved, certificate: undefined }, "/version")).rejects.toThrow(
      /isn't the one Alfred trusts/,
    );
    expect(heard).toEqual([]);
  });

  it("explains an address nothing answers at", async () => {
    const { put } = await setup();
    setProxmoxNetwork(null);
    const res = await put({ ...LOGIN, url: "https://127.0.0.1:1" });
    expect((await res.json()).error).toMatch(/couldn't reach Proxmox at 127\.0\.0\.1:1/);
  });
});
