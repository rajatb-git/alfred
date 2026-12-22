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
- Each run gets a new chat named after the prompt, the day and the time, such as "Morning brief, Monday, December 21, 7:30 AM", so two runs on one day differ.
- With one Google account connected, any account name Alfred uses means that account. With several, a wrong name still gets a list of the right ones.
- A deleted chat can be brought back for 10 seconds, up from 6. Focus moves to Undo.
- Debug mode is a switch on the Infrastructure page. The panel sits at the top right; its X turns debug mode off.
- All slash commands and welcome suggestions fill the message box; nothing sends by itself.
- New chats start with a model that uses tools and doesn't need vision, as it's quicker.

## Known issues

- The test boxes ran out of memory with three testers on one Ollama: the 2B vision model at 32,768 tokens of context took about 6 GB. On your server, if Ollama gets killed, lower **Context size** in Settings, Models.
- The smallest models (0.6B to 1.7B) often answer without using a tool, or make up a link. Alfred can't make a weak model reliable; pick a larger model for real use.

- "Get holdings didn't work" in your screenshot: the cause isn't known yet. Expand that row and send me what it says.
- Robinhood's "Mismatching Redirect URI": Robinhood gives every agent the same shared sign-in client, and only Robinhood can add your address to the addresses it allows. Nothing in Alfred can fix it. I can draft the request to Robinhood if you want.
- The phone keyboard fix can't be checked in the test browser; it needs a look on your phone.
- Push notifications need HTTPS, so they work at your domain but not at a plain `http://` address on your network.

## Built

### Google Drive, in place of Paperless

Paperless is taken out, as you don't use it. Alfred can now search and read the files in every connected Google account's Drive.

- "When does my car insurance renew?" or "Find last year's property tax bill": Alfred searches the words inside your files, reads the likeliest and links to it.
- It reads Google Docs, Sheets and Slides, PDFs, Word, Excel and text. Pictures and scans with no text can be found but not read.
- **Read-only.** Alfred asks Google only for permission to look, so it can't change, add or delete a file.
- **You need to do this once:** turn on the Google Drive API in your Google Cloud project, then press **Reconnect and tick it** under each account in Settings, Google accounts.
- **Tried on a small Gemma 4:** it picked the right tools for 24 questions out of 27. It took car insurance and a boiler guarantee for questions about the house; saying "in my files" or "in Drive" is clearer.
- **Not checked** on your real Drive yet.

### Manuals for the things you own

Tell Alfred the product and exact model once: "Save the manual for my espresso machine, a Breville BES500". It searches the web, checks that the manual names your model, and keeps it. From then on, "How do I clean my espresso machine?" is answered from your copy, with links to the pages.

- **Settings, Manuals** lists them. Add one there with just the make and model, or with your own PDF.
- **The wrong model is refused**, as are web pages and leaflets that only mention it. Your own file is always kept, with a warning if it doesn't name the model.
- **Tried for real:** a small Gemma 4 saved the real 72-page BES500 manual, then gave the cleaning cycle from page 17.
- **Needs a search engine** (SearXNG, Brave or Tavily) to find manuals. Scanned manuals with no text can't be used.

### Package tracking

- Turn on **Track packages from my email** in Settings, Packages. Alfred reads your shipping emails every half hour, using your own model, and keeps a list.
- "What's arriving today?" is answered from it. When something is delivered, you get a notification.
- One order is followed over all its emails. Numbers and dates that aren't in the email are thrown away, as small models make them up.
- **Tried on made-up emails** in the style of Amazon, UPS, Chewy and others with a small Gemma 4: it followed the orders and left out a restaurant meal, a refund, an advert and tickets. It took one grocery delivery for a package; the cross beside a package removes it.

### Proxmox

Alfred can look after the server it runs on, from chat or by voice: "Is anything down?", "How full is the backup disk?", "Restart the frigate container". Setup is in `docs/setup.md`, "Proxmox": four commands on the server, then the address and token in Settings, Connections.

- **Runs straight away:** looking at machines, storage and backups, starting a machine, and backing one up.
- **Asks first:** shutting down, stopping and rebooting, by a card in the chat or a spoken yes. For the container Alfred runs in, the question also warns that Alfred will go quiet.
- **Never guesses.** If two machines share a name, or the name isn't there, nothing happens and Alfred lists the choices.
- **Real results.** Alfred waits for Proxmox to finish and passes on its error, such as why a container wouldn't start.
- **The certificate.** Alfred trusts only the one Proxmox showed when you connected, and never sends the token to anything else.
- **Correction to the design:** I said the token couldn't delete anything. Proxmox's permission to make backups also allows deleting them and restoring one over an existing machine. Alfred has no tool for either.
- **Tried on a real model.** A small Gemma 4 first took "Turn off the homeassistant VM" for the house. With clearer wording it picked the right tools for 17 questions out of 17, and asked before shutting that machine down.
- **Not checked:** your real Proxmox server. It was built from Proxmox's own API reference and tested against a pretend one.

### Tools only when they're needed

