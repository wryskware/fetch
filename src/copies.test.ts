// Where the copies of what agents show lie, and for how long, on real folders. This moves and deletes the user's files, so nearly every test ends with
// the same question: is each path that was written down still that file? The states a killed program leaves are made from the order of the steps:
// copy and compare, turn `shown`, clear the old place. A disk that goes away is a folder that is renamed. Every folder is a temporary one.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { Copies } from "./copies";
import { keepPicture, keepShown } from "./pictures";
import { cleanUp, DAY, HOUR, rig, tempHome } from "./testing/fetch";

setDefaultTimeout(5000);
afterEach(cleanUp);

const FETCHS = /(^|\/)[0-9a-f]{32}\//;
const png = (s: string) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from(s)]);
/** Every file under a folder with what is in it. */
function files(dir: string, under = ""): Record<string, string> {
  if (!existsSync(dir)) return {};
  return Object.assign({}, ...readdirSync(dir).sort().map(n => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n), `${under}${n}/`) : { [under + n]: String(readFileSync(join(dir, n))) })));
}
const fetchs = (dir: string) => Object.keys(files(dir)).filter(f => FETCHS.test(f));

function world() {
  const root = join(tempHome(), ".."), state = join(root, "fetch"), at = join(state, "shown"), work = join(root, "work"), disk = join(root, "disk"), other = join(root, "other");
  for (const d of [state, work, disk, other]) mkdirSync(d);
  const clock = { now: Date.UTC(2030, 0, 1, 12) }, set = { folder: "", days: 0 }, needed: { path: string; until: number }[] = [];
  /** What was written down, and what is in it. */
  const known = new Map<string, string | Buffer>();
  const on: { log?: () => void; changed?: () => void } = {};
  /** The program, started anew. */
  const make = () => new Copies({ dir: state, settings: () => ({ ...set }), needed: () => needed, now: () => clock.now, log: () => on.log?.(), changed: () => on.changed?.() });
  const w = {
    root, state, at, disk, other, clock, set, needed, known, on, make, copies: make(),
    a: join(disk, "copies"), b: join(other, "copies"),
    source(name: string, bytes = `${name} as it was`) { const p = join(work, name); writeFileSync(p, bytes); return p; },
    /** An agent shows a file, so many days ago. */
    async keep(name: string, ago = 0) {
      const p = await keepShown(state, w.source(name)), t = (clock.now - ago * DAY) / 1000;
      if (!p.startsWith(at + "/")) throw Error(`${name} was not kept`);
      utimesSync(p, t, t);
      known.set(p, `${name} as it was`);
      return p;
    },
    async to(folder: string) { set.folder = folder; await w.copies.look(); },
    /** Those paths that aren't their file any more. */
    lost: () => [...known].filter(([p, bytes]) => { try { return !readFileSync(p).equals(Buffer.from(bytes)); } catch { return true; } }).map(([p]) => p),
  };
  return w;
}
type World = ReturnType<typeof world>;

// ---- 1: the move ----

test("a path stays that file through every move, with its age and for the user alone; nothing of Fetch's stays behind, and what else lies there is not touched", async () => {
  const w = world(), mine = { "notes.txt": "mine", "photos/cat.png": "a cat", "abc/tide.mp4": "my own film" };
  for (const dir of [w.a, w.b]) for (const [name, bytes] of Object.entries(mine)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), bytes); }
  const old = await w.keep("tide.mp4", 9);
  chmodSync(old, 0o600); // as the version before made them
  await w.keep("shore line, é.png");
  const places = { [w.a]: w.a, [w.b]: w.b, "": w.at };
  let from = "";
  for (const to of [w.a, w.b, "", w.b, w.a, ""]) {
    await w.to(to);
    expect([to, w.copies.trouble, w.lost()]).toEqual([to, "", []]);
    expect([to, fetchs(places[to]!).length]).toEqual([to, w.known.size]);
    if (from) expect(files(from)).toEqual(mine);
    if (to) expect(files(to)).toMatchObject(mine);
    expect(readdirSync(w.state)).toEqual(["shown"]);
    for (const p of w.known.keys()) expect((statSync(p).mode & 0o7777).toString(8)).toBe("1600");
    expect(Math.round(statSync(old).mtimeMs)).toBe(w.clock.now - 9 * DAY);
    await w.keep(`made after going to ${to ? to.slice(w.root.length + 1).replace("/", " ") : "its own"} from ${from ? "there" : "home"}.png`);
    from = to;
  }
});

