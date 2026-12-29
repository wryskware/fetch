// New versions from another copy of Fetch: when they are taken, when nothing here is touched and what is said then, how often it looks, and that it only ever reads there.
// The copies are small made-up repositories in a temporary folder and git is the real one, with settings of its own; what stands in for ssh is a script.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Settings } from "./settings";
import { atEnd, cleanUp, MIN, rig, settle, tempHome, until, within } from "./testing/page-rig";
import { Updates } from "./updates";
import { Upstream, type UpstreamOptions } from "./upstream";

type Env = Record<string, string | undefined>;
const GIT = Bun.which("git")!;
let dir: string, env: Env, here: string, there: string;
const thrown: unknown[] = [], note = (e: unknown) => { thrown.push(e); };

beforeEach(() => {
  dir = tempHome();
  writeFileSync(join(dir, "gitconfig"), "[user]\n\tname = Somebody\n\temail = somebody@example.invalid\n[init]\n\tdefaultBranch = main\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n");
  env = { PATH: process.env.PATH, HOME: join(dir, "home"), GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  here = join(dir, "here");
  there = join(dir, "there");
  mkdirSync(here);
  git(here, "init", "-q");
  commit(here, { "fetch": "start", "tsconfig.json": "{}", "src/main.ts": "v1", "src/old.ts": "old", "web/index.html": "page", "mod/hooks/tools.ts": "tools" });
  git(dir, "clone", "-q", here, there);
  git(there, "remote", "remove", "origin");
  thrown.length = 0;
  process.on("unhandledRejection", note);
});
afterEach(async () => {
  await settle();
  process.off("unhandledRejection", note);
  await cleanUp();
  expect(thrown).toEqual([]);
});

// ---- the made-up copies ----

/** What a person or an agent does with git; it fails loudly. */
function git(at: string, ...args: string[]): string {
  const p = Bun.spawnSync([GIT, "-C", at, ...args], { env: { ...env, GIT_OPTIONAL_LOCKS: "0" } });
  if (p.exitCode) throw Error(`git ${args.join(" ")}: ${p.stderr}`);
  return p.stdout.toString().trim();
}
function write(at: string, files: Record<string, string | null>) {
  for (const [f, text] of Object.entries(files)) {
    if (text === null) { rmSync(join(at, f)); continue; }
    mkdirSync(dirname(join(at, f)), { recursive: true });
    writeFileSync(join(at, f), text);
  }
}
let made = 0;
/** One commit there; its hash. */
function commit(at: string, files: Record<string, string | null>): string {
  write(at, files);
  git(at, "add", "-A");
  git(at, "commit", "-q", "-m", `change ${++made}`);
  return main(at);
}
const main = (at: string) => git(at, "rev-parse", "refs/heads/main");
/** Every file outside .git, with what is in it and whether it can be run. */
function files(at: string, under = ""): Record<string, string> {
  const all: Record<string, string> = {};
  for (const f of readdirSync(join(at, under), { withFileTypes: true })) {
    const path = join(under, f.name), full = join(at, path);
    if (path === ".git") continue;
    if (f.isDirectory()) Object.assign(all, files(at, path));
    else all[path] = f.isSymbolicLink() ? `-> ${readlinkSync(full)}` : `${lstatSync(full).mode & 0o111 ? "runs " : ""}${readFileSync(full, "utf8")}`;
  }
  return all;
}
/** Everything of a copy that somebody could miss. Only the name Fetch keeps for itself is left out. */
function all(at: string) {
  const raw = (f: string) => { const p = join(at, ".git", f); return existsSync(p) ? readFileSync(p, "base64") : null; };
  return { head: raw("HEAD"), refs: git(at, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(r => !r.startsWith("refs/fetch/")), index: raw("index"), config: raw("config"), fetched: raw("FETCH_HEAD"), before: raw("ORIG_HEAD"), stash: git(at, "stash", "list"), status: git(at, "status", "--porcelain"), files: files(at) };
}

/** A Fetch in `root` that takes new versions from `from`. Its clock stands still until the test moves it. */
function follow(root: string, from: string, more: Partial<UpstreamOptions> = {}) {
  const f = { from, clock: 1_900_000_000_000, log: [] as string[], told: [] as string[] };
  const u: Upstream = new Upstream({ root, from: () => f.from, now: () => f.clock, log: l => { f.log.push(l); }, changed: () => { f.told.push(u.trouble); }, env, ...more });
  return Object.assign(f, { u, /** What it says after one look. */ async look() { await u.look(); return u.trouble; }, /** Waits for the look that is under way. */ quiet: async () => { await u["looking"]; } });
}
/** Puts a script in the place of a program and gives the folder it is in. */
function script(name: string, text: string): string {
  const at = join(dir, `with ${name}`);
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, name), `#!/bin/sh\n${text}\n`);
  chmodSync(join(at, name), 0o755);
  return at;
}
/** The real git behind a script that notes what it is asked. While the file `hold` is there, a fetch waits. */
function watched() {
  const list = join(dir, "asked"), hold = join(dir, "hold");
  writeFileSync(list, "");
  const at = script("git", `echo "$*" >> '${list}'\ncase "$*" in *" fetch "*) while [ -e '${hold}' ]; do sleep 0.01; done; echo "done" >> '${list}';; esac\nexec '${GIT}' "$@"`);
  const asked = () => readFileSync(list, "utf8").split("\n").filter(Boolean);
  return { env: { ...env, PATH: `${at}:${env.PATH}` }, hold, asked, /** Where the looks went. */ looks: () => asked().filter(l => / fetch /.test(l)) };
}

