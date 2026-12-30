import { z } from "zod";

/** Toolsets the owner can switch on and off per chat. MCP servers add `mcp:<id>`. */
export const BUILTIN_TOOLSETS = [
  "web",
  "gmail",
  "calendar",
  "tasks",
  "drive",
  "home",
  "proxmox",
  "packages",
  "bills",
  "spending",
  "returns",
  "tax",
  "replies",
  "manuals",
  "reminders",
  "trips",
  "weather",
  "places",
  "contacts",
  "sums",
  "sports",
  "shows",
  "files",
  "memory",
] as const;
export type BuiltinToolsetId = (typeof BUILTIN_TOOLSETS)[number];
export type ToolsetId = BuiltinToolsetId | `mcp:${string}`;

export const isToolsetId = (value: string): value is ToolsetId =>
  (BUILTIN_TOOLSETS as readonly string[]).includes(value) || /^mcp:[\w-]+$/.test(value);

export const modelCapabilitiesSchema = z.object({
  vision: z.boolean(),
  tools: z.boolean(),
  thinking: z.boolean(),
});

export const modelInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  family: z.string().optional(),
  parameterSize: z.string().optional(),
  quantization: z.string().optional(),
  sizeBytes: z.number().optional(),
  contextLength: z.number().optional(),
  capabilities: modelCapabilitiesSchema,
});
export type ModelInfo = z.infer<typeof modelInfoSchema>;

export type ModelsResponse = {
  reachable: boolean;
  error?: string;
  ollamaUrl: string;
  /** Tokens Ollama holds for a chat: instructions, tools and the conversation. */
  numCtx: number;
  models: ModelInfo[];
  defaultModelId: string | null;
  /** How quick each model has been in recent replies, by model id; missing until it has replied. */
  speeds: Record<string, ModelSpeed>;
};

/** Typical figures from a model's recent replies. */
export type ModelSpeed = { tokensPerSecond: number; firstWordMs: number; replies: number };

export const chatRequestBodySchema = z.object({
  id: z.string().min(1),
  messages: z.array(z.any()),
  trigger: z.enum(["submit-message", "regenerate-message"]).optional(),
  messageId: z.string().optional(),
  modelId: z.string().optional(),
  toolsets: z
    .array(z.string())
    .default([...BUILTIN_TOOLSETS])
    .transform((list) => list.filter(isToolsetId)),
  think: z.boolean().optional(),
  /** The owner is talking hands-free, so the reply is read aloud. */
  voice: z.boolean().optional(),
  timezone: z.string().default("UTC"),
});
export type ParsedChatRequest = z.output<typeof chatRequestBodySchema>;

/** Metadata the server attaches to each assistant message. */
/** Said when a yes or no comes in that another device has given already. */
export const ANSWERED_ALREADY =
  "You've answered this already, on another device. This is what came of it.";

export type AlfredMessageMetadata = {
  modelId?: string;
  createdAt?: number;
  durationMs?: number;
  firstTokenMs?: number;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
  };
  contextLength?: number;
  /** Tokens the conversation fills after this reply: the last step's prompt and answer. */
  contextTokens?: number;
  /** The reply was stopped before it finished. */
  stopped?: boolean;
  /** Whether the Think switch was on when the reply was asked for. */
  think?: boolean;
  /** The tools that were switched on. */
  toolsets?: string[];
  /** Why the model stopped, such as "stop", or "length" when it ran out of room. */
  finishReason?: string;
};

export type ThreadStatus = "regular" | "archived";

export type ThreadRecord = {
  id: string;
  title: string | null;
  status: ThreadStatus;
  createdAt: string;
  updatedAt: string;
};

export type MessageRecord = {
  id: string;
  parent_id: string | null;
  format: string;
  content: unknown;
};

export type ThreadSearchHit = {
  threadId: string;
  title: string | null;
  snippet: string;
  updatedAt: string;
};

export type UploadKind = "image" | "document" | "other";

export type UploadRecord = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: UploadKind;
  pages?: number;
  chars?: number;
  extractError?: string;
  createdAt: string;
};

export type GoogleAccountStatus = "ok" | "needs_reconnect";

export type GoogleAccountRecord = {
  id: string;
  email: string;
  name?: string;
  picture?: string;
  label?: string;
  isDefault: boolean;
  status: GoogleAccountStatus;
  scopes: string[];
  createdAt: string;
};

