# Working on Fetch

**The folder Fetch was started from is the running program.** The page is served from its files, agents' commands run from it, and a new commit on its `main` is offered to the user as a new version. So never edit, build or test in it.

1. Work in a worktree of your own beside it: `git worktree add ../fetch-<topic> -b <topic>`, then `bun install` there. If you were started in the running folder, that is your first step.
2. Try things with `./fetch --demo --port <a free one>`. Never `--live`, never port 4747, and never write to `~/.local/state/fetch` or `~/.config/fetch`: tests set `HOME`, `XDG_*`, `FETCH_STATE` and `FETCH_CONFIG` to temporary folders and use the fakes in `src/testing`.
3. Before it goes to `main`: `bun run check`, `bun run test`, and a look at the page in a real browser for anything that shows. Bring `main` into your branch first if it moved, check again, then fast-forward `main`. Several small changes go out together: each release asks the user to refresh.
4. If somebody who uses Fetch will notice your change, add a line on top of `CHANGES.md`, under the day it goes out: a short title, then what they can do now. The page shows it after the update. What only repairs or tidies needs none.
5. When the page gets something new, `bun run check` or `bun run test` asks what becomes of it in the native panels. Give it its word in `src/testing/panels.ts`, which says how. What the panels lack from then on, tell the user too, and offer the work as a topic.
6. Remove your worktree and branch when the work is in.

## The same version on every computer

Fetch may run on more than one computer of the owner's, and agents change it on each. The setting `updatesFrom` in `~/.config/fetch/config.json` names the other copy (`jq -r '.updatesFrom // ""'`; read it, don't change it). When it is empty there is none, and this part is not for you. The copies follow each other: a running Fetch looks at the other's `main` every few minutes and brings its own forward, but only when nothing has to be merged. That is your part:

1. **Right before your work goes to `main`**, in your worktree: `git fetch "$(jq -r .updatesFrom ~/.config/fetch/config.json)" main`, then `git merge FETCH_HEAD` when it has something new, and check and test again. Take the address from the setting and never `origin` by habit: that one may be public. When the other can't be reached, go on without it.
2. **Then fast-forward `main` here, and that is all.** Never push it to the other. That one takes it by itself, or as soon as it is on again.
3. **When Fetch says that it was changed in both places**, both were changed while one was off. Bring them together as in 1; the other copy follows the merge.
4. **A new entry in `VERSIONS` in `src/store/db.ts` goes to `main` only while the other can be reached**, after step 1, as the last in the list. Databases count these entries by their place, so two that were made on two computers at once must never both be the next one. Afterwards look with `git ls-remote` that the other has your commit before anybody adds one there. When two did get the same place, stop and ask: each database has had another one by then, and no merge puts that right.

What each part is for and why it is so: `docs/design.md` and `docs/page.md`. Keep them true with your change. `docs/roadmap.md` is what comes later. `docs/own-setup.md` is what suits only the owner's setup. If your change alters what somebody can do with Fetch, change its line in `docs/showcase.md` too. Words on the page are plain and short, name no person and give nobody a gender.

## Fetch may be shared with others one day

**Before you add something that only makes sense on the owner's own setup, stop and ask.** That is anything somebody else with Corgi and Claude Code would lack or not want: a program, service or desktop of the owner's, the name, address or folder of one of their computers, or a habit of theirs built in as the way it is for everybody.

1. Ask with `ask_user`, before you build it: what it needs that others don't have, and what it would take to make it work for everybody. Say which you would choose: for everybody, as a setting that is off unless somebody fills it in, or for this setup only. Without a way to ask, leave it out and say so in your report. Go on meanwhile with what doesn't depend on it.
2. Once the owner agrees, write it into the list in `docs/own-setup.md`, in the same change. Fetch has to start and work without it.
3. What is there already and in that list needs no new question. When you find something of the kind that isn't in the list, add it and tell the owner; don't take it out by yourself.

Not sure whether it is one? Ask. Names, addresses and keys of the owner's computers belong in the settings, never in this repository.