// ---- off, and on ----

test("without the setting git is not even started, and nothing changes though another copy is ahead", async () => {
  git(here, "remote", "add", "origin", there);
  commit(there, { "src/main.ts": "v2" });
  const was = all(here), w = watched(), f = follow(here, "", { env: w.env }), stop = f.u.start(1);
  await f.quiet();
  for (let i = 0; i < 3; i++) { f.clock += 10 * MIN; await settle(); await f.quiet(); }
  stop();
  expect(w.asked()).toEqual([]);
  expect(all(here)).toEqual(was);
  expect([f.u.trouble, f.u.away, f.u.reached, f.told, f.log]).toEqual(["", "", 0, [], []]);
});

test("a newer version is taken whole, in both directions, one after the other and also when several piled up", async () => {
  const mine = follow(here, there), other = follow(there, here);
  const same = (as: string) => { expect([main(here), main(there)]).toEqual([as, as]); expect(files(here)).toEqual(files(there)); for (const at of [here, there]) expect([git(at, "status", "--porcelain"), git(at, "symbolic-ref", "HEAD")]).toEqual(["", "refs/heads/main"]); };
  const first = commit(there, { "src/main.ts": "v2" });
  expect(await mine.look()).toBe("");
  same(first);
  const back = commit(here, { "src/main.ts": "v3", "src/new.ts": "new" });
  expect(await other.look()).toBe("");
  same(back);
  // One of them was off meanwhile: files come, go, move, become a link and can be run.
  commit(there, { "src/deep/er.ts": "deep" });
  commit(there, { "src/old.ts": null, "src/new.ts": null, "src/moved.ts": "new" });
  chmodSync(join(there, "fetch"), 0o755);
  symlinkSync("index.html", join(there, "web/start.html"));
  const last = commit(there, { "src/main.ts": "v6" });
  expect(await mine.look()).toBe("");
  same(last);
  expect([existsSync(join(here, "src/old.ts")), files(here)["fetch"], files(here)["web/start.html"]]).toEqual([false, "runs start", "-> index.html"]);
  expect([mine.told, other.told]).toEqual([[], []]);
});

test("the same version or an older one there changes nothing and says nothing, also with work under way here", async () => {
  const f = follow(here, there);
  for (const step of [() => {}, () => commit(here, { "src/main.ts": "v2" }), () => write(here, { "src/main.ts": "half", "note.txt": "mine" }), () => git(here, "checkout", "-q", "-b", "topic")]) {
    step();
    const was = all(here);
    expect(await f.look()).toBe("");
    expect(all(here)).toEqual(was);
  }
  expect([f.told, f.log, f.u.away, f.u.reached]).toEqual([[], [], "", f.clock]);
});

