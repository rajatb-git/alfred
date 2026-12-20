# Status report

What was built while you were away, and what's waiting on you. Newest work is at the top of each list.

## Decisions waiting on you

- Nothing yet.

## Built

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

## Still to do, in this order

1. The rest of round 2: research (/research, the search card's source name, site icons, shortcuts that send at once) and the smaller items.
2. Notifications from Frigate and the Portfolio Dashboard, sent to your Android phone through Alfred's PWA.
3. Scheduled prompts.
4. The infrastructure page and debug overlay.
5. Another tester round.
6. Robinhood stays on hold.
