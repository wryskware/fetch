---
last_reviewed: 2026-12-28
---

# Programs, plugins and other agent tools: what is there

Facts for a plan of how programs, plugins and agent tools other than Claude Code and Codex work with Fetch. It decides nothing. Fetch was read at `a897731`, Corgi at `7c02b7d0`; the rest was read at its sources on 28 December 2026. How each thing is known:

- **[read]** in the code or the project's own paper, by the one who wrote this
- **[tried]** run on a throwaway database, with a stand-in for Corgi
- **[reader]** found by a second reader in the linked source and not read again here

## The short of it

- **A program can tell and can't ask.** An answer to a question is always words to an agent, and whoever asked isn't told whether the user clicked it or the assistant took it from their words.
- **Fetch reaches agents only through Corgi**, and Corgi already sees, starts, messages and resumes Pi and OpenCode. What ties Fetch to certain agent tools is a handful of small tables.
- **Pi and OpenCode can both be reached while the person uses them in a terminal.** Both take words in the middle of a turn.
- **The Agent Client Protocol (ACP) is for a client that starts the agent and owns it.** It has no way to join a session somebody has open in a terminal.

## Programs, today

| | What there is | Where |
|---|---|---|
| **Report** | `fetch report` with `FETCH_PROGRAM` and `FETCH_TOPIC` set: a card, with pictures, that can be urgent. It works while Fetch is down, since the command writes to the database [read] | `src/desk/cli.ts`, `src/desk/who.ts` |
| **Everything else** | refused: "a program can only report" [tried] | `src/desk/cli.ts` |
| **Who it is** | its name and topic as it says them itself. There is no list of programs and no switch for one. The topic has to exist [read] | `programIn` in `src/desk/who.ts` |
| **What the user replies** | goes to the topic's agent, never to the program [read] | `whom` in `src/agents/deliver.ts` |
| **Web chats** | can report, hand off and ask, through a relay. The card says that they can't read the answer. Their topic is made when they are first seen [read] | `src/sources/web.ts` |
| **Sources** | code inside Fetch with one function to start it. It gets the whole store, the live agents, news for an agent, a log and a stop signal. There are three: labd, web chats, Whistle [read] | `src/sources/types.ts` |

What matters for a question from a program [read]:

- **Whose hand it was is hardly told.** A click on the card (`pick` in `src/fetch.ts`) and the assistant's reading of the user's words (its act `answer`) both end in `Store.answer`, which notes "you" for either. The one trace is that the second kind links to the message it came from (`to`); the asker hears nothing of it. Only a planner's answer is told apart (`answerBy`, with `rests`).
- **The assistant can answer an approval.** `src/assistant/gate.ts` asks back when the assistant is unsure, or when it is not the question the user was looking at.
- **Any words settle a question**, also without a choice. Fetch's own questions are the exception: they need one of their buttons.
- **A question has no time limit.** It ends as answered, closed or withdrawn. `held` is the one thing that passes by the clock alone.
- **On a topic that is a piece of a plan**, a look or direction question goes to the planner first, for two minutes. An approval doesn't.
- A question that is filed opens an archived topic again. A report doesn't.
- All of this is about Fetch misreading something. It is no lock: whatever runs as the user can write to the database.

What labd's source uses, for the question of whether it could live outside [read]: tasks by its own key, with state, count and estimate; the end of a task; the agents and projects, to find whose run it is from the session or the folder; news that wakes an agent, and taking news back. `fetch wait --run` finds a run by that key and doesn't know labd.

## Agent tools, today

Fetch runs Corgi's commands: `watch` and `list` to see agents, `message` to reach them, `tab new` and `agent` to start them, `pane wake` to wake them. Corgi knows Codex, Claude Code, Pi, OpenCode 2, Oh My Pi and Antigravity.

| Corgi's own channel | Pi | OpenCode |
|---|---|---|
| How it sees the state | an extension inside Pi, which `corgi integration install pi` puts there | the events and API of OpenCode's shared server |
| How words get in | the extension's socket, then `sendUserMessage`, which steers a running turn | `POST /api/session/ID/prompt` with `delivery: steer` |
| Resume, fork | yes, yes | yes, yes |

All [read], in Corgi's `src/providers/` and `docs/providers/`.

Where Fetch itself names agent tools [read]:

