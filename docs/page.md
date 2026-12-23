---
design_status: leaning
last_reviewed: 2026-12-22
---

# The page, and why it behaves as it does

What it shows is in [[design]]. These are the rules that were learned from use; each stands here because the other way was tried or came up.

## Questions

**One thing asks at a time, and a plain "yes" goes to what was on the screen when it was typed.** So it cannot land on something else.

**A card never takes another's place.** Once an urgent question came up over one that was being answered. Now the page holds one card in front, and the server's order only says what comes after it. The rules
are in `web/stack.js`, apart from the page, so that they can be tried by themselves:

- What is begun on a card belongs to that card: the pick, the words, the pictures. The box shows what belongs to the one in front. Words with nothing picked are for Fetch, and name a card only if it was in
  front when they were begun.
- An act of Fetch's own that waits for a yes comes to the front at once, as it is the reply to what was just said, but not over an answer or words already begun.
- A card that closes while an answer is picked on it stays, says that it is closed, and sends nothing. One that asks something new keeps the words and drops the pick.
- After an answer comes the first in the server's order that the user has not turned away from.
- A card that came up less than a third of a second ago takes no key and no click: they were meant for what was there before.

Alt+← is the browser's Back. The page takes it whenever a card is up, also a single one, and leaves it alone otherwise. Shift+← selects text in the box, so it was no choice.

**Where words go is always shown.** The one box can write to the assistant or straight to the agent that asked. The second changes the box's colour, names the agent and can be left with one click.

## Chats

**A topic's chat is only about that topic.** Only its own questions come up in it, and the rule is held in the program too: from there the assistant gets no name for another topic's question. The main chat brings
every question, one at a time.

**Which chat this is shows at a glance.** Every chat has the same ground and its title above it. The open one's tab in the sidebar is the chat's own surface, with no edge between them, and the sidebar's edge
goes round it. A tinted sheet over the main chat was tried and not liked: no tinted grounds.

**A chat opens at its end** with the newest 40 lines, and gets 40 more whenever the start of what is loaded comes near. The line being read keeps its place while others come above it, and also when the reply
being written turns into the one that is kept.

**Threads are drawn from what is known, not guessed from words.** An act names its target; a reply carries the id of the words it answers and the topics the assistant says it is about. A thread ends after a long
silence and starts again; a brief looks back at many topics: it wakes none, no thread leads to it, and its topics fold into one line under it. A colour is a place in a list of twelve, given once per topic. With more topics than that, two share one. What asks is amber everywhere,
and nothing else is.

**Agents write markdown, and it is drawn as such** in chats, cards and reports. `marked` reads it and `web/markdown.js` makes the elements one by one, with the text put in as text. So markup in an agent's words shows as the
words it is, a link leads to a web address or nowhere, and no picture is loaded from outside. A line of nothing but bold words is drawn as the heading it is meant to be; a line break stays one; code has a
button that copies it. An agent's words hang on a line in their topic's colour, under the agent's name.

**A picture opens large, to zoom and to move** (`web/viewer.js`). The wheel or two fingers zoom where they are, dragging moves it, and a click goes from all of it to its own size at that place and back. No edge comes further in than
the window's. A click beside it, Esc or "Close" closes it; the button is there because a zoomed picture leaves nothing beside it to click. Of several pictures the next one opens at the same place if it has the same size, so that two versions can be compared there.

## The sidebar

**A count opens its list.** "2 of 5" at a task unfolds the task's steps right there; the rest of the row still opens the topic's chat.

**Topics and projects are renamed where they stand**, from a right-click (also on the title above a chat) or with F2. Enter or a click elsewhere keeps the name, Escape doesn't. A name the user gave stays: agents and the assistant can't change it
on their own account, and the assistant is told so instead of failing silently. Asked for it in words, it uses its own `rename`. A project's name is only a name: it is found by its folder first, so new topics from there still come to it, and it keeps its
place in the sidebar. Two projects can't have the same name.

**A project's folders are set in a small sheet** from the same menu, or in words with the assistant's `folder`. A repository counts as one folder, with its worktrees and all that is inside it. In a folder that is no repository, a repository still counts by itself.
- A folder is one project's alone. Giving it to another says first what would come along, and then moves it with the topics that work in it. A project left with nothing goes away, so two are joined the same way.
- One folder can be marked as the place where new work starts. Without a mark it starts where the topic it grows out of works.
- A folder that is taken away leaves its topics where they are; what starts there later is another project's. One that is called like the project can't go: new work there would find the project by its name.

A project can have several folders: topics from any of them belong to it. One of them can be its home, where work that grows from its topics starts; without one that is the topic's own folder. What already runs in the other folders stays there.

**A right-click on an agent** (or the menu key) offers to open it in Corgi and to restart it. A restart is sleep and waking in Corgi: the program ends and starts again on the same session, with the tools, mods and version that
are installed by then. The model, the effort and the permission mode come along; words left unsent in its tab, and timers it set for itself, don't. `/restart` typed into its tab would do the same, but goes out together with whatever stands in the
prompt, and only Claude Code has it. While an agent works, has stopped for the user, or runs something in the background, the restart waits until it is done, also across a restart of Fetch (`src/restarts.ts`); the
menu can take that back, or cut the work off. With Shift the browser's own menu comes.

A row that changes under the pointer stays the same row: the sidebar changes only what differs, or a click on an agent whose line moves several times a second would be lost. Its rules (`plan`, `taskLine` in
`web/side.js`) touch nothing of the page.

