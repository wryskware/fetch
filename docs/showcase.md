---
design_status: exploration
last_reviewed: 2026-12-29
---

# What Fetch can do, and how to show it

The outline that the readme and the website ([[site]]) are written from. It sells; [[design]] and [[page]] explain. No finished wording: the lines in quotation marks are drafts.

## The marks

- **today**: on `main`, with tests. Only these may stand in the present tense anywhere in public.
- **building**: somebody is on it. It may stand under "Coming", without a date.
- **planned**: in [[roadmap]]. It stays out of the readme and the site, or in one line under "Later".

Checked against the code at `40d8d6c` on 29 December 2026, for the readme and the site. Fetch was rebuilt on 22 December, so "today" means built and tested, and not yet proven by weeks of use.

## In one breath

> **Say it once.** Fetch puts your coding agents on it, keeps them going, and comes back with only what you alone can decide.

Who it is for: somebody who runs several coding agents at once and has become their secretary: looking into each window, repeating what was said, finding out at noon that one stopped at nine.
What it changes: you talk to one, not to eight. Work starts, goes on and reports. Your attention goes to decisions.

## The five that sell it

In this order, on the site and in the readme.

### 1. Say it once, in one place

"Tell it what you want the way you would tell a person. It finds the topic, picks the agent, the model and the folder, and starts."

- **today** Starts agents, passes words on, answers from what it knows. Each act is a line in the talk; one it started has a Stop. *`src/assistant`, `src/agents`*
- **today** Claude Code's "Trust this folder?" comes to you as a card, and your answer is given in the agent's tab. An agent that doesn't start for any other reason is told of after two minutes. *`src/starts.ts`*
- **today** You never pick the chat: words said in the main chat are filed under their topic. *`src/assistant/chats.ts`*
- **today** Agents of Claude Code and Codex, on the models you list, each with a word on what it is good for. *`src/settings.ts`, `src/agents/open.ts`*
- **today** Remembers standing wishes, and finds what was said before. *`src/assistant/tools.ts`*
- **Show:** a film of 10 seconds. "Make a lighthouse" is typed, a new topic appears at the side, its steps begin to fill.

### 2. One question at a time

"Four agents may want you at once. You see one card: its pictures side by side, the choices, and what the agent would pick. Press a key."

- **today** One card in front, the others behind it. Pick, or answer in your own words, and it goes straight to the agent. *`web/stack.js`, `web/app.js`*
- **today** Not now snoozes a question until the morning, or until when you say, and it comes back by itself. All cards shrink to one line when they are in the way, and one fills the window when there is much to read or compare. *`web/snooze.js`*
- **today** Reports come as cards too, in indigo and under the questions: read it, press Enter, next. An agent's reports on a topic share one, with the newest on top. *`web/stack.js`, `web/fold.js`, `src/page.ts`*
- **today** Settled is settled: an answered question never comes back. *`src/store/store.ts`*
- **today** Pictures, films and sound from agents play right there, and you can paste pictures back. A picture opens large, to zoom and to move. *`src/pictures.ts`, `src/files.ts`, `web/viewer.js`*
- **today** An agent that asks in its own window without filing it is caught as well. *`src/reader.ts`*
- **Show:** the three night skies. It is the strongest picture there is: anybody sees at once what is being asked.

### 3. Work goes on when you don't

"The long run ends at three in the morning. The agent slept through it. Fetch wakes it, and by breakfast there is a result."

- **today** Wakes an agent whose job ended or is in trouble. Jobs are those of labd, a job service, so far. *`src/wakes.ts`, `src/sources/labd.ts`*
- **today** Any agent can hand its waiting to Fetch: a file, a line in one, a run, another topic's agent, a time. Always with a latest time. *`src/waits.ts`*
- **today** One that stops with work left is asked, once, to go on. Claude Code only. *`src/fetch.ts`*
- **today** A short brief when you sit down again, if there is news. *`src/fetch.ts`*
- **Show:** a line through one night, four moments. In the demo: "Fish return at dawn", and "Bigger sea", whose agent waits.

### 4. It just does it, except when it shouldn't

"What you say is the go. Money, anything public and anything that can't be undone wait for your yes."

- **today** Asks first for those three, or when unsure what you meant. *`src/assistant/gate.ts`*
- **today** Some things ask first whatever the model says: more than five agents from one message, a folder nothing has run in and you didn't name, stopping an agent it didn't start. *`src/assistant/gate.ts`*
- **Show:** "publish the trailer", and the card "Before I do this".
- **Careful:** whether something is public or costs money is the model's judgement; only the limits are fixed. Never write "can't" or "guaranteed" here. And it speaks for what Fetch sets off, not for what an agent does with the rights it has.

### 5. See how far it is, without asking

"3 of 7. Two hours of about four and a half. What each agent is doing this second."