| What | Claude Code | Codex | Pi | OpenCode | Where |
|---|---|---|---|---|---|
| Seen, and gets words, once open in Corgi | yes | yes | yes | yes | nothing there names a tool |
| Can be chosen for new work | yes | yes | no | no | `src/settings.ts`, `web/settings.js` |
| Flags for model and effort | yes | yes | no | no | `modelArgs` in `src/agents/open.ts` |
| Picked up again after its tab closed | yes | yes | no | yes | `RESUME` in `src/agents/open.ts` |
| Its last words, what it ran on, files changed | yes | yes | no | no | `KINDS` in `src/agents/transcript.ts` |
| Started as a copy | yes | no | no | no | `copies` in `src/agents/open.ts` |
| Known by its own variables | yes | yes | no | no | `callerIn` in `src/desk/who.ts` |
| Fetch's tools | the mod | `fetch mcp` | none made | none made | `mod/`, `src/desk/cli.ts` |
| Direct talk that shows words as they are written | yes | no | no | no | `src/agents/line.ts`, `mod/hooks/line.ts` |
| Checklist mirrored, reminder of an owed reply, planner | yes | no | no | no | `mod/hooks/`, `src/planning.ts` |

Antigravity can be chosen too, with less of the rest. Fetch's own assistant is Claude Code and is a matter of its own.

Without the transcript, a question an agent only writes in its session isn't found, and a direct talk has no answer to show.

**Who is calling**, tried with made-up sessions:

| Called from | Result |
|---|---|
| Pi's pane, by `fetch ask` or by `fetch mcp` | known by its pane; the question is filed under Pi's session [tried] |
| OpenCode, with the pane's variable | the same [tried] |
| OpenCode, with only `OPENCODE_SESSION_ID` | "Fetch can't tell which session this is" [tried] |
| OpenCode over `fetch mcp`, with only the session id it sends along | refused in the same way [tried] |

The last two are the likely ones: OpenCode's tools run in one server shared by all its windows, which belongs to no pane. That they really come without the pane's variable follows from this and was not seen live. Fetch reads only Codex's field (`threadId`) in such calls.

## What the others offer

### OpenCode

