# Development plan

Where Alfred stands, what's left, and what to build next. Keep this file current: when
you finish something, move it to "Built"; when the owner decides something, write it
down here. The coding rules are in `CLAUDE.md` at the root, simple code first.

## Built

Each line is working, tested, and described for the owner in `docs/status-report.md`.

- **Chat app.** assistant-ui with every feature it offers: branches, editing, reload,
  copy, read aloud, dictation, feedback, attachments, thread list with search, archive
  and undo-delete, command palette, keyboard shortcuts, slash commands, mentions,
  model picker, Think switch, context meter, timing and tokens per second, queued
  messages, drafts per chat, code highlighting, maths, PWA install.
- **Models.** Ollama, address and context size set in the app, speed notes per model,
  waits that say why, stuck-reply note with Stop after 90 seconds.
- **Sign-in.** One owner password, sessions, rate limit, setup code on first run.
- **Uploads and vision.** Images, PDF, Office files, text; extraction and image prep.
- **Web research.** SearXNG, Brave or Tavily, page reading with SSRF guard, deep research
  with sources.
- **Weather.** Where the owner is (from Home Assistant), or any town or airport: now, by the hour,
  10 days, US alerts, and what an airport's own forecast warns of (`weather/`). Also shown for both
  airports on a trip's day.
- **Google.** Several accounts: Gmail, Calendar, Tasks, Drive (search and read only). Actions ask first. Keep was
  dropped.
- **Home Assistant.** Direct REST tools: devices, history, automations, cameras.
- **Proxmox.** Status, storage and backups; starting and backing up run, shutting down,
  stopping and rebooting ask, with a warning for the container Alfred runs in. It trusts
  only the certificate it saw when connecting (`proxmox/connection.ts`). Creating, deleting,
  moving, snapshots and the console were left out on purpose.
- **Packages.** The default model reads shipping emails every half hour (`packages/check.ts`);
  "What's arriving today?" is answered from the list, and a push goes out on delivery. Off
  until switched on in Settings, Packages.
- **Manuals and upkeep.** Alfred keeps the things the owner has, with their manuals (found online
  by exact model), purchase and warranty dates, and upkeep that comes round. It answers from the
  matching pages and suggests upkeep the manual states (`manuals/`).
- **Reminders.** Set in chat, by voice or in Settings; sent with no model involved
  (`reminders/run.ts`). Chat can make scheduled prompts too.
- **Trips.** Bookings from email, the calendar, chat or by hand. Mail and calendar are compared,
  and what's in doubt is asked, never guessed (`trips/questions.ts`). Alfred builds a
  page for each trip a section at a time (`trips/build.ts`); chat can add or change any section.
- **The day of a trip.** `/trips/<id>/today`: when to leave, from the owner's place in
  Home Assistant with Google's traffic (`trips/traffic.ts`), flight status and gate (FlightAware, the owner's key), the plane's position, airport
  delays and security lines, and boarding passes and receipts (`trips/today.ts`, `flights.ts`,
  `documents.ts`). A new time or gate is notified
  (`trips/flight-alerts.ts`). The service worker keeps the page for when there's no signal. Airlines offer
  passengers no open interface for check-in, bags or passes, so those are links.
- **MCP.** Any MCP server over HTTP, with OAuth sign-in. Portfolio Dashboard preset.
  Robinhood sign-in is built but on hold (see below).
- **Tools on demand.** Web, memory, attachments and skills are always offered. Mail,
  calendar, to-dos, home and every other service load with `use_tools` in the chats that need
  them, and stay for that chat (`agent/toolsets.ts`; voice chats start with the home).
- **Memory.** Alfred remembers facts the owner tells it; Settings, Memory edits them.
- **Skills.** Three markdown-only trading skills in `apps/server/skills/`.
- **Notifications.** MQTT from Frigate, the Portfolio Dashboard or any topic; Alfred
  judges each by plain-word rules plus its own judgement, rewrites it and sends it by
  Web Push to the phone (Home Assistant delivery optional), with Frigate snapshots.
- **Scheduled prompts.** Daily, weekdays, weekly or hourly; Run now; quiet mode that
  notifies only when something needs the owner.
- **Infrastructure page and debug panel.** CPU, memory, Alfred's own use, Ollama models.
- **Phone.** Home-screen shortcuts (Talk to Alfred, New chat), Android share target,
  keyboard-safe layout.
- **Voice.** Alfred as Home Assistant's conversation agent, replacing Google Home:
  `home-assistant/custom_components/alfred`, a voice key in Settings, Connections,
  short spoken replies, and spoken yes or no for approvals. Server route is
  `apps/server/src/voice/routes.ts`; setup is in `docs/setup.md`.
