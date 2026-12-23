//! The tools an agent has to reach the user: their names, what they say of themselves and their inputs. Nothing else, so that the mod, Codex's server and the
//! commands all offer the same ones. What they do is in Fetch's `src/desk`.

const ATTACH = `pictures: absolute paths of images (png, jpg, gif, webp).
files: absolute paths of any other file: video, audio, logs, archives. Pictures for images, files for anything else.`;

const OFFER = `offer_topic, offer_doc, offer_brief: when your work turns up something that deserves its own topic and is not yours to do now, offer it as a new topic and say why in the card; never start it yourself. offer_topic is its title in a few words (at most 80 characters). offer_doc is an absolute path to a doc you wrote for whoever picks it up; offer_brief is a few words for them (at most 2000 characters; anything longer goes in the doc). The user starts it, or leaves it.`;

const text = (description: string) => ({ type: "string", description }) as const;
const PICTURES = { type: "array", items: text("An absolute path to an image.") } as const;
const FILES = { type: "array", items: text("An absolute path to any file that is not an image: video, audio, a log, an archive.") } as const;
const OPTIONS = { type: "array", items: text('"LABEL: what the user would see or get"'), maxItems: 9 } as const;
const OFFERS = {
  offer_topic: text("A new topic you offer the user: its title, in a few words (at most 80 characters)."),
  offer_doc: text("With offer_topic: an absolute path to a doc you wrote for whoever picks it up."),
  offer_brief: text("With offer_topic: a few words for that session, at most 2000 characters."),
} as const;

