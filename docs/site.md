---
design_status: exploration
last_reviewed: 2026-12-29
---

# A website for Fetch: the plan

Public since 22 December 2026, at <https://wryskware.dev/fetch/>. The address and the host are decided. What it says comes from [[showcase]].

## What it is for

Somebody who has never heard of Fetch understands within ten seconds what it does, and within a minute has used it. Everything on the site serves that. Manuals, settings and anything on how it is built stay in the repository.

| | The site | The readme |
|---|---|---|
| For | somebody curious | somebody installing it |
| Answers | what does it do, and do I want that? | how do I get it running, and what then? |
| Tone | shows and sells | plain and complete |
| Changes | when a feature worth showing lands | with the code |
| Holds | the playable page, films, pictures | commands, needs, settings, troubles |

Neither repeats the other. The site's last button leads to the readme, the readme's first line to the site.

## What it shows

One page, dark, in Fetch's own colours. The strings that tie a topic to its line in the talk are what nobody else has, so they tie the page together too.

1. **"Say it once."**, one sentence, and at once
2. **Fetch itself, playable.** Not a film: the real page with the demo's studio in it. A visitor picks a night sky and sees it go to the agent.
3. **Corgi**, and that Fetch is an extension to it.
4. **The other parts that sell it**, one picture each: one question at a time, how far it is, thinking something through with a planner, the night, what waits for a yes, and the phone.
5. **The three ways the talk is drawn**, and a row of small things in words.
6. **What it needs**, plainly, with "young, and made for one person's setup so far".
7. **Two commands and the way to the repository.**

No sign-up, no tracking, no cookies, nothing loaded from elsewhere. So no banner either.

## The playable page

It is the program itself, running in the visitor's browser: the same code, the same page and the demo's studio. Only what a browser doesn't have is stood in for (`site/play`): files are kept in memory, the database is SQLite's own build for browsers, and the page's requests are handed to the program instead of sent.
It is there within a second, and nothing said in it leaves the browser. The assistant follows the demo's script, and the site says so.

- It can't show something Fetch doesn't do, and a new version of Fetch is a new version of it.
- A recording was tried first. Each answer had been recorded in a world of its own, so a second answer brought the first question back.
- It begins with a click. Until then a picture of the same size stands there, so nobody loads 2 MB or loses the keyboard to it unasked.
- Where the window is narrower than 1100 points it opens on a page of its own.

## How it is built

In `site/`, which is no part of what Fetch runs on: a change there offers nobody a new version. Plain HTML, CSS and one script, no framework. In that folder, after `bun install`:

| Command | What it does |
|---|---|
| `bun run build` | puts the site together in `site/out/` |
| `bun run pictures` | shoots every picture anew from the playable page, and builds. 15 seconds |
| `bun corgi.ts <source>` | has Corgi's own renderer draw the studio as a Corgi window, and keeps it in `index.html`. Only for a new look of Corgi or a new story |
| `bun run check` | opens the built site in a browser, answers cards, starts work, plays a film, talks to the planner; fails on any error or missing file |

A new file system or crypto call in Fetch may need its stand-in in `site/play/bun.ts`: the build names what is missing.

The pictures are kept in the repository, so that what goes out was looked at. They come from the demo and from nowhere else.
`.github/workflows/site.yml` builds, checks and puts the site out, and only when somebody starts it by hand. The front page of `wryskware.dev` is a repository of its own, `wryskware.github.io`: plain files with nothing to build.

## Corgi on the page

Fetch is an extension to Corgi and works with nothing else, so the page shows Corgi right after the playable part: Fetch's topics on one side, a Corgi window with the same agents on the other, and a string from each topic to its agents.
Corgi is under the MIT licence. The window, its sidebar and tabs come from its own renderer, and its badge from its source; `corgi.LICENSE.txt` goes out with them. The page says that Corgi is a project of its own.

## The fonts