- **Deploy.** Install script, systemd unit, Docker Compose, Caddy example.
- **Tests.** Server and web unit tests, Playwright browser tests on a fake model, and
  three rounds of tester agents with their findings fixed.

## Remaining

Waiting on the owner, or needs their devices:

1. **"Get holdings didn't work"** on the Portfolio Dashboard. Cause unknown; needs the
   expanded error text from the tool row.
2. **Robinhood is on hold.** Robinhood's shared sign-in client rejects Alfred's redirect
   address, and only Robinhood can allow it. Don't work on it unless the owner raises it.
3. **Phone check.** Shortcuts and sharing are untested on a real Android phone; whether
   Talk to Alfred starts listening by itself is unknown.
4. **Voice check.** The integration is untested on a real Home Assistant Voice device:
   speech length, the yes-or-no turn, and how long a slow model can take before HA gives
   up (the integration waits 180 seconds).
5. **Proxmox check.** Built against Proxmox's published API and a pretend server; not yet
   tried on the owner's real one.
6. **Day-of-travel check.** FlightAware and Google's Routes API were built against their published
   interfaces, and not yet tried with a real key or a real Home Assistant.
7. **Drive, packages and trips check.** All were built against published APIs and pretend data;
   not yet tried on the owner's Drive or mail. Each account needs reconnecting once for Drive.

Known gaps in the code:

- The browser test "a deleted chat can be brought back with Undo, until the page is left"
  (`apps/web/e2e/chats.spec.ts`) failed once in a full run on December 21: the chat wasn't
  gone from the server within 3 seconds of the reload. It hasn't failed since.
- Scans with no text layer can't be read, whether a manual or a file in Drive.
- Push notifications need HTTPS, so they don't work at a plain `http://` LAN address.
- Very small models (under about 2B) often skip tools, make up links, and don't load tool
  groups. A small Gemma 4 (`gemma4:e2b`) does all of it well, and is a good real-model check.

## What to build next

New services to connect, in order of value to the owner. None is started; ask the owner
before starting one.

Music was dropped by the owner on December 22: they use YouTube Music, which doesn't work well
through Home Assistant. Paperless was built, then taken out the same day, as they don't use it;
Google Drive took its place. Don't suggest either again.

**Tools Alfred is missing**, found on December 23 by asking a small model everyday questions with
every tool on. In order of value:

- **Places and drive times.** "How long to drive to work?" and "a Thai restaurant near me" got
  "where are you?". The place comes from `home/owner.ts` and drive times from the owner's Google
  Maps key (`trips/traffic.ts`), both there already; finding places needs Google's Places API.
- **Contacts**, read only, from Google: "What's Priya's number?", and mail by name rather than address.
- **Sums and conversions**, worked out in code: tips, units, currencies and the time elsewhere. It
  wouldn't split a tip, convert euros or say the time in Tokyo.
- **Lists.** "Add eggs to the shopping list" became a reminder at midnight. Google Tasks can hold
  lists already, so this is mostly telling the model where they go.
- **YouTube:** what a video says, from its captions.
- **Sports scores and schedules.**
- **Cabs** (the owner asked on December 23): Uber gives access to book rides only on approval, and no
  open way was found for Lyft. Buttons that open either app with the trip filled in need no access.

**Services to connect:**

1. **Reading scans and photos**: bills and manuals with no text, read by the vision model. The
   owner said "not now" on December 22.
2. **Ask the cameras:** look back through Frigate's events, with pictures.
3. **Bills and subscriptions** from email, read like packages: what's due, and price rises.
4. **Budget app** (Actual Budget or Firefly III): "What did we spend on dining this
   month?", next to the portfolio.
5. **Smaller wins:** Immich (find photos by person, place or thing), Jellyfin or Plex (shows and films).

Other work:

6. **A small Android app** so Alfred can be the phone's default assistant (Android only
   allows native apps there). Large; only if the shortcuts aren't enough.
7. **Another tester round** after any of the above, with the owner's real model.

## How to pick this up

1. Read `CLAUDE.md`, then this file, then the top of `docs/status-report.md`.
2. Run the checks in `CLAUDE.md` to see a clean start.
3. For a new feature, follow the pattern of the closest existing one (a folder in
   `apps/server/src/`, a Settings section in `apps/web/src/features/settings/`, a fake in
   `apps/server/src/testing/`, an e2e spec), and keep it as simple as the rest.
4. When done: update `docs/status-report.md` for the owner and this file.
