import { useEffect, useState } from "react";
import { api, jsonBody } from "@/lib/api";

/** Whether this browser gets Alfred's notifications. */
export type PushState = "checking" | "unsupported" | "blocked" | "off" | "on";

async function currentSubscription() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

/** This browser's notification state, with ways to turn them on and off. */
export function usePush() {
  const [state, setState] = useState<PushState>("checking");

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setState("unsupported");
      return;
    }
    if (Notification.permission === "denied") {
      setState("blocked");
      return;
    }
    void currentSubscription().then((sub) => setState(sub ? "on" : "off"));
  }, []);

  const turnOn = async () => {
    if ((await Notification.requestPermission()) !== "granted") {
      setState("blocked");
      return;
    }
    const { publicKey } = await api<{ publicKey: string }>("/api/push");
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: publicKey,
    });
    await api("/api/push/subscriptions", jsonBody(sub.toJSON()));
    setState("on");
  };

  const turnOff = async () => {
    const sub = await currentSubscription();
    if (sub) {
      await api("/api/push/subscriptions", jsonBody({ endpoint: sub.endpoint }, "DELETE"));
      await sub.unsubscribe();
    }
    setState("off");
  };

  return { state, turnOn, turnOff };
}
