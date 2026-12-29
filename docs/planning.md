---
design_status: leaning
last_reviewed: 2026-12-26
---

# Planning threads

A place to think something through before any agent is set to work, and to watch over the work afterwards. The owner agreed to the outline on 26 December 2026. All of it is built; the details are proposals until they have been used for a while.
What it stands on was looked up first, in `docs/7_Research/2026-12-26_how-planning-goes-today.md`. That paper was read from the owner's own chats, so it stays out of the public copy.

## What it is for

The assistant is made for saying a thing once and having it done. That works for most of what the user says, and stays as it is. It works badly while they are still finding out what they want:

- There is no place for going back and forth. An answer settles a card, so what is discussed on cards is discussed on closed questions, one by one.
- What is decided in a chat reaches an agent only if somebody passes it on. The words an agent gets are the user's own, but not the talk before them, and not what is decided after.
- An idea dropped in passing, or an offer nobody answered, is written down nowhere.
- Once work is spread over topics, the user is the one who carries decisions between them, and who notices that something stands still.

So a planning thread is three things in one: a direct talk, a plan that is kept beside it, and the oversight of the work that came from it.

## The parts

| Thing | What it is |
|---|---|
| **Thread** | a topic of the kind `plan`. It has a chat, a project and a goal like any other, and one agent of its own, the planner |
| **Planner** | a strong model in a session of its own, in the project's folder. The user talks to it directly, over the same line as in "Its agent" ([[page]]). No model stands between |
| **Plan** | what holds now, in five lists: goal, decided, still open, pieces of work, parked. Kept in Fetch's database, not in the session |
| **Piece** | work for one agent: a title, what done means, where it goes, and which piece it waits for. Handed off, it is a topic, new or already there |

**The planner reads and tries out, and builds nothing.** It may read the project, search the web, run a small test, draw a picture, or ask a second model, in a scratch folder. Changing the project's files is what pieces are for. Fetch's mod refuses it the tools that edit files outside its scratch folder. A command
in a shell could still write, so that part is a rule it is told and not a wall.

## The plan

**It holds what is decided, and never how it was talked about.** This is the firmest rule here. A decision is one sentence and one on why. One that changes takes the place of the old one; what it was before is kept, out of sight, and shows as "was two" for a while. Everything in the plan fits on one screen beside the talk, or
it is too long, and the planner shortens it.

- **Decided** is what the user settled. What the planner only assumes stands under "still open" with its suggestion, until the user agrees or lets it pass at the hand-off.
- **Still open** marks the one that is being asked. The planner asks one thing at a time, says what it would do and why, and uses plain text in the talk, not cards.
- **Parked** takes every idea that is not about the question at hand, with one line in the chat that says so, and the talk goes on. Parked things come back by themselves, on one card for the thread: when the pieces are done, and otherwise after a week, never within ten minutes of the last word there. Each can be started, planned or dropped with one click. A started one is a piece at once, with its go; a planned one is taken up in the talk, and is back in a week if nothing came of that. "Leave them parked" ends the asking, and what is left parked then no longer keeps the thread open.
- **Pieces** have their state from what Fetch knows of their topic. Nobody reports it, and the planner can't claim it.

The planner writes the plan with one tool, `plan`, and the user can change or strike any line in place; the planner hears of it with the next words. What the user changed and the planner hasn't read is never written over: the tool refuses, says what changed, and gives the plan as it is. Once an agent has a piece, neither changes it
there.

The rules of all this are in `src/plan.ts`, and the planner's session, its brief and the starting of pieces in `src/planning.ts`.

**The plan is the memory, not the session.** A long session costs its whole length with every word, and forgets on its own terms. So after a hand-off, or when it has grown long, and never in the middle of a talk, Fetch goes on with a fresh planner. It gets the plan, how each piece stands, the last of the talk, and where the old
session can be searched. The user sees no difference.

It happens when nobody has said anything there for half an hour, nothing is under way, and the session holds more than 150,000 tokens, or more than 60,000 after a hand-off, when the talk before it is over. The numbers are in `src/oversight.ts`.

## Handing off

**Work begins with the user's yes, and one yes is enough for a thread.** The first version wanted a go in plain words such as "start 1 and 2", given after the pieces were in the plan, and the user had to say it for every piece. They agreed to nearly all, some after a night, and being asked each time was only a bother. So:

