---
design_status: leaning
last_reviewed: 2026-12-28
---

# Made for one setup

What in Fetch needs something most other people don't have. It is here so that sharing Fetch starts from a list and not from a search. `AGENTS.md` says when to ask before adding to it. How Fetch works is in [[design]], and what may change about these is in [[roadmap]].

A line says what it is, where it is, what happens without it, what sharing would need, and when the owner agreed. The first ones were there before this list and were put in when it began, on 28 December 2026, from a look through the code and the papers; there may be more.

| What | Where | Without it | To share it | Agreed |
|---|---|---|---|---|
| **labd**, a job service: its jobs show as tasks and wake agents | `src/sources/labd.ts` | Fetch notes that it isn't installed and goes on without jobs | A plugin, see [[roadmap]] | before the list |
| **Hyprland**: a click on an agent also brings its window to the front | `src/agents/desktop.ts` | The pane is chosen, and you change to the window yourself | A small adapter for each desktop, see [[roadmap]] | before the list |
| **The native panels**, a program of its own for one desktop: every change to the page has to say what becomes of it there | `src/testing/panels.ts`, `src/panels.test.ts`; "The native panels" in [[page]] | Nothing is missing in Fetch, but whoever changes the page is still asked | Not decided | before the list |
| **Adobe Fonts**: Hobeaux and Aglet Sans, from a project of one's own | `web/fonts.js`, the setting `adobeFonts` | The page uses the computer's fonts and asks Adobe for nothing | Nothing, it is a setting that is off when left out | before the list |
