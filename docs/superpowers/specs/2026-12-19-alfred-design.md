# Alfred: design

Date: 2026-12-19
Status: approved (owner said "build everything", 2026-12-19)

## Intent

Alfred is a private AI assistant that its owner hosts on their own Proxmox
server, in an LXC, and uses every day from a browser. It runs on local models
through Ollama, so conversations, files, mail and calendar data stay on their
hardware (except the calls Alfred makes to Google for their own mail and
calendar, and the web searches it runs).

To start, Alfred should:

- research the web: quick answers with sources, and deeper multi-step research
  that produces a cited report;
- work with Gmail and Google Calendar across **several** Google accounts:
  read, search, summarize, draft, send, reply, schedule, and reschedule;
- hold full conversations with any uploaded file, and understand images.

The chat app is built with assistant-ui and uses every assistant-ui feature
that fits a personal assistant and runs without a third-party cloud. The owner
wants it to feel exceptional: distinctive look, rich animation, careful UX.

## Goals

1. Streaming chat with local Ollama models, with a model picker that shows what
   each installed model can do (sees images, uses tools, reasons).
2. Web research: search, read pages, and a deep-research mode with live
   progress and a cited report.
3. Gmail and Calendar across several connected Google accounts. Reading and
   searching run freely; anything that sends or changes something asks first
   with an Approve/Reject card in the chat.
4. Upload any file. Images go to models that can see them. Documents (PDF,
   Word, spreadsheets, text, code, Markdown, and so on) are turned into text
   Alfred can read and quote.
5. Persistent chat history with titles, search, rename, archive, and delete,
   plus a long-term memory of facts about the owner that they can view and
   edit.
6. A single-owner login, so Alfred is never open on the network.
7. One-command install on a Debian or Ubuntu LXC as a systemd service, with an
   optional Docker Compose file.
8. Works well on a phone as well as a desktop (responsive, installable as a
   home-screen app).

## Non-goals

- Several users, or separate users in one household. Alfred has one owner, who
  can connect several Google accounts.
- Cloud model providers. All model access goes through one server module, so
  adding a provider later is a contained change, but none ships now.
- Assistant Cloud or any other hosted storage for chats.
- Real-time voice conversation (those integrations need cloud services).
  Dictation and read-aloud through the browser are in scope.
- Image generation, code execution, computer use, and coding-agent UI.

## Anti-goals (failure even if it works)

- Alfred sends an email, or creates, changes, or deletes an event, without the
  owner approving that exact action in the chat.
- Google tokens, mail, or files leave the box for anywhere but Google.
- Any part of Alfred is reachable on the network without logging in.
- A UI that looks like a stock template, animations that stutter or get in the
  way, or motion that ignores the system's reduced-motion setting.
- The server can be tricked into fetching addresses on the owner's own network
  (Alfred's page reader must refuse private and local addresses).

## Constraints

- pnpm workspace, Biome for lint and format, TypeScript throughout, React.
- Mastra 1.x for the agent, tools, memory and server; assistant-ui 0.15.x on
  the AI SDK v7 runtime (`@assistant-ui/react-ai-sdk`), talking to Mastra's
  `chatRoute` (`@mastra/ai-sdk`, `version: "v7"`).
- Runs in a Proxmox LXC on Node 22 LTS or newer. Ollama is reached at a
  configurable URL: the same LXC, another LXC with GPU passthrough, or another
  machine.
- Local models have smaller context windows and weaker tool use than cloud
  models. Tool lists, tool descriptions and injected document text are kept
  tight, and the owner can switch toolsets off per chat.
- Google will not redirect its sign-in to a bare LAN IP address. Connecting
  an account must work both through a real domain with HTTPS and, on a
  LAN-only setup, through `http://localhost` over an SSH tunnel.
- A Google Cloud app left in "Testing" status has refresh tokens that expire
  after 7 days. The setup guide tells the owner to set it to "In production";
  as a personal, unverified app it will show Google's "unverified app" warning
  once per connection, which is expected.

## Approaches

**A. Mastra server plus a Vite React app, shipped as one service (chosen).**
A pnpm workspace with a Mastra server (agent, tools, Google sign-in, uploads,
login, and in production the built web app) and a Vite + React web app. One
port, one systemd service. Keeps Mastra's server features: Studio for
inspecting the agent in development, memory-backed threads, auth middleware.
Costs: two parts to build, and a dev proxy between them.

**B. Next.js with Mastra in-process.** One project and assistant-ui's
best-documented path, but it gives up Mastra's server (Studio, built-in
threads, auth middleware), which would have to be rebuilt, and Next's builds
and server rendering are weight a private single-user app on a small LXC
doesn't need.

