/** Something Alfred listens to on the MQTT broker, with the owner's rules for it. */
export type NotificationSource = {
  id: string;
  name: string;
  /** An MQTT topic filter, as frigate/reviews or portfolio/#. */
  topic: string;
  kind: "frigate" | "plain";
  /** In the owner's words: what matters and what doesn't. */
  rules: string;
  /** Also send through Home Assistant's phone app, besides Alfred's own notifications. */
  homeAssistant: boolean;
};

export type NotificationSettingsRecord = {
  brokerUrl: string;
  username: string;
  hasPassword: boolean;
  sources: NotificationSource[];
  /** Home Assistant's notify service for sources that use it; empty means the only phone. */
  phone: string;
  timezone: string;
};

export type NotificationStatus = { connected: boolean; error?: string };

export type NotificationAction = "dropped" | "sent" | "rewritten" | "not-sent";

export type NotificationLogEntry = {
  id: string;
  sourceName: string;
  topic: string;
  receivedAt: string;
  title: string;
  message: string;
  action: NotificationAction;
  sentTitle?: string;
  sentMessage?: string;
  /** Where it went, as "Alfred on 2 devices and Home Assistant". */
  delivered?: string;
  reason: string;
};

export type NotificationsResponse = {
  settings: NotificationSettingsRecord | null;
  status: NotificationStatus;
};
