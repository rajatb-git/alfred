# Tools on Demand Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each message carries only the always-on tools and the groups Alfred has loaded in that chat.

**Architecture:** The agent keeps every switched-on tool, so running and approving work as now. Each step's `prepareStep` sets `activeTools`, leaving out the tools of groups this chat hasn't loaded. A new `use_tools` tool loads groups and returns their notes; the instructions list each group in one line.

**Tech Stack:** Mastra 1.91 (`prepareStep`, `activeTools`), AI SDK v7 UI messages, zod, assistant-ui.

**Spec:** `docs/superpowers/specs/2026-12-22-tools-on-demand-design.md`

## Global Constraints

- Always on: `web_search`, `read_page`, `deep_research`, `remember`, `forget`, `read_attachment`, Mastra's `skill*` tools, `use_tools`.
- On demand: `gmail`, `calendar`, `tasks`, `home`, and each MCP server under its own id. In a voice chat `home` is always on.
- The composer's switches still decide what may be loaded; a switched-off or unconnected group isn't listed.
- The research-first step stays as it is.
- Simple code (see `CLAUDE.md`): no new layers, no classes, no helpers used once.

## Review Focus

1. A later message in the same chat, or after a reload: the group is still loaded, with no second `use_tools`.
2. An approval answered after the reply ended: the tool still runs.
3. A tool called before its group is loaded: nothing runs, the model is told, and the tool is there on the next step.
4. A group name that doesn't exist: the answer names the ones that do.
5. Nothing connected: no `use_tools` and no list in the instructions.

---

### Task 1: Groups, `use_tools` and per-step filtering (server)

**Files:**

- Modify: `packages/shared/src/tool-names.ts` (add `useTools: "use_tools"`)
- Modify: `apps/server/src/agent/toolsets.ts`, `agent/instructions.ts`, `agent/alfred.ts`, `chat/route.ts`
- Modify: `google/gmail/tools.ts`, `google/calendar/tools.ts`, `google/tasks/tools.ts`, `home/tools.ts` (add `summary`), `mcp/tools.ts` (add `groups`)
- Modify: `apps/server/src/testing/fake-script.ts`, `fake-script-home.ts`
- Test: `apps/server/src/agent/toolsets.test.ts`; update `mcp/mcp.test.ts`, `voice/voice.test.ts` and others that need it

**Interfaces, produced in `agent/toolsets.ts`:**

```ts
/** Tools Alfred loads together, when a chat needs them. */
export type ToolGroup = { name: string; summary: string; notes: string; tools: string[] };
// ToolsetProvider gains:
//   summary?: string                                   loaded on demand, listed by this line
//   groups?: (ctx) => Promise<ToolGroup[]>             MCP: one group per server
export function toolGroups(ctx: AlfredContext): Promise<ToolGroup[]>;
export function unloadedTools(
  groups: ToolGroup[],
  calls: { toolName: string; input: unknown }[],
): string[];
```

- A group is loaded when a call is `use_tools` naming it in `input.groups`, or is to one of its tools.
- `buildTools` adds `use_tools` when there is at least one group. `describeToolsets` describes the always-on ones only.
- `use_tools` takes `{ groups: string[] }` and answers `{ notes: string[] }`, or `{ error }` listing the names that exist.
- `startReply` gathers calls from `body.messages` and from `steps`, and returns `activeTools` = every tool less `unloadedTools(...)`.

- [ ] **Step 1: Failing tests** in `toolsets.test.ts`, through `POST /api/chat` with a fake Google account and a scripted model that records `options.tools`:
  - "offers only the small tools, and lists the rest": first step's tools contain `web_search`, `use_tools`; none start with `gmail_` or `calendar_`; system text contains `- gmail: ` and not `Search before reading`.
  - "loads a group for the rest of the chat": after `use_tools {groups:["gmail"]}` the next step has `gmail_search` and no `calendar_`; the result holds `Search before reading`; the next message in the chat has `gmail_search` on its first step.
  - "gives a tool called too early on the next step": `gmail_search` called first doesn't run; the next step offers it.
  - "says which groups there are when the name is wrong": `use_tools {groups:["email"]}` answers an error containing `gmail`.
  - "runs an approved tool in a later request": a `gmail_send` approved in a second request is sent.
  - "has nothing to load when nothing is connected": no `use_tools`, no list.
  - voice: the first step offers `home_states`, and the instructions hold Home Assistant's notes.
- [ ] **Step 2:** `npx vitest run src/agent/toolsets.test.ts` fails.
- [ ] **Step 3: Implement.** The fake model calls `use_tools` with the tool's prefix when the tool it wants isn't offered but `use_tools` is, then carries on from the owner's message.
- [ ] **Step 4:** All server tests, tsc and Biome pass.
- [ ] **Step 5: Commit.**

### Task 2: The quiet line, and what the app says (web)

**Files:**

- Create: `apps/web/src/features/tools/UseToolsCard.tsx`; Modify: `toolkit.ts`, `features/settings/ModelsSettings.tsx`
- Test: `apps/web/src/features/tools/skill.test.ts`; e2e in `apps/web/e2e/google.spec.ts`

**Interfaces:** `useToolsLine(groups: string[], done: boolean): string`

- [ ] **Step 1: Failing test:** `useToolsLine(["gmail"], true)` is "Used the mail tools"; `(["calendar", "tasks"], false)` is "Using the calendar and to-do tools"; `(["portfolio-dashboard"], true)` is "Used the portfolio dashboard tools".
- [ ] **Step 2: Implement** the card like `SkillCard`, and correct the Context size text, which says the tools alone take 10,000 tokens or more.
- [ ] **Step 3: e2e:** asking about the inbox shows "Used the mail tools" once; a second mail question in that chat doesn't add another.
- [ ] **Step 4:** Web tests, tsc, Biome and the full browser run pass. Commit.

### Task 3: Measure and write down

- [ ] Measure what a plain message sends before and after, with Google and Home Assistant connected.
- [ ] Try it with a real small Ollama model if one runs here.
- [ ] Update `docs/status-report.md`, `docs/development-plan.md`, `docs/setup.md` where they mention tools and context, and `CLAUDE.md` if the pattern for a new toolset changed. Commit and push.
