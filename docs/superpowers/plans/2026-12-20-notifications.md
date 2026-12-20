# Notifications through Alfred Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Alfred listens to the owner's MQTT broker, decides which Frigate and Portfolio Dashboard notifications matter from the owner's plain-word rules and its own judgement, and sends only those (as they are or rewritten) to the phone through Home Assistant.

**Architecture:** A `notifications` module in the server keeps one MQTT.js client, matches each message to a source by topic filter, turns it into a short note (Frigate reviews grouped by review id), asks the default model for a drop/send/rewrite decision, sends through Home Assistant's notify service and writes a log row. A Settings page edits the broker, sources and phone, sends a test notification and shows the log.

**Tech Stack:** Hono, libSQL, MQTT.js (`mqtt`), AI SDK `generateText`, React with TanStack Query, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-notifications-design.md`

## Global Constraints

- The main plan's constraints hold: Biome with zero errors, TypeScript strict, simple code (no new classes, few functions), plain sentence-case copy, no all-caps labels or middle-dot strings.
- The broker password is sealed with `seal()` and never sent to the browser (the record says `hasPassword`).
- When the model times out (60 s), can't be reached or answers with something unreadable, the notification is sent unchanged and the log says why.
- A Frigate review is notified at most twice: on `new`, and once more on an `update` that adds an object type not seen before. `end` is ignored.
- The log keeps the newest 500 rows.
- Every route is behind the session cookie (register with `ProtectedRoutes` in `apps/server/src/routes.ts`).

## Review Focus

1. A model answer that isn't JSON, or JSON with an unknown action: the notification goes out unchanged, reason "Alfred couldn't read its decision, so it sent this as it came." (Task 3 test)
2. The broker refuses the password or can't be reached: the page's status line gives the reason, saving still works, and the client keeps retrying. (Task 5 test)
3. A message that matches two sources' filters: the first source in the list handles it, once. (Task 4 test)
4. A payload that isn't JSON, or is very long: read as text and cut to 2000 characters before the model sees it. (Task 2 test)
5. Home Assistant not connected, or no phone to send to: the log row says "Not sent:" and the reason, and nothing throws. (Task 4 test)

---

### Task 1: Settings, log table and shared types

**Files:**

- Modify: `packages/shared/src/api.ts`, `apps/server/src/settings/store.ts` (`SETTING.notifications: "notifications"`), `apps/server/src/db/migrations.ts`
- Create: `apps/server/src/notifications/store.ts`
- Test: `apps/server/src/notifications/notifications.test.ts`

**Interfaces:**

- Produces (shared):
  - `NotificationSource = { id: string; name: string; topic: string; kind: "frigate" | "plain"; rules: string }`
  - `NotificationSettingsRecord = { brokerUrl: string; username: string; hasPassword: boolean; sources: NotificationSource[]; phone: string; timezone: string }` (`phone` empty means the only phone)
  - `NotificationStatus = { connected: boolean; error?: string }`
  - `NotificationLogEntry = { id: string; sourceName: string; topic: string; receivedAt: string; title: string; message: string; action: "dropped" | "sent" | "rewritten" | "not-sent"; sentTitle?: string; sentMessage?: string; reason: string }`
- Produces (server, `notifications/store.ts`):
  - `type SavedNotifications = Omit<NotificationSettingsRecord, "hasPassword"> & { password?: string }` (sealed)
  - `getNotifications(db): Promise<SavedNotifications | undefined>`
  - `saveNotifications(db, input: Partial<SavedNotifications> & { password?: string }): Promise<SavedNotifications>`: a blank password keeps the saved one; seals a new one; source ids made with `randomUUID()` when missing.
  - `notificationsRecord(saved): NotificationSettingsRecord`
  - `addLogEntry(db, entry: Omit<NotificationLogEntry, "id">): Promise<NotificationLogEntry>` (trims to 500)
  - `listLog(db, limit = 100): Promise<NotificationLogEntry[]>` newest first
- Migration: `CREATE TABLE notification_log (id TEXT PRIMARY KEY, source_name TEXT NOT NULL, topic TEXT NOT NULL, received_at TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL, action TEXT NOT NULL, sent_title TEXT, sent_message TEXT, reason TEXT NOT NULL)`, appended as a new step.

- [ ] **Step 1: Write the failing tests** in `notifications.test.ts` (use `createHarness` from `testing/harness` for a migrated db):
  - "keeps the password sealed and never in the record": save `{ brokerUrl: "mqtt://broker.local:1883", username: "alfred", password: "s3cret" }`; the stored setting's `password` is not `"s3cret"`; `notificationsRecord` has `hasPassword: true` and no `password` key; saving again with `password: ""` keeps `hasPassword: true`.
  - "keeps the newest 500 log rows": add 505 entries; `listLog(db, 1000)` has length 500 and its first `title` is the last one added.
- [ ] **Step 2:** Run `pnpm exec vitest run src/notifications` in `apps/server`; expect FAIL (module missing).
- [ ] **Step 3:** Implement the types, setting key, migration and `store.ts` with the signatures above.
- [ ] **Step 4:** Run the same command and `pnpm exec vitest run src/db`; expect PASS.
- [ ] **Step 5:** Commit: "Store notification settings and a log".

### Task 2: Reading a message

**Files:**

- Create: `apps/server/src/notifications/read.ts`
- Test: `apps/server/src/notifications/read.test.ts`

**Interfaces:**

- Produces:
  - `topicMatches(filter: string, topic: string): boolean`, MQTT rules: `+` is one level, `#` at the end is the rest (and the parent level).
  - `type Note = { title: string; message: string; image?: string }` (`image` is a Home Assistant path)
  - `readPlain(payload: string): Note`: JSON with `title`/`message` strings uses them; other JSON uses `title: ""` and its text; non-JSON is the text; `message` cut to 2000 characters.
  - `readFrigate(payload: string, seen: Map<string, Set<string>>): Note | null`. `seen` maps a review id to the object types already notified, and the caller keeps it.
    - `type: "new"`: records the objects and returns a note.
    - `type: "update"`: returns a note only when it adds an object type not in `seen` and the review has been notified fewer than twice. Keep a count, for example in the set as a marker, or in a second map: the implementer's choice.
    - `type: "end"`: removes the id and returns null.
    - Unreadable input: null.
  - Frigate's note: title `"<Camera name>: <objects>"`, for example `"Front door: person"`. The camera's underscores become spaces and its first letter is a capital. The message gives the zones, severity and sub-labels, e.g. `"In porch. Alert."`. `image` is `/api/frigate/notifications/<after.data.detections[0]>/snapshot.jpg` when there is a detection.

