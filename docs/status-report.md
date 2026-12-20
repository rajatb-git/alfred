# Status report

What was built while you were away, and what's waiting on you. Newest work is at the top of each list.

## Decisions waiting on you

- Nothing right now.

## Your answers (December 20)

1. Quiet scheduled prompts: built. Each prompt has **Only notify me when something needs me**.
2. Scheduled runs keep Robinhood, with no approval. No change.
3. Frigate snapshots: built. Alfred's own notifications now show the picture.
4. The Portfolio Dashboard preset listens to `portfolio-dashboard/#`.
5. Missed runs still run once when Alfred starts. No change.

## Calls I made

- Notifications go to Alfred's own app on your phone by Web Push. Home Assistant is an extra you can turn on per source.
- A Frigate event is judged when it starts and once more when it changes; the end of an event isn't sent.
- If the model can't answer within a minute, or Ollama is down, a notification is sent as it came, so nothing is lost.
- Schedules repeat every day, on weekdays, once a week or every hour, at a time in your browser's time zone. There's no free-form schedule.
- Each run gets a new chat named after the prompt and the day, such as "Morning brief, Monday, December 21".
- Debug mode is a switch on the Infrastructure page. The panel sits at the top right; its X turns debug mode off.
- All slash commands and welcome suggestions fill the message box; nothing sends by itself.
- New chats start with a model that uses tools and doesn't need vision, as it's quicker.

## Known issues

- "Get holdings didn't work" in your screenshot: the cause isn't known yet. Expand that row and send me what it says.
- Robinhood's "Mismatching Redirect URI": Robinhood gives every agent the same shared sign-in client, and only Robinhood can add your address to the addresses it allows. Nothing in Alfred can fix it. I can draft the request to Robinhood if you want.
- The phone keyboard fix can't be checked in the test browser; it needs a look on your phone.
- Push notifications need HTTPS, so they work at your domain but not at a plain `http://` address on your network.

## Built

### After your screenshots

- **Palette Enter.** Typing in the palette and pressing Enter after the search had answered opened nothing; the highlighted chat was lost when the results came in. It now opens the chat. This was behind one of the two flaky browser tests.
- **Flaky tests.** The other flaky test opened an older chat with the same name on a repeat run. Both now pass on every repeat.
- **Alfred forgetting your question.** Ollama was asked for a short context, so in a long tool run it dropped the start of the chat, your question with it. Alfred now asks for 32,768 tokens by default, and Settings, Models has **Context size** to raise or lower it. When a chat still overflows, the message says what happened and what to do.
- **Reading a skill.** Opening a skill now shows as one quiet line, "Read the stock analysis skill", instead of a raw tool card. Alfred is told to carry a skill through in the same reply rather than stopping to offer a menu.

### After your answers

- **Phone keyboard.** On Android the message box was hidden behind the keyboard and the whole page scrolled. The page now shrinks to fit above the keyboard, and no longer bounces behind the chat.
- **Quiet scheduled prompts.** Alfred judges each answer and sends it only when something needs you, shortened if that helps. The list says when a run stayed quiet.
- **Snapshots in notifications.** Alfred fetches Frigate's snapshot through Home Assistant, keeps it with its uploads, and the phone shows it in the notification. The picture is only served to a signed-in device.
- **Portfolio Dashboard topic** changed to `portfolio-dashboard/#`.

### Infrastructure page and debug mode

- Settings, Infrastructure shows:
  - processor, memory and disk use, as bars;
  - what the database and uploads take, and how many chats, messages and memories there are;
  - Ollama's address, version and the models in memory, with how much sits on the graphics card;
  - what's connected: Google accounts, MCP servers, Home Assistant, the MQTT broker, devices for notifications and scheduled prompts;
  - the container's host name, system, uptime and versions.
- It updates every five seconds.
- **Debug mode** adds a small floating panel on every page: processor use with a short history line, memory, Alfred's own use, and what Ollama has loaded.

