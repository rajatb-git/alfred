# Alfred

A personal assistant you host yourself, on your own Ollama models. Alfred:

- researches the web, with sources for what it says;
- reads and writes mail, and manages the calendar and to-dos, across several Google
  accounts;
- runs your home through Home Assistant: devices, history, automations, cameras and
  notifications;
- reads the files and pictures you give it;
- uses tools from any MCP server you connect.

Anything that sends mail, changes the calendar, or opens a lock, the alarm or a garage
door waits for your OK first.

It's built with [Mastra](https://mastra.ai) for the agent and
[assistant-ui](https://www.assistant-ui.com) for the chat app, and runs as a single
service, such as on a Proxmox LXC.

## Install

See [docs/setup.md](docs/setup.md). On a Debian or Ubuntu container with Node.js 22 and
pnpm installed, in short:

```bash
git clone https://github.com/rajatb-git/alfred.git /opt/alfred
```

```bash
cd /opt/alfred && ./deploy/install.sh
```

Docker Compose is in `deploy/` too.

## Develop

Node.js 22 and pnpm:

```bash
pnpm install
```

```bash
pnpm dev
```

The app opens at http://localhost:5173 and talks to the server on port 4111. Set
`ALFRED_FAKE_MODEL=1` to try it without Ollama, against a scripted model, a pretend
Google and a pretend Home Assistant. `ALFRED_FAKE_SERVICES=1` keeps your Ollama models
and pretends only Google, Home Assistant and web search.

| Command          | What it does                                 |
| ---------------- | -------------------------------------------- |
| `pnpm test`      | Unit tests for the server and the app        |
| `pnpm test:e2e`  | Playwright tests against the fake model      |
| `pnpm lint`      | Biome                                        |
| `pnpm typecheck` | TypeScript                                   |
| `pnpm build`     | Builds the app and the server for production |

The design is in `docs/superpowers/specs/`, and the build plan in
`docs/superpowers/plans/`.