// ---- both have changes ----

/** Both copies get a change of their own. */
function part() { commit(here, { "src/mine.ts": "mine" }); commit(there, { "src/theirs.ts": "theirs" }); }

test("with changes on both sides nothing here is touched and it says so once", async () => {
  part();
  // As it is in a folder that is worked in: something put aside, another remote, an earlier fetch.
  write(here, { "src/main.ts": "put aside" });
  git(here, "stash");
  git(here, "remote", "add", "origin", there);
  writeFileSync(join(here, ".git/FETCH_HEAD"), "an earlier one\n");
  const was = all(here), others = all(there), f = follow(here, there);
  expect(await f.look()).toMatch(/changed here and also where/);
  await f.look();
  expect(all(here)).toEqual(was);
  expect(all(there)).toEqual(others);
  expect(f.told).toEqual([f.u.trouble]);
  expect(f.log).toHaveLength(1);
});

test("with changes on both sides what git keeps here for the remote it is named by stays as it was too", async () => {
  git(here, "remote", "add", "laptop", there);
  git(here, "fetch", "-q", "laptop");
  part();
  const was = all(here), f = follow(here, "laptop");
  expect(await f.look()).not.toBe("");
  expect(all(here)).toEqual(was);
});

for (const [who, merges] of [["here", () => [here, there]], ["there", () => [there, here]]] as const)
  test(`once the two are brought together ${who}, the other takes that and nothing is in the way any more`, async () => {
    part();
    const mine = follow(here, there), other = follow(there, here), [at, from] = merges() as [string, string];
    for (const f of [mine, other]) expect(await f.look()).not.toBe("");
    git(at, "pull", "-q", "--no-rebase", "--no-edit", from, "main");
    const merged = main(at);
    for (const f of [mine, other]) { expect(await f.look()).toBe(""); expect(f.told.at(-1)).toBe(""); }
    expect([main(here), main(there)]).toEqual([merged, merged]);
    expect(files(here)).toEqual(files(there));
    expect(files(here)).toMatchObject({ "src/mine.ts": "mine", "src/theirs.ts": "theirs" });
  });

// ---- the folder here isn't as it should be ----

const BRANCH = /branch main/, CHANGED = /changed by hand/;
const kinds: [string, RegExp, () => void, () => void][] = [
  ["it is on another branch", BRANCH, () => git(here, "checkout", "-q", "-b", "topic"), () => git(here, "checkout", "-q", "main")],
  ["it is on no branch", BRANCH, () => git(here, "checkout", "-q", "--detach"), () => git(here, "checkout", "-q", "main")],
  ["a file was changed", CHANGED, () => write(here, { "web/index.html": "mine" }), () => git(here, "checkout", "-q", "--", ".")],
  ["a file was removed", CHANGED, () => write(here, { "web/index.html": null }), () => git(here, "checkout", "-q", "--", ".")],
  ["a change is staged", CHANGED, () => { write(here, { "web/index.html": "mine" }); git(here, "add", "-A"); }, () => git(here, "reset", "-q", "--hard")],
  ["a file git doesn't know is there", CHANGED, () => write(here, { "src/note.ts": "mine" }), () => rmSync(join(here, "src/note.ts"))],
];
for (const [what, says, spoil, mend] of kinds) test(`while ${what} nothing here is touched, and the version is taken once that is over, also when the other copy is off by then`, async () => {
  const next = commit(there, { "src/main.ts": "v2" }), f = follow(here, there);
  spoil();
  const was = all(here);
  expect(await f.look()).toMatch(says);
  expect(all(here)).toEqual(was);
  renameSync(there, join(dir, "off"));
  expect(await f.look()).toMatch(says);
  expect(f.u.away).not.toBe("");
  expect(all(here)).toEqual(was);
  mend();
  expect(await f.look()).toBe("");
  expect([main(here), git(here, "rev-parse", "HEAD"), git(here, "status", "--porcelain"), files(here)["src/main.ts"]]).toEqual([next, next, "", "v2"]);
  expect(f.told).toHaveLength(2);
});