- [ ] **Step 1: Write the failing tests:**
  - `topicMatches`: `("frigate/reviews","frigate/reviews")` true; `("portfolio/#","portfolio/market")` true; `("portfolio/#","portfolio")` true; `("a/+/c","a/b/c")` true; `("a/+","a/b/c")` false.
  - `readPlain`: `'{"title":"AAPL up 5%","message":"Above your alert"}'` gives those; `"plain text"` gives `{ title: "", message: "plain text" }`; a 5000-character text gives a 2000-character message.
  - `readFrigate`, with a sample review: `new` (camera `front_door`, objects `["person"]`, zones `["porch"]`, severity `alert`, detections `["1718.5-abc"]`) gives title `"Front door: person"` and `image` `"/api/frigate/notifications/1718.5-abc/snapshot.jpg"`. The same `update` with no new object gives null. An `update` adding `"car"` gives a note. A further `update` adding `"dog"` gives null (twice already). `end` gives null and clears the id. `"not json"` gives null.
- [ ] **Step 2:** Run `pnpm exec vitest run src/notifications/read.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement `read.ts`.
- [ ] **Step 4:** Run it; expect PASS.
- [ ] **Step 5:** Commit: "Read Frigate reviews and plain notifications".

### Task 3: Deciding

**Files:**

- Create: `apps/server/src/notifications/decide.ts`
- Modify: `apps/server/src/testing/fake-script.ts`
- Test: `apps/server/src/notifications/decide.test.ts`

**Interfaces:**

- Consumes: `Note` (Task 2), `createChatModel`, `resolveDefaultModelId` from `models/registry`.
- Produces: `type Decision = { action: "drop" | "send" | "rewrite"; title?: string; message?: string; reason: string }` and `decide(note: Note, source: NotificationSource, timezone: string): Promise<Decision>`.
- The system prompt starts with "You sort notifications for one person". It gives the rules, says to use them and the model's own judgement, says what is important when the rules don't say (safety, money at risk, anything time-sensitive), and asks for one JSON object `{"action","title","message","reason"}`, where `reason` is one short sentence. The prompt carries the source name, the owner's local time (`toLocaleString("en-US", { timeZone: timezone, weekday: "long", hour: "numeric", minute: "2-digit" })`) and the note.
- The answer is parsed from the first `{` to the last `}` with a zod schema. Any failure (no model, timeout of 60 s, a throw, bad JSON, an unknown action, a rewrite with no message) returns `{ action: "send", reason: "Alfred couldn't read its decision, so it sent this as it came." }`. When there is no model or it times out, the reason says that instead.
- Fake script: when the system text includes "You sort notifications", answer `drop` if the note mentions "car", `rewrite` with title "Someone at the door" if it mentions "person", otherwise `send`.

- [ ] **Step 1: Write the failing tests** with `setModelOverride(scriptedModel(() => ({ text })), [FAKE_MODEL_INFO])`:
  - A text of `'Sure: {"action":"drop","reason":"Cars are ignored."}'` gives `{ action: "drop", reason: "Cars are ignored." }`.
  - `'{"action":"rewrite","title":"Someone at the door","message":"A person on the porch.","reason":"Night."}'` gives those fields.
  - `"I think you should send it"` gives action `send` and the "couldn't read" reason.
  - `'{"action":"shout","reason":"x"}'` gives action `send`.
  - The prompt the model received contains the source's rules text.
- [ ] **Step 2:** Run `pnpm exec vitest run src/notifications/decide.test.ts`; expect FAIL.
- [ ] **Step 3:** Implement `decide.ts` and the fake script branch.
- [ ] **Step 4:** Run it; expect PASS.
- [ ] **Step 5:** Commit: "Decide which notifications matter".

### Task 4: Handling a message end to end

**Files:**

- Create: `apps/server/src/notifications/handle.ts`
- Modify: `apps/server/src/home/tools.ts` (move the phone-finding part of `homeNotifyTool` into an exported `sendToPhone`, and have the tool call it)
- Test: `apps/server/src/notifications/notifications.test.ts`

**Interfaces:**

- Produces:
  - `sendToPhone(home: SavedHome, note: { title?: string; message: string; image?: string }, target?: string, signal?: AbortSignal): Promise<{ target: string } | { error: string }>`, in `home/tools.ts`. It sends `data: { image }` when there is an image, and its copy is unchanged from today's tool.
  - `handleMessage(db: Db, topic: string, payload: string): Promise<NotificationLogEntry | null>`, in `handle.ts`, with a module-level `frigateSeen` map:
    1. Pick the first source whose `topic` matches; with none, return null.
    2. Read the message (Frigate or plain); a null note returns null.
    3. Decide.
    4. On drop, log `dropped`. Otherwise send the note, or the rewrite, through `sendToPhone(home, …, saved.phone || undefined)`.
    5. Log `sent` or `rewritten`. If there is no Home Assistant or the send fails, log `not-sent` with reason `Not sent: <error>`.

- [ ] **Step 1: Write the failing tests.** Use the fake Home Assistant from `testing/fake-home-assistant` (as `home.test.ts` does) and the fake script's decide branch, by setting the model override to `scriptedModel(defaultFakeScript)`.
  - A Frigate `new` review with a `person`, on `frigate/reviews`, logs `rewritten` with `sentTitle` "Someone at the door", and the fake Home Assistant received a notify call.
  - A `car` review logs `dropped`, and no notify call is made.
  - With sources `[{topic:"portfolio/#"}, {topic:"portfolio/market"}]`, a message on `portfolio/market` logs once, under the first source's name.
  - With Home Assistant removed, a plain message logs `not-sent` with a reason starting "Not sent:".
  - A topic no source matches returns null and logs nothing.
- [ ] **Step 2:** Run `pnpm exec vitest run src/notifications src/home`; expect the new tests to FAIL.
- [ ] **Step 3:** Implement `sendToPhone`, refit `homeNotifyTool` onto it, and write `handle.ts`.
- [ ] **Step 4:** Run the same; expect PASS, with the home tests unchanged.
- [ ] **Step 5:** Commit: "Send the notifications that matter to the phone".

### Task 5: Listening, routes and start-up

**Files:**

- Add dependency: `pnpm --filter ./apps/server add mqtt`
- Create: `apps/server/src/notifications/listener.ts`, `apps/server/src/notifications/routes.ts`
- Modify: `apps/server/src/routes.ts`, `apps/server/src/index.ts` (call `startListening(services().db)` after start-up)
- Test: `apps/server/src/notifications/notifications.test.ts`

**Interfaces:**

- Produces:
  - `setMqttConnect(next: typeof mqtt.connect | null): void`, a seam for tests, like `setHomeFetch`.
  - `startListening(db: Db): Promise<void>`: ends any client, then, when a broker URL is saved, connects with the unsealed password and `reconnectPeriod: 10_000`. It subscribes to every source's topic and passes each message to `handleMessage`, catching and logging errors to the console.
  - `listenerStatus(): NotificationStatus`: `connected` follows `connect` and `close`. `error` is the last `error` event's message, made readable: "The broker turned down the user name or password." for a refused sign-in, "Alfred couldn't reach the broker at <host>." for `ECONNREFUSED` or `ENOTFOUND`, otherwise the message.
  - Routes:
    - `GET /api/notifications` gives `{ settings: NotificationSettingsRecord | null, status }`.
    - `PUT /api/notifications` takes a zod-checked body: `brokerUrl` must start with `mqtt://`, `mqtts://`, `ws://` or `wss://`, else 400 "Use an mqtt:// or mqtts:// address". The body also has `username`, `password?`, `sources` (each with a non-empty name and topic, rules up to 2000 characters), `phone` and `timezone`. It saves, restarts listening, and returns the same shape as GET.
    - `POST /api/notifications/test` takes `{ sourceId, payload }` and runs `handleMessage` with that source's topic. It returns the log entry, or 400 "That source didn't take this message."
    - `GET /api/notifications/log` gives `NotificationLogEntry[]`.

