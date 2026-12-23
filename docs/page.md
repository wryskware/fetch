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
silence and starts again; a brief looks back at a topic and doesn't wake it. A colour is a place in a list of twelve, given once per topic. With more topics than that, two share one. What asks is amber everywhere,
and nothing else is.

**Agents write markdown, and it is drawn as such** in chats, cards and reports. `marked` reads it and `web/markdown.js` makes the elements one by one, with the text put in as text. So markup in an agent's words shows as the
words it is, a link leads to a web address or nowhere, and no picture is loaded from outside. A line of nothing but bold words is drawn as the heading it is meant to be; a line break stays one; code has a
button that copies it. An agent's words hang on a line in their topic's colour, under the agent's name.

## The sidebar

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

## Talking to an agent directly means going to it

Words sent from here reach an agent as a message from another program, and an agent is right to be careful with those: it cannot tell the user's own yes from something a program wrote. What needs the user's own
hand, such as a permission prompt, is answered in the agent's pane. A click on the agent goes there.

## Safety

The page is served on this computer only, at an address with a key. Another host name, another origin or no cookie is refused. Paths on the disk stay in the program; the page asks for pictures by an id it was given.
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
