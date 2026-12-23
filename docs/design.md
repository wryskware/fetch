---
design_status: leaning
last_reviewed: 2026-12-22
---

# How Fetch works

The program, from what it keeps to what an agent reads. The page has [[page]] of its own, and what comes later is in [[roadmap]]. Fetch was rebuilt from the ground up on 22 December 2026,
because its first version stood on the files and the code of Whistle, the inbox it replaces.

## What Fetch is for

The user says what they want, once, in one place. Work starts, and goes on without them. They see what is being worked on and how far it is,
and are asked only what they alone can decide. Everything below serves one of three questions:

1. **What needs me?** Questions, one at a time.
2. **What is happening?** Topics, tasks, agents, jobs.
3. **What came of it?** Reports, and the history.

## What went wrong on the old base

- One kind of record, the card, was a question, a report and a conversation at once. Whether it was open was worked out from who spoke last
  and whether a sentence had a question mark. So an answered question came back.
- A question belonged to an agent's session, so it needed care whenever a session ended, moved or was replaced.
- State was spread over files that several programs wrote and nobody owned.
- Nothing said that work was under way. A go was sent, and the next sign was a report, or silence.
- Every message to the assistant began from nothing.

## What it keeps

One database, `~/.local/state/fetch/fetch.db` (SQLite, part of Bun). The page's program and the agents' commands both open it, so a question
filed while Fetch is down is not lost. Every change is one function and one transaction, which changes the state and writes the history line together.

| Thing | What it is |
|---|---|
| **Project** | A name and its folders. A topic gets one from its folder's repository, as a first guess that the user or the assistant can correct |
| **Topic** | a piece of work that outlasts its agents: title, goal, where it stands, what is next. Has a chat |
| **Task** | something under way in a topic: title, steps, a measure if there is one, what it waits for |
| **Agent** | a session that has been on a topic. One with a subject has a part of it; the one without has the whole. Whether it lives and what it does right now is never stored: that comes from Corgi |
| **Question** | something only the user can settle |
| **Message** | one line of the one log: what the user, the assistant or an agent said, what was done, what was settled. Knows the chat it was said in and the topics it is about |
| **Delivery** | words on their way to an agent: queued, sent, arrived, or failed and why |

Chats, thread views, the brief, the assistant's picture and the search are all readings of that one log.

## A question

A question is **open** or **settled**, and nothing in between.

| What happens | What follows |
|---|---|
| an agent asks (`ask_user`) | open |
| the agent changes it (new choices, new pictures) | still open, a new revision. Only the newest revision's choices and pictures are shown. An answer names the revision it was given to |
| the user answers, in any way | settled: answered |
| the user closes it | settled: closed. The agent is not woken for it; it is told with the next words it gets |
| the agent takes it back | settled: withdrawn |
| the agent replies after it is settled | news in the topic. **The question does not move** |
| the agent still needs a decision | it asks again: a new question that names the one it follows, and shows that exchange under it |

Nothing leads from settled to open. Only an agent that asks opens a question: with `ask_user`, or with new choices in `reply_on_card` on a settled one, which files a new question that follows
it. Neither goes on from a question of another topic. No text is ever searched for question marks. When the user answers with a question of their own, the agent gets: "This settles the question. If you
still need the decision, ask again with your explanation in it." The agent is the one who knows whether it still needs it. Choices the new question leaves out are taken over from the one it follows.

An answer that can't be delivered because its agent is gone for good goes to a new agent, with the topic's story, and a line in the chat says so.

A question belongs to its topic. The answer goes to the agent that asked; if that one has ended, to the one on the topic now; if there is none,
the session is picked up again in a new tab, or a new agent gets the topic's story and the answer.

What an agent asks in its own session without filing it is still found by the small reader, comes after the filed ones, and is marked as such.

## What is happening

Two layers, so that the first question ("is it being built?") has an answer even when an agent tells nothing.