test("a file git doesn't know keeps the version from being taken also where the user's git says nothing of such files", async () => {
  git(here, "config", "status.showUntrackedFiles", "no");
  const next = commit(there, { "src/main.ts": "v2" }), f = follow(here, there);
  write(here, { "src/note.ts": "mine" });
  const was = all(here);
  expect(await f.look()).toMatch(CHANGED);
  expect(all(here)).toEqual(was);
  rmSync(join(here, "src/note.ts"));
  expect([await f.look(), main(here)]).toEqual(["", next]);
});

test("a file git is told not to look at isn't written over by one of the same name in the new version", async () => {
  commit(here, { ".gitignore": "own.txt\n" });
  await follow(there, here).look();
  write(there, { "own.txt": "theirs" });
  git(there, "add", "-f", "own.txt");
  commit(there, {});
  write(here, { "own.txt": "mine" });
  await follow(here, there).look();
  expect(files(here)["own.txt"]).toBe("mine");
});

// ---- the other copy can't be reached ----

test("a copy that is off is no trouble: why is kept beside when it was last reached, and it is taken from once it is back", async () => {
  const f = follow(here, there), was = all(here), off = () => renameSync(there, join(dir, "off")), on = () => renameSync(join(dir, "off"), there);
  off();
  expect(await f.look()).toBe("");
  expect([f.u.reached, f.u.away]).toEqual([0, expect.stringContaining(there)]);
  expect(all(here)).toEqual(was);
  on();
  const seen = f.clock += MIN;
  await f.look();
  expect([f.u.reached, f.u.away]).toEqual([seen, ""]);
  const next = commit(there, { "src/main.ts": "v2" });
  off();
  f.clock += MIN;
  expect(await f.look()).toBe("");
  expect([f.u.reached, f.u.away]).toEqual([seen, expect.stringMatching(/\w/)]);
  on();
  expect(await f.look()).toBe("");
  expect([main(here), f.u.away]).toEqual([next, ""]);
  expect(f.told).toEqual([]);
});

test("a name that is no remote, a folder that is no copy and a copy without a main are no trouble either", async () => {
  mkdirSync(join(dir, "empty"));
  git(join(dir, "empty"), "init", "-q");
  const was = all(here);
  for (const from of ["laptop", join(dir, "nowhere"), join(dir, "home"), join(dir, "empty")]) {
    const f = follow(here, from);
    expect([from, await f.look(), f.u.reached]).toEqual([from, "", 0]);
    expect([from, f.u.away]).toEqual([from, expect.stringMatching(/\w/)]);
  }
  expect(all(here)).toEqual(was);
});

/** In the place of ssh: notes how it is called, then does this. */
function ssh(does: string) {
  const list = join(dir, "called"), at = script("ssh", `printf '%s\\n' "$@" "terminal: $GIT_TERMINAL_PROMPT" >> '${list}'\n${does}`);
  return { at, program: `'${join(at, "ssh")}'`, called: () => readFileSync(list, "utf8").split("\n") };
}
const quietly = (called: string[]) => { expect(called).toEqual(expect.arrayContaining(["BatchMode=yes", "terminal: 0"])); expect(called.some(a => /^ConnectTimeout=[1-9]\d?$/.test(a))).toBe(true); };

for (const [what, line] of [["is off", "ssh: connect to host computer.invalid port 22: No route to host"], ["has no such name", "ssh: Could not resolve hostname computer.invalid: Name or service not known"], ["isn't known yet", "Host key verification failed."], ["doesn't let us in", "me@computer.invalid: Permission denied (publickey)."]] as const)
  test(`over ssh nobody is asked anything, and a computer that ${what} is no trouble, with ssh's own reason kept`, async () => {
    const s = ssh(`echo '${line}' >&2\nexit 255`), was = all(here), f = follow(here, "me@computer.invalid:work/fetch", { env: { ...env, PATH: `${s.at}:${env.PATH}` } });
    expect(await f.look()).toBe("");
    quietly(s.called());
    expect(all(here)).toEqual(was);
    expect([f.u.reached, f.u.away]).toEqual([0, expect.stringContaining(line)]);
  });

