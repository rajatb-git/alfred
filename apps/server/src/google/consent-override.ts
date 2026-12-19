/** Where "Connect" sends the browser instead of Google's consent screen. Fake mode only. */
export type ConsentOverride = (args: {
  state: string;
  redirectUri: string;
  loginHint?: string;
  /** Keep was asked for as well. */
  keep?: boolean;
}) => string;

let override: ConsentOverride | null = null;

export function setConsentOverride(next: ConsentOverride | null): void {
  override = next;
}

export const consentOverride = (): ConsentOverride | null => override;
