---
design_status: decided
last_reviewed: 2026-12-22
decision_refs:
  - D-0001
---

# Fetch: decisions

Only grows; the newest is at the bottom. What the fields mean is in [[README]].

## D-0001 — The papers follow the lore-v1 model

- **Date:** 2026-12-22
- **Status:** Accepted
- **Scope:** Everything under `docs/`
- **Decided by:** the owner, who asked for a Lore-style vault in this repository
- **Decision:** Papers are tentative until an accepted entry here says otherwise.
- **Rationale:** Much of the design is written by agents, quickly. Without a record of what was really decided, the best-sounding paper wins.
- **Consequences:** Agents read this ledger before they treat a paper as binding. Accepting an entry takes the owner's word.
- **Supersedes:** None
- **Canonical sources:** [[README]]

## D-0002 — Fetch stands on its own back end

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** The whole program
- **Decided by:** the owner chose this on 2026-12-22; the entry itself waits for their acceptance
- **Decision:** Fetch keeps its own database and uses none of Whistle's code. What Whistle keeps is brought over once, and its agents are served until none is left.
- **Rationale:** On Whistle's cards one record was a question, a report and a conversation at once, so answered questions came back.
- **Consequences:** Reading Whistle's folder is a source that is deleted later. The terminal screen, which stood on Whistle's code, has to be written anew.
- **Supersedes:** None
- **Canonical sources:** [[../design]]

## D-0003 — The user's words are the go

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** What the assistant does without asking
- **Decided by:** the owner chose this on 2026-12-22; the entry itself waits for their acceptance
- **Decision:** What the user asks for is done at once and told. Fetch asks first only when it is unsure what was meant, or for money, anything public, or anything that can't be undone.
- **Rationale:** The user's attention is what is scarce. Confirming what was just said spends it for nothing.
- **Consequences:** Every act can be seen, and a start can be stopped. A value the program does not know counts as unsure.
- **Supersedes:** None
- **Canonical sources:** [[../design]]

## D-0004 — A question settles for good

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** Questions to the user
- **Decided by:** follows from the owner's reports of questions that came back; the entry waits for their acceptance
- **Decision:** Any answer settles a question, and nothing opens it again. An agent that still needs the decision asks a new question that names the one before.
- **Rationale:** Working out from the wording whether a question is still open went wrong, and cost the user the same answer twice.
- **Consequences:** Only asking opens a question, and a new one gets a card of its own. No wording of the user or of an agent opens an old one.
- **Supersedes:** None
- **Canonical sources:** [[../design]]

## D-0005 — The page first, the terminal later

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** Screens
- **Decided by:** the owner chose this on 2026-12-22; the entry itself waits for their acceptance
- **Decision:** The browser page is the screen Fetch is designed on. A terminal screen follows once the page's design has settled.
- **Rationale:** Pictures and comparisons stand in the conversation, and a phone or voice can follow. The terminal stays wanted, because it needs no change of desktop.
- **Consequences:** Rules of the screen that do not need a browser live in modules that do not touch it.
- **Supersedes:** None
- **Canonical sources:** [[../page]], [[../roadmap]]

## D-0006 — The sidebar is grouped by project

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** The page's sidebar
- **Decided by:** the owner chose this from drawings of two ways on 2026-12-22; the entry itself waits for their acceptance
- **Decision:** Projects keep their place and show with an orange number where something waits. Quiet ones fold into one line. Tasks and agents stand under their topic.
- **Rationale:** The other way, grouped by who needs something, moved every topic about.
- **Consequences:** Every topic belongs to a project or to "Other".
- **Supersedes:** None
- **Canonical sources:** [[../design]]

## D-0007 — One assistant session that goes on

- **Date:** 2026-12-22
- **Status:** Proposed
- **Scope:** How the assistant runs
- **Decided by:** the owner chose this on 2026-12-22; the entry itself waits for their acceptance
- **Decision:** The assistant is a lasting session with the same limits it had as single calls: it reads files and has Fetch's own tools, and nothing else.
- **Rationale:** Single calls sent the whole picture with every message.
- **Consequences:** What it is told only ever grows within a session. The database is what remembers, so a session can end at any time.
- **Supersedes:** None
- **Canonical sources:** [[../design]], [[../7_Research/2026-12-22_a-lasting-claude-code-session]]

## D-0008 — Thinking something through has a thread of its own

- **Date:** 2026-12-26
- **Status:** Proposed
- **Scope:** Planning, handing off, and what agents tell afterwards
- **Decided by:** the owner agreed to the outline on 2026-12-26; the entry itself waits for their acceptance
- **Decision:** A planning thread is a direct talk with a planner that builds nothing, with a plan beside it. Work starts only with the user's go for pieces they were shown. The thread stays open, and what the agents of its pieces tell and ask comes to it.
- **Rationale:** The assistant is made for doing at once what was said. While the user is still finding out what they want, that sends work off too early, and what is decided on the way reaches nobody.
- **Consequences:** D-0003 holds everywhere else. In a thread, only words that start the work are a go.
- **Supersedes:** None
- **Canonical sources:** [[../planning]]