test("a half-loaded file of the user's own in the chosen folder is still there after the copies left it", async () => {
  const w = world();
  await w.keep("tide.mp4");
  await w.to(w.a);
  writeFileSync(join(w.a, "holiday.mkv.part"), "half of a film");
  await w.to(w.b);
  expect([w.copies.trouble, w.lost()]).toEqual(["", []]);
  expect(files(w.a)).toEqual({ "holiday.mkv.part": "half of a film" });
});

// ---- 2: only what arrived is deleted ----

test("a damaged copy from an earlier try is replaced, whether it is cut short or only different", async () => {
  const w = world(), paths = [await w.keep("cut.mp4"), await w.keep("wrong.png"), await w.keep("whole.png")];
  for (const [i, bytes] of ["cut", "WRONG.png as it was"].entries()) {
    const there = join(w.a, paths[i]!.slice(w.at.length));
    mkdirSync(dirname(there), { recursive: true });
    writeFileSync(there, bytes);
  }
  await w.to(w.a);
  expect([w.copies.trouble, w.lost(), readlinkSync(w.at)]).toEqual(["", [], w.a]);
});

for (const [what, block] of [
  ["the folder", (w: World) => w.a],
  ["the place of one file", (w: World) => join(w.a, [...w.known.keys()][1]!.slice(w.at.length), "..")],
] as const) test(`when ${what} can't be written to, the copies stay where they are, all of them, and it says why; once it can, they move`, async () => {
  const w = world();
  for (const n of ["tide.mp4", "shore.png", "moon.png"]) await w.keep(n);
  const shut = block(w), before = files(w.at);
  mkdirSync(shut, { recursive: true });
  chmodSync(shut, 0o500);
  try {
    await w.to(w.a);
    expect(w.copies.trouble).not.toBe("");
    expect([w.lost(), files(join(w.state, "shown"))]).toEqual([[], before]);
    await w.keep("new meanwhile.png");
  } finally { chmodSync(shut, 0o700); }
  await w.copies.look();
  expect([w.copies.trouble, w.lost(), fetchs(w.a).length]).toEqual(["", [], 4]);
});

test("a folder that can't be written to is not taken either while there is nothing to move: what is shown next is still kept", async () => {
  const w = world();
  mkdirSync(w.a);
  chmodSync(w.a, 0o500);
  try {
    await w.to(w.a);
    const kept = await keepShown(w.state, w.source("tide.mp4"));
    expect({ kept: kept.startsWith(w.at + "/"), says: w.copies.trouble !== "" }).toEqual({ kept: true, says: true });
  } finally { chmodSync(w.a, 0o700); }
});

// ---- 3: ended in the middle ----