- [ ] **Step 1: Write the failing tests.** A fake connect returns an `EventEmitter` with `subscribe`, `end` and `on`.
  - Saving through `PUT` subscribes to each source's topic.
  - An emitted `message` on `frigate/reviews` writes a log row.
  - An emitted `error` with code 5 (not authorised) makes `GET` report `connected: false` and the sign-in error.
  - `PUT` with `brokerUrl: "http://x"` is a 400.
  - The response never contains the password.
  - `POST /test` with a car review returns an entry with action `dropped`.
- [ ] **Step 2:** Run `pnpm exec vitest run src/notifications`; expect FAIL.
- [ ] **Step 3:** Add `mqtt`, then implement `listener.ts`, `routes.ts` and the wiring.
- [ ] **Step 4:** Run all server tests (`pnpm exec vitest run`) and `pnpm exec tsc --noEmit -p .`; expect PASS.
- [ ] **Step 5:** Commit: "Listen to the MQTT broker for notifications".

### Task 6: Settings, Notifications

**Files:**

- Create: `apps/web/src/features/settings/NotificationsSettings.tsx`
- Modify: `apps/web/src/features/settings/route.ts` (add `"notifications"` after `"connections"`), `SettingsSheet.tsx` (`notifications: { name: "Notifications", Icon: BellIcon, Page: NotificationsSettings }`), `apps/web/src/lib/query.ts` (`notifications: ["notifications"]`)
- Test: `apps/web/e2e/notifications.spec.ts`, and `route.test.ts` if it lists the sections