**The user arranges it.** Projects keep the order they were dragged into (Alt+↑ and Alt+↓ do it from the keyboard); a new one comes after those. A star puts a project or a topic first and keeps it in sight however quiet it is.
Order and stars are Fetch's to keep; what is folded belongs to the browser. While a project is dragged all of them are only names, so that every place is near, and the list goes by how far the pointer went, not by
what lies under it.

**Clearing up is one look and one button.** Topics end by going quiet, not by somebody saying so, and their agents' tabs stay in Corgi. So the list shows every topic where nothing goes on, ticks those that were quiet
for some days, and one press clears them: the topic leaves the sidebar and its agents' tabs close. Nothing is lost by it. The topic comes back when anyone goes on there, and words to its agent pick its session up again.
- Not offered: a topic with a star, an open question, a held act, words on their way, a task under way, or an agent that works or stopped for the user.
- Every tab is looked at again just before it is closed. One the user has open, or whose session does something, also in the background, stays, and then its topic stays too. What stayed is told with its reason.
- Shells in which nothing runs are offered apart and never ticked: they may be the user's own.
- Only the user clears. The assistant can only point there.

## Settings

**One dialog, in the manner of "Clear up".** What the browser does (alerts) is kept in that browser. The rest is Fetch's own settings file: a change goes into it at once, through the checks the file is read with, and what
Fetch doesn't know in it stays. The page names the version of the file it changes. When the file is another one by then, nothing is saved and the page shows how it is now. A broken file is shown with its reason and is mended by hand.
The relay is only shown, and of its token only whether there is one.

**The fonts are Hobeaux for titles and Aglet Sans for text, where the settings name an Adobe Fonts project** (`web/fonts.js`), as on the website. Adobe allows them only from its own address and for whoever holds the project, so they are not in the repository, and an install without the setting asks Adobe for nothing: its
page doesn't even allow it. They are loaded by a script after the page and used only once all are there, so Fetch opens as fast and reads the same when Adobe can't be reached.

## Alerts

Notifications and sounds are off until switched on. What to call for is worked out in the page from two states that follow each other (`web/alerts.js`, rules only); `web/alarm.js` does it.
- What was there when the page opened calls for nothing. What comes close together, or while the connection was lost, is one call.
- Each thing is told once, by one tab. The tabs agree through Web Locks, which end with the tab that holds them, so a closed or crashed one leaves nothing behind. If only another tab can sound, that one does both.
- Quiet when a tab that has the focus shows the thing: the main chat, or its topic's chat. An act that waits for a yes counts only in the chat it asks in, since the main one doesn't show it.
- A notification goes away once its questions are settled, or once somebody looks at where they stand. A click leads to the question or the report.
- Browsers let a page sound only after a click or a key in it. Until then a notification comes with the desktop's own sound, and after that without.

**One question doesn't ring twice.** Corgi rings when Fetch's row there turns to `needs_input`. A page that can really call for questions says so for its connection (`/alerts`), and while there is one, the row says `--attention none`
(`src/row.ts`). The row changes only when what waits changes, so a page that comes or goes rings nothing. The sounds Corgi makes for the agents themselves are Corgi's.

## Talking to an agent directly means going to it

Words sent from here reach an agent as a message from another program, and an agent is right to be careful with those: it cannot tell the user's own yes from something a program wrote. What needs the user's own
hand, such as a permission prompt, is answered in the agent's pane. A click on the agent goes there.

## Safety

The page is served on this computer only, at an address with a key. Another host name, another origin or no cookie is refused. Paths on the disk stay in the program; the page asks for pictures and files by an id it was given. Behind the id stands the file's own name (`/file/<id>/plan.md`), because a browser saves a file under the end of its address.
Text from agents goes in as text, never as markup, and the page runs no script and takes no style that is not its own.
Pictures, films and sound that came with a message are kept by Fetch as they were then, up to 100 MB each: agents write over what they show and clear the folders it is in. A document is not copied, since its reader wants
what it says now. What is no longer there is named, and said to be gone.
A file that came with a message is played or shown where it stands, or is a link; one that a text names as code by its whole path is a link too. An agent's own html page opens in a tab in a sandbox: its scripts run, but it has
another origin, no cookie, and reaches no server, Fetch included. Source code comes as plain text and an unknown type as a download.

## New versions

`src/updates.ts` compares the files Fetch runs on with those it started with. A change counts once two looks in a row found the same, so a merge that is half written is never offered. A restart first runs
`fetch --live --check`, which loads everything and stops before anything is opened; then it waits for turns and answers that are under way; then the new program takes the old one's place, in the same process and
terminal. Nothing watches over the first from outside, so nothing else has to be kept up to date.
The first push to a page has the version at its top, where every version of the page looks: one left open over a change then loads itself anew, whatever else in the pushes is different.

**After an update the page says what is new** (`src/changes.ts`, `web/changes.js`): the lines of `CHANGES.md` the user has not seen, above the chat, until "Got it". They are written for whoever uses Fetch; commits are for whoever works on it. What was
seen is kept by title in Fetch's database, so it is put away in every browser at once, and lines of several updates come together. The list takes neither the keyboard nor a card's place. A first start tells nothing, since then all is new. The file is no part of what makes a new
version: a line added alone waits for the next one. Settings has the whole list.