2.6.7 of 22 December 2026 is the newest [reader, [releases](https://github.com/anomalyco/opencode/releases)]. 2.5.1 is what was at hand here.

- One background server for each user holds the sessions, and every window is a client of it, unless told otherwise. [read, [CLI](https://opencode.ai/docs/cli)]
- Its API makes sessions with a model, sends prompts that steer or queue, streams events, and answers permission requests and forms. It calls itself experimental. [reader, [openapi.json](https://opencode.ai/docs/openapi.json)]
- MCP servers are supported. Each call for a session names it in `_meta["ai.opencode/sessionID"]`, also in 2.5.1. [read, [MCP servers](https://opencode.ai/docs/mcp-servers)]
- Tools of a server are by default reached through scripts ("Code Mode") and not listed to the model. `"codemode": false` lists them. [read, same page]
- Plugins run in the server: tools of their own, events, `ctx.session.prompt`. [read, [plugins](https://opencode.ai/docs/build/plugins/server)]
- Its shell sets `OPENCODE_SESSION_ID`, and tells the model so. [read, [shell.ts](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/tool/plugin/shell.ts)]
- The window takes `--prompt` and `--session`, and has no `--model`; `opencode run` and the API do. Whether `--prompt` sends the words or only fills them in wasn't found out. [read, `--help` of 2.5.1; reader for 2.6.7]

### Pi

1.12.0 of 25 December 2026, now at `earendil-works/pi` [reader, [releases](https://github.com/earendil-works/pi/releases)].

- Extensions run inside the window a person uses: tools of their own, `sendUserMessage` with steer or follow-up, events. `agent_settled` is the sign that it rests; `agent_end` isn't. [read, [extensions](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md)]
- MCP is built in, since 0.99.0 of 29 September 2026 [reader]. A server gets Pi's whole environment by default, and with it Corgi's pane. No session id was found in the calls. Tools are reached through scripts unless a server's `exposure` is `direct`. A server can't ask the user anything through Pi. [read, [MCP](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) and `packages/mcp/src`]
- Its shell sets `PI_SESSION_ID` and `PI_SESSION_FILE`, the transcript. [read, [environment](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/environment-variables.md)]
- It doesn't ask before tool calls, so it has no "needs your permission" unless an extension adds one. [read, [security](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/security.md)]
- `pi --mode rpc` is driven over standard input by whoever started it. Joining an open window that way is not described. [reader, [RPC](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md)]
- `--model`, `--thinking`, `--session`, `--name`, and the first prompt as bare words. [reader, [CLI](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md)]

### The Agent Client Protocol

Version 1 is stable, and version 2 has been a preview since 20 November 2026. Zed and JetBrains look after it. [reader, [ACP](https://agentclientprotocol.com)]

- One transport is defined: the client launches the agent as a subprocess and talks over standard input and output. A remote one is being specified. [read, [transports](https://agentclientprotocol.com/protocol/v1/transports)]
- **Joining a session that is open in a terminal is not described.** `opencode acp` starts a private server and doesn't connect to the shared one. [read, [OpenCode](https://opencode.ai/docs/cli/acp)]
- Words during a turn: version 1 provides for the next prompt once a turn completes, and adapters add steering as extensions. In version 2 a prompt can come at any time, and the agent decides when it goes in; choosing to steer or to queue is left out. [read, [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn), [version 2](https://agentclientprotocol.com/announcements/acp-v2-preview)]
- Asking the user has a call of its own (`elicitation/create`). How long a question may stay open isn't said [reader]. The Codex adapter lets one outlive its turn; a late answer starts a new turn. [read, [async questions](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/async-questions.md)]
- Who speaks it: OpenCode and Gemini CLI by themselves; Claude and Codex through adapters; Pi through somebody else's, which calls itself "MVP-style". [read, [agents](https://agentclientprotocol.com/get-started/agents), [pi-acp](https://github.com/svkozak/pi-acp)]

### Side by side

| | Person can use the same session in a terminal | Words during a turn | Shows the state | Can carry Fetch's tools |
|---|---|---|---|---|
| Corgi, as now | yes | yes for both; what each does with them differs | yes | no, that is separate |
| OpenCode's server | yes | steer or queue | yes, with permission requests | by MCP or a plugin |
| Pi extension | yes | steer or follow-up | yes; it has no permission requests | as its own tools |
| Pi over RPC | no | yes | yes | by MCP or an extension |
| ACP | no | version 1 by extensions, version 2 yes | yes | by MCP, but not through the Pi adapter |
| MCP | yes | not as the user's words | no | yes |

### Other protocols [reader]

- **MCP** since its revision of 28 July 2026 has no requests from the server any more. Two extensions come near: Tasks, for results that come later, and Events (beta), which can start a turn. What comes by Events counts as data and not as the user's words. [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog), [Events](https://modelcontextprotocol.io/extensions/events/overview)
- **A2A** is for agents that work together without seeing into each other. No coding tool was found that serves it; that was not searched for thoroughly. [specification](https://a2a-protocol.org/latest/specification/)
- **AG-UI** joins an app's page to an agent behind it, and lists no coding tool. [introduction](https://docs.ag-ui.com/introduction)

## How others let a program ask a person [reader]

| | How the answer gets back | Lapses | Says who pressed |
|---|---|---|---|
| [ntfy](https://docs.ntfy.sh/publish/) | the phone calls an address the sender chose | not found | not found |
| [Home Assistant](https://companion.home-assistant.io/docs/notifications/actionable-notifications/) | an event with the button's id, which should be unique for each time | no; it advises a time limit of one's own | the user's id |
| [Slack](https://docs.slack.dev/interactivity/handling-user-interaction/) | a call to the app, which has to confirm within 3 seconds | the reply address, after 30 minutes | yes |
| [Desktop notifications](https://specifications.freedesktop.org/notification/latest/protocol.html) | a signal with the button's key | yes, and it says why it closed | no |
| [AG-UI interrupts](https://docs.ag-ui.com/concepts/interrupts) | the next run carries it | an `expiresAt` for each question | not looked at |

ntfy, Slack and desktop notifications need the asking side to be there when the button is pressed.

## Not known

- No real Pi or OpenCode session was started. Pi wasn't installed where this was looked up.
- What an OpenCode window shows when a program sends words to its session.
- Whether Corgi's Pi extension works with Pi 1.12, or Corgi with OpenCode 2.6.
- How well models of other makers use Fetch's tools.
