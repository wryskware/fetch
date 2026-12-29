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

**Not now has an end.** Put off without one, a question came back with every brief and whenever its topic was opened, so it was never really away; and away for good it would be forgotten. So it is snoozed until a time: a plain "Not now"
means the next morning, the arrow beside it offers others. Until then it is in no chat's stack, counts nowhere as waiting and calls nobody. When its time is up it asks again and may call again. The chip at the top right is the way to all of them, "+2 snoozed"
on a card the way from the stack. A look at one doesn't wake it: it can be answered, or left as it was.

**Minimized is not snoozed.** It is for a moment, for all cards at once and only on the screen: one line above the box, which says what asks. New questions leave it so. Only an act of Fetch's own that waits for a yes opens it. While it is minimized, what is typed is for Fetch,
as no question is on the screen that a "yes" could mean. Alt+↓ and Alt+↑ do both.

**Maximized, a card fills the window.** For long texts and for pictures that are to be compared, which get up to three quarters of the height. The box stays under it, as answers in one's own words are written there. It holds for the stack and not for one card: whoever turns to the next or
answers has that one large, too. It ends with "Restore", with the last card, in another chat, and when words go to Fetch, whose reply is in the chat underneath. A refresh doesn't keep it. Alt+↑ and Alt+↓ go one size up and down: a line, a card, the window. Esc lets go of a picked answer first and then of the size.

**A card scrolls as one.** Its last line always stays in sight, and so do its choices while they take less than about two fifths of the card. Longer ones come after the text, or a small screen would show little else. ↑ ↓ (with nothing in the box), Page Up and Page Down scroll it from the box. The card gives way to all else in the column, so the page never gets higher than its window.

**The border says how much a card presses.** An ordinary one has a thin, quiet border. One that holds work up (`urgent`) has a bright and thicker one. One that needs the user's OK, since it can't be undone, glows as well. The same shows at the edge of a card behind another, as a card never comes in front by itself, and on the minimized line for the most pressing one.

**Reports are in the same stack, under the questions.** They look like questions, in indigo: warm stays for what waits for an answer. These rules are theirs:

- A question that comes in goes over a report, as a report can wait; not while something is written or picked in the box. Whoever turned past the questions to a report keeps it: only a question that came later goes over it.
- What one agent reported on one topic and is not read stands on one card: the newest in full, and above it the ones before it, a line each, that a click opens. Agents tell of every step, and with a card for each the user went through all that was out of date first. The rules are in `web/fold.js`. An urgent report and one that offers something keep a card of their own.
- What the earlier ones still say that matters stands above the newest: a small model reads all of them (`src/earlier.ts`) and names what the owner would miss, each point with the report it is from, which a click opens. It gets what the owner wrote on the topic meanwhile and
  the questions still open too, so that it doesn't bring up what is settled. It only reads: nothing follows from what it says. The card is there without it, and with none, after two failures say, it shows the lines. A stack is read only while somebody is at the page (`src/stacked.ts`):
  over two days, four of five would have been out of date before anyone looked. A summary is of certain reports, and a card with others doesn't show it. Once it is there the lines fold into one, or the newest would be out of sight.
