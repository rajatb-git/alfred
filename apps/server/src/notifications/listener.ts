import { randomBytes } from "node:crypto";
import type { NotificationStatus } from "@alfred/shared";
import { type MqttClient, connect as mqttConnect } from "mqtt";
import { unseal } from "../crypto/secret-box";
import type { Db } from "../db/client";
import { handleMessage } from "./handle";
import { getNotifications } from "./store";

type Connect = typeof mqttConnect;

let connect: Connect = mqttConnect;
let client: MqttClient | null = null;
let status: NotificationStatus = { connected: false };
// Messages are handled one at a time, so a burst doesn't send the model ten questions at once.
let queue: Promise<unknown> = Promise.resolve();

/** Lets tests stand in for the broker. */
export function setMqttConnect(next: Connect | null): void {
  connect = next ?? mqttConnect;
}

export function listenerStatus(): NotificationStatus {
  return status;
}

/** The broker's complaint in the owner's words. */
function readable(error: Error & { code?: unknown }, url: string): string {
  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  })();
  // MQTT 3 says 4 or 5 for a refused sign-in; MQTT 5 says 134 or 135.
  if (
    [4, 5, 134, 135].includes(Number(error.code)) ||
    /not authori[sz]ed|bad user/i.test(error.message)
  ) {
    return "The broker turned down the user name or password.";
  }
  if (
    error.code === "ECONNREFUSED" ||
    error.code === "ENOTFOUND" ||
    error.code === "EHOSTUNREACH"
  ) {
    return `Alfred couldn't reach the broker at ${host}. Check the address and port, and that the broker is running; Alfred tries again every 10 seconds.`;
  }
  return error.message;
}

/** Connects to the saved broker and listens to every source's topic; reconnects on its own. */
export async function startListening(db: Db): Promise<void> {
  client?.end(true);
  client = null;
  status = { connected: false };
  const saved = await getNotifications(db);
  if (!saved?.brokerUrl) return;

  const c = connect(saved.brokerUrl, {
    clientId: `alfred-${randomBytes(4).toString("hex")}`,
    ...(saved.username ? { username: saved.username } : {}),
    ...(saved.password ? { password: unseal(saved.password) } : {}),
    reconnectPeriod: 10_000,
    connectTimeout: 10_000,
  });
  client = c;
  c.on("connect", () => {
    if (client !== c) return;
    status = { connected: true };
    for (const source of saved.sources) c.subscribe(source.topic);
  });
  c.on("close", () => {
    if (client === c) status = { ...status, connected: false };
  });
  c.on("error", (error) => {
    if (client === c) status = { connected: false, error: readable(error, saved.brokerUrl) };
  });
  c.on("message", (topic, payload) => {
    queue = queue
      .then(() => handleMessage(db, topic, payload.toString()))
      .catch((error) => console.error("[alfred] notification failed:", error));
  });
}

/** Waits until the messages received so far have been handled; for tests. */
export function settled(): Promise<unknown> {
  return queue;
}
