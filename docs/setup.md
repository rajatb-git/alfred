# Setting up Alfred

Alfred runs as one service: a server that also serves the chat app. It needs
[Ollama](https://ollama.com) for its models, which can run on the same machine or another
one on your network.

There are two ways to run it:

- **On a Proxmox LXC (or any Debian or Ubuntu machine)** with `deploy/install.sh`, which
  builds Alfred and runs it as a systemd service. You install Node.js and pnpm first.
- **With Docker Compose**, which runs Alfred and a SearXNG for web search.

## Before you start

- **A container or machine.** For Proxmox, a Debian 12 or Ubuntu 24.04 LXC with 2 cores,
  2 GB of memory and 8 GB of disk is plenty for Alfred itself. Ollama and its models need
  far more, and a GPU helps; many people run Ollama in its own LXC or VM.
- **Ollama, reachable from Alfred.** If it runs on another machine, start it there with
  `OLLAMA_HOST=0.0.0.0` so it listens on the network. Once Alfred is running, give it
  Ollama's address in Settings, Models, under **Change address**, such as
  `http://192.168.1.50:11434`. It takes effect at once and is kept.
- **At least one model that can use tools.** Research, mail, the calendar and the house
  all work through tools. In the app, the model picker marks which models can use tools,
  see pictures and think. For example, `qwen3` uses tools and thinks, and
  `mistral-small3.2` uses tools and sees pictures:

  ```bash
  ollama pull qwen3
  ```

## Install on a Proxmox LXC

In the container, as root, install what Alfred needs: git, curl, Node.js 26 or newer, and
pnpm. Skip any the container already has. Node.js from nvm is fine too. On Debian or
Ubuntu, without nvm:

```bash
apt-get update && apt-get install -y git curl
```

```bash
curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
```

```bash
apt-get install -y nodejs
```

```bash
npm install -g pnpm
```

Then get Alfred:

```bash
git clone https://github.com/rajatb-git/alfred.git /opt/alfred
```

```bash
cd /opt/alfred && ./deploy/install.sh
```

The script:

1. checks for Node.js, pnpm and curl, and if one is missing, says so and stops without
   changing anything;
2. builds Alfred in `/opt/alfred`, and copies the Node.js it used to
   `/usr/local/lib/alfred/node`. The service runs as its own `alfred` user, which can't see
   into `/root`, where nvm keeps Node.js. After switching Node.js versions with nvm, run
   the script again to copy the new one;
3. makes an `alfred` user, the data folder `/var/lib/alfred` and the settings file
   `/etc/alfred/alfred.env`;
4. starts the `alfred` service, and turns it on at boot;
5. prints the address to open and the **first-time setup code**.

Open the address, enter the setup code, and choose your password. The setup code is only
asked for once, so that only someone who can see the container can choose the password.
If you lose it before you've set the password, it's in:

- the service's log: `journalctl -u alfred | grep "setup code"`;
- the file `/var/lib/alfred/setup-code`.

Then set the rest in `/etc/alfred/alfred.env` (below), and restart:

```bash
systemctl restart alfred
```

### Updating

```bash
cd /opt/alfred && git pull && ./deploy/install.sh
```

Your settings, chats and connections stay as they are.

To have Alfred update itself whenever a pull request is merged to `main`, run this once:

```bash
cd /opt/alfred && git switch main && git pull && ./deploy/install.sh --auto-update
```

From then on the container looks for a new version every ten minutes; nothing has to reach it
from the internet. It builds the new version, waits up to ten minutes for a reply that's being
written, and restarts. If the new version doesn't build or start, it goes back to the one before,
and tries again only when `main` has something newer. You get a notification either way.

Whatever is merged to `main` then runs on your container as root, so only merge what you trust. It
won't update a copy that's on another branch or has files changed by hand.

To see what it did:

```bash
journalctl -u alfred-update
```

To turn it off:

```bash
systemctl disable --now alfred-update.timer
```

### The command line

`install.sh` adds an `alfred` command for the things you can't do from the app:

```bash
alfred set-password
```

```bash
alfred logout-everywhere
```

## Settings

Everything is in `/etc/alfred/alfred.env` (or `deploy/alfred.env` with Docker). The file
explains each line; these are the ones to look at first.

| Setting                                            | What it's for                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`                                       | The address you open Alfred at. `install.sh` fills in the container's own. Use the `https://` address if you put Alfred behind HTTPS. |
| `OLLAMA_URL`                                       | Where Ollama is, such as `http://192.168.1.50:11434`. An address set in Settings, Models wins over this one.                          |
| `DEFAULT_MODEL`                                    | The model new chats start with. You can also pick it in the app.                                                                      |
| `SEARXNG_URL`, `BRAVE_API_KEY` or `TAVILY_API_KEY` | Web search. One is enough.                                                                                                            |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`         | Gmail, Calendar, Tasks and Drive. Settings, Accounts walks you through making them.                                                   |
| `TRUST_PROXY`                                      | `1` only behind a reverse proxy. See below.                                                                                           |

### Web search

Alfred searches the web through one of:

- **SearXNG**, which you run yourself and which costs nothing. It must have its JSON
  format turned on (`search.formats` includes `json` in its `settings.yml`). Docker
  Compose sets one up for you; if you already run one, set `SEARXNG_URL` to it.
- **Brave Search** or **Tavily**, with an API key from either.

Without one of these, Alfred searches only Wikipedia, though it can still read any page you
give it.

## Reaching Alfred

### On your network, or over Tailscale

Open `http://<the container's address>:4111`. With Tailscale in the container, its
Tailscale address or MagicDNS name works the same way; set `PUBLIC_URL` to the address
you use most.

Google only sends you back to Alfred after sign-in at an `https://` address or at
`localhost`. On a plain network address, Settings, Accounts explains this and gives you
the exact SSH tunnel command, so connecting Google still works.

### On your own domain, with HTTPS

Put [Caddy](https://caddyserver.com) in front of Alfred; it gets the certificate by
itself. The domain must point at the machine Caddy runs on, with ports 80 and 443 open.

1. Install Caddy (for Debian and Ubuntu, see
   [Caddy's install page](https://caddyserver.com/docs/install#debian-ubuntu-raspbian)).
2. Put this in `/etc/caddy/Caddyfile`, with your domain:

   ```
   alfred.example.com {
   	reverse_proxy 127.0.0.1:4111
   }
   ```

3. In `/etc/alfred/alfred.env`, set `PUBLIC_URL=https://alfred.example.com` and
   `TRUST_PROXY=1`.
4. Reload both:

   ```bash
   systemctl reload caddy && systemctl restart alfred
   ```

`TRUST_PROXY=1` lets Alfred read each visitor's own address from the proxy, so that the
lockout after five wrong passwords applies to the right person. Only set it behind a
proxy: without one, anyone could send a made-up address and dodge the lockout.

## Docker Compose

From the `deploy` folder:

```bash
cp alfred.env.example alfred.env
```

In `alfred.env`, set `PUBLIC_URL`, and `OLLAMA_URL=http://host.docker.internal:11434` for
Ollama on the same machine (or its address elsewhere). Compose already points Alfred at
its SearXNG. Then:

```bash
SEARXNG_SECRET="$(openssl rand -hex 32)" docker compose up -d --build
```

The setup code is in the log:

```bash
docker compose logs alfred | grep "setup code"
```

After changing `alfred.env`, run this again, as a restart alone doesn't read it:

```bash
docker compose up -d alfred
```

To update:

```bash
git pull && docker compose up -d --build
```

For a forgotten password:

```bash
docker compose exec alfred node dist/cli.js set-password
```

For HTTPS on your own domain, copy `Caddyfile.example` to `Caddyfile` and put your
domain in it, set `PUBLIC_URL` to the `https://` address and `TRUST_PROXY=1` in
`alfred.env`, and start with `--profile https`. Port 4111 stays open on your network
too; with `TRUST_PROXY=1`, change its line in `docker-compose.yml` to
`"127.0.0.1:4111:4111"` so the only way in from outside is through Caddy.

## Connecting things

All of this happens in the app, under Settings:

- **Google accounts:** as many as you like. It walks you through making a Google client ID
  first. Alfred can search and read each account's Drive and contacts, but not change them. If
  you connected Google before those were added, turn on the **Google Drive API** and the
  **People API** (contacts) for the same project in the
  [Google Cloud console](https://console.cloud.google.com/apis/library), then press
  **Reconnect and tick it** under each account.
- **iCloud Mail:** at [account.apple.com](https://account.apple.com/account/manage), open
  App-Specific Passwords (it needs two-factor sign-in), make one named Alfred, and paste it in
  Settings, Accounts with your iCloud address. Alfred can only read it: it can't send from iCloud
  or change anything there. Changing your Apple password ends it, and then you're notified.
- **Connections, Maps and places:** one Google key for drives with traffic, places near you and
  what YouTube says about a video. In your Google Cloud project:
  1. Turn on billing, and the
     [Routes API](https://console.cloud.google.com/apis/library/routes.googleapis.com), the
     [Places API (New)](https://console.cloud.google.com/apis/library/places.googleapis.com) and the
     [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
  2. Make an API key limited to those three, and add it here.

  Each month Google gives 5,000 drives with traffic and 1,000 place searches for free (December
  2026), and charges past that. The key only works for what's turned on; Alfred says which one
  Google is missing. "How long to drive to work?" uses the zone called Work in Home Assistant.
- **Connections, Home Assistant:** its address and a long-lived access token. Make the
  token in Home Assistant under your profile, then Security, as an administrator, so
  Alfred can see rooms and automations. Locks, the alarm and garage doors always wait for
  your OK; everything else happens straight away.
- **Connections, Proxmox:** your server's address and an API token. See
  [Proxmox](#proxmox) below.
- **Packages:** turn on **Track packages from my email** once a Google account is connected.
  Alfred reads your shipping emails every half hour and notifies you when something is
  delivered, on each device that has notifications on.
- **Bills:** turn on **Find my bills and subscriptions in my email** once a Google account is
  connected. The model on your own server reads your billing emails; nothing about them leaves it.
  The first look goes back 100 days, and 400 for yearly plans, so it can keep the model busy for a
  while. After that it looks every half hour. Alfred can't pay or cancel anything.
- **Spending:** Settings, Spending shows what your cards were used for, through
  [Plaid](https://plaid.com). Make a free Plaid account, ask for the Trial plan (US and Canada, 10
  connections, and removing one doesn't give it back), and paste the client ID and the Production
  secret from Keys. Then connect each card: you sign in on Plaid's page, and nothing has to reach
  Alfred from the internet. Plaid sees your transactions; Alfred only asks to read them. Some
  banks, Capital One among them, want you to sign in again once a year, and you're notified when
  one does. Capital One doesn't share purchases until they've settled. The same page lists what's worth a
  look: double charges, subscriptions that send no email, and refunds that didn't come.
- **Returns, Tax forms** and **Unanswered email:** each has its own page and switch, and reads your
  email every half hour with the model on your own server. The first look at tax forms goes back a
  year, to see who sent you one last season.
- **Today**, above Trips in the chat list: your day on one page, from everything that's connected.
  Its switch at the bottom also sends it as a notification at the time you pick.
  Two more switches there: **when to leave** for events with an address needs Home Assistant and the
  Google Maps key, and sends the address to Google; **birthdays** come from your Google contacts.
- **Your week in money**, from the button on Today: what each account did, what you spent and which
  bills are due. The accounts come from the Portfolio Dashboard. Alfred notes what each is worth
  every day, so the first comparison comes after a week. Its switch sends it on Sundays at 9.
- **Home habits:** needs Home Assistant with its logbook, and a token from an administrator. Alfred
  looks through two weeks of what you did yourself, and offers to automate what you do at about the
  same time most days. The automations are ordinary ones in Home Assistant.
- **When Alfred reads an email wrongly**, press the thumbs-down ("Wrong" on a phone) beside the bill, return, tax form or
  unanswered email. It goes off the list, and stays under **What you said was wrong** on that page,
  where you can undo it or say which part was wrong.
- **Models, Check-up:** tries a model on about 50 everyday requests and sample emails, on pretend
  accounts in a process of its own. Run it before you switch models. **Save the results** makes a
  file to share when something should be put right.
- **Manuals and upkeep:** add something you own with its make and model, and Alfred finds the
  manual, or add a PDF. Or ask in a chat: "Save the manual for my Breville BES500 espresso
  machine". Finding one online needs a search engine (SearXNG, Brave or Tavily) set up. Under
  **Upkeep**, add what comes round, such as descaling, or see what the manual asks for.
- **Trips**, in the chat list: add a trip, or turn on **Find my trips in my email and
  calendar** once a Google account is connected. Alfred compares the two, and asks you under
  **Please check** when they disagree or something is missing. **Build the page** has Alfred write a page for it. For that it
  sends the destination and dates to Open-Meteo for the weather, and the destination to
  Wikipedia for a photo and to your search engine; nothing else about you or your bookings.
- **Weather** needs nothing set up. Without a place in the question, it's for where Home Assistant
  says you are, so your location (to about a kilometre) goes to Open-Meteo, and to the US
  National Weather Service for alerts.
- **Sums, currencies, the time elsewhere and sports** need nothing set up. Currency rates come from
  frankfurter.dev, places from Open-Meteo, and scores from ESPN.
- **On the day of a trip**, in the trip's **On the day** page. It works without any of these, but
  each adds something:
  - _Traffic and when to leave:_ connect Home Assistant, which needs your phone's app allowed to
    share its location, linked to you under People. Alfred looks there for the name in
    `OWNER` in `apps/server/src/home/owner.ts`. Then add a
    Google key under **Connections, Maps and places**, as above. Alfred asks Google about 20
    times an hour while the page is open.
  - _Delays, gates and bag belts:_ make a Personal account at
    [FlightAware AeroAPI](https://www.flightaware.com/commercial/aeroapi/) and add its key
    under **Connections, Flight status**. Check its page for what's free; past that it charges
    for each look. Alfred looks about 70 times for each flight, from a day before, and every
    five minutes at most while the page is open.
  - _Notifications of a new departure time or gate, or a cancelled flight:_ these need the
    FlightAware key, and notifications turned on for your phone (Settings, Notifications).
  - _Without signal:_ open the trip's day page once before you go. The phone then keeps it
    and its boarding passes, until you sign out. This needs https.
  - What leaves your server: the flight number and date go to FlightAware, the airline's code to
    adsbdb.com, the flight number or the plane's registration to adsb.lol, and the airport to
    securitywaittimes.com. Where you are and where you're going go to Google. The airports go to Open-Meteo, the US
    National Weather Service and aviationweather.gov for the weather. Your name, confirmation number and boarding passes go nowhere.
- **Connections, Films and series:** for the page **What to watch**. Make a free account at
  [TMDB](https://www.themoviedb.org/signup), ask for a key for personal use under
  [Settings, API](https://www.themoviedb.org/settings/api), and paste the **API Read Access Token**,
  the long one. Then add a few you've seen on the page, or tell Alfred, and say which ones you loved:
  that's what his recommendations go by. Pick your streaming services at the bottom of the page.
  What leaves your server: the titles you look for and what's on your list go to TMDB.
- **Connections, MCP servers:** any server that speaks MCP over HTTP. Tools that only
  read run straight away; anything else waits for your OK. To change that for one tool,
  open **Choose tool by tool** under the server.

### Proxmox

Alfred can say what's running, how full the storage is and when each machine was last
backed up, start a machine, and back one up. Shutting down, stopping and rebooting wait for
your OK.

1. In Proxmox, open your server, then **Shell**, and make a user for Alfred with only the
   permissions it needs:

   ```bash
   pveum role add Alfred --privs "Sys.Audit VM.Audit VM.PowerMgmt VM.Backup Datastore.Audit Datastore.AllocateSpace"
   ```

   ```bash
   pveum user add alfred@pve
   ```

   ```bash
   pveum acl modify / --users alfred@pve --roles Alfred
   ```

   ```bash
   pveum user token add alfred@pve alfred --privsep 0
   ```

   The last one prints the token's secret, once. Copy it.
2. In Alfred, open Settings, Connections, **Connect Proxmox**. Enter the address you open
   Proxmox at, the token ID `alfred@pve!alfred`, and the secret.

Good to know:

- **The certificate.** Proxmox makes its own, so Alfred remembers the one it sees when you
  connect and trusts only that. Proxmox renews it about every two years; Alfred then says
  the certificate changed, and saving the connection again trusts the new one.
- **Backups.** Proxmox's permission to make backups also allows deleting them, and
  restoring one over an existing machine. Alfred has no tool for either, but someone who
  got hold of the token could.
  To cut the token off, remove it in Proxmox under Datacenter, Permissions, API Tokens.
- **Alfred's own container.** Before switching it off, Alfred warns that it will go quiet.
  It knows its container by the name being the same as its hostname, so it can't tell when
  it runs in Docker.

### Portfolio Dashboard

Portfolio Dashboard's MCP server lets Alfred answer from your holdings, accounts, gains,
taxes and alerts, and record trades, notes and alerts when you ask.

1. In Portfolio Dashboard, open Settings, AI Agent, Agent Access (MCP). Make an access
   key, copy it (it's shown once), and turn the server on.
2. In Alfred, open Settings, Connections, and add an MCP server:
   - **Address:** `http://<dashboard-host>:3001/mcp` for the backend, or
     `http://<dashboard-host>:3000/api/mcp` through the web app.
   - **Token:** the access key.
3. That's all: it's on in every chat. Switch it off for a while from the tools menu in the
   composer.

Questions such as "what is my portfolio worth?" run without asking. Recording a buy, sell
or cash movement, and changing alerts, notes, rebalance targets or the IPO watch list, wait
for your OK. So do `call_api` and `simulate_trade`; if you'd rather they didn't, set them
to **Never asks** under **Choose tool by tool**.

### Robinhood

Robinhood's agentic trading lets Alfred trade for you in an account of its own. Robinhood
keeps that account apart from your others: Alfred's orders only go there, so the money you
put in it is all Alfred can trade with.

1. In the Robinhood app, set up the account for agentic trading and put in the amount you
   want Alfred to have.
2. In Alfred, open Settings, Connections, and add an MCP server:
   - **Name:** Robinhood
   - **Address:** `https://agent.robinhood.com/mcp/trading`
   - **Token:** leave it empty.
3. Robinhood only sends a sign-in back to the apps it knows and to `localhost`, even when
   Alfred has its own `https://` address. At any other address its page ends in an internal
   error. So open Alfred at localhost for this step, through an SSH tunnel to its container:

   ```bash
   ssh -L 4111:localhost:4111 root@<alfred's address>
   ```

   Leave it running, open `http://localhost:4111` and sign in to Alfred.
4. In Settings, Connections, press **Sign in to Robinhood**. Robinhood's own page opens; sign
   in there and allow Alfred. You come back to Settings, signed in, and can close the tunnel.
   Alfred keeps the sign-in encrypted and renews it itself, so you only do this again if
   Robinhood signs Alfred out.
5. Under **Ask before acting**, choose **Never** so Alfred trades without waiting for your
   OK. Choose **When it matters** instead if you'd like to approve each order.

## Alfred as your voice assistant

Home Assistant's voice assistant can send what you say to Alfred and speak Alfred's answer,
in place of a smart speaker's own assistant. Alfred can then use everything it's connected to:
mail, calendar, tasks, the portfolio, the web and your home.

1. In Alfred, open Settings, Connections, **Voice assistant**, and press **Make a key**. Copy
   the key; Alfred shows it only once.
2. Copy the `home-assistant/custom_components/alfred` folder from this repository into Home
   Assistant's `config/custom_components` folder (with the File editor or Samba add-on, or
   `scp`), so you have `config/custom_components/alfred/manifest.json`. Restart Home Assistant.
3. In Home Assistant, Settings, Devices & services, **Add integration**, pick **Alfred**, and
   enter Alfred's address (as Settings shows it) and the key.
4. In Settings, Voice assistants, open your assistant and set **Conversation agent** to
   **Alfred**. Leave **Prefer handling commands locally** on: Home Assistant then switches
   lights and the like itself, at once, and passes everything else to Alfred.

Each conversation is kept in Alfred, folded away under **Voice chats** below your chats. The
button beside one moves it into the list. Answers are kept short and plain, as they're spoken. When
something needs your OK (locks, the alarm, garage doors, sending mail), Alfred asks out loud and the voice
assistant listens for your answer: a plain "yes" does it, anything else doesn't. Anyone who can
talk to the voice assistant can say yes.

To stop it, press **Remove the key** in Alfred, or remove the integration in Home Assistant.

## Alfred on your phone

Alfred comes to an Android phone in two ways that work side by side: the web app on your home
screen, for chats and notifications, and an app that makes him the phone's assistant.

### As your phone's assistant

The app in `android/` takes Gemini's place on the power button or the swipe from a corner, and can
listen for "Hey Alfred". You talk, he answers out loud, and "navigate to home" starts Google Maps.
It needs Android 12 or later, and an address for Alfred that your phone can reach where you are.

**Once, before the first version:** the app is built on GitHub after each change is merged, and
signed with a key of your own, as a phone only takes updates signed with the same key. Make the key
on any computer with OpenSSL, such as Alfred's container:

```bash
openssl req -x509 -newkey rsa:4096 -nodes -days 36500 -subj "/CN=Alfred" -keyout key.pem -out cert.pem
```

It asks for a new password next. Choose one and keep it:

```bash
openssl pkcs12 -export -name alfred -inkey key.pem -in cert.pem -out alfred.p12
```

```bash
openssl base64 -A -in alfred.p12; echo
```

On GitHub, open the repository's Settings, Secrets and variables, Actions, and add two repository
secrets: `ANDROID_KEY`, with the long line that was printed, and `ANDROID_KEY_PASSWORD`, with the
password. Copy `alfred.p12` to where you keep your backups, and delete the two `.pem` files. Without
that file a new version can't update the app, and you'd have to remove it and install it again.

Then have GitHub build the app: open the repository's **Actions**, **Android app**, and press **Run
workflow**. After about five minutes there's a first release. From then on, each merge that changes
the app builds the next one.

**On the phone:**

1. In the browser, open Alfred's Settings, Connections, **Alfred on your phone**, and press **Get
   the app**, which is about 125 MB. Open the file and allow your browser to install it when Android
   asks. If you have a trial copy of the app, remove that first.
2. Back on that page press **Connect a phone**, then **Finish in the app**, and **Connect**.
3. In the app, allow the microphone, and notifications, as he leaves a note there when something went
   wrong.
4. Press **Choose** and pick Alfred assistant as the digital assistant app. If holding the power button
   opens something else, set the button to the digital assistant too. On a Pixel that's under
   Settings, System, Gestures, **Press & hold power button**; on a Samsung under Settings, Advanced
   features, Side button. If yours can't, swipe up from a bottom corner instead.

That's all he needs, and the top of the app says when he's ready. The rest is what he may do, from
top to bottom in the app:

- **Listen for "Hey Alfred":** never, while the screen is on, while charging or connected to your car,
  or always. Say it and wait for the beep, as he misses what you say before it. Listening keeps the phone awake, so more of it uses more battery. For the car, Android
  asks to let Alfred find nearby devices, to know which is a car. The app says whether he's listening.
- **Answer while the phone is locked:** off, he asks you to unlock it first, and only says who wrote
  when a message comes in. On, anyone holding your phone can ask him about your mail, calendar and
  home. Either way, what needs your OK or opens another app waits for you to unlock the phone:
  directions, calls, texts, alarms, timers and music.
- **Calls and texts:** without these he opens the call or the text, and you press the button.
- **Your messages:** he tells you who wrote and what it's about in a sentence, and answers for you. Ask
  "What does it say?" to hear it as it was written. He can also tell of new ones by himself: never,
  through your car, headphones or a speaker, or always. He leaves out muted chats, and stays quiet
  during calls and do not disturb.
- **Let him see your screen:** to ask about what's showing. Android has switches of its own for this
  beside the choice of assistant, for the text and a screenshot, which are normally on.
- **Do not disturb:** he turns it on and off.

#### What you can ask for

- "Navigate to home", or to any place or address. Home and work are your zones in Home Assistant.
  He can't stop directions once they run, so he opens Maps for that.
- "Call Priya", "Text Sam I'm running late". He finds people in your Google contacts, and asks when a
  name fits several. "Call 911" opens the dialer at once, even without a connection to Alfred, and you
  press the call button, as Android wants. Texts are SMS, unless you say WhatsApp.
- "Send Dave a WhatsApp saying happy birthday". He opens WhatsApp on Dave's chat with the message
  written, and you press send, as WhatsApp lets no other app do that. If the number has no country code
  in your contacts, he takes your SIM's country. He can't call on WhatsApp.
- "Set an alarm for 6:30 on weekdays", "Ten minute timer for the pasta". They're in the phone's own
  clock. Android lets no other app change or cancel them, so he opens the clock for that. For once on
  a later day he offers a reminder instead.
- "Play Miles Davis" in YouTube Music, or in the phone's usual music app without it. "Pause", "Next".
- "Any new messages?", "Tell Sam I'm on my way". He answers in the app the message came from, such as
  WhatsApp, while it's still among your notifications. In a group he answers when you name the group,
  or after he read its message out, and says that everyone there will see it.
- "What's this?", "Is this place any good?", "Navigate here", about what was showing when you opened
  him. Banks and other apps can hide their screens.
- "Open WhatsApp", "Volume to 40", "Turn on the flashlight", "Do not disturb on".
- Everything you can ask him in the chat: your calendar, mail, home, trips and reminders.

**Saying yes and no.** He reads back what he's about to send, book or change, and waits. A yes in your
own words does it, such as "yes, send it to Sam". "Yes, but make it 7" gets you a new one to say yes
to, and silence is a no. To stop him, tap him or press the button while he's thinking or talking, and
say "cancel"; he can't hear you while he speaks. Lights and the like go on at once, so for those he
tells you if it was too late. A low tone every few seconds means he's still thinking.

Press the volume buttons while he's open to change how loud he is. Since Android 17 that's a volume of
its own, apart from the music's.

After a message he read out by himself, he takes an answer to it and nothing else. He closes by
himself 20 seconds after his last word, or as soon as nobody answers a message he read out.

**What leaves the phone.** What you say is turned into text by the phone's own speech recognition, on
the phone where it can, and otherwise by Google's. "Hey Alfred" itself is always heard on the phone.
Your notifications go to your own Alfred each time you talk to him, and are kept only when you ask
about them. Your screen goes there only when what you say may be about it, and he keeps what he
answered, not the picture.

#### If something's in the way

- **The phone won't install it.** On a Samsung, turn off **Auto Blocker** under Settings, Security and
  privacy, and turn it on again afterwards. If Google Play Protect refuses with no way on, install it
  from a computer: turn on **USB debugging** on the phone (it's in Developer options, which appear once
  you've tapped **Build number** seven times under About phone), get Google's
  [platform tools](https://developer.android.com/tools/releases/platform-tools) on the computer,
  connect the two with a cable, and run `adb install alfred.apk` beside the downloaded file.
- **Unverified developer.** Google is bringing in a check on who made an app, worldwide during 2027.
  If your phone starts refusing Alfred or his updates for that, install over USB as above, which
  isn't checked, or turn on **Allow apps from unverified developers** in Developer options, which
  takes a day the first time. Google also has a
  [free account](https://developer.android.com/developer-verification) for your own phones.
- **"App not installed", over a trial copy.** The versions GitHub builds are signed with your own key,
  and a trial copy with another, so Android won't put one over the other. Remove the trial copy,
  install the new one, and do steps 2 to 4 and the permissions again. Your chats are on your server,
  so they stay.
- **"Restricted setting"**, which Android 13 and later may say for messages, and Android 15 for texts.
  Try once, so Android refuses. Then press **Alfred's page in Android** at the bottom of the app,
  choose **Allow restricted settings** from its menu, and try again.
- **"He isn't answering"** at the top of the app: what's wrong is under Connection. If Alfred's address
  changed or the key was ended, press **Connect a phone** in his Settings again, on the phone.
- **"Hey Alfred" isn't heard:** the app says whether he's listening. Some phones stop apps to save
  battery; set Alfred assistant's battery use to unrestricted in Android's settings. In a loud car he
  hears his name badly, so use the button.
- **Nothing happens when you hold the power button.** Restart the phone first: once an assistant has
  crashed twice in a row, some Android versions don't open it again until then. Then open his app. What
  it says under **Your phone's assistant** is what to do next. If it goes on, press **Send what
  happened** at the bottom: it has when he was called, when he ended and why, and never what you said.
- **He stopped being the assistant.** After a force stop of Alfred or of the phone's speech app, some
  Android versions no longer run him. His app says so: choose another assistant, then him again.
- **A new version:** Alfred asks GitHub every six hours while a phone is connected, and sends one
  notification for each new version. **Alfred on your phone** in his Settings and the bottom of the app
  say so too. Press **Get the app** there on your phone, or **Get the newest version** in the app, and
  open the file. It installs over the old one and keeps everything; nothing installs by itself.

**To undo it or change phones:** **Change** under your phone's assistant gives the power button back to
Gemini, and **Disconnect** forgets Alfred's address and key. If you lose the phone, **Disconnect the
phone** in his Settings ends its key at once. A new phone is set up from step 1; connecting it
disconnects the old one.

### On your home screen

1. Open Alfred in Chrome at its HTTPS address, then **Add to home screen** from Chrome's
   menu. If Alfred is already there from before this version, remove it and add it again,
   so Android picks up the shortcuts and sharing.
2. **Talk to Alfred:** touch and hold Alfred's icon. **Talk to Alfred** opens a new chat
   and starts talking hands-free; **New chat** opens one ready to type. Drag either one onto the
   home screen to keep it a tap away. The first time, allow the microphone when asked. If he stays
   silent, tap him once: Chrome only lets a page speak after a tap. In the app, the gold button in
   the empty message box does the same. "That's all" ends it.
3. **Share to Alfred:** in any app, Share, then Alfred. Text, links, photos and documents
   land in a new chat's message box, for you to add a question and send.
4. **Side button:** if your phone can open an app from the side button (on Samsung,
   Settings, Advanced features, Side button, Double press), pick Alfred there.

## Notifications

Alfred sends its own notifications to its app on your phone. It can also listen to the
MQTT broker that Frigate and the Portfolio Dashboard publish to, and pass on only what
matters, rewritten if that helps.

### On your phone

Push needs Alfred on HTTPS (see "On your own domain, with HTTPS"); browsers don't allow
it over plain `http://` on your network.

1. On your Android phone, open Alfred in Chrome, then **Add to home screen** from Chrome's
   menu.
2. Open Alfred from the home screen, go to Settings, Notifications, and turn on **Get
   notifications on this device**. Allow notifications when Android asks.
3. Press **Send a test**. A tap on a notification opens what it's about.

Do this on each phone or computer that should get them.

### Frigate and the Portfolio Dashboard

1. In Home Assistant, the Mosquitto add-on is the broker. Make a Home Assistant user for
   Alfred (Settings, People, Users) so it has its own user name and password.
2. In Alfred, open Settings, Notifications, and press **Set up the broker**:
   - **Broker address:** `mqtt://<home assistant address>:1883`
   - **User name** and **Password:** the user you just made.
   - **Home Assistant phone:** only if you want some notifications through Home
     Assistant's app as well, for example `mobile_app_your_phone`. Leave it empty to use
     the one Alfred finds.
3. Add the sources:
   - **Add Frigate** listens to `frigate/reviews`.
   - **Add Portfolio Dashboard** listens to `portfolio-dashboard/#`.
   - **Add another topic** for anything else that sends plain text or JSON.
4. Write each source's rules in plain words, such as "People at the door matter at any
   hour; cars and animals don't." Alfred follows them and uses its own judgement for
   the rest: it drops what doesn't matter, rewrites what's unclear, and sends the rest as
   it came.
5. Paste a real message under **Try a message** to see what Alfred would do. It sends it
   for real. **What came in** lists each notification with what Alfred did and why.
6. Turn off the Home Assistant automations that sent these to your phone, or they'll
   arrive twice.

Frigate's notifications show the snapshot. Alfred fetches it through Home Assistant, so
Home Assistant needs to be connected in Settings, Connections, with its Frigate
integration. The picture is kept with Alfred's uploads, and the phone fetches it signed in.

If Alfred can't reach the model (Ollama is down, or busy for more than a minute), it sends
the notification as it came, so nothing is lost.

## Reminders and scheduled prompts

"Remind me at 6 to take the bins out" works in a chat or out loud, and so does "every weekday at
7, tell me what's on today". Both show in Settings, Reminders and schedules. They reach you as
notifications, so turn those on for your phone first.

A scheduled prompt runs a prompt on a schedule: every day, on weekdays, once a
week or every hour. Each run starts a new chat with all of Alfred's tools and sends the
answer as a notification; a tap on it opens the chat. Anything that would wait for your OK
in a chat waits here too, and the notification says so.

Turn on **Only notify me when something needs me** for a prompt such as "anything I should
know about today?". Alfred then judges each answer and sends it only when something in it
needs you, shortened if that helps; otherwise the answer waits quietly in its chat.

Times follow the time zone of the browser you saved the prompt from. **Run now** runs a
prompt straight away, to try it. A run missed while Alfred was off happens once when it
starts again.

## Backups

Everything Alfred knows is in `/var/lib/alfred` (with Docker, the `alfred-data`
volume), and its settings are in `/etc/alfred/alfred.env`. Back up both. The data folder
holds `secret.key`, which encrypts the Google and Home Assistant tokens: without it,
you'd have to connect them again.

To copy the data folder safely, stop Alfred first:

```bash
systemctl stop alfred && tar czf alfred-backup.tgz -C /var/lib alfred /etc/alfred && systemctl start alfred
```

To put a backup back, install Alfred first, then in the folder with the backup:

```bash
systemctl stop alfred && tar xzf alfred-backup.tgz -C /var/lib alfred && tar xzf alfred-backup.tgz -C / etc/alfred && chown -R alfred:alfred /var/lib/alfred && chown root:alfred /etc/alfred/alfred.env && systemctl start alfred
```

## When something's wrong

Settings, Infrastructure shows how busy the container is, how full its disk is, what the
database and uploads take, what Ollama has in memory and what Alfred is connected to.
Turn on **Debug mode** there for a small panel with the live figures on every page.

- **Alfred doesn't start:** `journalctl -u alfred -n 50` shows why. A mistake in
  `alfred.env` is named there.
- **No models in the picker:** Alfred can't reach Ollama at the address shown in
  Settings, Models. Change it there if Ollama is on another machine. From the container,
  `curl <that address>/api/tags` should list the models.
- **Searches only find Wikipedia:** set one of the search settings above.
- **Forgot the password:** `alfred set-password`.
- **The phone app:** see “If something's in the way” under Alfred on your phone.