/** Puts the same copies there again, as they are before the old place is cleared. */
const also = (w: World, dir: string, only = w.known.size) => { for (const [p, bytes] of [...w.known].slice(0, only)) { const f = join(dir, p.slice(w.at.length)); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, bytes); } };
const ENDS: [string, string, (w: World) => void][] = [
  ["own to chosen, while a file was copied", "", w => { also(w, w.a, 1); const half = [...w.known.keys()][1]!.slice(w.at.length); mkdirSync(dirname(join(w.a, half)), { recursive: true }); writeFileSync(join(w.a, `${half}.0f.part`), "ha"); }],
  ["own to chosen, before the link was in its place", "", w => { also(w, w.a); symlinkSync(w.a, `${w.at}.next`); renameSync(w.at, `${w.at}.old`); }],
  ["own to chosen, while the old place was cleared", "", w => { also(w, w.a); renameSync(w.at, `${w.at}.old`); symlinkSync(w.a, w.at); rmSync(dirname(join(`${w.at}.old`, [...w.known.keys()][0]!.slice(w.at.length))), { recursive: true }); }],
  ["chosen to own, while files were copied", "a", w => { also(w, `${w.at}.new`, 1); }],
  ["chosen to own, before the folder was in its place", "a", w => { also(w, `${w.at}.new`); rmSync(w.at); }],
  ["chosen to own, before the new folder had its name, with an older rest beside it", "a", w => { also(w, `${w.at}.new`); also(w, `${w.at}.old`, 1); rmSync(w.at); }],
  ["one chosen to another, before the link was in its place", "a", w => { also(w, w.b); symlinkSync(w.b, `${w.at}.next`); rmSync(w.at); }],
];
/** Where the move that was cut short was going. */
const goal = (how: string, w: World) => (how.startsWith("own") ? w.a : how.startsWith("one") ? w.b : "");
for (const [how, start, end] of ENDS) for (const same of [true, false]) test(`a move that ended ${how.replace(",", ":")} ${same ? "is finished by the next look with nothing lost" : "loses nothing when the settings say another place by the next look"}`, async () => {
  for (const pick of same ? (["goal"] as const) : (["own", "a", "b"] as const)) {
    const w = world();
    for (const n of ["tide.mp4", "shore.png", "moon.png"]) await w.keep(n);
    if (start) await w.to(w.a);
    end(w);
    const to = pick === "goal" ? goal(how, w) : pick === "own" ? "" : w[pick];
    w.set.folder = to;
    await w.make().look();
    expect([how, pick, w.lost()]).toEqual([how, pick, []]);
    expect([how, pick, readdirSync(w.state).filter(f => f !== "shown" && f !== "shown.next")]).toEqual([how, pick, []]);
    expect([how, pick, existsSync(w.at) && fetchs(w.at).filter(f => !f.endsWith(".part")).length]).toEqual([how, pick, 3]);
  }
});

for (const when of ["before", "after"] as const) for (const [from, to] of [["", "a"], ["a", "b"], ["a", ""]] as const)
  test(`a move from ${from ? "a chosen folder" : "Fetch's own"} to ${to ? "a chosen one" : "Fetch's own"} that ended just ${when} \`shown\` was turned is finished by the next look, and the old place is cleared`, async () => {
    const w = world(), end = () => { w.on.log = w.on.changed = undefined; throw Error("the program ends here"); };
    for (const n of ["tide.mp4", "shore.png"]) await w.keep(n);
    if (from) await w.to(w[from]);
    w.on[when === "before" ? "log" : "changed"] = end;
    await w.to(to && w[to]);
    expect(w.lost()).toEqual([]);
    w.on.log = w.on.changed = undefined;
    const next = w.make();
    await next.look();
    expect([next.trouble, w.lost(), readdirSync(w.state)]).toEqual(["", [], ["shown"]]);
    if (from) expect(fetchs(w[from])).toEqual([]);
  });

// ---- 4: the disk isn't there ----

for (const running of [true, false]) test(`while the chosen folder's disk is missing ${running ? "from one moment to the next" : "at the start"}, nothing is made in its place, nothing counts as expired and new copies are kept; once it is back all are there`, async () => {
  const w = world(), off = `${w.disk} taken out`;
  w.set.days = 5;
  const old = await w.keep("tide.mp4", 3);
  await w.to(w.a);
  if (running) w.copies.tick();
  renameSync(w.disk, off);
  expect(w.copies.why(old)).toBe("away");
  // Before Fetch has noticed.
  await keepShown(w.state, w.source("at once.png"));
  expect(existsSync(w.disk)).toBe(false);
  if (running) { w.copies.tick(); await w.copies.alone(async () => {}); } else { w.copies = w.make(); await w.copies.look(); }
  expect([existsSync(w.disk), w.copies.trouble === "", w.copies.why(old)]).toEqual([false, false, "away"]);
  const fresh = await w.keep("shore.png");
  expect(String(readFileSync(fresh))).toBe("shore.png as it was");
  w.clock.now += DAY;
  await w.copies.look();
  expect([existsSync(w.disk), existsSync(fresh)]).toEqual([false, true]);
  renameSync(off, w.disk);
  await w.copies.look();
  expect([w.copies.trouble, w.lost(), fetchs(w.a).length, readdirSync(w.state)]).toEqual(["", [], 2, ["shown"]]);
});

