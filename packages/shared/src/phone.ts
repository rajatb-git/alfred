/** Something the phone does after Alfred has answered. The app does only what's listed here. */
export type PhoneAction =
  /** `to` is coordinates or an address, as Google Maps takes them. */
  | { do: "navigate"; to: string; by: "car" | "foot" | "bike" }
  | { do: "call"; number: string }
  | { do: "text"; number: string; name: string; text: string }
  /** `days` are for one that repeats, with 0 for Sunday. */
  | { do: "alarm"; hour: number; minute: number; days?: number[]; label?: string }
  | { do: "timer"; seconds: number; label?: string }
  | { do: "play"; what: string }
  | { do: "music"; control: "pause" | "resume" | "next" | "previous" }
  | { do: "open"; app: string }
  /** `to` is a percentage, or "up" or "down". */
  | { do: "volume"; to: number | "up" | "down" }
  | { do: "flashlight"; isOn: boolean }
  | { do: "disturb"; isOn: boolean };

export type PhoneResult = {
  action?: PhoneAction;
  /** What the phone does, such as "Calling Sam Carter". */
  says?: string;
  note?: string;
  error?: string;
};
