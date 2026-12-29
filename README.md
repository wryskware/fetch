# Fetch

One assistant for all your coding agents. It puts them on the work, keeps them going, and brings you only what you alone can decide. **[See it, and try it in your browser](https://wryskware.dev/fetch/).**

![Fetch: a question about three night skies on a card, and at the side the projects with their topics, plans and agents](site/pictures/stage.webp)

It is young, and made for one person's setup so far.

## What it needs

- [Bun](https://bun.sh). For the demo, nothing else.
- [Corgi](https://corgi.computer), running. Fetch sees, starts, wakes and reaches agents only through it.
- Claude Code, signed in. Codex agents work too.
- Linux. A click on an agent chooses its pane in Corgi; on Hyprland it also brings the window to the front.

## Try the demo

```sh
git clone https://github.com/wryskware/fetch && cd fetch && bun install
./fetch --demo --open
```

A made-up game studio with a scripted assistant. Nothing real is read, sent or started.

## Run it with your own agents

1. Give Claude Code the mod, from this folder. With it, agents can ask you, report to you and show how far they are:

   ```sh
   claude plugin marketplace add ./
   claude plugin install fetch@fetch
   ```

2. Start Fetch, in a Corgi pane or any other terminal:

   ```sh
   ./fetch --live --open
   ```

3. Say what you want done. From here on it is real: Fetch starts agents and sends them your words.

Agents that ran before the mod was there get it with a right-click and "Restart". Codex gets the same tools from `./fetch mcp`, an MCP server, or from a shell: `./fetch ask`, `./fetch report` and the others, each with `--help`.

Ctrl+C stops Fetch, and your agents keep running. Only one live Fetch runs at a time. `./fetch --live --quiet` only looks, and sends, starts and stops nothing.

## Every day

| | |
|---|---|
| **Answer a card** | its number and Enter, or your own words. Alt+← and Alt+→ turn to the others |
| **Put it off** | "Not now" brings it back in the morning; the arrow beside it has other times |
| **More or less room** | Alt+↑ makes the card larger, Alt+↓ smaller |
| **Think first** | "New plan" under a project, or "Talk it over" on a card, opens a talk with a planner that builds nothing until you say so |
| **Talk to an agent itself** | at the top of a topic's chat, switch from "Fetch" to "Its agent" |
| **Everything else** | right-click a project, topic or agent: rename, archive, folders, restart. On a phone, press long |
| **How the talk is drawn** | Alt+1 to Alt+4: strings, a rope, a map of the day, or plain |
| **Commands** | `/model sonnet high` changes what Fetch itself thinks with. `/settings`, `/restart` |

Money, anything public and anything that can't be undone wait for your yes. Whether something is one of these is the model's judgement; how many agents one message can start is a fixed limit.

## On your phone and other computers

With [Tailscale](https://tailscale.com) on all of them, and MagicDNS and HTTPS certificates switched on in its admin console:

```sh
tailscale serve --bg 4747     # passes https://<computer>.<network>.ts.net on to Fetch, for your own devices only
```

Put that address under "Your other devices" in Settings, and choose "Sign in a device" for a code to type there. Never use Tailscale's Funnel for it: whoever is signed in to Fetch can have your agents do anything.

Notifications are switched on in Settings on the phone itself. An iPhone needs Fetch on its Home Screen first. They pass through the service of the browser's maker, encrypted.

## Settings

"Settings" on the page has most of them. All are in `~/.config/fetch/config.json`, written at the first live start; an edit counts from the next message.

| Setting | What it is |
|---|---|
| `assistant` | the Claude `model` and `effort` Fetch itself thinks with |
| `reader` | the same for what sorts agents' own messages. Left out, the assistant's |
| `summary` | the same for what sums up earlier reports. `null` switches it off |
| `agents`, `default` | what a new agent can run on; `for` says what each is good for, and Fetch chooses by it. `default` is the usual one |
| `planner` | the one of these that plans are made with. It has to be a Claude |
| `folders` | your own names for folders. Work can start in any other one too |
| `archiveDays` | after how many quiet days a finished topic puts itself away. `0` for never |
| `copies` | where copies of agents' pictures and films are kept (`folder`), and for how many `days` after you are done with them. `0` for good |
| `address` | the https address for your other devices |
| `updatesFrom` | the git remote new versions come from, such as `origin`. Left out, Fetch asks nobody |
| `adobeFonts` | the id of an Adobe Fonts project with Hobeaux and Aglet Sans, the fonts Fetch is drawn for. Left out, your computer's |
| `relay` | the address of a relay for web chats, if you run one |

A program that is no agent can report too, such as a backup that runs as a service. The topic's id is what the `topic` tool prints:

```sh
FETCH_PROGRAM="Backup" FETCH_TOPIC=20270101-abcde ./fetch report --priority high "Last night's backup failed"
```

## When something goes wrong

- **What happened** is in `~/.local/state/fetch/fetch.log`.
- **What Fetch keeps** is one database beside it, `fetch.db`, and the pictures. Copy the folder while Fetch is stopped, and you have a backup. `FETCH_STATE` and `FETCH_CONFIG` name other places.
- **"Fetch can't use port 4747"**: one is running already.
- **An agent has no tools for reaching you**: it was started before the mod. Right-click it and restart it.
- **A new version**: `git pull`, and the page offers it. It is tried first, so one that doesn't start leaves you with the Fetch you have.

## Working on it

[docs/design.md](docs/design.md) is the program, [docs/page.md](docs/page.md) the page, [docs/planning.md](docs/planning.md) planning threads, and [docs/roadmap.md](docs/roadmap.md) what comes later. [AGENTS.md](AGENTS.md) has the rules for changes.

```sh
bun run check     # types
bun run test      # everything under src
claude plugin test mod
```

## Licence

MIT, see [LICENSE](LICENSE). `web/marked.js` is [marked](https://github.com/markedjs/marked), also MIT, with its own notice at its top.
