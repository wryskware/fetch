# Working on Fetch

**The folder Fetch was started from is the running program.** The page is served from its files, agents' commands run from it, and a new commit on its `main` is offered to the user as a new version. So never edit, build or test in it.

1. Work in a worktree of your own beside it: `git worktree add ../fetch-<topic> -b <topic>`, then `bun install` there. If you were started in the running folder, that is your first step.
2. Try things with `./fetch --demo --port <a free one>`. Never `--live`, never port 4747, and never write to `~/.local/state/fetch` or `~/.config/fetch`: tests set `HOME`, `XDG_*`, `FETCH_STATE` and `FETCH_CONFIG` to temporary folders and use the fakes in `src/testing`.
3. Before it goes to `main`: `bun run check`, `bun run test`, and a look at the page in a real browser for anything that shows. Bring `main` into your branch first if it moved, check again, then fast-forward `main`. Several small changes go out together: each release asks the user to refresh.
4. If somebody who uses Fetch will notice your change, add a line on top of `CHANGES.md`, under the day it goes out: a short title, then what they can do now. The page shows it after the update. What only repairs or tidies needs none.
5. Remove your worktree and branch when the work is in.

What each part is for and why it is so: `docs/design.md` and `docs/page.md`. Keep them true with your change. `docs/roadmap.md` is what comes later. If your change alters what somebody can do with Fetch, change its line in `docs/showcase.md` too. Words on the page are plain and short, name no person and give nobody a gender.
