/** Home Assistant as Settings shows it. Its token never leaves the server. */
export type HomeAssistantRecord = {
  name: string;
  /** The address Alfred calls, as http://homeassistant.local:8123. */
  url: string;
  connectedAt: string;
};

export type HomeAssistantStatus = {
  ok: boolean;
  error?: string;
  /** What Home Assistant calls the home. */
  locationName?: string;
  version?: string;
  entities?: number;
  checkedAt: string;
};

/** One entity, cut down to what a card or the model needs. */
export type HomeEntityView = {
  id: string;
  name: string;
  state: string;
  area?: string;
  unit?: string;
  /** A few attributes worth showing, or every attribute when one entity was asked for. */
  attributes?: Record<string, unknown>;
};

export type HomeStatesResult = {
  entities: HomeEntityView[];
  /** How many matched, which can be more than were sent. */
  total: number;
  error?: string;
};

export type HomeServiceResult = {
  /** The named entities after the call, or what Home Assistant said changed. */
  states: HomeEntityView[];
  /** What the service sent back, when asked for. */
  response?: unknown;
  error?: string;
};

export type HomeServicesResult = {
  domains: {
    domain: string;
    services: { name: string; description?: string; fields?: Record<string, string> }[];
  }[];
  error?: string;
};

export type HomeHistoryResult = {
  series: {
    id: string;
    name: string;
    unit?: string;
    points: { at: string; state: string }[];
  }[];
  error?: string;
};

export type HomeLogbookResult = {
  entries: { at: string; name: string; message: string; id?: string }[];
  error?: string;
};

export type HomeAutomationResult = {
  /** Home Assistant's id for the automation's configuration. */
  id?: string;
  alias?: string;
  config?: Record<string, unknown>;
  saved?: boolean;
  deleted?: boolean;
  error?: string;
};

export type HomeSnapshotResult = {
  entityId: string;
  name: string;
  /** The snapshot, saved like an uploaded picture. */
  uploadId?: string;
  /** What a vision model saw in it. */
  seen?: string;
  error?: string;
};

export type HomeNotifyResult = {
  /** The notify service used, or home_assistant for Home Assistant's own notifications. */
  target?: string;
  error?: string;
};

/** Something the owner does at home at about the same time most days. */
export type HomeHabit = {
  id: string;
  /** "You turn off the Porch Light around 11:05 PM most nights, on 9 of the last 10 days." */
  says: string;
  /** What the automation would be called, such as "Turn off the Porch Light at 11:05 PM". */
  name: string;
  entities: string[];
  service: string;
  /** On the owner's clock, as 23:05. */
  time: string;
  onlyWeekdays: boolean;
};

export type HabitsState = {
  enabled: boolean;
  checkedAt: string | null;
  error: string | null;
  habits: HomeHabit[];
  /** The ones Alfred made an automation of. */
  automated: HomeHabit[];
};
export type HabitsResult = { habits?: HomeHabit[]; note?: string; error?: string };