- **Smaller messages.** With Google and Home Assistant connected, a plain message used to send the model about 8,900 tokens of instructions and tools. It now sends about 3,000. The Portfolio Dashboard and other MCP servers save more on top.
- **How it works.** Web search, memory, attachments and skills are always there. Mail, calendar, to-dos, home and each MCP server are one line each until Alfred needs one; then he loads it, with its notes, and it stays for that chat. You see a quiet line, such as "Used the mail tools".
- **The cost** is one short extra step the first time a chat uses each group.
- **Voice** chats start with the home tools loaded, as that's what most of them are about.
- **Tried on real models.** A small Gemma 4 (the family you run) loaded the right tools for 8 questions out of 8, and answered from the pretend inbox. A 1.7B Qwen didn't load anything and said it couldn't see the inbox, where it did use the mail tool before. So models under about 2B are now worse at mail, calendar and home.

### Alfred as your voice assistant

Home Assistant's voice assistant can now hand what you say to Alfred and speak the answer, in place of Google Home. Setup is in `docs/setup.md`, "Alfred as your voice assistant".

- **The integration** is in `home-assistant/custom_components/alfred`. Copy it into Home Assistant, add **Alfred**, and pick it as the conversation agent. Keep **Prefer handling commands locally** on, so lights and switches stay instant.
- **A voice key** comes from Settings, Connections, **Voice assistant**. It's shown once, stored hashed, and **Remove the key** cuts Home Assistant off.
- **Approvals by voice.** When something needs your OK (locks, the alarm, garage doors, sending mail), Alfred says what it's about to do and asks. The assistant keeps listening: "yes" does it, anything else doesn't. Anyone near the speaker can say yes.
- **Spoken answers** are one to three short sentences of plain speech. Each conversation is a chat starting with "Voice:".
- **Not checked on a real device:** how the speaker reads longer answers, and how long a slow model can take before Home Assistant gives up (the integration waits 3 minutes).

### For the next chat

`CLAUDE.md` and `docs/development-plan.md` now say what's built, what's left, which services to connect next, and your simple-code rule, so a new chat can pick up from here.

### A reply that gets stuck

- If a reply has started but nothing new arrives for 90 seconds, a note under it says the model may be stuck, or still reading a long chat, with **Stop this reply**. Then use Try again, or pick another model. It stays quiet while a tool is working, since tools keep their own time.
- From the last tester round: Escape on a half-written scheduled prompt now asks before throwing it away, and after connecting Home Assistant the keyboard focus stays in place.

### Alfred on your phone

Android only lets a native app be the default assistant, so this makes the home-screen app quick to reach instead. Setup steps are in `docs/setup.md`, "Alfred on your phone".

- **Shortcuts.** Touch and hold Alfred's icon: **Talk to Alfred** opens a new chat and starts listening; **New chat** opens one ready to type. Either can be dragged onto the home screen.
- **Sharing.** Alfred is in Android's share menu. Shared text, links, photos and documents land in a new chat's message box; nothing sends until you do.
- **Deleted chats** now stay deleted even when the phone closes Alfred before it can tell the server.
- **Not checked on a real phone:** the test browser can't install the app or use a microphone. Whether listening starts by itself, or needs one tap on the microphone, needs a look on your phone. An app added to the home screen before this version needs removing and adding again to get the shortcuts and sharing.

### Tester round 3

Three testers used Alfred for an afternoon, with the small Ollama models. What they found, and what changed:

- **Archived chats.** Archiving showed no undo and the chat vanished for good. It now says "Chat archived" with Undo, and the sidebar has an **Archived chats** list to open or restore them.
- **Waiting messages.** A message sent while Alfred was still answering got lost if you switched chats or reloaded. It now stays in the "Sends when this reply is done" list and goes out when the reply ends, wherever you were.
- **A reply running in another tab** now says how long it has run and how many tools it has used, instead of an endless wait.
- **Frigate events.** Events from Frigate's `events` topic were read as empty. Alfred now reads them as well as its reviews.
- **Notifications.** The "not sent" reason no longer reads "Not sent: Not sent", and says what Alfred decided. A broker that can't be reached says to check the address and port. Frigate and Portfolio Dashboard presets hide once added.
- **Debug panel** folds to a small chip showing CPU and memory.
- **Command palette** opens every Settings page, including Notifications, Scheduled prompts and Infrastructure.
- **Model picker** works with the keyboard.
- **Phone.** A chat opens at its last message, and buttons are bigger to tap.
- **Empty replies.** A reply that stopped before any words shows Try again. A reply that only thought says "No answer came back".
- **Keyboard.** Deleting a chat puts focus on Undo. Closing Settings goes back to the message box. Enter in chat search opens the chat when there's one match.
- **Wording.** Titles keep apostrophes ("What's new"). Search snippets no longer show `**`. Schedules say "next today at 7:30 AM" or "tomorrow", and say when they notify only when something needs you. Infrastructure explains its load numbers (averages over 1, 5 and 15 minutes) and says "1 chat".
- **Google.** With one account, Alfred no longer fails when it guesses a wrong account name.
- **Not a bug:** times showed in UTC because the test browser was set to UTC. Alfred uses your browser's time zone.
- **Not changed:** how the 0.6B model behaves, and what the model picker shows while another tab is answering.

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

- Server: 288 tests pass. Web: 88 tests pass. Home Assistant integration: 3 tests pass.
- Browser tests: all 66 pass. A deleted chat staying deleted after a reload failed once in a full run on December 21, and hasn't since.
- Biome and TypeScript are clean, and the server build works.

## Still to do

1. "Get holdings didn't work", once you send the error.
2. Robinhood stays on hold.