test("when the disk goes away right after a move that was cut short, all copies are there once it is back", async () => {
  const w = world(), off = `${w.disk} taken out`;
  await w.keep("tide.mp4");
  w.on.changed = () => { w.on.changed = undefined; throw Error("the program ends here"); }; // `shown` is turned, and the old place not cleared yet
  await w.to(w.a);
  renameSync(w.disk, off);
  w.copies = w.make();
  await w.copies.look();
  await w.keep("shore.png");
  renameSync(off, w.disk);
  await w.copies.look();
  expect([w.copies.trouble, w.lost(), readdirSync(w.state)]).toEqual(["", [], ["shown"]]);
});

test("what was begun for a folder is cleared there although its disk was away when the settings changed, once everything is back", async () => {
  const w = world(), off = `${w.other} taken out`;
  for (const n of ["tide.mp4", "shore.png"]) await w.keep(n);
  await w.to(w.a);
  // On the way to the other one, one file is there and the next is not whole yet.
  const [first, second] = [...w.known.keys()].map(p => join(w.b, p.slice(w.at.length))) as [string, string];
  for (const f of [first, second]) mkdirSync(dirname(f), { recursive: true });
  writeFileSync(first, readFileSync([...w.known.keys()][0]!));
  writeFileSync(`${second}.${crypto.randomUUID()}.part`, "ha");
  writeFileSync(join(w.b, "notes.txt"), "mine");
  symlinkSync(w.b, `${w.at}.next`);
  renameSync(w.other, off);
  renameSync(w.disk, `${w.disk} taken out`);
  await w.to("");
  expect(w.lost().length).toBe(2);
  // First only the disk with the unfinished ones: it can't be told yet what of them is needed.
  renameSync(off, w.other);
  await w.copies.look();
  expect(existsSync(first)).toBe(true);
  renameSync(`${w.disk} taken out`, w.disk);
  await w.copies.look();
  expect([w.copies.trouble, w.lost(), files(w.b), fetchs(w.a), readdirSync(w.state)]).toEqual(["", [], { "notes.txt": "mine" }, [], ["shown"]]);
});

// ---- 5: folders that can't be used ----

test("a folder that lies in the place the copies are in, or has it in itself, and one that is a file, is refused with nothing lost", async () => {
  for (const start of ["own", "a"] as const) for (const [what, folder] of [
    ["inside", (w: World, place: string) => join(place, "more")],
    ["inside, through a link", (w: World, place: string) => { mkdirSync(join(place, "more")); symlinkSync(join(place, "more"), join(w.root, "link")); return join(w.root, "link"); }],
    ["around", (w: World, place: string) => dirname(place)],
    ["a file", (w: World) => w.source("a file")],
    ["in a file", (w: World) => join(w.source("a file"), "copies")],
  ] as const) {
    const w = world();
    for (const n of ["tide.mp4", "shore.png"]) await w.keep(n);
    if (start === "a") await w.to(w.a);
    const place = start === "a" ? w.a : w.at, to = folder(w, place), before = files(place);
    await w.to(to);
    expect([start, what, w.copies.trouble !== "", w.lost(), files(place)]).toEqual([start, what, true, [], before]);
    await w.to(start === "a" ? w.a : "");
    expect([start, what, w.copies.trouble, w.lost()]).toEqual([start, what, "", []]);
  }
});

test("the folder the copies are in already, by another name, loses nothing", async () => {
  const w = world();
  await w.keep("tide.mp4");
  await w.to(w.a);
  symlinkSync(w.a, join(w.root, "link"));
  await w.to(join(w.root, "link"));
  expect([w.lost(), fetchs(w.a).length]).toEqual([[], 1]);
});

test("naming Fetch's own `shown` as the folder loses nothing, wherever the copies are", async () => {
  for (const start of ["", "a"] as const) {
    const w = world();
    await w.keep("tide.mp4");
    if (start) await w.to(w.a);
    await w.to(w.at);
    expect([start, w.lost()]).toEqual([start, []]);
    await w.copies.look();
    expect([start, w.lost()]).toEqual([start, []]);
  }
});