- **today** Projects, topics, tasks and agents at the side, live. Only what was measured gets a bar. *`web/side.js`*
- **today** A click takes you to the agent's own window. Raising the window itself works on Hyprland only. *`src/agents/desktop.ts`*
- **today** Notifications and sounds, off until you want them, quiet while you are looking. On a phone they come with Fetch closed, too, encrypted on their way. *`web/alerts.js`, `src/push.ts`*
- **today** The page fits a phone: nothing under the keyboard, menus by a long press, photos with “+”. *`web/small.js`*
- **Show:** the sidebar, large, with one list of steps open.

## The second row

Smaller, for those who read on.

| What | Mark | Show | Rests on |
|---|---|---|---|
| The talk drawn as strings, as a rope or as a map of the day. The look people will remember | today | the three side by side | `web/threads.js` |
| Several agents on one topic, up to three: a copy that knows it all, or a fresh one. The first brings the work together | today | two agents under one topic, each with its part: "Boats steer like boats" | `src/crew.ts` |
| Talk to an agent directly: your words as you typed them, its answer while it writes, and Fetch out of it | today | the switch in a topic's chat, on "Its agent" | `src/talk.ts`, `mod/hooks/line.ts` |
| Plan with a planner that builds nothing, hand the pieces off with one press, and let it watch over them: it answers from what you decided, with an Undo, and checks what is finished | today | the thread "Storms at sea", with its plan beside the talk | `src/plan.ts`, `src/oversee.ts`, `web/thread.js` |
| Take a question you can't answer yet into a talk with a planner, without settling it | today | "Talk it over" on the card "Night sky over the harbour" | `src/ways.ts` |
| Ideas parked while planning come back once the work is done, to start, plan or drop | today | not in the demo: the pieces of "Storms at sea" are still at work | `src/ways.ts` |
| Agents talk to each other, and always say that they are not you | today | "Lanterns" is finished, in the chat of the same topic | `src/desk` |
| Finished topics put themselves away after a few quiet days, with their tabs; "Archive" and "Clean up" do it at once, and new words start a fresh agent with a short summary | today | the dialog | `src/tidy.ts` |
| Restart an agent on the newest tools, its conversation kept | today | the menu | `src/restarts.ts` |
| Arrange it: drag, star, rename, join projects | today | a film of 5 seconds | `web/drag.js`, `src/belongs.ts` |
| A new version is tried before it takes over; agents keep running | today | none needed | `src/updates.ts` |
| Fetch on two computers keeps itself on one version: a change on either reaches the other, also when that one was off | today | not in the demo: the section "New versions" in Settings | `src/upstream.ts` |
| After an update it says what is new, once | today | none needed | `CHANGES.md`, `src/changes.ts` |
| Your computer only: an address with a key, one database in a folder of yours | today | none needed | `src/server.ts`, `src/store` |

"Your computer only" is about the page and what Fetch keeps. What you say does go to the model's maker, as with any agent. Say so wherever the first is said.

## Coming

- **building** Nothing that isn't on `main` yet, as of the check above.
- **planned** Agents' threads in the page; other desktops; labd as a plugin, and with it other job services; copies of agents other than Claude Code's; installing without a copy of the repository; the terminal screen; a stylized look; voice.

## What it needs, said early

[Corgi](https://corgi.computer), Linux so far, [Bun](https://bun.sh), and Claude Code, signed in. **Without Corgi only the demo runs**: Fetch sees, starts, wakes and reaches agents through nothing else. All of that is in `src/agents`, behind one interface, so another terminal could stand there one day; nobody is on it. It is young and made for one person's setup. Said near the top this earns trust; found out after ten minutes it costs it.
Corgi, Claude Code and Codex belong to others: name them plainly, use none of their logos, and don't look official.

## Pictures

**Only ever from the demo**, the made-up game studio. No real chat, topic, project, folder or name, also not blurred or cropped, unless the owner says yes to that very picture.

All of them are shot by one script, `bun run pictures` in `site/`, from the demo as it runs in the site. The demo has a scene for each of the five parts and for the second row. When a line here is new, the demo gets its scene in the same go.

## Keeping it true

1. **Whoever changes what somebody can do with Fetch changes its line here in the same commit.** One line, no more. `AGENTS.md` says so.
2. **Each line names the files it rests on.** To see what moved since the last check, for example for part 3:
   `git log --oneline 40d8d6c..main -- src/wakes.ts src/waits.ts`
   No commits: still true. Some: read the line again. Then put the new commit under "The marks".
3. **Such a check is due before the readme or the site is written or published, and otherwise never.** No calendar.
4. **Pictures are shot by the script, all together,** and never one by one. The readme shows one of them, so it can't fall behind the site.

## The readme

Practical, for somebody who is about to install it. Cut down on 29 December 2026. In this order, about two pages:

1. One line, one picture, a link to the site.
2. What it needs.
3. Try the demo: two commands.
4. Run it with your own agents: Corgi, the mod, the first start.
5. Everyday use: the few keys and commands worth knowing.
6. Settings.
7. When something goes wrong: where the log is, how to stop it, how to go back.
8. How it is built, how to work on it, the licence.

What sells Fetch is on the site and not here. Something new gets a line here only if somebody has to know a key, a command or a setting for it.
