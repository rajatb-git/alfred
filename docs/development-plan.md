# Development plan

Where Alfred stands, what's left, and what to build next. Keep this file current: when
you finish something, move it to "Built"; when the owner decides something, write it
down here. The coding rules are in `CLAUDE.md` at the root, simple code first.

## Built

Each line is working, tested, and described for the owner in `docs/status-report.md`.

- **Chat app.** assistant-ui with every feature it offers: branches, editing, reload,
  copy, read aloud, dictation, feedback, attachments, thread list with search, export for debugging
  (`threads/export.ts`), archive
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
- **Everyday questions.** Places nearby and drive times (`places/`, the owner's Google key), sums,
  units, currencies and the time elsewhere (`sums/`), and sports scores (`sports/`, from ESPN's
  undocumented addresses, so they could change). A YouTube link gives its title and description
  only (`web/youtube.ts`): YouTube gives captions to a video's owner alone, and turns away programs
  that read its pages. Uber and Lyft have no open way to book, so those are buttons that open
  their apps.
- **Google.** Several accounts: Gmail, Calendar, Tasks, contacts and Drive (both read only). Actions ask first. Keep was
  dropped.
- **Home Assistant.** Direct REST tools: devices, history, automations, cameras.
- **Proxmox.** Status, storage and backups; starting and backing up run, shutting down,
  stopping and rebooting ask, with a warning for the container Alfred runs in. It trusts
  only the certificate it saw when connecting (`proxmox/connection.ts`). Creating, deleting,
  moving, snapshots and the console were left out on purpose.
- **Packages.** The default model reads shipping emails every half hour (`packages/check.ts`);
  "What's arriving today?" is answered from the list, and a push goes out on delivery. Off
  until switched on in Settings, Packages.
- **Bills and subscriptions.** Read from billing emails like packages (`bills/check.ts`), off until
  switched on in Settings, Bills. The model reads; code checks each amount and day against the
  email, matches emails to a bill, spots price rises and adds up a month (`bills/store.ts`). A
  "payment failed" from an unknown address is ignored, as that's what scams write.
- **iCloud Mail**, read over IMAP with an app-specific password (`icloud/imap.ts`).
  `icloud/client.ts` answers the few Gmail addresses that read mail, so everything that reads
  email takes both through `allMailClients`. It can't write; `getGoogleClient` refuses the account.
- **Returns, tax forms and unanswered email** (`returns/`, `tax/`, `replies/`), each read by the
  model and checked in code. They share `google/gmail/watch.ts` for the switch, the half-hourly
  look and its errors.
- **When a reply doesn't end well** (`chat/route.ts`): `isFinished` tells a whole answer from one that was
  cut off, for the chat, voice and scheduled prompts. `catchUp` brings what a page sends up to date: messages
  that never got here are kept, and what another device answered stays answered (`isBehind`).
- **Today** (`brief/`): `collect.ts` gathers the day without the model, which only writes the
  opening line, kept if every name and number in it is real.
- **What matters today** (`brief/watch.ts`, `brief/flights.ts`, `features/brief/DayCard.tsx`): the card
  over a new chat. A flight in the next day, weather warnings and a chat that waits for a yes come first
  by rule. It's only calm about a flight when everything about it could be looked at. The model gives each
  of the other lines of `collect.ts` a mark from 0 to 3, in the background, and only a 2 or 3 is shown, so
  a quiet day leaves the card with nothing. (Asked to pick the best two, a small model filled it up.)
  Without a model it shows what's urgent or starts within the hour. What was due stays on the day for two
  days and then goes, as not everything that's done sends an email.
  The card, Today and the trip's page all read a flight through `flightNow` and `tripToday`, so they agree
  on its delay, its day and when to leave.
  `useFreshStart` opens a new chat after half an hour away.
- **Time to leave and birthdays** (`brief/leave.ts`, `brief/birthdays.ts`), switched on under
  Today. A location has to look like an address, as Google Maps finds something for any words.
- **Hands-free talking** (web `features/talk/`): the browser's own speech recognition and voices.
  `use-talk.ts` listens, sends to the open chat with `voice: true`, says each sentence once it's
  written, and listens again. Approvals share `saidYes` (shared `voice.ts`) and the spoken questions
  with the voice assistant (`/api/talk/question`).
- **The Android app** (`android/`, all four stages): Alfred as the phone's assistant, "Hey Alfred",
  directions, calls, texts, alarms, timers, music, opening apps, volume, flashlight, do not disturb, and
  telling what messages are about and answering them (the owner wants the gist, not the words: `phone/gist.ts`). `MessageService` sees the notifications; they go along with what's
  said, and only reach the model through `phone_notifications`. For a new one the phone asks `/api/voice/gist`.
  `Screen` holds what was showing when he was opened. It's sent only when `isAboutTheScreen`, its
  words go in instructions of their own for that one turn, and `phone_screen` looks at the picture.
  Pictures go to Ollama's provider as base64 text: a Buffer fails there.
  It targets Android 16 (SDK 36). At 37 it would need the local network permission to reach a server
  at home. On Android 17 an app that isn't on the screen is silent, so nothing makes a sound before
  `TalkActivity` shows.
  Plain Kotlin without AndroidX. `AssistantService` is what Android keeps running, and listens when
  `shouldListen` says so; `TalkActivity` is the conversation. Listening is the phone's own speech
  recognition. His voice is `Voice.kt`: Kyutai's Pocket TTS in sherpa-onnx, loaded while he's open, a
  piece of a sentence at a time. It speaks like `assets/voice.wav`, the voice the owner picked
  (Kokoro's George). That sample needs half a second of quiet at both ends, or he swallows first words.
  He takes little of its pace: from a sample a third faster he speaks 4% quicker, about 190 words a minute,
  but more clearly. Percentages with a decimal are spelled out for him, as "1.3%" came out as one percent.
  Kokoro itself was too slow and skipped names it didn't know, and Supertonic 2, ten times faster, has
  no British voice. The phone's own voice speaks if his can't be loaded, as in the tests.
  It talks to `/api/voice/turn` with the phone's own key, and only then does the server offer
  `phone/tools.ts`. Those only work out what's meant, and the phone does it after he has spoken
  (`PhoneActions.kt`). A new action goes in `PhoneAction` (shared), a tool and that file. Its `says` is
  the whole answer when the phone's tools did all they asked for, without the model being asked again:
  `phoneAnswer` in `chat/route.ts` checks that no word of the request is left over.
  A new WhatsApp message (`phone_text` with `via: "whatsapp"`) is only opened, through a wa.me link, so
  it needs no yes, and he says that they have to press send.
  Small models say "Calling Priya now" and call nobody: `claimsToAct` in `chat/route.ts` sends them
  back once, and the voice route owns up if that didn't help. "I've sent it" is checked against the
  last thing that was done in the chat. A yes and a no are settled in `voice/routes.ts` without the
  model: a yes has no words beyond a yes and what was asked (`shared/voice.ts`), counts only for what
  was read back (`voice/in-words.ts` for the calendar and mail), and never from a locked phone.
  Anything else is a new request, with the old one marked as not done. Every answer has an `answerId`;
  the phone sends back the last one it got and didn't drop (`lastAnswer`), so one that was lost or cut
  short is marked as not done too.
  What he looked up is told, not read out (`voice/out-loud.ts`, for the speaker at home too): of a report
  with many figures or words he says the sentences, rounded, and leaves out the rows of its tables and
  lists, unless one needs the owner, such as an overdue bill. Asking the model to put it in fewer words
  was tried and dropped: a small one mixed up the figures. Doses, recipes and codes stay whole. All of it
  stays in the chat, for "give me the details". "Hey Alfred" is
  sherpa-onnx's keyword model with no training; on synthetic voices it was heard 95% of the time in
  quiet, 76% with some noise and 30% with loud noise, with no false alarms in two hours of read
  speech. The phone's low-power listening chip is closed to apps like this one, so listening costs battery.
  The conversation is `talk.xml`: a card over a backdrop, with what they said above his answer, and
  `LightView`, which follows the voice. `Trouble.kt` keeps when he was called and when he ended and why, for
  "When he doesn't come up" in the app. On December 30 the owner's power button stopped waking him, and why
  isn't known yet. On an emulator the button went on working after an update and after single crashes. By
  Android's own code a session that fails to open stays stuck until a restart, so he then opens without one
  (`onShowSessionFailed`, Android 14 and later).
  Each request says which build of the app it's from (`X-App-Build`), kept with the phone's key.
  `phone/updates.ts` compares it with the newest release on GitHub and tells of each version once.
  1.17, the first one published, sends no build, so a phone that sends none counts as that.
- **Home habits** (`home/habits.ts`): found in code in two weeks of Home Assistant's logbook, less
  what automations and scripts did. Only things that are safe to do unasked are offered, so never
  opening or unlocking. The button is the owner's OK.
- **"That's wrong"** (`google/gmail/misread.ts`): the model is told of its mistakes with the next
  emails, by subject only, as small models copy days and amounts from an example. A correction stands
  before and after that sender's emails; said once, it wasn't followed. An email shaped like one that wasn't a bill or tax form isn't read at all; orders
  and conversations still are, as the next one can be about something else.
- **The week in money** (`money/`): the dashboard has no history for each account, so
  `account_worth` notes a day's worth for each. All in code, no model.
- **Card watch** (`spending/watch.ts`): double charges, subscriptions no bill email tells of, and
  refunds missing for what was sent back (`sentBackOn` in `returns/`). All in code, no model.
- **Check-up** (`checkup/`): `run.ts` is a process of its own with the pretend services and a
  temporary data folder; `cases.ts` has the requests and emails. Add a case when the owner's model
  gets something new wrong.
- **Spending.** Card purchases through Plaid's free Trial plan, with its hosted sign-in, so Plaid
  never has to reach the server (`spending/sync.ts`). Code leaves out card payments and transfers,
  sorts by Plaid's categories, adds up and compares (`spending/store.ts`). Monthly budgets, with
  one notification when a category goes over.
- **Manuals and upkeep.** Alfred keeps the things the owner has, with their manuals (found online
  by exact model), purchase and warranty dates, and upkeep that comes round. It answers from the
  matching pages and suggests upkeep the manual states (`manuals/`).
- **Reminders.** Set in chat, by voice or in Settings; sent with no model involved
  (`reminders/run.ts`). Chat can make scheduled prompts too. A reminder's day and time are doubted
  when they fit nothing the owner said (`lib/said-when.ts`), and never changed: a version that put
  them right made more of them wrong. Out loud, what's stored is told (`voice/in-words.ts`). "Remember that" is always kept, whether he calls the tool or not
  (`chat/route.ts`). `docs/feedback-log.md` has what testers found, and what became of it.
- **Trips.** Bookings from email, the calendar, chat or by hand. Mail and calendar are compared,
  and what's in doubt is asked, never guessed (`trips/questions.ts`). Alfred builds a
  page for each trip a section at a time (`trips/build.ts`); chat can add or change any section.
- **The day of a trip.** `/trips/<id>/today`: when to leave, from the owner's place in
  Home Assistant with Google's traffic (`trips/traffic.ts`), flight status and gate (FlightAware, the owner's key), the plane's position, airport
  delays and security lines, and boarding passes and receipts (`trips/today.ts`, `flights.ts`,
  `documents.ts`). A new time or gate is notified
  (`trips/flight-alerts.ts`), and a day before, that check-in is open (`tellOfTravel` in
  `trips/check.ts`). The service worker keeps the page for when there's no signal. Airlines offer
  passengers no open interface for check-in, bags or passes, so those are links.
- **Films and series** (`shows/`, the page at `/shows`): what the owner watches, where they are, what's
  next and what they may like. The facts come from TMDB with a key of the owner's own, where to watch from
  JustWatch through it. `store.ts` counts episodes and says where they are, in code, as small models count
  badly. `check.ts` looks once a day from 5 in the afternoon, and each piece of news has a name (`newsOf`)
  that's kept once told. Someone who's behind on a series isn't told of each new episode. `suggest.ts` goes by
  what others who like the same watch, weighed by what the owner loved: a model asked for this made up titles.
  When two have the same name he asks which. Posters go through Alfred, so TMDB doesn't see the browser.
- **MCP.** Any MCP server over HTTP, with OAuth sign-in. Portfolio Dashboard preset. A long list, such
  as a sheet of trades, is one card with one approval (`mcp/run-many.ts`). A brokerage's file goes to Portfolio Dashboard's
  own importer whole (`mcp/import-file.ts`).
  Robinhood sign-in is built but on hold (see below).
- **Tools on demand.** Web, memory, attachments and skills are always offered. Mail,
  calendar, to-dos, home and every other service load with `use_tools` in the chats that need
  them, and stay for that chat (`agent/toolsets.ts`; voice chats start with the home). A group with
  `words` is there from the start when a message has one of them, such as "server" for Proxmox.
- **A prompt that starts the same.** Ollama reads only what comes after the first difference from the
  prompt before it, and the tools come after the instructions. So what changes goes last: the time
  starts the owner's latest message (`timeNote`), and loaded tools follow the ones always there.
- **Memory.** Alfred remembers facts the owner tells it; Settings, Memory edits them.
- **Skills.** Three markdown-only trading skills in `apps/server/skills/`.
- **Notifications.** MQTT from Frigate, the Portfolio Dashboard or any topic; Alfred
  judges each by plain-word rules plus its own judgement, rewrites it and sends it by
  Web Push to the phone (Home Assistant delivery optional), with Frigate snapshots.
- **Scheduled prompts.** Daily, weekdays, weekly or hourly; Run now; quiet mode that
  notifies only when something needs the owner.
- **Infrastructure page and debug panel.** CPU, memory, Alfred's own use, Ollama models.
- **The phone's back button** closes what covers the page (`hooks/use-back-closes.ts`): the chat list,
  search, a research answer's sources and hands-free talking. Settings has steps of its own (`settings/route.ts`).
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
3. **The Android app** ran on an emulator with a stand-in for speech and Google Maps, never on a real
   phone: battery use, "Hey Alfred" with a real voice, the car, and the power button are unknown.
   **Phone check.** Shortcuts, sharing and hands-free talking are untested on a real Android phone:
   whether Talk to Alfred listens and speaks without a tap first, and how Chrome's recognition ends.
4. **Voice check.** The integration is untested on a real Home Assistant Voice device:
   speech length, the yes-or-no turn, and how long a slow model can take before HA gives
   up (the integration waits 180 seconds).
5. **Proxmox check.** Built against Proxmox's published API and a pretend server; not yet
   tried on the owner's real one.
6. **Google key and day-of-travel check.** FlightAware and Google's Routes, Places, People and YouTube
   APIs were built against their published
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

**Services to connect:**

1. **Reading scans and photos**: bills and manuals with no text, read by the vision model. The
   owner said "not now" on December 22.
2. **Ask the cameras:** look back through Frigate's events, with pictures. The owner saw little
   value in it on December 27.
3. **Smaller wins:** Immich (find photos by person, place or thing), Jellyfin or Plex (shows and films).

Other work:

4. **The Android app** after the owner has used it: what they and the tester rounds find. Ideas that
   came up: hearing "Hey Alfred" while he's speaking (to stop him by voice; needs a real phone to
   try), and Android's own low-power listening if Google opens it to other assistants. Controlling
   any app by reading and tapping the screen was left out on purpose.
5. **What the check-up finds** on the owner's own model, once they've run it.

## How to pick this up

1. Read `CLAUDE.md`, then this file, then the top of `docs/status-report.md`.
2. Run the checks in `CLAUDE.md` to see a clean start.
3. For a new feature, follow the pattern of the closest existing one (a folder in
   `apps/server/src/`, a Settings section in `apps/web/src/features/settings/`, a fake in
   `apps/server/src/testing/`, an e2e spec), and keep it as simple as the rest.
4. When done: update `docs/status-report.md` for the owner and this file.