// ---- 6: copies made meanwhile ----

test("a copy made while a move runs is not lost, whether it waits its turn or is written in the middle of it", async () => {
  for (const [from, to] of [["", "a"], ["a", "b"], ["a", ""]] as const) {
    const w = world(), late = (name: string) => { const p = keepPicture(w.state, png(name), "png", name); w.known.set(p, png(name)); };
    for (const n of ["tide.mp4", "shore.png"]) await w.keep(n);
    if (from) await w.to(w[from]);
    // What an agent files is written at once: here when all was copied and `shown` not turned yet, and just after that.
    w.on.log = () => { w.on.log = undefined; late("before.png"); };
    w.on.changed = () => { w.on.changed = undefined; late("after.png"); };
    const before = w.copies.alone(() => w.keep("first.png")), move = w.to(to && w[to]), during = w.copies.alone(() => w.keep("last.png"));
    await Promise.all([before, move, during]);
    expect([from, to, w.known.size, w.copies.trouble, w.lost()]).toEqual([from, to, 6, "", []]);
    if (from) expect(fetchs(w[from])).toEqual([]);
    expect(readdirSync(w.state)).toEqual(["shown"]);
  }
});

test("a look that fails, and work that does, hold up nobody after them", async () => {
  const w = world();
  await expect(w.copies.alone(async () => { throw Error("no"); })).rejects.toThrow("no");
  await w.to(w.source("a file"));
  expect(await w.copies.alone(async () => "my turn")).toBe("my turn");
});

// ---- 7 and 8: the time ----

test("a copy goes once its days are over since it was made and since the last that shows it was done; 0 days is for good, and nothing but copies ever goes", async () => {
  for (const folder of ["", "a"] as const) {
    const w = world(), ago = (days: number) => w.clock.now - days * DAY;
    const cases: [string, number, number[], boolean][] = [
      ["old, shown nowhere", 20, [], false], ["new, shown nowhere", 2, [], true], ["old, done long ago", 20, [ago(15)], false], ["old, done lately", 20, [ago(3)], true],
      ["new, done long ago", 2, [ago(15)], true], ["old, waits", 200, [Infinity], true], ["old, the later of two counts", 20, [ago(3), ago(15)], true], ["old, one of two waits", 20, [Infinity, ago(15)], true],
    ];
    await w.to(folder && w[folder]);
    const paths = new Map<string, string>();
    for (const [what, made, until] of cases) { const path = await w.keep(`${what}.png`, made); paths.set(what, path); w.needed.push(...until.map(until => ({ path, until }))); }
    const pasted = keepPicture(w.state, png("pasted"), "png"), others = [pasted, ...["notes.txt", "photos/cat.png"].map(f => join(w.at, f))], t = ago(500) / 1000;
    for (const f of others) { mkdirSync(dirname(f), { recursive: true }); if (f !== pasted) writeFileSync(f, "mine"); utimesSync(f, t, t); }
    await w.copies.look();
    expect([folder, w.lost()]).toEqual([folder, []]);
    w.set.days = 10;
    await w.copies.look();
    expect([folder, w.copies.trouble, cases.map(([what]) => [what, existsSync(paths.get(what)!)])]).toEqual([folder, "", cases.map(([what, , , stays]) => [what, stays])]);
    expect(others.filter(f => !existsSync(f))).toEqual([]);
  }
});

test("a copy that was made long ago is not older for having moved, and not younger either", async () => {
  const w = world(), old = await w.keep("tide.mp4", 20), fresh = await w.keep("shore.png", 2);
  await w.to(w.a);
  w.set.days = 10;
  await w.copies.look();
  expect([existsSync(old), existsSync(fresh)]).toEqual([false, true]);
});