**C. Mastra's own client SDK with a custom assistant-ui runtime.** Rejected:
there is no first-party adapter, so approvals, attachments and streaming would
all be hand-built.

The owner chose A.

## Decided so far

From the owner:

- Local models through Ollama only.
- Gmail and Calendar: act with approval.
- Several Google accounts.
- Not yet sure whether Alfred will be LAN/Tailscale-only or on a domain with
  HTTPS, so both must work.
- Approach A; pnpm, Biome, React.
- After the first build: connect to their Home Assistant server (first through
  MCP, later replaced by its REST API at the owner's request),
  then have three AI testers use the app, report feedback, and keep building
  on it with full autonomy.

Calls I made, which the owner can overturn (marked **[call]** below too):

- Vite + React 19, Tailwind CSS v4, Motion for animation, assistant-ui
  components added through its registry and then customized.
- Web search goes through SearXNG by default; Brave Search or Tavily are used
  instead if their key is set.
- SQLite (LibSQL) for everything stored; uploads on disk.
- Install natively with systemd; Docker Compose is optional.

## How it works

### Repository layout

```
alfred/
  apps/server/      Mastra server: agent, tools, API routes, serves web build
  apps/web/         Vite + React + assistant-ui app
  packages/shared/  Types and zod schemas shared by both (tool inputs/outputs,
                    API payloads)
  deploy/           install.sh, systemd unit, env template, docker-compose.yml
                    (Alfred + optional SearXNG), Caddy example
  docs/             setup guide (Proxmox, Ollama, SearXNG, Google Cloud app)
```

### Server

- **Agent `alfred`.** One Mastra agent. Its model and tools are chosen per
  request: the model the owner picked in the UI, and only the toolsets turned
  on for that chat (Web, Gmail, Calendar) and only if an account is connected.
  The browser's time zone and the current date go into the request so
  "tomorrow at 3" means the owner's 3 o'clock. Persona **[call]**: polite,
  concise, quietly butler-like, never theatrical.
- **Memory [call].** Alfred keeps a list of facts about the owner (name,
  preferences, frequent contacts, which account is work and which is personal)
  in its own table. It adds and removes them with `remember` and `forget`
  tools, the facts go into its instructions, and Settings shows them as chips
  the owner can edit or delete.
- **Chat endpoint.** A route of Alfred's own (`POST /api/chat`) that calls
  `handleChatStream` from `@mastra/ai-sdk` (`version: "v7"`) for the `alfred`
  agent. The request carries the conversation, the chosen model, the toolsets
  that are on, the Think setting and the browser's time zone. The server is
  stateless per request: the browser sends the conversation, and the
  Approve/Reject flow uses the AI SDK's native approval parts, which
  `@mastra/ai-sdk` resumes from Mastra's stored run snapshots. The stop
  button, or a dropped connection, ends the answer, and what was written so
  far is kept.
- **Thread API.** Alfred's own `threads` and `messages` tables, behind
  assistant-ui's `RemoteThreadListAdapter` (list, create, rename, archive,
  unarchive, delete, title) and `ThreadHistoryAdapter` (load and append
  messages with their parent IDs). The browser decides what is saved, so
  editing, regenerating and switching branches all work. Mastra's message
  memory is not used for this, because it keeps one straight line of history
  and cannot hold branches. Titles are generated by the chosen model after
  the first exchange.
- **Models API.** Reads installed models from Ollama (`/api/tags`, `/api/show`)
  and reports each one's capabilities (vision, tools, thinking) and context
  length. The default is the owner's saved choice, otherwise the first
  installed model that can both see and use tools.
- **Uploads API.** Stores files under the data folder. Images are resized to a
  sensible maximum before reaching the model. Documents are turned into text
  (PDF, Word, spreadsheets and CSV, plain text, code, Markdown, HTML). A short
  document is placed in the conversation whole; a long one is placed as an
  outline plus its opening, and Alfred reads the rest with a
  `read_attachment` tool by page or range, so small context windows aren't
  overrun. If the chosen model can't see and an image is attached, the UI
  warns before sending and suggests a model that can.
- **Login.** One owner password, set during install (or on a first-run setup
  screen). An httpOnly session cookie (Secure over HTTPS), login rate
  limiting, and middleware that guards every route, including Mastra's own
  built-in routes, except login, the Google sign-in callback, and static
  files. Mastra Studio runs only in development.
- **Data folder** (default `/var/lib/alfred`): the database, uploads, and the
  encryption key for stored Google tokens.

### Web research

- `web_search`: SearXNG's JSON API (or Brave or Tavily if configured); returns
  titles, links, snippets.