- The pictures of the earlier reports are small beside that line and open large; a line says what came with its report.
- Everything on such a card counts for what is on it: Enter, Not now, and a reply, which goes to the agent on the newest one. It is never more than what was shown: while somebody is at the page, or a reply is begun, the card in front takes in nothing new, and a newer report is the next card. Once nobody was there for two minutes, they join.
- Enter on an empty box puts the report away and brings the next. A key that is held down counts once, or it would clear the stack unread.
- "Done with all 5" needs a second click, and puts away the five it named, not one that came between the clicks. A report with a reply begun on it stays.
- A reply goes straight to the agent, on the card its report was on, and stands in the chat like an answer. "Start it" goes to Fetch, which starts what the report offered.
- In its topic's chat a report is one line while it is on a card, and whole once it was read. It would stand there twice. In a talk with the agent its pictures and films show all the same.
- A brief leaves out what was read on a card. What was reported before there were such cards has none, or they would all have come at once.
- The page has at most 100 of them at a time; the next come as these are read.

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
button that copies it, and a click on code within a line copies that. Markdown is made for people who write it on purpose. Agents often paste a command as plain text, and it took the backslashes out of one that was then run. So a backslash is always shown,
also where markdown would only use it up (inside a table, `\|` is still a |), and a line that is plainly a command becomes a box of code by itself (`web/commands.js`). It is taken out whole, before any rule of markdown sees it, with the lines it goes on in. It has to begin with a known program or a script's
path, hold something only commands have, and no word of a sentence: held against 1,976 real texts it found 16 pieces, all commands. A miss costs little, a sentence in a box looks odd, so in doubt it stays text. A box with one line wraps, since who runs a
command wants to see all of it. Agents are told to mark theirs (`mod/hooks/tools.ts`). What is marked and copied by hand is text alone, too: with the page's look it would be of no use in a mail. An agent's words hang on a line in their topic's colour, under the agent's name.

**A picture opens large, to zoom and to move** (`web/viewer.js`). The wheel or two fingers zoom where they are, dragging moves it, and a click goes from all of it to its own size at that place and back. No edge comes further in than
the window's. A click beside it, Esc or "Close" closes it; the button is there because a zoomed picture leaves nothing beside it to click. Of several pictures the next one opens at the same place if it has the same size, so that two versions can be compared there.

With a finger or a pen, a swipe to the side goes to the next picture or the one before: the two move with the finger, and letting go early or slowly brings the first one back. A second finger ends a swipe and zooms. While a picture is zoomed, one
finger moves it and never turns to another. A mouse has the arrow keys and the two buttons below the picture instead, since a drag with it was always for moving. The pictures before and after are loaded ahead. A picture that came as a file opens the
same way; with Ctrl or the middle button it opens in a tab of its own.

## The sidebar

**A count opens its list.** "2 of 5" at a task unfolds the task's steps right there; the rest of the row still opens the topic's chat. A list whose steps are all ticked is not there any more, unless it waits for somebody.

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

**The sidebar goes along with the cards** (`web/follow.js`). When a card comes to the front, its topic comes into sight in the sidebar, in the middle unless it was in sight already, and its name has the card's colour. A topic that is folded away or old has its row for
as long as its card is in front. It goes there once for each card: whoever scrolls on is not taken back by news. While the user has a hand on the sidebar, moves a project or changes a name, it waits. On a narrow page the list
under "Topics" is there already when it is opened.

**"Active first" at the foot of the sidebar** puts the topics that are worked on now above all projects, each with its project's name beside it: those where an agent works or a task goes on. They are out of their projects for
that time, so no topic is there twice, and a project of which nothing is left goes too. A topic that waits for the user and is not worked on stays where it is, as the cards bring those. The browser remembers the choice, so it can differ between two screens.

**Topics are archived: they leave the sidebar, and their agents' tabs in Corgi close.** Nothing is deleted. Topics end by going quiet, not by somebody saying so, and nobody has the attention to put each away. So there are three ways:
- **By itself.** A topic that reached its goal goes after three quiet days (Settings has the number, or never). A small model reads how it ended and says whether it is finished; one where a step is still missing, whoever has to do it, stays.
  One line in the main chat tells which went and what could still be done there, with "Bring back" beside it. A topic with a report nobody has read stays, and so does one that was brought back, until something more is said there.
- **"Archive" with a right-click on the topic,** or in words to the assistant. This goes for that one topic at once, also when it has a star, or a task or an agent that only waits.
- **"Clean up" at the foot of the sidebar.** The list shows every topic where nothing goes on, ticks those that were quiet for some days, and one press archives them.