/** Fetch over the real store, with copies kept for ten days, made on the first. */
async function kept() {
  const r = rig(), dir = r.f.o.dir, lake = r.topic("Lake survey"), work = r.folder("shown by the agent"), first = r.clock.now;
  mkdirSync(dir, { recursive: true });
  r.f.copies = new Copies({ dir, settings: () => ({ folder: "", days: 10 }), needed: () => r.f.showing(), now: () => r.clock.now });
  return {
    r, lake,
    async copy(name: string) { const p = join(work, name); writeFileSync(p, name); const k = await keepShown(dir, p); utimesSync(k, first / 1000, first / 1000); return k; },
    /** Which of them are there on that day, once Fetch has looked. */
    async on(day: number, ...paths: string[]) { r.clock.now = first + day * DAY; await r.f.copies!.look(); return paths.map(p => existsSync(p)); },
  };
}
const must = (d: { ok: boolean }) => { if (!d.ok) throw Error(JSON.stringify(d)); };

test("what a report shows stays while it is unread, however long, and for its days after it was read", async () => {
  const k = await kept(), [picture, film] = [await k.copy("shore.png"), await k.copy("tide.mp4")];
  const id = k.r.report(k.lake.agent, "Here.", { pictures: [picture], files: [film] });
  expect(await k.on(100, picture, film)).toEqual([true, true]);
  k.r.store.markRead([id]);
  expect(await k.on(107, picture, film)).toEqual([true, true]);
  expect(await k.on(113, picture, film)).toEqual([false, false]);
});

test("days count from when it was said, for an old copy that a new message shows", async () => {
  const k = await kept(), old = await k.copy("shore.png");
  k.r.report(k.lake.agent, "Unread.", { pictures: [old] });
  k.r.clock.now += 50 * DAY;
  k.r.store.say({ who: "fetch", kind: "said", text: "This one.", pictures: [old] });
  k.r.store.markRead(k.r.f.reports().map(m => m.id));
  expect(await k.on(57, old)).toEqual([true]);
  expect(await k.on(63, old)).toEqual([false]);
});

for (const [how, end] of [
  ["answered", (r, id) => r.store.answer(id, { option: "A" })],
  ["closed", (r, id) => r.store.closeQuestion(id)],
  ["withdrawn", (r, id, agent) => r.store.withdraw(id, agent)],
] as [string, (r: ReturnType<typeof rig>, id: string, agent: string) => { ok: boolean }][]) test(`what a question shows, on every form it had, stays while it is open and for its days after it was ${how}`, async () => {
  const k = await kept(), all = [await k.copy("first.png"), await k.copy("first.mp4"), await k.copy("second.png"), await k.copy("second.mp4")] as [string, string, string, string];
  const id = k.r.ask(k.lake.agent, { pictures: [all[0]], files: [all[1]] });
  // New choices with pictures of their own: the first ones are on the earlier form only.
  must(k.r.store.reply(id, k.lake.agent, { text: "Rather these.", options: [{ label: "A", line: "the new left one" }], pictures: [all[2]], files: [all[3]] }));
  expect(await k.on(100, ...all)).toEqual([true, true, true, true]);
  must(end(k.r, id, k.lake.agent));
  expect(await k.on(107, ...all)).toEqual([true, true, true, true]);
  expect(await k.on(113, ...all)).toEqual([false, false, false, false]);
});

test("a copy shown in two places stays for the one that still waits, and then for the later one", async () => {
  const k = await kept(), both = await k.copy("shore.png"), id = k.r.report(k.lake.agent, "Here.", { pictures: [both] }), q = k.r.ask(k.lake.agent, { pictures: [both] });
  k.r.store.markRead([id]);
  expect(await k.on(100, both)).toEqual([true]);
  must(k.r.store.answer(q, { option: "A" }));
  const news = k.r.report(k.lake.agent, "Again.", { pictures: [both], card: q });
  expect(await k.on(200, both)).toEqual([true]);
  k.r.store.markRead([news]);
  expect(await k.on(207, both)).toEqual([true]);
  expect(await k.on(213, both)).toEqual([false]);
});

test("what an act shows that waits for the user's yes stays", async () => {
  const k = await kept(), [waits, done] = [await k.copy("shore.png"), await k.copy("tide.mp4")];
  const act = (state: string, path: string) => k.r.store.say({ who: "fetch", kind: "act", text: "Start it", pictures: [path], data: { state, do: "start" } });
  act("asking", waits);
  act("done", done);
  expect(await k.on(100, waits, done)).toEqual([true, false]);
});

