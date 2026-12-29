---
design_status: leaning
last_reviewed: 2026-12-22
---

# Roadmap

What comes after, and why it isn't now. How Fetch works today is in [[design]].

## Asked for by the owner

- **Planning threads.** A direct talk with a planner, a plan beside it, one hand-off, and the oversight of the work afterwards. Designed in [[planning]]. All three steps are in: planning with the hand-off, watching over the work, and the ways in. Next is to see how it does in use.
- **labd as a plugin.** Fetch shows the jobs of labd, a job service, as tasks. Once Fetch is used more widely, that support moves out into a plugin. It is written for that from the start: a source in one
  file, and nothing in the core knows of it. Still needed: a way to install and switch on a source that is not in this repository, and a stable description of the calls a source is given.
- **Opening an agent's pane on other people's computers.** A click on an agent goes to its Corgi pane. Choosing the pane goes through Corgi and is the same for everybody; bringing the terminal's window to the front
  is not, and works on Hyprland only. The idea: a small adapter for each desktop, with switching the pane alone as what always works. When Fetch runs on another computer than the browser, a link type of its own could
  open the terminal there, as video call programs do.
- **The terminal screen**, once the page's design has settled.
- **Agents' threads in the page.** Showing a thread means drawing the transcripts of Claude and Codex, following them live, and a way to answer permission questions as the user's own hand, which words sent
  from here are not.
- **Copies of agents other than Claude Code's.** A second agent can start as a copy of the first only where that one is Claude Code. Codex and others get a fresh one with a brief.
- **A look of its own**, heavily stylized, as a choice beside today's.

## Later

- Voice.
- **One page for several computers.** Each computer's Fetch has its own page now. One could switch between them.
- **More of the direct talk**: stopping the agent's turn from the chat, and seeing agents other than Claude Code's write.
- Snoozing in words: "ask me again on Friday". Today it is a button on the card.
- The name.
- One assistant, or a lead for each project.
- Work that starts from goals by itself.
- Installing Fetch without a copy of this repository.
