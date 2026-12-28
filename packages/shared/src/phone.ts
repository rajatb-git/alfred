/** Something the phone does after Alfred has answered. */
export type PhoneAction = {
  do: "navigate";
  /** Coordinates or an address, as Google Maps takes them. */
  to: string;
  by: "car" | "foot" | "bike";
};

export type NavigateResult = {
  action?: PhoneAction;
  /** Where to, as Alfred should say it. */
  name?: string;
  note?: string;
  error?: string;
};