test("a picture that is reported while the copies move waits its turn and ends up in the new folder, under the path the report has", async () => {
  const r = rig(), dir = r.f.o.dir, lake = r.topic("Lake survey"), work = r.folder("shown by the agent"), chosen = join(r.home, "copies"), set = { folder: "", days: 0 }, gate = Promise.withResolvers<void>();
  mkdirSync(dir, { recursive: true });
  const copies = r.f.copies = new Copies({ dir, settings: () => set, needed: () => r.f.showing(), now: () => r.clock.now });
  r.f.start();
  await copies.alone(async () => {});
  // Something slow has its turn, the move comes after it, and the picture last. Meanwhile twenty others are copied by hand, one after the other: had the
  // reported one not waited, it would be there as well.
  const slow = copies.alone(() => gate.promise);
  set.folder = chosen;
  const move = copies.look();
  writeFileSync(join(work, "shore.png"), png("shore"));
  const id = r.report(lake.agent, "Here.", { pictures: [join(work, "shore.png")] });
  const path = () => r.store.message(id)!.pictures[0]!;
  for (let i = 0; i < 20; i++) { writeFileSync(join(work, `${i}.png`), png(`${i}`)); await keepShown(dir, join(work, `${i}.png`)); }
  expect(path()).toBe(join(work, "shore.png"));
  gate.resolve();
  await Promise.all([slow, move]);
  const end = performance.now() + 2000;
  while (!path().startsWith(join(dir, "shown") + "/")) { if (performance.now() > end) throw Error("the picture was not kept"); await Bun.sleep(1); }
  expect(readFileSync(path())).toEqual(png("shore"));
  expect(fetchs(chosen).length).toBe(21);
});

// ---- 9: why it isn't there ----

test("a copy whose time was over is expired, also while another folder was asked for that can't be used", async () => {
  const w = world(), old = await w.keep("tide.mp4", 20);
  w.set.days = 10;
  await w.copies.look();
  expect([existsSync(old), w.copies.why(old), w.copies.why(join(w.root, "work", "never.png")), w.copies.why(join(w.state, "pictures", "pasted.png"))]).toEqual([false, "expired", "", ""]);
  // Refused, so the copies stay in Fetch's own folder, which can be reached.
  await w.to(w.source("a file"));
  expect(w.copies.why(old)).toBe("expired");
});

// ---- 10: for the user alone, and not for systemd's clean-up ----

for (const [what, mode] of [["any file", 0o644], ["a file the agent made read-only", 0o444]] as const) test(`a new copy of ${what} is for the user alone and has the sticky bit`, async () => {
  const w = world(), film = w.source("tide.mp4");
  chmodSync(film, mode);
  const all = [await keepShown(w.state, film), keepPicture(w.state, png("named"), "png", "named.png")];
  expect(all.map(p => [p.startsWith(w.at + "/"), (statSync(p).mode & 0o7777).toString(8)])).toEqual(all.map(() => [true, "1600"]));
});

// ---- 12: when it looks ----

test("it looks at the start, at once after the settings changed and again after some hours, and else not", async () => {
  const w = world(), ticked = async () => { w.copies.tick(); await w.copies.alone(async () => {}); };
  w.set.days = 10;
  const first = await w.keep("first.png", 20);
  await ticked();
  expect(existsSync(first)).toBe(false);
  const second = await w.keep("second.png", 20);
  w.clock.now += 1000;
  await ticked();
  expect(existsSync(second)).toBe(true);
  w.clock.now += 5 * HOUR;
  await ticked();
  expect(existsSync(second)).toBe(false);
  const third = await w.keep("third.png", 7);
  w.clock.now += 1000;
  w.set.days = 5;
  await ticked();
  expect(existsSync(third)).toBe(false);
  await w.keep("fourth.png");
  w.clock.now += 1000;
  w.set.folder = w.a;
  await ticked();
  expect([w.lost().includes(first), fetchs(w.a).length]).toEqual([true, 1]);
});