### Scheduled prompts

- Settings, Scheduled prompts: write a prompt, pick when it repeats and the time.
- Each run starts a new chat with all of Alfred's tools and sends the answer to your phone. A tap opens the chat.
- When a tool waits for your OK, the notification says so.
- **Run now** tries a prompt straight away and opens its chat.
- The list shows each prompt's next run, its last run with a link to the chat, and any error.

### Notifications

- **On your phone.** Alfred sends its own notifications by Web Push to its app (Chrome, added to the home screen). Turn them on in Settings, Notifications, and send a test.
- **From the MQTT broker.** Alfred listens to Frigate, the Portfolio Dashboard and any other topic.
  - Rules are written in plain words for each source.
  - Alfred drops what doesn't matter, rewrites what's unclear and sends the rest.
  - **Try a message** shows what Alfred would do with a pasted message.
  - **What came in** lists each notification with what Alfred did and why.
- The guide's new Notifications section covers the broker, the topics and turning off the old Home Assistant automations.

### The rest of round 2

- **Research.**
  - /research now always searches first.
  - The search card names the right source.
  - Missing site icons no longer show errors.
  - Shortcuts fill the box rather than sending.
- **Models.** Settings, Models says which model is quicker, from your own replies. A long wait says why: another chat is using the model, or it's loading into memory.
- **Smaller fixes.**
  - A Home Assistant change that fails keeps the working connection.
  - Sent files open when tapped.
  - The image warning offers a model that can see.
  - Copy buttons on code say which code they copy.
  - The sign-in screen explains the code's format.
  - The welcome screen offers to connect Google.
  - Shortcut hints are hidden on touch screens.

### Round 2 tester fixes

- **Reloading mid-reply.**
  - The words keep coming in a box under the chat.
  - Messages waiting to send come back into the message box.
  - Ctrl+. stops the reply.
  - An empty reply shows no Copy or Read aloud buttons.
  - Already working, now tested: a reply stopped before its first word looks the same after a reload, and the Think switch keeps its setting.
- **Keyboard and screen readers.**
  - Focus returns to the button that opened a Settings form.
  - Forgetting a memory keeps focus on the list.
  - Each chat's options button names its chat, and the palette's search box has a name.
  - Messages say "You said" or "Alfred said" to screen readers.
  - Earlier replies' buttons can be reached with Tab.
  - Arrow keys move through the theme choices.
- **Tool use with small models.**
  - "Today" asked as 14:00 to 14:00 now reads as the whole day.
  - A tool call the model writes out as text shows a note that nothing was done.
  - Alfred calls you "you", not "the owner".
- **Think switched off.** Qwen3 VL thinks whatever the switch says; Ollama's switch and qwen3's "/no_think" both fail. The reasoning now says Think was off, and the raw `<think>` tag is gone.
- **Made-up links** no longer show as numbered sources; they stay plain links named for their site.
- **Runaway replies.**
  - A reply stops after two tool calls the model filled in wrong.
  - A slow or loading model is waited on for up to 30 minutes, not restarted silently at 5.
- **Titles** no longer copy the title prompt's example.
- **One broken card** can no longer blank the whole app.

### Trading skills

Three skills from tradermonty/claude-trading-skills, markdown only and unchanged: US stock analysis, market news analysis and US market bubble risk. They get their data from the Portfolio Dashboard and web search. They're in `apps/server/skills/`.

### Your data

Alfred keeps everything in a SQLite database, `alfred.db`, in its data folder, next to the uploads. Mastra keeps its own working data in `mastra.db` there. Settings, Infrastructure shows how much each takes.

## Checks

- Server: 236 tests pass. Web: 85 tests pass.
- Browser tests: all 53 pass in a full run.
- Biome and TypeScript are clean, and the server build works.

## Still to do

1. "Get holdings didn't work", once you send the error.
2. Another tester round.
3. Robinhood stays on hold.