Hobeaux for titles and Aglet Sans for text, picked by the owner on 22 December 2026, and JetBrains Mono for Corgi's window and for commands. The first two are from Adobe Fonts. Adobe allows them on a site only through its own address (`use.typekit.net`), so they are not in the repository, visitors' browsers get them from Adobe, and they stop with the owner's subscription. Then Inter stands in, which is kept here.

## Where it lives

**The address is `wryskware.dev/fetch`**, chosen by the owner on 22 December 2026. It reads as a product of its maker, the next project has its place beside it, and it moves easily should the name change. The front of `wryskware.dev` gets a small page
of its own, with a line on each project. Not taken: `heyfetch.` and `sayitonce.wryskware.dev`, and `fetch.wryskware.dev`, which reads like an API.

**The host is GitHub Pages**, settled by the owner on 22 December 2026 for now; it can be changed later. All of the bare `wryskware.dev` goes there. Free for public repositories, the certificate comes with it, and each project puts out its own folder from its own repository.

How a visitor gets there:

1. The domain stays where it is, in Route 53. `wryskware.dev` gets A and AAAA records with the addresses GitHub names for this. An ALIAS won't do: in Route 53 it leads only to AWS's own services.
2. DNS knows names only and nothing of `/fetch`. The browser asks GitHub for `wryskware.dev`, and then for `/fetch`.
3. GitHub knows the name because the organisation's own site, a repository called `wryskware.github.io`, has it set as its domain. That one is the small front page.
4. With that, GitHub serves the pages of every other repository of the organisation under its name: those of `fetch` at `wryskware.dev/fetch`. Nothing is redirected, and no record is needed for the next project.

The records, all in the zone of `wryskware.dev`:

| Name | Type | Value |
|---|---|---|
| `wryskware.dev` | A | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| `wryskware.dev` | AAAA | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| `www.wryskware.dev` | CNAME | `wryskware.github.io` |
| `_github-pages-challenge-wryskware.wryskware.dev` | TXT | a code that GitHub shows when the domain is verified |

Browsers open `.dev` names over HTTPS only, so the site shows an error until GitHub has made the certificate, which can take up to a day.

Names below `wryskware.dev` have records of their own and go on as they are, and so does the mail. The domain is verified with GitHub, and set there, before the records point to it, so that nobody else can claim it.

The other way is storage with a delivery network before it, as names below `wryskware.dev` have it already. It works for this address too: one more of these for `wryskware.dev`, and a folder in it for each project. Everything then stays with one provider, but every project
has to write into the same storage.

## A new version of the site

The private history never leaves this computer, and a hook sees to that. What is public is the branch `public`: one commit with `main`'s files for each time it goes out, but for what is held back below.

```sh
export GIT_INDEX_FILE=$(mktemp -u)          # an index of its own, so that the folder stays as it is
git read-tree main
git rm -q --cached docs/7_Research/2026-12-26_how-planning-goes-today.md   # read from the owner's own chats
tree=$(git write-tree); rm "$GIT_INDEX_FILE"; unset GIT_INDEX_FILE
git diff public "$tree"                      # read all of it: no name, address, key, or word from a real chat
git update-ref refs/heads/public "$(git commit-tree "$tree" -p public -m 'What is new')"
git push origin public:main
gh workflow run site.yml -R wryskware/fetch
```

It is public then, so the owner says yes first. The push puts out the code and the readme, the last command the site.

## In which order

1. The address. Done.
2. The demo shows what [[showcase]] needs. Done.
3. The page, and the front page of `wryskware.dev`, on this computer. Done.
4. The owner looks, and says yes to going public. Done, with the name Fetch.
5. The repository `wryskware.github.io`, with the domain set in it; the records; then this repository's pages, by the workflow. Done. If GitHub makes no certificate, take the domain out of that repository's Pages settings and set it again: it asks for one only then. The domain is verified at GitHub.
6. The repository's link on GitHub leads to the site. Done. The readme is the practical one.

## Left to the owner

- The go for anything public: the site, DNS, the repository's description and link.
