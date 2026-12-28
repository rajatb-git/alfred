import { z } from "zod";

/** Something the phone does after Alfred has answered. The app does only what's listed here. */
export type PhoneAction =
  /** `to` is coordinates or an address, as Google Maps takes them. */
  | { do: "navigate"; to: string; by: "car" | "foot" | "bike" }
  | { do: "call"; number: string }
  | { do: "text"; number: string; name: string; text: string }
  /** Opens their chat with the text written in. Only the owner can press send there. */
  | { do: "whatsapp"; number: string; name: string; text: string }
  /** Answers a message through its notification; `key` is Android's for that. */
  | { do: "reply"; key: string; name: string; text: string }
  /** `days` are for one that repeats, with 0 for Sunday. */
  | { do: "alarm"; hour: number; minute: number; days?: number[]; label?: string }
  | { do: "timer"; seconds: number; label?: string }
  /** Opens the clock on what's set. */
  | { do: "clock"; show: "alarms" | "timers" }
  | { do: "play"; what: string }
  | { do: "music"; control: "pause" | "resume" | "next" | "previous" }
  | { do: "open"; app: string }
  /** `to` is a percentage, or "up" or "down". */
  | { do: "volume"; to: number | "up" | "down" }
  | { do: "flashlight"; isOn: boolean }
  | { do: "disturb"; isOn: boolean };

/** A notification that's on the phone now, which the app sends along with what was said. */
export const phoneNotificationSchema = z.object({
  key: z.string().max(500),
  /** Such as WhatsApp. */
  app: z.string().max(100),
  /** Who wrote it, for a message, or its title. In a group, "Sam in Family". */
  from: z.string().max(200),
  /** The group it's in, whose members would all read an answer. */
  group: z.string().max(200).optional(),
  /** What it says, the oldest first. */
  texts: z.array(z.string().max(1000)).max(10),
  isMessage: z.boolean(),
  canReply: z.boolean(),
});
export type PhoneNotification = z.infer<typeof phoneNotificationSchema>;

/** What was on the phone when Alfred was opened, sent along when what's said may be about it. */
export const phoneScreenSchema = z.object({
  /** A JPEG in base64. Missing where Android keeps it back, as banks have it do. */
  picture: z.string().max(3_000_000).optional(),
  /** The words on it, which are surer than what a model reads in the picture. */
  text: z.string().max(12_000).optional(),
  app: z.string().max(100).optional(),
  /** The page that's open, in a browser. */
  url: z.string().max(2000).optional(),
});
export type PhoneScreen = z.infer<typeof phoneScreenSchema>;

export type PhoneScreenResult = {
  app?: string;
  url?: string;
  /** What the picture shows, by the model. */
  seen?: string;
  text?: string;
  note?: string;
  error?: string;
};

export type PhoneNotificationsResult = {
  /** "Sam Carter on WhatsApp: The table is ready." */
  notifications?: string[];
  /** What they come down to, to be said as it is. */
  say?: string;
  note?: string;
  error?: string;
};

export type PhoneResult = {
  action?: PhoneAction;
  /** What the phone does, such as "Calling Sam Carter". */
  says?: string;
  note?: string;
  error?: string;
};