- **A yes is what a colleague in the room would take for one**: any agreement to an offer to start, on a card, in the thread or in the main chat, and also asking for the work itself before it is written into the plan. The planner judges. It hands in the sentence it takes for the yes, and Fetch looks whether the user said it lately (`saidGo` in `src/plan.ts`), so that nothing starts on words nobody said. The user never has to use certain words.
- **After that the planner starts by itself what follows**: pieces that serve the same goal and that the user's decisions cover. It names those decisions, and the line in the talk shows them, with "Stop" (`goesOn`).
- **It is the user's again** when the goal changed since their yes, for a piece they stopped or held back, for a choice they haven't made, and for a parked idea. Fetch refuses the first two by itself; the rest is a rule the planner is told.
- A thought, a question or a mere preference is no yes. When one choice is all that is left, the planner says with the question that it starts on the answer.

- "Hand off…" turns the plan's column into the list of pieces, all ticked: each with what done means and where it goes. One press starts them all, since that is what mostly happens; unticking one or saying "make 3 smaller" is just as near.
- Open questions don't block it. Those that touch a piece are named beside it, with what the agent will assume.
- **A piece goes to a new topic, or to one that is there** when its agent is in that code already. One that waits for another starts by itself once that one is finished, which means that the planner has checked it. Taking a piece back takes back those that wait for it.
- That one go is enough for all its topics. The assistant's rule of asking again before something crosses from one topic to another doesn't apply to pieces.
- **Each agent gets its piece, the goal, every decision with its reason, and who does the other pieces.** With `topic` it reads the plan as it is now.
- A start can be undone, as everywhere.
- What costs money, is public or can't be undone still needs its own yes at that point. A hand-off doesn't cover it.

## Watching over the work

What the agents of pieces tell comes to the thread, and the user hears from the thread. A report an agent calls urgent goes to the user at once.

**A finished piece is checked, not passed on.** The planner holds it against what done means and against the decisions, one by one, and looks for itself: the changes, the pictures, the output of the tests. It says what it saw and what it has only from the agent's word. What is missing goes back to the agent, twice at most; then it
is the user's to know, and the planner waits for their word. A planner that can't be had, or read of it and did nothing for ten minutes, holds nothing up: the piece then counts as finished on its agent's word, the thread says so, and the agent's report comes to the user after all.

**A decision that changes reaches those already at work.** When a line of the plan changes, the planner names the pieces it touches, and Fetch tells their agents at once what is different since they last heard. The line in the chat says who was told. A line the user changed on the page while agents go by it is brought to the planner after a minute, as they mostly change several. The other way round, an agent that did something else than what was decided is a mismatch the planner has to raise.

**Questions of the agents:**

1. The planner sees each first. The card is held back for two minutes at most, so nothing waits on a planner that is slow or gone.
2. If a decision in the plan answers it, the planner answers, and names that decision. The agent is told that this comes from the plan and which decision of the user's it rests on; never that the user said it just now. The chat has a line with "Undo", which puts the question to the user as a new one and tells the agent to wait.
3. Otherwise it comes to the user as the agent's card, with what the plan says to it and what the planner would take. It is one question, wherever it shows, and settled everywhere at once. From then on the answer is theirs: a planner that comes too late can only add its word to the card.
4. An approval, something for the user's hands, and what costs money, is public or can't be undone always go to the user, and so does what an agent asks again after an answer: it is in the middle of a talk with them, or the plan's answer didn't fit.

**Silence counts too.** An agent that never started, that rests for a quarter of an hour without having said that it is finished, or that works for an hour with nothing to show for it is news for the thread. One that waits for a run, an answer or a time isn't. The planner looks why and sends it a word, and when the same piece stands still again, it tells the user.

**Waking the planner costs a turn**, so it is woken for a question, a finished or stuck piece, a plan the user changed under agents at work, and the user's words; what is due at the same time comes in one message. Everything else reaches it with the next of these. When there is nothing for the user in it, the planner writes a dash, which isn't shown.

The rules are in `src/oversee.ts`, and when the planner is told in `src/oversight.ts`. Its tool for all this is `oversee`.

## What reaches the user, and where