**Agents, from Corgi, always true.** Under its topic, each agent has a row with its state, its live line (the one Corgi's own sidebar shows),
and what set it off: *on your answer "A: keep it", 12 min*. A click goes to its pane. The rows fold away per topic, or all at once.

**Tasks, said by whoever knows.** They come from

- the assistant, when it starts work or passes on a go;
- the agent, with one tool, `task`: a title, its steps, which are done, what it waits for;
- the agent's own checklist, where Claude Code keeps one, which the mod mirrors;
- a job service such as labd.

A task shows **only progress that something measured**:

| There is | It shows |
|---|---|
| steps | a bar in as many parts as there are steps, "3 of 7", and the step it is on |
| a count from a job | a plain bar and the count |
| a job's own estimate | "2 h of about 4½ h", drawn as time, not as work done |
| none of these | the current step and when it last moved. No bar |

Its state is worked out, not claimed: *going* while its agent works; *stopped* when nobody has worked on it for ten minutes and it waits for nothing;
*waiting*, with what for: you, another topic, a job, a time. What waited for the user goes on once their words are on their way to its agent. Finished work that waits for somebody's go is *waiting*, and is not shown as done.

## The assistant

**One session that goes on.** A single Claude Code process per open chat, fed over its standard input. It has what it has today: Read, Grep and Glob in
the same folders, and nothing else of Claude Code's. Its acts are tools of Fetch's own (answer, tell, start, a second agent, split a topic, stop, lines, task, remember, settle a held act, look up), which
run in Fetch behind the same rules (`gate.ts`): so it hears at once when an act could not be done, and its words appear as they are written.

- It is told the picture once: projects, topics with one line each, open questions, standing wishes, the last of the talk. Then each message comes with
  only what changed since the one before, with clock times and not ages. Nothing said earlier is ever rewritten, so the provider's cache holds.
- Details are looked up when needed (one topic in full, a search in the log) and are not in the picture.
- When it gets long, when the model changes or when Fetch's instructions changed, a new session starts from a fresh picture. The database is what
  remembers, so there is nothing to summarise and nothing to lose. After a crash or a restart the same session is picked up.
- A message sent while a reply is being written waits its turn and is then answered, as in any chat.
- Acts work only in a turn the user started. The brief, and news from agents, cannot set anything off. What agents wrote is always inside a data fence.

**The main chat has one session, and each topic's chat its own**, opened when the user writes there and closed when it has been quiet for an hour. The main one hears of a
topic's exchange in one line. Reasons: the main session stays small and doesn't read everything the user writes to a topic; a topic's session cannot act on
another topic, because it has no names for them; and the user can write in two chats without one waiting for the other.

**The user never has to pick the chat.** The first line of every reply names the topics the exchange is about (the user does not see that line). The user's words stay where they
typed them, with the topics' names under the reply, each a way into that topic; and the whole exchange also stands in the chat of each topic, marked "in the main chat". A brief is about
everything at once and stays in the main chat.

How such a session behaves was tried first: [[7_Research/2026-12-22_a-lasting-claude-code-session]].

## What agents see

The tools keep their names and inputs, so nothing has to be relearned: `ask_user`, `report_to_user`, `reply_on_card`, `cards`, `withdraw_card`,
`topic`, `note`. New: `task`, `wait`, `tell_agent`, `second_agent`, and `follows` on `ask_user`. `reply_on_card` on a settled question is news, unless it brings new choices.

## Several agents on one topic

Measured on 1,615 past messages of the owner: new work that could have run beside what the agent was on came 33 times, nearly always inside one topic. So a topic can have up to three agents (`src/crew.ts`).

**The first agent has the whole topic and lands the work. Each other one has a part**, named by its subject in a few words. Landing stays in one hand, since shared documents and the main branch are where agents did clash.

- **The assistant decides when the words come**, because it has read them. A second agent only for work of its own that takes more than a few minutes, is no answer, correction or question to what an agent is on, builds on nothing
  unfinished, and needs neither the same files nor something there is only one of. When unsure, the words go to the agent that is there. No rule on length, load or files did as well: the best was wrong in 22 of 46 cases.
  On 240 past messages that came while an agent worked, the assistant's wording split off 10, of which 9 were labelled as separable by hand. The 24 it left were mostly small or in the same code.
- **An agent can give a part of its own work away** with the tool `second_agent`. One that has a part can't; it tells the first.
- **A copy or a fresh one.** A copy (Claude Code's `--fork-session`) knows all the first one knows, for work that leans on that. It is told that what was under way is not its own. A fresh one gets a brief: the user's words, the goal, what was decided on the
  topic, who else is on it and which files they changed lately. What agents wrote stands in it on lines of its own mark, never like the user's words. Only Claude Code's sessions can be copied; for another, a fresh one starts and the line says so.
- Both are told to work in a worktree of their own, to leave shared documents to the first, and to land nothing. Fetch does not make the worktree: projects have their own ways for that.
- **Agents write to each other** with `tell_agent`, also in the middle of a turn. Such words always say which agent they are from and that they are not the user's. When they can't be delivered, the sender hears why.
- **A finished part** goes to the first agent with `tell_agent` and `finished`. It lands it and reports. Ten minutes later Fetch closes the finished one's tab, unless something of it is open, runs or is on the screen. Words to it pick its session up again, and its part goes on.

**Where words go.** To the agent whose subject they are about, when the assistant names it, or else to the first. Words for a part never go to another agent by themselves: its session is picked up again. If that can't be done, the first one gets them and is told whose they were.
An answer goes to the agent that asked. A question belongs to its agent; the first one can take it back only once that part is over.

**The user sees a line** when an agent is added. It says "under way" until that agent has shown up, so a start that Fetch was closed in, or a tab in which no agent came up, is found again and ends as failed: the agent that gave the part away hears so, and words
of the user go to the first one. Its "Undo" stops that agent for good, takes back what it asked and waited for, and gives its part and all words on their way to the first one. In the left bar each has a row under the topic, by its subject.

**A part that became a subject of its own** can be made a topic, with its agent, open questions, tasks and waits. The assistant does it when asked, and otherwise offers it.

## The left bar

Grouped by project. Each project keeps its place; an orange number shows where something waits; quiet projects fold into one line.

Within a project come first the topics that wait for the user, then those being worked on, each kind in an order that does not change as they move; then the others, the last one heard of first.
Topics that are done or were quiet for two days fold into "N older". A project where nothing happens at all is only a name in the line "Quiet: …" at the bottom. Topics without a project
stand under "Other". The topic whose chat is open is always in sight.

Under a topic's name are its tasks (up to three that go on, else the one that ended last, for a day), or its line on where it stands when it has none; then its agents. The rows of agents show
by themselves while one works or needs a hand, else they are one line, "1 agent, resting", and no line when all are asleep. What the user folds or unfolds stays so. "Hide agents" hides them all.

## Where jobs and other things come in

A **source** is a small module that looks at something outside and gives Fetch tasks, messages or questions. It has one function to start it and is given
the few calls it may make. There are three:

- **labd**: reads `lab status --json`, which changes nothing. A job belongs to the agent that submitted it, which labd notes from the shell it came
  from, else to the topic whose agent works in the job's folder, else to the project. Builds of a few seconds are left out.
- **web chats**: what claude.ai and ChatGPT hand over through the relay.
- **Whistle**: see below. It goes away again.

Nothing in the core knows the word labd, so it can become a plugin (see [[roadmap]]).

**A run that ended reaches its agent.** An agent sends off a long run, ends its turn and trusts a timer or a shell of its own to wake it. Those die with its program, or miss the run, and the topic stands still
until the user asks. So a source hands such news to `src/wakes.ts`, which holds it until the agent has had a turn after it, and wakes the agent when it had none:
- after five minutes, since mostly something of its own does tell it. One message for all of its news: while others of its runs go on, up to 15 minutes, but a failed run doesn't wait for company. While something of its
  own still runs in the background, up to two hours. Held against 22 days of real sessions, this told of all 26 runs that nobody had heard of, with 1.6 messages a day and none on work that was finished.
- News of trouble (far over its estimate, seems to hang, waits long to start) comes once for each run.
- It goes to that agent alone, and says that it is automatic. An agent that works, waits for the user's own hand or was just sent words is left alone. No turn after two messages, or a tab that is closed: the user gets
  one line, and nothing is opened.

**An agent hands its waiting to Fetch.** With the tool `wait` it says what for, and by when it wants to be woken at the latest: a file, a line in one, a run or its half, another topic's agent, or only a time (`src/waits.ts`).
- Fetch looks every 20 seconds, and tells it at once, also in the middle of a turn and beside a shell of its own, since it asked. The last time catches a sign that never comes: a marker a killed job doesn't write.
- What is there already is said at once and not waited for. The found line itself is never passed on, only that it is there. Ten waits for each agent, a day for each wait.
- A wait ends when its topic is closed. The user sees it in the left bar, with how long still when the run has an estimate.

**An agent that stops with work left hears so once.** The step that reads what a stopped agent wrote also says what the agent itself still had to do, by its own words. On 158 past stops, judged by the same model as in use, it
found 34 of the 35 where work stood still, and named something on 5 of 75 that were finished, mostly a wait that was real.
- It goes nowhere when something holds that work: a question to the user, a wait, a run Fetch follows, words on their way, or something of the agent's own in the background. It must have stood for five minutes and be younger than an hour.
- Only a turn the agent ended by itself counts, as its program says. One the user cut off is theirs. That is known for Claude Code alone, so others get no such word.
- Once: the stop after it is never answered with another, until other words have reached the agent.

## What Whistle's code did, and what becomes of it

| Whistle | In the new Fetch |
|---|---|
| cards, whose turn it is, choices (1,290 lines) | rewritten as questions, messages and the table above |
| the app's preparing, sending and continuing (3,011) | rewritten as deliveries, a small part of it |
| topics, which session is on which (626) | rewritten; a session's topic is a row |
| Corgi's list, feed and messages (234) | rewritten around one lasting `corgi watch` |
| starting an agent in a new tab (285 + 270) | rewritten |
| reading transcripts (281) | rewritten for the one thing needed: the last message |
| agent launch settings (240) | rewritten; the settings file stays as it is |
| calling a model (307) | rewritten as the lasting session, and one plain call for the reader |
| the relay for web chats (471) | rewritten as a source |
| commands and tools for Codex (529 + 108) | rewritten |
| one-line summaries of sessions by a small model (186) | **dropped**: tasks, the live line and the topic's own lines say it better |
| moving cards on when a session ends or falls silent | **dropped**: questions belong to topics |
| proposals, pins, order, the dispatcher, the terminal screen | **dropped** |

## Moving over

1. The first start with an empty database reads Whistle's folders and today's Fetch files into it: every topic, card, answer, picture and chat line, with its id, so an agent that replies on a card
   it filed last week still finds it. It only reads them. An act that was still waiting for a yes has to be asked for again.
2. The new Fetch is tried on such a copy, with sending switched off.
3. **The switch.** The old one stops, the new one starts at the same address and brings everything in. It takes seconds, and no agent notices.
4. Agents that still have Whistle's tools (all Claude sessions today, and Codex) go on writing into Whistle's folder. The Whistle source reads what is new there and brings it in, and answers
   reach them in the words they know. Once none is left, it is deleted.
5. Going back is starting the old one, which has everything up to the switch.

## Tests

They come from a separate pass, written from this document and not from the code. The table of a question's life is checked over random sequences of events.