test("over ssh a new version is taken, with the user's own ssh command where they have one", async () => {
  const s = ssh(`for last; do :; done\nexec sh -c "$last"`), from = `computer.invalid:${there}`;
  const ways: [string, string[], () => Env][] = [
    ["plain ssh", [], () => ({ ...env, PATH: `${s.at}:${env.PATH}` })],
    ["in git's settings", ["-i", "own-key"], () => { git(here, "config", "core.sshCommand", `${s.program} -i own-key`); return env; }],
    ["in the environment", ["-F", "own-file"], () => ({ ...env, GIT_SSH_COMMAND: `${s.program} -F own-file` })],
  ];
  for (const [what, own, given] of ways) {
    const next = commit(there, { "src/main.ts": what }), f = follow(here, from, { env: given() });
    rmSync(join(dir, "called"), { force: true });
    expect([what, await f.look(), f.u.away]).toEqual([what, "", ""]);
    expect([what, main(here)]).toEqual([what, next]);
    quietly(s.called());
    expect([what, s.called().slice(0, own.length)]).toEqual([what, own]);
  }
});

/** Longer than git needs for anything here, and short enough to wait for. */
const PATIENCE = 300;
/** Looks at a copy that never answers. It has to give up by itself soon after its patience ends, and say so beside. */
async function givesUp(f: ReturnType<typeof follow>) {
  const was = all(here), began = performance.now();
  expect(await within("the look to end", f.look(), PATIENCE + 1500)).toBe("");
  expect(performance.now() - began).toBeGreaterThan(PATIENCE - 50);
  expect([f.u.reached, f.u.away, f.told]).toEqual([0, expect.stringMatching(/\w/), []]);
  expect(all(here)).toEqual(was);
}

test("a copy over http that never answers is given up, nothing goes on in its place, and the next look works", async () => {
  const open = new Set<unknown>();
  let came = 0;
  const mute = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open(s) { came++; open.add(s); }, close(s) { open.delete(s); }, data() {} } });
  atEnd(() => mute.stop(true));
  const next = commit(there, { "src/main.ts": "v2" }), f = follow(here, `http://127.0.0.1:${mute.port}/fetch`, { patienceMs: PATIENCE });
  await givesUp(f);
  expect(came).toBeGreaterThan(0);
  await until("the one who asked is gone", () => !open.size);
  f.from = there;
  expect([await f.look(), f.u.away, main(here)]).toEqual(["", "", next]);
});

test("a copy over ssh that never answers is given up with all that was started for it, and the next look works", async () => {
  const mute = join(dir, "mute"), pids = join(dir, "pids"), runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  writeFileSync(mute, "");
  // As with a jump over another computer, there is a program behind ssh too.
  const s = ssh(`if [ -e '${mute}' ]; then sleep 20 & echo $$ $! > '${pids}'; wait; fi\nfor last; do :; done\nexec sh -c "$last"`);
  const next = commit(there, { "src/main.ts": "v2" }), f = follow(here, `computer.invalid:${there}`, { patienceMs: PATIENCE, env: { ...env, PATH: `${s.at}:${env.PATH}` } });
  await givesUp(f);
  const started = readFileSync(pids, "utf8").trim().split(" ").map(Number);
  expect(started).toHaveLength(2);
  await until("they are gone", () => !started.some(runs));
  rmSync(mute);
  expect([await f.look(), f.u.away, main(here)]).toEqual(["", "", next]);
});

test("when Fetch stops, the asking that is under way stops with it", async () => {
  const open = new Set<unknown>(), mute = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open(s) { open.add(s); }, close(s) { open.delete(s); }, data() {} } });
  atEnd(() => mute.stop(true));
  const f = follow(here, `http://127.0.0.1:${mute.port}/fetch`), stop = f.u.start();
  await until("it asks", () => open.size);
  stop();
  await until("the one who asked is gone", () => !open.size);
});

