# Notifications through Alfred: design

## Intent

Frigate and the Portfolio Dashboard publish notifications over MQTT, and today Home Assistant sends every one of them to the owner's phone. The owner wants Alfred in between: it receives each notification, decides whether it matters, and sends only the ones that do, as they are or rewritten. The aim is fewer, better notifications, not more features on the phone.

## Goals

- Alfred connects to the owner's MQTT broker and listens to the topics the owner names.
- For each source the owner writes rules in plain words ("Wake me for people at the doors at night; ignore cars and animals"). Alfred's model reads each notification against those rules and its own judgement, and decides: drop it, send it as is, or send a shorter rewrite.
- What it sends goes to the phone through Home Assistant's notify service, which Alfred already uses.
- One Frigate visit is one notification, not one per update.
- A log in Settings shows every notification received, what Alfred decided and why, so the owner can check its judgement and change the rules.

## Non-goals

- Replacing Home Assistant as the way notifications reach the phone.
- Replacing the Portfolio Dashboard's own quiet hours, which still hold messages back before Alfred sees them.
- Asking about notifications in chat, digests or summaries. Possible later; not part of this.

## Anti-goals

- Losing a notification that mattered. When Alfred is unsure, its model can't be reached, or the answer can't be read, it sends the notification unchanged.
- Duplicates: the owner turns off the Home Assistant automations that forwarded these, and the Notifications page says so.

## Constraints

- Global constraints of the main plan apply (Biome, strict TypeScript, simple code, secrets sealed at rest and never sent to the browser).
- The broker password is sealed like the Home Assistant token.
- Works with the small local models: the decision is a short structured answer, with a timeout.

## Approaches

1. **Alfred subscribes to the broker itself (chosen).** It sees every message as the sources send it, and the owner can turn the Home Assistant forwarding off. Needs an MQTT client in the server.
2. Home Assistant forwards each MQTT message to an Alfred webhook. No MQTT client in Alfred, but the owner writes an automation per topic, and Home Assistant stays in the receiving path.
3. Alfred reads Home Assistant's notification history. Not workable: phone notifications aren't kept anywhere Alfred can read.

Rules: the owner chose plain-word rules plus Alfred's judgement, over fixed rules or judgement alone.

## Design

**Settings, Notifications** (a new page):

- The broker: address (`mqtt://` or `mqtts://`), user and password, with a test that says whether Alfred connected.
- Sources, each with a name, a topic filter (`frigate/reviews`, `portfolio/#`), a kind (Frigate or plain) and its rules text. The Portfolio Dashboard's base topic publishes to `<topic>/market`, `<topic>/pnl` and `<topic>/holdings`, so `<topic>/#` covers it; its alerts and IPO topics are set separately in the dashboard, so they may be further sources.
- Which phone gets the notifications: one of Home Assistant's `mobile_app_*` notify services, or the only one when there is one.
- A line saying to turn off the Home Assistant automations that forwarded these, or they'll arrive twice.
- The log: newest first, the last 500, each with the source, time, the notification as received, the decision (dropped, sent, rewritten), what was sent and Alfred's reason.

**Deciding:**

- The default model gets the source's rules, the owner's local time and the notification, and answers with `{ action: "drop" | "send" | "rewrite", title?, message?, reason }`.
- On a timeout (60 s), an unreachable model or an answer it can't read, Alfred sends the notification unchanged and logs why.

**Frigate** (my call, so a visitor isn't held back until they leave): Alfred decides on a review's first message (`type: "new"`). On an update that adds something new (a person where there was only a car), it decides once more. It ignores `end`. A review is notified at most twice. When the decision is to send, the notification carries the snapshot from Home Assistant's Frigate integration (`/api/frigate/notifications/<id>/snapshot.jpg`), which the phone app loads with its own sign-in.

**Plain sources** (the dashboard, or anything else): the message's `title` and `message` fields when it's JSON, otherwise its text.

## Left to the builder

- The MQTT library (MQTT.js is the usual one) and how tests stand in for a broker.
- Reconnecting, and what the status line says while the broker is unreachable.
- Fake mode: a pretend broker or a way to send a test message from the page, so the e2e suite covers the flow without a real broker.
- Where the owner's time zone comes from (my call: the page saves the browser's time zone with the settings).
