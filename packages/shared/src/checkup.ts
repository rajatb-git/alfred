/** One everyday request, or a sample email, that the owner's model was tried on. */
export type CheckupResult = {
  /** What was asked, or which email was read. */
  ask: string;
  /** What a good answer does. */
  want: string;
  isOk: boolean;
  /** What the model did, for when it went wrong. */
  got: string;
  seconds: number;
};

export type CheckupReport = {
  modelId: string;
  startedAt: string;
  /** Missing while it runs. */
  finishedAt?: string;
  total: number;
  results: CheckupResult[];
  /** Why it stopped before the end. */
  error?: string;
};

export type CheckupState = {
  running: CheckupReport | null;
  /** The last one of each model. */
  reports: CheckupReport[];
};