/** The owner's iCloud Mail, which Alfred can only read. */
export type ICloudState = { email: string | null; needsSignIn: boolean };

export type GoogleStatus = {
  configured: boolean;
  /** Where Google sends this browser back to: PUBLIC_URL's callback, or localhost's through a tunnel. */
  redirectUri: string;
  /** The localhost callback to register in Google Cloud for connecting over an SSH tunnel. */
  tunnelRedirectUri: string;
  /** True when this browser reached Alfred at localhost, as through an SSH tunnel. */
  viaTunnel: boolean;
  /** True when Google won't redirect to PUBLIC_URL, so connecting needs an SSH tunnel to localhost. */
  lanWarning: boolean;
  /** Why: a bare IP address, plain HTTP on a domain, or a name only the LAN knows. */
  redirectProblem: "ip" | "http" | "private-name" | null;
  publicUrl: string;
  /** The port Alfred listens on, for the tunnel command. */
  port: number;
};

export type McpApprovalMode = "ask-actions" | "never" | "always";

export type McpServerRecord = {
  id: string;
  name: string;
  url: string;
  transport: "http" | "sse";
  hasToken: boolean;
  enabled: boolean;
  approval: McpApprovalMode;
  toolOverrides: Record<string, "ask" | "auto">;
  createdAt: string;
};

/** Whether a tool runs straight away or asks first. */
export type McpToolRule = "auto" | "ask";

export type McpToolInfo = {
  name: string;
  title?: string;
  description?: string;
  /** What happens with no per-tool choice. */
  rule: McpToolRule;
};

/** What importing a brokerage's file into Portfolio Dashboard would do, for the owner to approve. */
export type HistoryImport = {
  file: string;
  account: string;
  /** Works out the positions from the trades, rather than adding only the history. */
  builds: boolean;
  positionsBefore: number;
  realizedGain: number;
  dividendIncome: number;
  rows: {
    /** Goes in, is there already, is left out as it's no trade, or can't be read. */
    status: "in" | "there" | "out" | "problem";
    date: string;
    action: string;
    symbol: string;
    qty?: number;
    price?: number;
    note: string;
  }[];
};

/** How far a list of calls with one approval got. */
export type McpRunManyResult = { ran: number; of: number; error?: string };

export type McpServerStatus = {
  id: string;
  ok: boolean;
  tools: McpToolInfo[];
  error?: string;
  /** The server wants the owner to sign in (OAuth) before Alfred can use it. */
  needsSignIn?: boolean;
  checkedAt: string;
};

export type NewMcpServer = { name: string; url: string; token?: string };

export type McpServerPatch = {
  name?: string;
  url?: string;
  /** A new token; null removes it. */
  token?: string | null;
  enabled?: boolean;
  approval?: McpApprovalMode;
  toolOverrides?: Record<string, "ask" | "auto">;
};

export type MemoryFact = {
  id: string;
  fact: string;
  category?: string;
  createdAt: string;
};

export type AuthStatus = {
  authenticated: boolean;
  passwordSet: boolean;
  /** Before first-time setup: where the setup code is kept, to say where to find it. */
  setupCodeFile?: string;
};

/** A browser that is signed in to Alfred. */
export type SignedInDevice = {
  /** A short id for signing this browser out; not the session token. */
  id: string;
  /** Such as "Firefox on Mac". */
  device: string;
  signedInAt: string;
  lastSeenAt: string;
  /** The browser asking. */
  current: boolean;
};

/** What the About page shows. */
export type AboutInfo = {
  /** The last pull request merged, then the commits after it: 0.12.1 is #12 and one more. */
  version: string;
  /** What this version and the ones before it changed, the newest first. */
  changes: { version: string; date: string; title: string }[];
  node: string;
  /** When this version was built. Missing when Alfred runs from its source. */
  deployedAt?: string;
  startedAt: string;
  /** Where Alfred keeps its database, uploads and keys. */
  dataDir: string;
  publicUrl: string;
  ollamaUrl: string;
  search: SearchProviderStatus;
  /** The password comes from ALFRED_PASSWORD_HASH, so it can't be changed from the app. */
  passwordInSettingsFile: boolean;
};

export type SearchProviderStatus = {
  provider: "searxng" | "brave" | "tavily" | "wikipedia";
  configured: boolean;
  url?: string;
};