| What | In the thread | As a card |
|---|---|---|
| The planner's own question while planning | in the talk, with its choices under it | in the main chat's stack, for as long as it is open. It calls only when the user had left before it was written |
| An agent's question the plan answers | one line | no |
| An agent's question it doesn't answer | in the talk, with the planner's note and the choices | in the main chat's stack |
| An agent's report on the way | the piece's state, and the report behind a click | no |
| A piece finished and checked | one line, with what was checked | no |
| A piece the planner starts by itself | one line, with the decisions it goes by and "Stop" | no |
| Something to see or try, a piece that went wrong, or all pieces done | the planner's words | one report, from the thread |

The planner's own question gets its card from the reader, which looks through what every agent wrote last: it leaves out what the user had before them when it was written.

A card from a piece carries the thread's name beside its own. **"Talk it over"** on any card, also on one that belongs to no thread, takes it into a planning thread. A card of a piece goes to the thread it came from, any other to a new one, and the planner begins the talk. The question stays open meanwhile, and stands in that thread too. The user can still answer it on its card. Or the planner answers it by what they decided in that talk, with the same line and "Undo"; a decision from before the talk can't, as it didn't settle it for them. A report asks for nothing, so its card is done with.

## In the sidebar

A thread is a row with a diamond in place of the dot. While planning it says so; after the hand-off it has a bar with a part for each piece. The topics of its pieces hang under it, and only there, so none stands twice. One that was there before comes back to its own place when the piece is done. A topic is a piece of one thread at a time.

A thread is finished when its pieces are done and nothing is open or parked. Then it goes the way of every finished topic. While something is parked, it asks about that first.

## Beginning one

- "Plan this together" under the assistant's newest reply, or with a right-click on anything said in a chat; "New plan" in a project; "Plan" with a right-click on a topic; or "Talk it over" on a card. What it was begun from comes along: the words and the few before them, the topic, the open question.
- Begun from a card or from words, the planner looks into it and speaks first. In an empty thread, or one on a topic, it waits for the user's words. The same card or words lead to the same thread again.
- **The assistant offers one, and sends nothing**, when the user is weighing something ("not sure", "what if", "I've been thinking"), or when it would touch several topics and what is wanted isn't settled. Only an offer, once a day for a subject, as a button under its reply. A plain wish goes straight to its agent, as before: of twenty times it took a question or an idea for a go, sixteen were
  right, so it isn't made more timid than that.
- Of a thread the assistant knows the goal, the state of the pieces, what is open, one line each, and how much is parked. Words about its work go to the thread, not past it to an agent.

## Held against what happened

| What went wrong | With a thread |
|---|---|
| A talk about ways to do something ran over the main chat, a topic and cards; one answer was taken for a go, and building began on something not wanted | one direct talk. Nothing starts without the hand-off |
| A decision was made in the chat, and the agent went on with the opposite for three days | a changed decision goes to those it touches, and the check of a result goes through the decisions |
| "In sync", said loosely, became a machinery that had to be taken out again | what done means is on the screen before the start |
| Work stood still for hours while it was shown as under way | silence is news for the thread |
| A day of work later nobody knew any more what it was for | the goal stands above everything, and each agent has it |
| An offer went unanswered and was gone; the same trouble came back three days later | it is parked, and comes back |
| Two agents asked the same within minutes | the first answer is a decision, and it answers the second |

**What it doesn't mend:** a decision nobody wrote into the plan. The planner has to notice it, and that is where the first weeks have to be watched.

## Building it

Three steps, each released by itself and of use without the next. All three are in.

1. **Plan and hand off.** The kind of topic, the planner's session, the plan with its column, "New plan", the hand-off to new and existing topics.
2. **Watch over it.** Reports and questions through the thread, the check, changed decisions to agents at work, silence, the fresh planner.
3. **Ways in.** The assistant's offer, "Plan this together", "Talk it over", parked things that come back. The rules are in `src/ways.ts`.

The parts it needs are mostly there: the direct line (`src/talk.ts`), one topic growing out of another (`from`), words to agents (`delivery`), starts that are looked after (`src/starts.ts`), silence (`src/wakes.ts`). New are the plan's tables, its column on the page, the planner's instructions, and holding a question back for a moment.

## Still open

- **Settled on 26 December 2026:** the planner may answer agents from the plan by itself, with one line that names the decision it used, and an Undo. Everything else comes to the user with its suggestion.
- Codex or another program as planner. The direct talk shows its words only once they are done, so the first version has Claude Code alone.
- Whether the assistant offers a thread at the right times. It is told when, and only use will show.
- Whether a finished plan should also be written into the project's own papers. Until then a piece can do it.