- `read_page`: fetches a page, extracts the readable article as Markdown,
  trims it to fit, and refuses private, loopback and link-local addresses
  (including after redirects).
- `deep_research`: plans several searches, reads the best sources, and writes
  a report with numbered citations. It streams its progress (queries, sources
  found, pages read) into the chat as it goes.
- Answers that use the web show their sources as cards and inline citations.

### Google accounts

- Standard OAuth web flow; the redirect address is
  `${PUBLIC_URL}/auth/google/callback`. Each connected account is stored with
  its email address, granted scopes, and its refresh token encrypted at rest.
  Settings shows each account's status, lets the owner pick a default and a
  label ("Work", "Personal"), reconnect, and disconnect.
- When Alfred is opened at a bare LAN address, the Connect button explains the
  SSH-tunnel route and shows the one command to run.
- Every Gmail and Calendar tool takes an optional account. Searches without
  one run across all accounts and say which account each result came from.
  Writes without one use the account the conversation implies, otherwise the
  default.
- Gmail tools: search (Gmail search syntax), read a thread, read or bring an
  email attachment into the chat, create a draft, send, reply, and change
  messages (archive, label, mark read or unread, move to trash). Outgoing mail
  can attach files uploaded to Alfred **[call]**.
- Calendar tools: list calendars, list or search events, find free time across
  accounts, create, update, delete, and respond to invitations.
- **Approval rule [call]:** saving a draft needs no approval. Everything else
  that sends mail or changes the mailbox or calendar shows an Approve/Reject
  card first; rejecting can include a reason that goes back to Alfred. Google
  scopes are the least that cover these tools.

### Home Assistant

- Settings, Connections has a Home Assistant section. The owner enters its
  address and a long-lived access token (an administrator's, so Alfred can see
  areas and automations). Alfred talks to Home Assistant's REST API directly.
- **Full control.** Alfred can read every entity's state, call any service,
  read history and the logbook, read, save and delete automations made in the
  UI, take a camera snapshot (and look at it with a vision model), and send
  notifications to a phone or to Home Assistant itself. "Home" is a toolset
  with a toggle in the composer like Web, Gmail and Calendar.
- **Approval rule [call].** Nothing asks first, except service calls that
  touch a lock, the alarm or a garage door, and saving an automation whose
  actions touch one of them.
- The token is encrypted at rest like Google tokens, and connection status
  (connected, failing, number of entities) shows in Settings. A Home Assistant
  saved earlier as an MCP server moves over on upgrade.

### Other MCP servers

- Settings, Connections also adds MCP servers (streamable HTTP or SSE, with an
  optional bearer token). Their tools become a toolset with a toggle in the
  composer. Mastra's MCP client (`@mastra/mcp`) connects to them.
- **Approval rule for MCP [call].** Tools that only read run freely. Tools
  that act ask first, unless the owner marks that server or that tool "run
  without asking".
- A server's own instructions, which it sends when Alfred connects, go into
  Alfred's prompt beside its tools (up to 2,000 characters). MCP has no other
  way to say how its tools should be used.
- **Portfolio Dashboard** (the owner's own app) is used through its MCP server
  this way; docs/setup.md says how to connect it.
- **Signing in (OAuth).** A server with no token that turns Alfred away offers
  "Sign in". Alfred registers itself with the server (dynamic client
  registration), sends the browser to the server's sign-in page with PKCE, and
  takes the code back at `/auth/mcp/callback`, behind the session guard. The
  registration and tokens are sealed on the server's row, renewed in the
  background, never sent to the browser, and forgotten if the address changes.
  When the browser has Alfred open at localhost, the sign-in comes back there,
  whatever PUBLIC_URL is: Robinhood only sends one back to the apps it knows
  and to localhost.
- **Robinhood** (agentic trading, `https://agent.robinhood.com/mcp/trading`)
  connects this way. The owner chose to let it trade without asking: its
  approval is set to never ask. Robinhood keeps the agent's account apart, so
  the amount the owner funds it with is the limit.

### After the first build

Once everything above works, three AI testers use the running app as the
owner would: daily planning, research, and mail and calendar chores. They
report what is broken, slow, confusing or missing. Their findings are fixed,
and the features that would most improve Alfred are built, in rounds.

### The app (what the owner sees)

**Layout.** A sidebar on the left: new chat, search across chats, threads
grouped by day, rename, archive and delete. The chat fills the middle. A side
panel opens on the right for long outputs such as a research report or an
email draft. On a phone, the sidebar becomes a slide-over sheet and the
composer adapts for touch. A command palette (⌘K or Ctrl+K) jumps to any
chat, starts one, switches model, toggles toolsets, and opens settings.
Keyboard shortcuts for the common actions.

**Welcome screen.** An animated orb that reacts to Alfred's state (idle,
thinking, answering), a time-of-day greeting, and suggestion cards drawn from
what's connected ("What's on my calendar today?", "Anything urgent in my
inbox?", "Research...").