test("a copy over http that wants a password starts none of the user's programs that ask for one", async () => {
  let came = 0;
  const locked = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() { came++; return new Response("no", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="fetch"' } }); } });
  atEnd(() => locked.stop(true));
  const asked = join(dir, "asked for"), program = join(script("askpass", `echo "$1" >> '${asked}'\necho me`), "askpass"), from = `http://127.0.0.1:${locked.port}/fetch`;
  for (const [what, given] of [["SSH_ASKPASS", () => ({ ...env, SSH_ASKPASS: program })], ["GIT_ASKPASS", () => ({ ...env, GIT_ASKPASS: program })], ["core.askPass", () => { git(here, "config", "core.askPass", program); return env; }]] as [string, () => Env][]) {
    const f = follow(here, from, { env: given() }), before = came;
    expect([what, await f.look(), f.u.reached, f.u.away]).toEqual([what, "", 0, expect.stringMatching(/\w/)]);
    expect([what, came > before, existsSync(asked)]).toEqual([what, true, false]);
  }
});

// ---- only from the copy that is named, and only reading ----

test("nothing is taken from origin or another remote, neither when the named copy has nothing new nor when it is off", async () => {
  const github = join(dir, "github");
  git(dir, "clone", "-q", here, github);
  commit(github, { "src/main.ts": "not ours" });
  git(here, "remote", "add", "origin", github);
  git(here, "remote", "add", "laptop", there);
  git(here, "fetch", "-q", "--all");
  git(here, "branch", "-q", "--set-upstream-to", "origin/main");
  const was = main(here), w = watched();
  for (const from of ["laptop", there]) expect([from, await follow(here, from, { env: w.env }).look(), main(here)]).toEqual([from, "", was]);
  renameSync(there, join(dir, "off"));
  for (const from of ["laptop", there]) expect([from, await follow(here, from, { env: w.env }).look(), main(here)]).toEqual([from, "", was]);
  renameSync(join(dir, "off"), there);
  const next = commit(there, { "src/main.ts": "ours" });
  await follow(here, "laptop", { env: w.env }).look();
  expect(main(here)).toBe(next);
  expect(w.asked().filter(l => /origin|github|push/.test(l))).toEqual([]);
});

test("the other copy is never written to, whether it is ahead, behind, parted from this one or worked in", async () => {
  write(there, { "src/main.ts": "half", "note.txt": "theirs" });
  const step = async () => { const was = all(there); await follow(here, there).look(); expect(all(there)).toEqual(was); expect(git(there, "for-each-ref", "refs/fetch")).toBe(""); };
  await step();
  commit(there, {});
  await step();
  commit(here, { "src/mine.ts": "mine" });
  await step();
  commit(there, { "src/theirs.ts": "theirs" });
  await step();
});

// ---- when it looks ----

test("it looks at the start and every five minutes, every minute while something is in the way, and not after it is stopped", async () => {
  const w = watched(), f = follow(here, there, { env: w.env }), stop = f.u.start(1);
  /** How many looks there are once this much more time has passed. */
  const after = async (ms: number) => { f.clock += ms; await Bun.sleep(8); await f.quiet(); return w.looks().length; };
  expect(await after(0)).toBe(1);
  expect(await after(5 * MIN - 1)).toBe(1);
  expect(await after(1)).toBe(2);
  write(here, { "note.txt": "mine" });
  commit(there, { "src/main.ts": "v2" });
  expect(await after(MIN)).toBe(2); // nothing is known to be in the way yet
  expect(await after(4 * MIN)).toBe(3);
  expect(f.u.trouble).not.toBe("");
  expect(await after(MIN - 1)).toBe(3);
  expect(await after(1)).toBe(4);
  rmSync(join(here, "note.txt"));
  expect(await after(MIN)).toBe(5);
  expect([f.u.trouble, main(here)]).toEqual(["", main(there)]);
  expect(await after(4 * MIN)).toBe(5);
  // The computer slept for a night, then its clock was put back.
  expect(await after(9 * 60 * MIN)).toBe(6);
  expect(await after(-60 * MIN)).toBe(7);
  stop();
  expect(await after(60 * MIN)).toBe(7);
});

test("another setting counts at once: what was in the way of the old one is gone, and the new one is looked at", async () => {
  part();
  const third = join(dir, "third");
  git(dir, "clone", "-q", here, third);
  const next = commit(third, { "src/main.ts": "v2" }), w = watched(), f = follow(here, there, { env: w.env }), stop = f.u.start(1);
  await until("it says so", () => f.u.trouble);
  f.from = join(dir, "nowhere");
  await until("that is over", () => !f.u.trouble);
  await f.quiet();
  // What the old one had is not held against the new one, or taken as its.
  expect([f.u.reached, f.u.away]).toEqual([0, expect.stringMatching(/\w/)]);
  f.from = third;
  await until("it is taken", () => main(here) === next);
  await f.quiet();
  expect([f.u.reached, f.u.away]).toEqual([f.clock, ""]);
  f.from = "";
  await settle();
  await f.quiet();
  expect([w.looks().length, f.u.reached]).toEqual([3, 0]);
  stop();
});

test("when a copy was reached and why it wasn't is said of the one the setting names, also before that one was looked at", async () => {
  const f = follow(here, there), none = join(dir, "nowhere"), said = () => [f.u.reached, f.u.away];
  await f.look();
  expect(said()).toEqual([f.clock, ""]);
  f.from = none;
  expect(said()).toEqual([0, ""]);
  await f.look();
  expect(said()).toEqual([0, expect.stringContaining(none)]);
  f.from = there;
  expect(said()).toEqual([0, ""]);
  await f.look();
  expect(said()).toEqual([f.clock, ""]);
  f.from = "";
  expect(said()).toEqual([0, ""]);
});

test("a copy that is no longer named isn't taken from, also when its answer comes only after the setting changed", async () => {
  commit(there, { "src/main.ts": "v2" });
  for (const next of ["", join(dir, "nowhere")]) {
    const was = main(here), w = watched(), f = follow(here, there, { env: w.env });
    writeFileSync(w.hold, "");
    const look = f.u.look();
    await until("it looks", () => w.looks().length);
    f.from = next;
    rmSync(w.hold);
    await look;
    expect([next, main(here)]).toEqual([next, was]);
  }
});

test("never two looks at once, however often it is time or the setting changes", async () => {
  const w = watched(), f = follow(here, there, { env: w.env });
  writeFileSync(w.hold, "");
  f.u.tick();
  await until("it looks", () => w.looks().length);
  const one = f.u.look();
  for (let i = 0; i < 20; i++) { f.clock += 10 * MIN; f.from = i % 2 ? there : here; f.u.tick(); expect(f.u.look()).toBe(one); }
  await settle();
  expect(w.looks()).toHaveLength(1);
  f.from = join(dir, "nowhere");
  rmSync(w.hold);
  await one;
  // The change made meanwhile is not lost.
  f.u.tick();
  await f.quiet();
  expect(w.looks()).toHaveLength(2);
  expect(w.looks()[1]).toContain(join(dir, "nowhere"));
  expect(w.asked().filter(l => l === "done" || / fetch /.test(l)).map(l => l === "done")).toEqual([false, true, false, true]);
});

// ---- its own folder and no other ----

test("started with git's own variables for another repository, it still works on its own folder and leaves that one alone", async () => {
  const other = join(dir, "other");
  mkdirSync(other);
  git(other, "init", "-q");
  commit(other, { "note.txt": "theirs" });
  const was = all(other), next = commit(there, { "src/main.ts": "v2" }), GIT_VARS = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, ".git/index") };
  const f = follow(here, there, { env: { ...env, ...GIT_VARS } });
  expect(await f.look()).toBe("");
  expect([main(here), git(here, "status", "--porcelain"), all(other)]).toEqual([next, "", was]);
  // The same from the program's own environment, which is what counts when none is given.
  const last = commit(there, { "src/main.ts": "v3" }), mine = { ...env, ...GIT_VARS }, had = Object.keys(mine).map(k => [k, process.env[k]] as const);
  Object.assign(process.env, mine);
  try { expect(await follow(here, there, { env: undefined }).look()).toBe(""); }
  finally { for (const [k, v] of had) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  expect([main(here), git(here, "status", "--porcelain"), all(other)]).toEqual([last, "", was]);
});

test("a folder that only lies in some other repository, or in none, is refused and that repository left alone", async () => {
  commit(there, { "src/main.ts": "v2" });
  const was = all(here), refs = git(here, "for-each-ref"), inside = follow(join(here, "src"), there), plain = follow(join(dir, "home"), there);
  for (const f of [inside, plain]) { expect(await f.look()).toMatch(/no git clone/); expect(f.u.reached).toBe(0); }
  expect(all(here)).toEqual(was);
  expect(git(here, "for-each-ref")).toBe(refs);
});

test("a folder reached by a link is its own", async () => {
  const next = commit(there, { "src/main.ts": "v2" }), link = join(dir, "link");
  symlinkSync(here, link);
  expect(await follow(link, there).look()).toBe("");
  expect(main(here)).toBe(next);
});

// ---- with the rest of Fetch ----

test("a version that was taken is offered as any other, at the second look", async () => {
  const updates = new Updates({ root: here, check: async () => "", idle: async () => {}, replace: () => {}, changed: () => {} }), offered = () => { updates.look(); return updates.state().ready; };
  expect([offered(), offered()]).toEqual([false, false]);
  commit(there, { "src/main.ts": "v2" });
  await follow(here, there).look();
  expect([offered(), offered()]).toEqual([false, true]);
});

/** Fetch's page over a settings file that names a copy, with or without something that looks there. */
function served(looks = true) {
  const path = join(dir, "own.json");
  writeFileSync(path, JSON.stringify({ assistant: { model: "claude-one", effort: "low" }, agents: [{ name: "One", agent: "claude", model: "claude-one", effort: "low" }], updatesFrom: there }));
  const file = new Settings(path), f = follow(here, "", { from: () => file.now().updatesFrom });
  const p = rig({ dir, page: { settings: file, ...(looks && { upstream: f.u }) } }).open();
  return { f, now: () => p.json("/settings"), save: async (from: string) => { const r = await p.post("/settings", { mark: file.state().mark, change: { do: "updates", from } }); return { status: r.status, now: ((await r.json()) as any).now }; } };
}

test("the page is told when the copy was reached and why it wasn't, and null where nothing looks there", async () => {
  const s = served();
  expect((await s.now()).upstream).toEqual({ reached: 0, away: "" });
  await s.f.look();
  expect(await s.now()).toMatchObject({ updatesFrom: there, upstream: { reached: s.f.clock, away: "" } });
  renameSync(there, join(dir, "off"));
  await s.f.look();
  expect((await s.now()).upstream).toEqual({ reached: s.f.clock, away: s.f.u.away });
  expect(s.f.u.away).not.toBe("");
  const none = await served(false).now();
  expect([none.updatesFrom, none.upstream]).toEqual([there, null]);
});

test("right after another copy is named, the page isn't told that this one was reached", async () => {
  const s = served();
  await s.f.look();
  const { status, now } = await s.save("computer.invalid:fetch");
  expect([status, now.updatesFrom]).toEqual([200, "computer.invalid:fetch"]);
  expect(now.upstream).toEqual({ reached: 0, away: "" });
});

test("a copy named as in the home folder is taken from there, and the page shows it as it was written", async () => {
  const s = served(), next = commit(there, { "src/main.ts": "v2" });
  renameSync(there, join(dir, "home/copy"));
  const { now } = await s.save("~/copy");
  await s.f.look();
  expect([now.updatesFrom, s.f.u.trouble, s.f.u.away, main(here)]).toEqual(["~/copy", "", "", next]);
  expect(await s.now()).toMatchObject({ updatesFrom: "~/copy", upstream: { reached: s.f.clock, away: "" } });
});
