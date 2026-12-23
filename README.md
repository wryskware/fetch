# Fetch

One assistant you talk to. It puts agents on the work, keeps track of it, and brings you only what you alone can decide.

Your agents are sessions of Claude Code and Codex in [Corgi](https://github.com/tals/corgi), a terminal for them. Fetch sees what each one does, passes your words on, starts new ones, and collects what they ask
and report. You talk to it on a page in your browser.

![Fetch: the main chat with a question, and projects with their tasks and agents at the side](docs/pictures/main.png)

It is young, and made for one person's setup so far.

## Try it

```sh
bun install
./fetch --demo --open     # a made-up world with a scripted assistant; nothing real is read, sent or started
./fetch --live --open     # your own agents: what you say here sends and starts for real
```

The demo needs [Bun](https://bun.sh) and nothing else. `--live` also needs [Corgi](https://corgi.computer) running, and Claude Code signed in: Fetch sees, starts, wakes and reaches agents only through Corgi, so without it nothing but the demo works. The page is served on this computer only, at an address with a key in it. Only one live Fetch runs
at a time. Going to an agent's window works on Hyprland; elsewhere its pane is chosen and you change to the window yourself.

## What it is like

- **You say it, it happens.** "Get agents on the sky and the big world" starts both, on a model and in a folder Fetch picks. Each thing it did is a line in the conversation; one it started has a Stop beside it.
- **It asks first** only when it isn't sure what you meant, or for money, anything public, or anything that can't be undone. Some limits hold whatever the model says, such as how many agents one message can start.
- **Work doesn't stand still.** When a job in labd ends and its agent slept through it, Fetch wakes the agent and tells it. Agents can hand any other waiting to Fetch as well, always with a latest time. One that stops with work left,
  and nothing that will move it on, is asked once to go on.
- **A topic isn't a queue.** New work that can go on beside what an agent is busy with gets another agent on the same topic, as a copy that knows everything the first one does or as a fresh one. You see a line for it and can undo it. The first agent brings the work together.
- **You see what is going on.** At the side are your projects, their topics, and under each topic its tasks and its agents: "3 of 7", what a running job has taken of its time, and what an agent is doing right now.
  A click on an agent takes you to it. An orange number shows where something waits for you.
- **One thing asks at a time**, on the one warm-coloured card, with its pictures side by side. Others wait behind it; Alt+← and Alt+→ turn to them. Pick an answer or write your own, and it goes straight to the agent.
  "Not now" puts a question off, "Close" puts it away for good. What you answered never comes back.
- **Agents at hand.** A click on an agent goes to it in Corgi. A right-click restarts it, now or when it is done, with the tools and the version installed by then; its conversation stays.
- **You arrange it.** Drag projects into your order, star what should stay on top, rename anything with a right-click, choose a project's folders there and join two projects, fold away the rest. "Clear up" lists the topics that went quiet and clears them in one go, together with their agents' tabs in Corgi. Write
  to one, and it is back with its agent.
- **You never have to pick the chat.** Say it in the main chat, and it is filed under the topic it is about. Each topic also has a chat of its own, with everything said, reported and decided about it.
- **The main chat shows its threads**, in four ways (Alt+1 to 4): strings from the topics at the side, one rope of topics, a map of the day, or only the messages.
- **A brief when you sit down**, if there is news. A refresh isn't sitting down.
- **Agents that ask without filing a question** are caught too: when one stops, a small separate step reads its last message.
- **Films, sound and pictures from agents play right there**, on the question or in the chat. A film or sound that an agent only names in its text plays there too, below the text. Other files are links. A picture opens large, to zoom and to move.
- **It can call you.** Switch on notifications and sounds under "Settings", and choose what for. They stay quiet while you look at the chat it is about, and Corgi doesn't ring for the same question.
- **Paste or drop pictures** into the box. They go wherever the words go.
- **`/model`** changes what Fetch itself thinks with, for example `/model sonnet high`. **`/restart`** starts it again; your agents keep running.

![A topic's own chat, with its goal, its tasks and its agents](docs/pictures/topic.png)
![The main chat as a rope of topics](docs/pictures/rope.png)
![The main chat under a map of the day](docs/pictures/map.png)

## The mod for Claude Code

It gives agents the tools to reach you: `ask_user`, `report_to_user`, `reply_on_card`, `cards`, `withdraw_card`, `topic`, `note` and `task`. It passes on the checklist a session keeps for itself, so you see how far it is,
and reminds an agent once when it ends its turn with an answer to you still owed. From this folder:

```sh
claude plugin marketplace add .
claude plugin install fetch@fetch
```

Agents started after that have the tools. For Codex, `fetch mcp` serves the same ones, and `fetch ask`, `report`, `reply`, `cards`, `withdraw`, `topic`, `note` and `task` do it from a shell; each has `--help`.

## Settings

`~/.config/fetch/config.json`, written at the first live start. An edit counts from the next message. "Settings" on the page changes all but the relay.

| Setting | What it is |
|---|---|
| `assistant` | the Claude `model` and `effort` Fetch itself thinks with |
| `reader` | the same for the step that sorts what agents write in their own sessions; left out, it is the assistant's |
| `agents` | what a new agent can run on; `for` says what each is good for, and Fetch chooses by it |
| `default` | the one used when nothing else fits better |
| `folders` | your own names for folders. Work can start in any other one too |
| `adobeFonts` | the id of an Adobe Fonts project of yours with Hobeaux and Aglet Sans, the fonts Fetch is drawn for. Left out, it uses your computer's, and asks Adobe for nothing |
| `relay` | the address of a relay for web chats, if you run one |

What Fetch keeps is one database, `~/.local/state/fetch/fetch.db`, with the pictures beside it. `FETCH_CONFIG` and `FETCH_STATE` name other places.

## How it is built

[docs/design.md](docs/design.md) is the program, [docs/page.md](docs/page.md) the page, [docs/roadmap.md](docs/roadmap.md) what comes later. [docs/0_Canon](docs/0_Canon/README.md) says which of it is decided.

```sh
bun run check     # types
bun run test      # everything under src
claude plugin test mod
```

## Licence

MIT, see [LICENSE](LICENSE). `web/marked.js` is [marked](https://github.com/markedjs/marked), also MIT, with its own notice at its top.
