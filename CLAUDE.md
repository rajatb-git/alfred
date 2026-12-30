# Alfred

Alfred is a personal assistant the owner hosts at home: a Mastra agent on local Ollama
models, with a React chat app built on assistant-ui. It runs as one Node service, for
example in a Proxmox LXC. One owner, signed in with a password.

Read `docs/development-plan.md` first: it says what is built, what is left and what to
build next. `docs/status-report.md` is the running report to the owner, newest work at
the top. `docs/feedback-log.md` is what testers ran into. `docs/setup.md` is the install guide.

## Simple code (the owner's rule)

The owner asked for this, in their words:

> Make sure you're keeping the code easy to read and handle. I don't want a lot of
> refactors in functions, files, and packages. I need the code to be simple to follow
> and easy to read for any human. Keep the code complexity low. Don't make it too fancy.
> Don't create unnecessary classes. Don't create unnecessary functions.

What that means here:

- Write the plain, direct version. Inline a step used once instead of wrapping it in a
  helper. No classes unless a library needs one.
- Follow the file and folder pattern that's already there. Don't move, split or rename
  files, functions or packages unless the task needs it.
- No new abstraction layers, generic frameworks, factories or config systems "for later".
- Build what was asked. No extras nobody asked for.
- Comments say why, not what, and only where it isn't obvious.

## Layout

pnpm workspace, Node 22 or later (the owner runs Node 26 through nvm), TypeScript, Biome.

- `apps/server`: Mastra 1.x on Hono, libSQL, AI SDK UI messages. One folder per feature
  (`google/`, `home/`, `proxmox/`, `packages/`, `bills/`, `spending/`, `returns/`, `tax/`, `replies/`, `brief/`, `money/`, `checkup/`, `icloud/`, `manuals/`, `trips/`, `reminders/`, `weather/`, `places/`,
  `sums/`, `sports/`, `shows/`, `mcp/`,
  `notifications/`, `schedules/`, `voice/`, `web/`, `uploads/`, ...), each with its `routes.ts`, store and
  tools. `app.ts` mounts routes, `routes.ts` lists the signed-in ones, `chat/route.ts` runs
  replies (`startReply` is reused by schedules and voice), `agent/instructions.ts` is the
  system prompt.
  A toolset registered with a `summary` is left out of the prompt until Alfred loads it
  with `use_tools` (`agent/toolsets.ts`); give every new service one.
  `skills/` holds markdown-only skills.
- `apps/web`: Vite, React 19, Tailwind v4, Motion, TanStack Query, zustand, sonner,
  assistant-ui, cmdk. `src/features/<feature>/` per feature (trips are the one with
  pages of their own, at `/trips`), `src/runtime/` for the
  assistant-ui adapters, `src/app/` for the shell. `public/sw.js` is the service worker
  (push, share target). Playwright tests are in `e2e/`.
  A settings page has its name, icon and search words in `features/settings/pages.ts`, which also
  puts it in a group; its status in the list is in `SettingsList.tsx`. Keep its intro to one line,
  with the rest in `more`, and its forms closed until asked for (`OpensForm`, `Fold`).
  Motion is mostly CSS in `styles/globals.css` (`cascade`, `page-in`, `bar-fill`, the room's
  light), as "Calm the animations" turns that off by itself. Lists whose rows come and go take a
  ref from `useLivelyList`.
  `src/components/ui` (shadcn) and `src/components/assistant-ui` started as copies from
  those projects; add a part back from there when it's needed.
- `packages/shared`: types and names shared by both apps.
- `home-assistant/custom_components/alfred`: the Home Assistant integration that makes
  Alfred HA's conversation agent (Python; copied into HA's `config/custom_components`).
- `android/`: the Android app that makes Alfred the phone's assistant. Plain Kotlin and XML views, no
  AndroidX. Built and published by `.github/workflows/android.yml`; the signing key is a GitHub
  secret, never in the repository.
- `deploy/`: install script, self-update (`update.sh`), systemd units, Docker Compose, Caddy and env examples.

## Checks

Run all of these before you commit. From the root:

```bash
pnpm exec biome check .
```

```bash
cd apps/server && npx tsc --noEmit -p . && npx vitest run
```

```bash
cd apps/web && npx tsc --noEmit -p . && npx vitest run
```

Browser tests run against the built app and the fake model, one worker, shared state:

```bash
cd apps/web && pnpm exec vite build && E2E_PORT=4198 pnpm exec playwright test --trace off --reporter line
```

Each run starts its own server and data folder, so parts can run at once on their own ports:
add `--shard=1/3 --output=/tmp/pw1` with `E2E_PORT=4191`, and so on.

The Home Assistant integration has its own tests. In a Python 3.13 virtualenv with
`pytest-homeassistant-custom-component` installed:

```bash
cd home-assistant && python -m pytest -q
```

The Android app needs JDK 21, Gradle 8.14 and the Android SDK (`ANDROID_HOME`):

```bash
cd android && gradle testDebugUnitTest assembleDebug
```

The fake iCloud (`testing/fake-imap.ts`) takes the password "good-pass-word".

The fake model (`apps/server/src/testing/fake-script*.ts`, `mock-model.ts`) answers set
phrases: "slow", "take your time", "think", "stubborn", "lost in thought", "get stuck"
(a reply that never ends), "markdown", "write it out", "remember ...", plus Google
phrases in `fake-script-google.ts`, home phrases in `fake-script-home.ts`, and so on. Server
tests that need the home or Google tools must `import "../tools"`. With
`ALFRED_FAKE_MODEL=1` the whole app runs without Ollama, Google or Home Assistant.

## Versions

The version comes from git when the server is built (`apps/server/tsup.config.ts`): the last merged
pull request, then the commits after it. Settings, About and the update notification show it with
the pull requests' titles, so write titles that tell the owner what changed.

## Rules that stay

- **Approvals.** Sending, replying to or changing mail, and changing the calendar, ask
  first. Deleting a Google task asks first. In Home Assistant only locks, the alarm,
  garage doors and automations that touch them ask. In Proxmox, shutting down, stopping and
  rebooting ask; status, starting and backing up run. Google Drive is only read. Removing a
  whole trip asks; reminders and upkeep don't. Other MCP
  servers: reads run, actions ask. Robinhood asks for nothing (the owner's choice). Over voice, the owner
  approves by saying yes or no.
- **When in doubt, ask.** The owner wants details confirmed, not guessed: when sources disagree
  or something is missing, Alfred asks, and changes nothing until it's answered.
- **Secrets.** Never commit `.env*` (except `.env.example`), `deploy/alfred.env`,
  `deploy/Caddyfile` or any key. Tokens and passwords are encrypted at rest and never
  sent to the browser. The voice key is stored hashed and shown once.
- **Privacy.** Committed docs use `example.com` and placeholder addresses, never the
  owner's domain, IP addresses or email.
- **Read-only.** The Portfolio Dashboard repo is read-only from here.
- **Install script** checks for node and pnpm only; it installs no system packages.
- **Tests.** The settings e2e must not change the password or sign anyone out, and must
  put shared settings back. No skipped or disabled tests to get green.
- **Words in the UI.** Plain sentence case. No all-caps labels, no strings joined with
  middle dots, no arrows on links or buttons. Errors say what happened and what to do.
- **Screenshots** only when they check something; none just for documentation.