**Composer.**

- Attach by button, drag-and-drop anywhere on the window, or paste. Each
  attachment shows a preview and upload progress.
- Model picker with capability badges, and a "Think" toggle for models that
  can reason.
- Toolset toggles for Web, Gmail, and Calendar.
- Slash commands: `/research`, `/inbox`, `/schedule`, `/summarize`.
- `@` mentions to point at a Google account or an uploaded file.
- Dictation through the browser. In Chrome this sends the audio to Google's
  speech service; the settings page says so.
- Up-arrow recalls earlier messages, unsent drafts survive a reload, messages
  can be queued while Alfred is answering, and a stop button ends an answer.

**Messages.**

- Text streams as Markdown with syntax-highlighted code, math, and Mermaid
  diagrams.
- Reasoning shows as a collapsible "thinking" block with a timer.
- Tool calls have their own cards: search results with site icons; page
  previews; email threads; email drafts and sends as approval cards showing
  To, Subject and body; events and free-time slots on a small timeline;
  deep-research progress and the finished report.
- Consecutive tool calls group into one collapsible row.
- Sources show as cards and inline citations.
- Message actions: copy, regenerate (optionally with another model), edit and
  resend your own message, switch between branches, read aloud, and thumbs
  up or down.
- Each answer shows its timing and tokens per second, and a context meter
  shows how full the model's context window is.
- Follow-up suggestions after an answer, a scroll-to-latest button, and clear
  error and stopped states with retry.

**Settings.** Google accounts; models (Ollama address with a connection test,
default model); search provider status; memory (see and edit what Alfred
remembers about you, as chips); appearance (light, dark or system, accent
colour, density, reduced motion); about.

**Visual direction.** Dark-first, with an equally polished light theme. A
deep ink background with a slow aurora glow, glass surfaces, a characterful
display font with a clean UI font, and spring-physics motion: messages ease
in, streaming text fades in, the thread list animates when reordered, and
panels and dialogs use shared-element transitions. Everything stays at 60 fps
and honours reduced motion. Long chats stay smooth (virtualized if needed).
The frontend-design skill drives the detailed visual choices.

**Excluded assistant-ui features, and why.** Assistant Cloud and the
cloud-voice integrations (OpenAI Realtime, Gemini Live, ElevenLabs, LiveKit)
need third-party services. Image generation, code runner, computer use,
terminal, file tree, and diff review don't fit what Alfred does yet.

### Install and run

- `deploy/install.sh` on a fresh Debian 12/13 or Ubuntu 24.04 LXC: checks
  for Node 22+, pnpm and curl and asks the owner to install any that are
  missing (it installs none itself), then creates an `alfred` system user and the data folder, builds
  the app, writes `/etc/alfred/alfred.env` from a template (Ollama URL, public
  URL, search provider, Google client ID and secret), asks for the owner
  password, and enables a systemd service.
- `deploy/docker-compose.yml`: Alfred plus an optional SearXNG preconfigured
  with JSON output, for owners who run Docker.
- `deploy/Caddyfile.example` for a domain with automatic HTTPS.
- The setup guide covers: the LXC settings, running Ollama (and which models
  can both see and use tools), SearXNG, creating the Google Cloud app (scopes,
  redirect addresses, "In production" status), and connecting over an SSH
  tunnel on a LAN-only setup.

### Testing

- Server: Vitest for tools (with Google APIs and fetch mocked), document
  extraction, the page reader's address checks, login, and token encryption.
- Web: Vitest and Testing Library for custom tool cards and adapters.
- End to end: Playwright against the real server with a scripted fake model,
  so the tests need neither Ollama nor Google: send a message, attach an
  image, approve and reject a send.
- Biome check and TypeScript typecheck pass across the workspace.

## Left to the builder

- Exact libraries for document extraction, page reading and image resizing.
- Upload size limits and the size cutoff between "whole document" and
  "outline plus reader".
- Exact Google scopes, provided they are the least that cover the tools above.
- Whether deep research is a Mastra workflow or a sub-agent, provided it
  streams progress.
- Palette, typefaces and motion details within the visual direction above.
- Build order. Suggested: foundation (workspace, server, chat, threads,
  login, app shell), then files and vision, web research, Google, the full
  UI feature set and polish, and install and docs. Each step works before
  the next begins.