**New words to an archived topic start a new agent.** Each word to a session costs all that was said in it, and most of a finished topic's is no longer needed. The new one gets the goal, where it stands, what was finished, decided and reported last, the files
that were changed last, and where the old session is, to search it. Only "Bring back" gives the topic the agent it had, and so does working on in the old session by hand.

What holds for all three:
- Not archived: a topic with a star, an open question, a held act, words on their way, a task under way, or an agent that works or stopped for the user.
- Every tab is looked at again just before it is closed. One the user has open, or whose session does something, also in the background, stays, and then its topic stays too. What stayed is told with its reason.
- Shells in which nothing runs are offered apart and never ticked: they may be the user's own.
- The assistant archives only when the user says so.

## On a phone

`web/small.js` and the last blocks of the style sheet. A phone is a screen with only a finger and little room (`onPhone`); a handheld or a laptop with a touchscreen keeps the page as it is, with larger places to hit.
- **The side panel lies over the page, so it needs a way out that it doesn't cover.** Its own "Close", a tap beside it, a push to the left, and a tap on any chat, also the one that is open already.
- **The keyboard comes when somebody wants to write.** Elsewhere the page keeps the keyboard's place in the box after every click. On a phone that would cover half the page each time, so only a tap on the box, or on an answer in one's own words, does it.
- **The page is as high as what is seen of it.** An iPhone lays its keyboard over the page and tells nobody but the visual viewport; the page follows that (`followRoom`), so card and box stand above the keyboard. Zooming in with two fingers takes no room away and is left alone.
- **Return begins a new line**, as there is no Shift+Enter; "Send" sends. "+" beside it adds pictures, as there is little to paste from.
- **The line above a chat is two on a narrow page.** One line would squeeze a long title into a column. So the buttons, whom one talks to and the snoozed questions share the first, and the title has the second with its star and "About". It takes two lines at most, and "About" shows all of it. The main chat has a short title and nothing to switch, so there it stays one.
- **A long press is the right-click.** Android's browsers do that themselves. Safari on an iPhone doesn't, so the page makes it (`longPress`).
- Fields have letters of 16 px at least, or Safari zooms the page in at a tap and leaves it so.

## Settings

