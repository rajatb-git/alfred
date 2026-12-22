# Tools on demand

## Why

Every message sends every switched-on tool to the model: about 6,100 tokens for the built-in
tools alone, plus each MCP server's tools and notes. On local Ollama models a bigger prompt
means slower replies and a chat that forgets its start sooner, and each new service (Proxmox
next) makes it worse. Alfred should carry only the tools a message needs.

## Approaches

1. **Alfred loads what it needs (chosen by the owner).** A few small tools are always on; the
   rest are one line each in the instructions, and Alfred loads a group when it needs it. The
   group stays loaded for the rest of the chat. Costs one short extra step the first time a
   chat uses a group; nothing on messages that need no tools.
2. A sorting call before every reply that picks the groups. More reliable picks, but every
   message pays for an extra model call.
3. Mastra's `ToolSearchProcessor`, one tool at a time (search, load, use). Less code, but more
   round trips per job and harder for small models.

Keyword matching was ruled out: "what's on tomorrow?" names no tool.

## Design

- **Always on:** web (`web_search`, `read_page`, `deep_research`), memory (`remember`,
  `forget`), `read_attachment`, Mastra's skill tools, and the new `use_tools`.
- **Loaded on demand:** Gmail, Calendar, Tasks, Home Assistant, and each MCP server on its
  own (Portfolio Dashboard, later Proxmox). The composer's toolset switches still decide
  what may be loaded; a switched-off group isn't listed.
- **The list.** `use_tools` itself names each loadable group in one short line, such as
  "gmail: search, read, draft and send email". (It was first in the instructions; a real
  1.7B model never loaded anything from there.) The full notes each group has today (which
  accounts, what asks first, an MCP server's own instructions) come back as the result of
  `use_tools`, so they're in the chat only once it's loaded.
- **`use_tools({ groups })`** takes one or more group names and answers with their notes.
  From the next step on, those groups' tools are offered.
- **What counts as loaded:** any group named in an earlier `use_tools` call in this chat, or
  whose tool was used earlier in this chat. So a chat keeps its groups after a reload or a
  restart, older chats keep working, and an approval answered later still finds its tool.
- **How:** the agent still has every switched-on tool, so tools run and approvals work as
  now; each step's `prepareStep` sets `activeTools` to the always-on tools plus the loaded
  groups. The research-first step keeps working as it does.
- **Voice:** Home Assistant is loaded from the start in a voice chat, since that's what most
  voice requests are about and every second counts there.
- **In the app:** a `use_tools` call shows as one quiet line, "Used the mail tools", like
  reading a skill does.
- **Models without tools** are unchanged: no tools, no list.

## Left to the builder

- The group names and their one-line descriptions.
- How the fake model loads a group before calling a group's tool in tests.
- What the model is told when it calls a group's tool before loading it (it should be told
  to load the group, not fail silently).

## Not in this change

- Trimming the remembered facts or the instructions themselves.
- Changing the composer's toolset switches.