**Interfaces:**

- Consumes: the Task 5 routes and the shared types.
- The page follows `HomeAssistantSettings.tsx`'s parts (`Section`, `Field`, `FormButtons` from `parts.tsx`, and `data-escape-cancels` on forms). It has:
  - **Broker:** an address, a user name and a password with the placeholder "Saved" when `hasPassword`, saved with the browser's `Intl.DateTimeFormat().resolvedOptions().timeZone`. A status line: "Connected" or the error.
  - **Sources:** a list with Add, Edit and Remove. Each has a name, a topic, a kind (Frigate or Other) and a rules textarea with the placeholder "Tell Alfred what matters, for example: wake me for people at the doors at night; ignore cars and animals". There are buttons to add Frigate (`frigate/reviews`) and Portfolio Dashboard (`portfolio/#`) sources prefilled.
  - **Phone:** a text field for the notify service, with the hint "Leave empty to use the only phone with the Home Assistant app".
  - The line: "Turn off the Home Assistant automations that sent these to your phone, or they'll arrive twice."
  - **Try it:** pick a source, paste a message, then "Try it" posts to `/test` and shows the decision.
  - **Log:** the newest 100, refetched every 15 s while the page is open. Each row shows the source, the time, what came in, what Alfred did ("Dropped", "Sent", "Rewritten", "Not sent"), what was sent and the reason.