**One dialog, in the manner of "Clean up".** What the browser does (alerts, and how the main chat's threads are drawn) is kept in that browser. The rest is Fetch's own settings file: a change goes into it at once, through the checks the file is read with, and what
Fetch doesn't know in it stays. The page names the version of the file it changes. When the file is another one by then, nothing is saved and the page shows how it is now. A broken file is shown with its reason and is mended by hand.
The relay is only shown, and of its token only whether there is one.

**The fonts are Hobeaux for titles and Aglet Sans for text, where the settings name an Adobe Fonts project** (`web/fonts.js`), as on the website. Adobe allows them only from its own address and for whoever holds the project, so they are not in the repository, and an install without the setting asks Adobe for nothing: its
page doesn't even allow it. They have no arrows for "->" and "=>", which the computer's own font draws, so those few signs still come from that one (`arrows` in `web/style.css`), where the computer has it. They are loaded by a script after the page and used only once all are there, so Fetch opens as fast and reads the same when Adobe can't be reached.

## Alerts

Notifications and sounds are off until switched on. What to call for is worked out in the page from two states that follow each other (`web/alerts.js`, rules only); `web/alarm.js` does it.
- What was there when the page opened calls for nothing. What comes close together, or while the connection was lost, is one call.
- Each thing is told once, by one tab. The tabs agree through Web Locks, which end with the tab that holds them, so a closed or crashed one leaves nothing behind. If only another tab can sound, that one does both.
- Quiet when a tab that has the focus shows the thing: the main chat, or its topic's chat. An act that waits for a yes counts only in the chat it asks in, since the main one doesn't show it.
- A notification goes away once its questions are settled, or once somebody looks at where they stand. A click leads to the question or the report.
- Browsers let a page sound only after a click or a key in it. Until then a notification comes with the desktop's own sound, and after that without.

**On a phone Fetch sends them itself.** Browsers there show none for a page, and a page in a pocket doesn't run. So it is Web Push: the browser gives an address at its maker's service, Fetch sends there (`src/push.ts`), and the browser wakes a small program that shows it (`web/sw.js`).
- **What to call for follows the same rules** (`web/alerts.js`), only that Fetch works it out. Each device has its own choices. What comes within three seconds is one call, and what was settled or read by then is none.
- **A page left open must not keep the phone quiet.** The usual case for a phone is that the user walked away from a page that still has the focus. So when some page shows the thing, Fetch waits a minute: if somebody clicked, typed or scrolled there after it came, it was seen, and otherwise the phone is called. A page that only connects anew says nothing about anybody being there.
- **What leaves the computer** goes to Apple, Google, Mozilla or Microsoft, whichever the browser is from, and to no other address. It holds the title of the topic and the first line, encrypted for that one browser (RFC 8291), and always has the same length. The service sees that something was sent, when, how pressing it is, and from which internet address. The signature it asks
  for has to name a contact; it names nobody.
- **What was settled elsewhere leaves the phone.** Each notification has a number, and Fetch keeps which it sent to which phone and for what (`phonesShown`). A question's is over once it is settled or snoozed, a report's once it is read. Being looked at is not enough, other than on the desktop. Every call names the numbers that are over, and the program in the browser closes those.
- **At once takes a call of its own**, and that has to show something: Safari counts each call that shows nothing, never forgets one, and takes the page's leave away at the third. So the program shows a silent line and closes what is over. What is settled within eight seconds goes with one call. A page on the phone tells Fetch what is still there, so that nothing is called for that the user swiped away or settled on the phone itself.
- **On an iPhone that line stays.** Since iOS 26.5 WebKit refuses to close a notification in its first 30 seconds, and says so to nobody; it is meant to stop exactly this, showing one and closing it at once (`Notification::close` in WebKit's `Notification.cpp`, commit 7ab26d3bede6). A `tag` doesn't replace an earlier one there either, nor does a declarative push. So for whatever Apple passes on, a Mac's Safari included, Fetch sends the call only when at least two can go, an earlier such line counted, and they are a minute old. One line is then left, and says how many were settled. The next call closes it, whatever it is for, and so does opening Fetch there, which takes along all that is settled. One settled notification alone waits for either of these: a call would only put another in its place. Other browsers let the program close the line again, so there it still does. The switch turns the calls off everywhere.
- What stays open: when a phone was off and several calls reach it together, they are too young to be closed by each other, and stay until Fetch is opened there.
- Safari doesn't replace a notification by its `tag` (WebKit bug 258922), so nothing here relies on that.
- An iPhone or iPad allows this only for a page that was put on the Home Screen, which is what the manifest and the icons are for. Settings says what is missing on the device it is open on (`lacks` in `web/phone.js`).
- A device that is signed out gets nothing from then on, and so does every device when the address in the settings changes. A service may say that it doesn't know an address any more. Google was seen to say so of one it had just given out, so Fetch tries a few times before it forgets the device, and the page takes a new address when it is opened next.

**One question doesn't ring twice.** Corgi rings when Fetch's row there turns to `needs_input`. A page that can really call for questions says so for its connection (`/alerts`), and while there is one, the row says `--attention none`
(`src/row.ts`). The row changes only when what waits changes, so a page that comes or goes rings nothing. The sounds Corgi makes for the agents themselves are Corgi's.

## Talking to an agent directly

**A switch at the top of a topic's chat, "Fetch | Its agent".** On "Its agent", what the user types goes to the topic's agent word for word, and what the agent writes in its session stands in the chat while it is written. The assistant is not
asked, sorts nothing and says nothing. It lasts until the user switches back, also over a refresh and a restart. A line in the chat says where the talk began and where it ended.
- **No model carries it.** Fetch's mod in the session holds a line to Fetch (`mod/hooks/line.ts`, `src/agents/line.ts`), a socket in Fetch's own folder. Over it the words go in as the user's prompt, and the text is passed on as it streams. The agent calls no tool for it and has no turn more. What it reads beside
  the words is one note where the talk begins and one where it ended.
- In the middle of a turn the words reach the agent at its next step, as words typed in its tab do. It is the same session: what is typed in the tab shows in the chat as well.
- **It is one agent, and stays that one**, for as long as it is on the topic: the first one when the user switched.
- The box is in the colour of what goes to an agent. A picked answer still goes to its card, and `/model` and the like to Fetch.
- **What the agent writes is the other side of the chat**, drawn like Fetch's words elsewhere: no line beside it and no name over it. With those it looked like a quotation, as if somebody told what the agent had said.
- **A question is no card there; it stands in the talk with its choices**, as a card broke off what the user was in the middle of. One that Fetch found in a message stands right under that message, and then only with the choices, as the words are above it. Any other stands where it was asked, also that of a piece's agent in the
  planning thread. A pick goes into the box as on a card, so a comment can go along, and Esc lets go of it. What is typed without a pick goes to whom one talks to. A question that is out of sight has one line above the box that leads to it. In the main chat it is a card as ever, so it reaches a user who is elsewhere (`asked`, `answer` in `web/stack.js`).
- **Reports and snoozed questions stay cards**, and are minimized in a talk. A click opens them, here only.
- **What the agent shows stands under its words.** A picture, film or sound it names by its whole path as `code`, or as a markdown picture, shows there; one that is named again and again shows where it was named last. Fetch keeps a copy, as of all that agents show.
  What came with a report stands under the words the agent wrote right after it, as these tell of it and the card is minimized. When there are none, within five minutes and before the user writes again, it stands under the report's line (`underWords` in `web/fold.js`). In a talk nobody should have to look for a card to see what is talked about.
- What the user reads along makes no card, but for a planner's question: a few seconds after it, its choices stand under it (`askedHere` in `src/fetch.ts`). Nobody is called for it, as the user has read it; left open, it waits in the main chat like any other. What the agent wrote last while no page with this chat had the focus is sorted as ever, and comes up as a card if it asks or tells something. Going on with the talk settles such a question. On a phone the page counts as read while it is on the screen: a browser there can say that it has no focus until a field is tapped.
- **In a planning thread one question is open at most of those found in the talk**: a new one takes the place of the last, also when a fresh planner asks it. Words to the planner settle it, and so does "Hand off…" when it asks whether to start. Its card shows the pictures and films that the message names.
- **Without a line** the words go as a message through Corgi, marked as the user's, and the answer appears once it is done: agents that run without the mod or with an older one, and those that aren't Claude Code. The line below the box says which it is, and that words wake an agent that sleeps or open a closed session again.
- A line that was there and is gone for a moment, as the session or Fetch starts again, is waited for, half a minute at most. Then the words go as a message.
- Claude Code takes nothing from a mod after the user stopped the session with Esc, until something is typed there. Words then go as a message as well.
- **What needs the user's own hand stays in the agent's tab**, such as a permission prompt: Claude Code lets no program answer it, and is right to. The chat says that the agent waits there, with a way to go to it.

## Planning threads

What they are for is in [[planning]]. On the page a thread is a topic's chat with the plan as a third column (`web/thread.js`). Under 1120 px there is no room for three, so "The plan" beside the title brings it over the talk.

- **A thread has no switch.** What is typed in it goes to its planner, always. The switch between Fetch and the agent exists because a topic has two one can talk to; here is one.
- **A card stays in the middle** while the column is there, also for whoever has cards at the side: two columns beside a talk leave no talk.
- **A click on a line changes it where it stands**, with "Strike it" beside "Save". A struck line can be put back for ten minutes. While somebody writes in a line, news moves it but never takes the field, the words or the keyboard away, and a line the planner drops meanwhile stays until it is saved or left.
- **"Hand off…" turns the same column into the list of pieces**, all ticked. A piece that waits for another is unticked with it and ticked with it, since the one can't begin without the other.
- **In the sidebar** the topics of the pieces hang under their thread and stand nowhere else. The thread has a diamond, one bar with a part for each piece, and the number of whatever waits for the user in any of them.
- **A card of a piece belongs in two chats**, its topic's and its thread's. In the main chat it names both. The planner's word stands under the question, beside a line in the card's own colour.
- **What the planner answered** is one line in the thread's chat that names the decision, with "Undo", and opens to the question and the answer. A report of a piece is one such line there too, and in full in the piece's own chat.
- "New plan" stands under each open project, and in its menu. A thread in which nothing was said is used again, and goes after a day.
- **"Talk it over" stands beside "in your own words"**, not among the answers: it is what one does instead of answering. It isn't on a card that is looked at in the thread where it is talked over. What was typed on the card goes along into the thread's box, unsent.
- **"Plan this together" is quiet under the newest reply**: with a mouse it shows when the pointer is on the reply. Where the assistant offers a thread, it is a button in plain sight and stays there. A right-click on a line of a chat has it too, but not on what the browser's own menu is good for: marked words, links, pictures, code. When nothing says which project the line is about, a small menu asks.
- **The card of parked ideas** has three buttons for each idea and no field for words. Its "Close" is called "Leave them parked".

## A link to a topic

`#topic=<id>` behind the page's address opens that topic. It is used once and then taken out of the address. An id that isn't there is ignored.

`POST /show {topic}` sends a page that is open already there, for a program on the user's desktop, which can't move a browser's tab itself. It goes to one on the same computer as the caller, by the address Tailscale says it came from, and there to the one looked at last. The answer is `{"ok": true, "shown": 1}` only when the page said that it went; one that sleeps, or none, is `"shown": 0`. What lies over the chat closes, and what was begun in it stays.

## The native panels

Panels of a desktop can show the same Fetch without a browser. They are a program of their own, elsewhere, and take the page's stream and calls. They have the daily things in full: cards, chats, planning, talking to an agent and archiving a
topic. Settings, project folders, "Clean up", renaming and the drawn threads stay in the browser, as each would have to be kept up with every change to the page.

**Nothing in them breaks when the page gets something new; they just don't have it, and nobody notices.** So everything the page has got a word in `src/testing/panels.ts`: the panels have it, it isn't for them and why, or they lack it. Whoever changes the page is stopped until the new thing has its word:

- **What the page is sent**, field by field and also what a field can say, such as a new kind of question. It is held against the types, so `bun run check` names it, whether or not a test has ever sent it.
- **The calls**, and what can be told with each; the rest of the stream; and what a chat comes with (`src/panels.test.ts`).
- **The rules the panels have in words of their own**, such as which reports share a card. A change of one asks that the panels be held against it anew. Comments and spaces don't count.
- **What users were told of** in `CHANGES.md`, for what is only drawn anew. This is the only sign of such a change: one that has no line there and sends nothing new passes unseen. So does a new field of what is sent without a type of its own, and what the server tells one page alone.

`bun run panels` lists what the panels lack. With the folder of their code behind it, it also names what the list says they have and their code never mentions. That doesn't run by itself: the panels aren't on every computer that has Fetch.

## Safety

Fetch listens on this computer only, at an address with a key. Another host name, another origin or no cookie is refused.
The setting `address` adds one more: the https address where the user's other devices open the page. Something on this computer has to pass on what comes there, such as `tailscale serve --bg 4747`, and it must never face the open internet. A new browser there gets nothing but a field for a code, and the name and icons a phone needs for its Home Screen. The code is made in Settings in a browser that is signed in, works once and for 15 minutes, and ten wrong ones void every code. Each browser gets a token of its own for it, of which Fetch keeps only the hash, and Settings lists them and signs one out, which closes its page. The key does nothing at that address, and the assistant's tools don't answer there. What came through Tailscale's Funnel is refused.
Paths on the disk stay in the program; the page asks for pictures and files by an id it was given. Behind the id stands the file's own name (`/file/<id>/plan.md`), because a browser saves a file under the end of its address.
Text from agents goes in as text, never as markup, and the page runs no script and takes no style that is not its own.
Pictures, films and sound that came with a message are kept by Fetch as they were then, up to 100 MB each: agents write over what they show and clear the folders it is in. A document is not copied, since its reader wants
what it says now. What is no longer there is named, and said to be gone.
The copies go after so many days (`copies` in the settings, 30 when left out), counted from when their report was read or their question settled. What still waits for the user keeps its pictures, and so does an old picture that something newer shows, too. The words stay, and an expired
picture is named and said to have expired (`src/copies.ts`). Pictures the user pasted are not copies and stay.
They can be in another folder, on another disk. `shown` in Fetch's own folder is then a link to it, so every path written down before stays right. When the folder changes, Fetch copies what is there, compares each file, turns the link, and only then clears the old place. A disk that is
missing never counts as expired: new copies go to Fetch's own folder until it is back. The folder may be one that systemd clears of what is old: each copy has the sticky bit, which tells `systemd-tmpfiles` to leave it.
A file that came with a message is played or shown where it stands, or is a link; one that a text names as code by its whole path is a link too. An agent's own html page opens in a tab in a sandbox: its scripts run, but it has
another origin, no cookie, and reaches no server, Fetch included. Source code comes as plain text and an unknown type as a download.

## New versions

`src/updates.ts` compares the files Fetch runs on with those it started with. A change counts once two looks in a row found the same, so a merge that is half written is never offered. A restart first runs
`fetch --live --check`, which loads everything and stops before anything is opened; then it waits for turns and answers that are under way; then the new program takes the old one's place, in the same process and
terminal. Nothing watches over the first from outside, so nothing else has to be kept up to date.
The first push to a page has the version at its top, where every version of the page looks: one left open over a change then loads itself anew, whatever else in the pushes is different.

**New versions can come from another copy** (`src/upstream.ts`): the setting `updatesFrom` names it, as a git remote or its address, and without it Fetch asks nobody. It is for somebody who runs Fetch on two computers, each naming the other, as well as for a clone that follows a public one. Fetch looks at the start and every five minutes, by the clock, so a computer that slept looks when it wakes. It brings `main` in its folder forward only when that is a plain fast-forward, the folder is clean and on `main`; the page then offers the version like any other, and the restart stays the user's.

- **It only fetches**, into a name of its own (`refs/fetch/updates`). Pushing would need the other computer to be on and its folder to be free, and one that is off would miss it. `origin` is never assumed, as it may be another place than the one to follow.
- **When both have changes it touches nothing** and says so in the line for what is wrong, on the page and in the native panels, until somebody merged. So it does when the folder isn't on `main` or has files changed by hand, but only if there is something new to take.
- **A copy that can't be reached is no trouble**, since a computer may be off. Settings says when it was last reached, and what git said if it wasn't; a wrong address shows there. Git asks nothing on the terminal, so the way there has to work without a password.

**After an update the page says what is new** (`src/changes.ts`, `web/changes.js`): the lines of `CHANGES.md` the user has not seen, above the chat, until "Got it". They are written for whoever uses Fetch; commits are for whoever works on it. What was
seen is kept by title in Fetch's database, so it is put away in every browser at once, and lines of several updates come together. The list takes neither the keyboard nor a card's place. A first start tells nothing, since then all is new. The file is no part of what makes a new
version: a line added alone waits for the next one. Settings has the whole list.