export const TOOLS = [
  {
    name: "ask_user",
    title: "Ask the user",
    isDeferred: false,
    description: `Ask the user a question. It is filed as a card with Fetch, the assistant the user works through, and you get the card's id. A question for the user is filed here, not asked in your reply: the user does not follow each thread, and Fetch brings them the cards. The answer comes back as a message beginning [card ID].

kind:
- look: a taste call: how something looks, sounds or reads
- direction: what to build, scope, a design choice
- approval: a go for something that cannot easily be undone
- chore: something only the user's hands can do (the one kind that may have no options)

question: one plain sentence, readable with no other context.
options: at most 9, each "LABEL: what the user would see or get", e.g. "A: dark blue, reads as night".
pick and why: your own recommendation (one option's label) and one line of why; needed whenever there are options.
priority: low, or normal (the default). high only with blocks, saying what cannot go on until the user answers. An approval is always high: leave priority out.
ships_unless: A look call is shipped and filed with ships_unless only when one revert undoes it, nothing else will be built on it before the user looks, and it is not a first impression or a style other work will copy; every other question waits. With it you have already gone ahead with your pick, and the user only needs to object.
${ATTACH}
${OFFER}

follows: the id of an earlier question of yours, when its answer left a decision open and you still need it. Say the question as it stands now, with your explanation in it; options you leave out are taken over from the earlier one.

One subject, one card: while a question is open, change it with reply_on_card; a new subject is a new ask_user. Whatever the user answers settles a question for good, so nothing brings it back but a new one. Something the user should know that asks nothing is a report_to_user. Who is asking is taken from this session; never type it.`,
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["look", "direction", "approval", "chore"] },
        question: text("One plain sentence, readable with no other context."),
        options: OPTIONS,
        pick: text("Your recommendation: one option's label."),
        why: text("One line of why you pick it."),
        priority: { type: "string", enum: ["low", "normal", "high"], description: "low or normal (default); high only with blocks." },
        blocks: text("What cannot go on until this is answered, in a few words."),
        pictures: PICTURES,
        files: FILES,
        ships_unless: { type: "boolean", description: "Only for a look call that may ship (see the rule above)." },
        follows: text("The id of the settled question this one goes on from."),
        ...OFFERS,
      },
      required: ["kind", "question"],
    },
  },
  {
    name: "report_to_user",
    title: "Report to the user",
    isDeferred: false,
    description: `Tell the user something they should know, with no question in it. It is filed as a card with Fetch, the assistant the user works through, and you get the card's id. The user does not follow each thread, so something they need to know that is only in your reply may never be seen.

File a report:
- when work the user is waiting on is finished, or has failed;
- when you stop to wait on something long (a build, a training run), saying what you will do when it ends;
- when there are results worth looking at: attach pictures, or files for anything that is not an image.
One report when it matters, not one per step; routine progress stays in the thread.

text: at most 4000 characters, line breaks kept. The first line names the report in the user's list, so make it stand on its own; put long detail in a file and give its path.
priority: normal (the default) or low. high when the user asked to be told at once ("get back to me asap"), or when something the user relies on is broken.
${ATTACH}
${OFFER}

A question goes through ask_user, not here; a follow-up on a subject that already has a card is a reply_on_card. If the user replies on the report, it comes as a message beginning [card ID]. Who is reporting is taken from this session; never type it.`,
    inputSchema: {
      type: "object",
      properties: {
        text: text("What the user should know, at most 4000 characters; the first line names it."),
        priority: {
          type: "string",
          enum: ["low", "normal", "high"],
          description: "normal (default) or low; high when the user asked to be told at once or something the user relies on is broken.",
        },
        pictures: PICTURES,
        files: FILES,
        ...OFFERS,
      },
      required: ["text"],
    },
  },
  {
    name: "reply_on_card",
    title: "Reply on a card",
    isDeferred: false,
    description: `Put your words on a card: your answer to the user there, or a follow-up on the same subject. A message beginning [card ID] came from that card. When its last line asks for a reply ("(Reply on the card, not here: ...)"), answer with this tool on that card, not in your reply text: the user reads the card, not this thread. When the message says no reply is needed, reply only to come back on it; that reopens the card with its history.

While your question is open, a reply with options replaces its choices, and one without says something beside it. Once the user has answered, the question is settled: a reply is news to them and asks nothing. When you still need a decision, say the question again here as it stands now, with its options; that files a new question.

text: at most 4000 characters, line breaks kept; put long detail in a file and give its path.
options, pick, why: a new set of choices, written as for ask_user.
${ATTACH}`,
    inputSchema: {
      type: "object",
      properties: {
        id: text("The card's id, as in [card ID]."),
        text: text("Your words, at most 4000 characters."),
        options: OPTIONS,
        pick: { type: "string" },
        why: { type: "string" },
        pictures: PICTURES,
        files: FILES,
      },
      required: ["id", "text"],
    },
  },
  {
    name: "cards",
    title: "Cards with the user",
    isReadOnly: true,
    searchHint: "this thread's open cards for the user, or one card in full",
    description: `List this thread's open questions to the user, and the cards on which the user waits for your reply_on_card. With an id: that one card in full, open or settled, with its messages.`,
    inputSchema: { type: "object", properties: { id: text("A card's id, to read that card in full; leave it out for the list.") } },
  },
  {
    name: "withdraw_card",
    title: "Withdraw a card",
    searchHint: "take back a question or report filed for the user",
    description: "Take back an open card this thread filed, once the question no longer matters or the user has answered it in this thread.",
    inputSchema: { type: "object", properties: { id: text("The card's id.") }, required: ["id"] },
  },
  {
    name: "topic",
    title: "Read the topic",
    isReadOnly: true,
    searchHint: "this session's topic: its open cards, its notes and the user's answers",
    description: `Read a topic. A topic is a piece of work; your cards and tasks are filed on it, and it outlives the sessions that work on it. This prints its title and id, what done means, where it stands, the topic it grew out of, its sessions (which one is you), its notes, its open questions, its tasks, and what was lately reported, asked and answered. It changes nothing.

Use it when you were started on a topic that existed before you (your brief says so), to read what was asked and answered there before you go on; and to see what the user already answered on your topic before you ask again. With no id it is this session's own topic.
id: another topic's id, to read that topic instead.`,
    inputSchema: { type: "object", properties: { id: text("A topic's id; leave it out for this session's own topic.") } },
  },
  {
    name: "note",
    title: "Note on the topic",
    searchHint: "keep a path, command or decision on this session's topic",
    description: `Keep a note on your topic, for the user and later sessions to find after the card is closed: a path, a command, a URL, a value or a decision worth keeping. It sends no notification and opens nothing; a question is an ask_user, news the user should see is a report_to_user. Don't note routine progress. A note stays until it is deleted or the topic is closed; the topic tool lists them.

Give exactly one of:
text: the note, at most 4000 characters, line breaks kept. You get its id.
delete: the id of a note this session posted, to delete it.
Who is noting is taken from this session; never type it.`,
    inputSchema: {
      type: "object",
      properties: {
        text: text("The note, at most 4000 characters."),
        delete: text("A note's id, to delete a note this session posted."),
      },
    },
  },
  {
    name: "task",
    title: "Keep a task",
    isDeferred: false,
    description: `Show the user how far your work is. Fetch shows it beside your topic; the user looks there to see that what they approved is being built. File one when you begin work that takes more than a few minutes, tick its steps as they are finished, and end it.

title: what you are doing, in a few words the user would use.
steps: the whole list each time, in order, "[x] " before each that is finished: ["[x] draw the card", "tests", "try it in the page"]. A step is finished when it is checked, not when it is written. Three to eight steps the user would understand.
now: what you are on now, in one line, when the steps don't say it.
waits_on, waits_for: when the work stands still: on the user, another agent, a job or a time, and what for, in a few words. waits_on "nothing" when it goes on again. Work that is built but waits for the user's go is waiting, not done.
end: done, dropped or failed.

What you leave out stays as it was. With no id it is your current task, or a new one when the title is new. It sends no notification, so call it whenever a step is finished; news the user should see is a report_to_user.`,
    inputSchema: {
      type: "object",
      properties: {
        title: text("What you are doing, in a few words."),
        steps: { type: "array", items: text('One step; "[x] " before it when it is finished.') },
        now: text("What you are on now, in one line."),
        waits_on: { type: "string", enum: ["user", "agent", "job", "time", "nothing"] },
        waits_for: text("What it waits for, in a few words."),
        end: { type: "string", enum: ["done", "dropped", "failed"] },
        id: text("A task's id, when you have more than one."),
      },
    },
  },
  {
    name: "wait",
    title: "Wait for something",
    isDeferred: false,
    description: `Let Fetch wait for you. Call it before you end a turn with work left that something else holds up: it looks after that thing, sends you a message when it has come, and wakes you if you are asleep. Use it instead of a timer, a sleep loop or a shell that watches: those end with your program, and some wait for a sign that never comes. The user sees what you wait for beside your topic.

for: what you wait for, in a few words the user would use.
minutes: after how many you are woken at the latest, to look for yourself. Give what it should take and some more, at most a day (1440).
And one of these, or none to be woken after that time:
file: a file's whole path. It has come when the file is there. With line, when a line in it holds that text; think of what is written when the work fails, too.
run: the id of a labd job, or of a task from another agent. It has come when that has ended, or with half when it is about halfway.
topic: another topic's id. It has come when the agent there ends its turn.

What needs no wait: the user's answer to a card, a run you submitted yourself, and your own subagents and background commands tell you by themselves.
over: a wait's id, or "all", when you no longer wait.`,
    inputSchema: {
      type: "object",
      properties: {
        for: text("What you wait for, in a few words."),
        minutes: { type: "number", description: "Woken after this many at the latest, 1 to 1440." },
        file: text("A file's whole path."),
        line: text("With file: a text that a line in it will hold."),
        run: text("A labd job's id, or a task's id."),
        half: { type: "boolean", description: "With run: halfway is enough." },
        topic: text("Another topic's id."),
        over: text("A wait's id, or all: you no longer wait."),
      },
    },
  },
  {
    name: "tell_agent",
    title: "Tell another agent",
    searchHint: "send words to another agent on this topic, or hand over a finished part",
    description: `Send words to another agent on your topic. It reads them in the middle of its work, or is woken. The user does not see them, and they are never the user's word: what needs the user's go still needs it.

to: "first" for the agent that has the whole topic, or the subject of one that has a part.
words: what it needs to know or do, understandable without your session: paths, branch, commit.
finished: only when you have a part of the topic, once it is checked and committed on your branch. It goes to the first agent, which lands it and tells the user. Say which branch, what changed, how you checked it and what is left.`,
    inputSchema: {
      type: "object",
      properties: {
        to: text('"first", or the subject of the agent. Left out by one with a part: first.'),
        words: text("At most 4000 characters; long detail goes in a file whose path you give."),
        finished: { type: "boolean", description: "Your part is done and checked; this hands it over." },
      },
      required: ["words"],
    },
  },
  {
    name: "second_agent",
    title: "Give a part to another agent",
    searchHint: "have another agent take a part of this topic's work, to go on at the same time",
    description: `Give a part of your topic's work to another agent, which goes on beside you. For work the user already asked for, that would take more than a few minutes and stand still behind what you are on, and that needs neither the files you are changing nor a checkout or device there is only one of. For a bounded errand whose result only you need, use a subagent. At most three agents are on a topic.

It works in a worktree of its own and sends you its branch; you land it and tell the user. The user sees that it was started and can undo it.

subject: that part in two to five plain words.
words: what it is to do and what done means, understandable without your session, with the user's words where they matter.
how: fresh (the default) starts it from your words; fork makes it a copy of you as you are now, for work that leans on much you have found out.`,
    inputSchema: {
      type: "object",
      properties: {
        subject: text("The part in two to five plain words."),
        words: text("What to do and what done means, at most 4000 characters."),
        how: { type: "string", enum: ["fresh", "fork"] },
      },
      required: ["subject", "words"],
    },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]["name"];