- [ ] **Step 1: Write the failing e2e test** "a notification Alfred thinks matters is rewritten, and a car is dropped" in fake mode. Connect Home Assistant through the API, as `home.spec.ts` does. Open `/settings/notifications`, save broker `mqtt://127.0.0.1:1`, then add a Frigate source with rules. In Try it, paste a `person` review and expect "Rewritten" and "Someone at the door" in the log. Paste a `car` review and expect "Dropped". Expect the status line to name the broker it couldn't reach.
- [ ] **Step 2:** Run `pnpm exec vite build` in apps/web, then `E2E_PORT=4198 pnpm --filter web exec playwright test e2e/notifications.spec.ts --trace off` from the repository root; expect FAIL.
- [ ] **Step 3:** Implement the page and wiring.
- [ ] **Step 4:** Build again, run that spec, then the full e2e suite, and the web unit tests (`pnpm exec vitest run`); expect PASS.
- [ ] **Step 5:** Commit: "Set up notifications in Settings".

### Task 7: Guide

**Files:**

- Modify: `docs/setup.md` (a "Notifications" section), `docs/superpowers/plans/2026-12-19-alfred.md` (a line under Task 23+ pointing to this plan)

- [ ] **Step 1:** Write the section. It covers:
  - The broker address Home Assistant's Mosquitto add-on uses (`mqtt://<home assistant address>:1883`) and a user made for Alfred.
  - Frigate's topic (`frigate/reviews`) and the Portfolio Dashboard's (its base topic with `/#`, plus its alert and IPO topics if they differ).
  - That snapshots need Home Assistant's Frigate integration.
  - Turning off the automations that forwarded these.
  - Use example.com-style placeholders only.
- [ ] **Step 2:** `pnpm exec biome check .` from the root; expect no errors.
- [ ] **Step 3:** Commit: "Explain notifications in the guide", and push the branch.
