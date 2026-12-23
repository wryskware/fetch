// The files that agents attach or name, over real HTTP and from real folders: who gets them, in what parts, and as what. An agent chooses a file's name
// and all that is in it, so what is tested most is that nothing of it can act as Fetch's own page. The expectations are HTTP's and the policy's own rules.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "bun:test";
// @ts-expect-error the page is plain JavaScript, without types
import { address } from "../web/dom.js";
// @ts-expect-error the page is plain JavaScript, without types
import * as markdown from "../web/markdown.js";
import { png } from "./testing/desk-world";
import { useDom, within as elements, wordsIn, type Element } from "./testing/page-dom";
import { cleanUp, rig, tempHome, until } from "./testing/page-rig";

const { prose } = markdown as { prose(text: string, cls?: string, links?: Record<string, string> | null): Element };
let noDom: () => void;
beforeEach(() => { noDom = useDom(); });
afterEach(async () => { noDom(); await cleanUp(); });
const ok = <T extends { ok: boolean }>(r: T) => { if (!r.ok) throw Error(JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
type File = { id: string; name: string; kind: string; size: number; gone?: boolean };

/** Fetch with a report that has these files, made in a folder of their own, and the page open on it. */
async function attached(contents: Record<string, string | Uint8Array>, others: string[] = []) {
  const r = rig(), lake = r.topic("Lake survey"), dir = join(r.dir, "work"), at = (name: string) => join(dir, name);
  mkdirSync(dir);
  for (const [name, bytes] of Object.entries(contents)) writeFileSync(at(name), bytes);
  ok(r.store.report(lake.agent, { text: "Here.", files: [...Object.keys(contents), ...others].map(at) }));
  const p = r.open(), files: File[] = (await p.json(`/chat?id=${lake.id}`)).entries[0].files;
  const get = (name: string, h: Record<string, string> = {}) => p.get(`/file/${files.find(f => f.name === name)!.id}`, h);
  return { r, p, at, files, get };
}

// ---- which files ----

test("a file is given by the id the page was given and by nothing else; one that is gone, a folder and a pipe are not found, at once", async () => {
  const { r, p, at, get } = await attached({ "plan.txt": "deep water", "late.txt": "soon gone" }, ["never.txt", "folder", "pipe.txt"]);
  mkdirSync(at("folder"));
  expect(Bun.spawnSync(["mkfifo", at("pipe.txt")]).exitCode).toBe(0);
  writeFileSync(at("other.txt"), "nobody showed this");
  expect(await (await get("late.txt")).text()).toBe("soon gone");
  rmSync(at("late.txt"));
  // Nobody writes to the pipe, so one who opens it waits: the request would run into its time limit.
  for (const name of ["late.txt", "never.txt", "folder", "pipe.txt"]) for (const range of ["", "bytes=0-"]) expect([name, range, (await get(name, { Range: range })).status]).toEqual([name, range, 404]);
  for (const id of ["", "made-up", "constructor", "__proto__", encodeURIComponent(at("other.txt")), at("other.txt"), "..%2f..%2fetc%2fpasswd"]) {
    const no = await p.get(`/file/${id}`), said = await no.text();
    expect([id, no.status, said.includes("showed"), said.includes(r.dir)]).toEqual([id, 404, false, false]);
  }
  expect(await (await get("plan.txt")).text()).toBe("deep water");
});

test("the address of a file ends in its own name, whatever is in it, wherever the page links to it; another name after the id finds nothing", async () => {
  const names = ["plan v2 (final).md", "100% #1?.txt", "größe & maß.csv", "it's \"so\"; a+b=c.txt", "%2e%2e%2fplan.txt", ".hidden", "map.png"];
  const { r, p, files, at } = await attached(Object.fromEntries(names.map(n => [n, n === "map.png" ? png("map") : `this is ${n}`])));
  expect(files.map(f => f.name)).toEqual(names);
  const drawn = linksIn(names.map(n => `\`${at(n)}\``).join(" "), r.page.named(names.map(n => `\`${at(n)}\``).join(" ")).links).map(([, to]) => to);
  for (const [i, f] of files.entries()) for (const to of [address("file", f), drawn[i]!]) {
    // As a browser takes it: what comes last in the address, after it has read it.
    const last = new URL(to, "http://127.0.0.1").pathname.split("/").at(-1)!, got = await p.get(to);
    expect([f.name, decodeURIComponent(last), got.status, got.headers.get("content-disposition")?.includes(`filename*=UTF-8''`)]).toEqual([f.name, f.name, 200, true]);
    if (f.name !== "map.png") expect(await got.text()).toBe(`this is ${f.name}`);
  }
  const { id } = files[0]!, name = encodeURIComponent(names[0]!);
  // A page that was open before this version has only ids.
  expect((await p.get(`/file/${id}`)).status).toBe(200);
  for (const wrong of ["", "style.css", encodeURIComponent(names[1]!), `${name}/`, `x/${name}`, "%E0%A4%A", encodeURIComponent(at(names[0]!))]) expect([wrong, (await p.get(`/file/${id}/${wrong}`)).status]).toEqual([wrong, 404]);
  expect((await p.get(`/file/made-up/${name}`)).status).toBe(404);
  ok(r.store.report(r.topic("Site rebuild").agent, { text: "Look.", pictures: [at("map.png")] }));
  const picture = r.page.lines("").entries.flatMap(e => (e as { pictures?: File[] }).pictures ?? [])[0]!;
  expect([address("picture", picture).split("/").at(-1), (await p.get(address("picture", picture))).headers.get("content-type")]).toEqual(["map.png", "image/png"]);
});

// ---- in parts ----

test("a player gets the part of a file it asks for, as HTTP says", async () => {
  const { get } = await attached({ "film.webm": "0123456789" });
  const ask = async (Range: string) => { const r = await get("film.webm", { Range }); return [Range, r.status, await r.text(), r.headers.get("content-range"), r.headers.get("content-length")]; };
  for (const [range, part, from, to] of [
    ["bytes=0-3", "0123", 0, 3], ["bytes=0-0", "0", 0, 0], ["bytes=4-6", "456", 4, 6], ["bytes=9-9", "9", 9, 9], ["bytes=7-", "789", 7, 9], ["bytes=0-", "0123456789", 0, 9], ["bytes=-2", "89", 8, 9],
    // More than there is.
    ["bytes=8-10", "89", 8, 9], ["bytes=8-99999999999999999999999", "89", 8, 9], ["bytes=-50", "0123456789", 0, 9],
  ] as const) expect(await ask(range)).toEqual([range, 206, part, `bytes ${from}-${to}/10`, String(part.length)]);
  for (const range of ["bytes=10-", "bytes=10-12", "bytes=99999999999999999999999-", "bytes=-0"]) expect((await ask(range)).slice(0, 4)).toEqual([range, 416, "", "bytes */10"]);
  for (const range of ["", "bytes", "bytes=", "bytes=-", "bytes=a-b", "bytes=1.5-3", "bytes=--3", "bytes=0x1-3", "0-3", "lines=0-3"]) expect(await ask(range)).toEqual([range, 200, "0123456789", null, "10"]);
});

test("the bytes of a long file are its own, whole and in every part", async () => {
  // No two places in it look alike, and it is longer than what goes out in one piece.
  const size = 3_000_017, all = new Uint8Array(new Uint32Array(Math.ceil(size / 4)).map((_, i) => Math.imul(i + 1, 2654435761)).buffer).slice(0, size), { get } = await attached({ "film.mp4": all });
  const same = async (range: string, from: number, to: number) => { const got = Buffer.from(await (await get("film.mp4", { Range: range })).arrayBuffer()); expect([range, got.length, got.equals(all.subarray(from, to))]).toEqual([range, to - from, true]); };
  await same("", 0, size);
  await same("bytes=0-", 0, size);
  await same("bytes=65535-65536", 65535, 65537);
  await same("bytes=1000001-2500000", 1000001, 2500001);
  await same("bytes=2999999-", 2999999, size);
  await same("bytes=-1048577", size - 1048577, size);
});

test("an empty file is a file", async () => {
  const { get } = await attached({ "empty.log": "", "empty.mp4": "" });
  for (const name of ["empty.log", "empty.mp4"]) {
    const whole = await get(name);
    expect([name, whole.status, await whole.text(), whole.headers.get("content-length")]).toEqual([name, 200, "", "0"]);
    // No part of it can be given, and saying so or giving all of it are both right.
    for (const Range of ["bytes=0-", "bytes=0-9", "bytes=-5"]) { const r = await get(name, { Range }); expect([200, 416]).toContain(r.status); expect(await r.text()).toBe(""); }
  }
});

// ---- as what ----

/** The one policy of an answer, by its rules. Of a rule that is given twice the first counts. */
function policy(r: Response) {
  const text = r.headers.get("content-security-policy") ?? "";
  // Two policies both count, so the page's own beside this one would stop an agent's scripts.
  expect(text).not.toContain(",");
  const rules = new Map<string, string[]>();
  for (const [name, ...values] of text.split(";").map(d => d.trim().split(/\s+/))) if (name && !rules.has(name.toLowerCase())) rules.set(name.toLowerCase(), values.map(v => v.toLowerCase()));
  return rules;
}
const LOADS = ["script-src", "script-src-elem", "style-src", "style-src-elem", "img-src", "font-src", "media-src", "connect-src", "object-src", "child-src", "frame-src", "worker-src", "manifest-src"];
/** Fails unless what comes is alone: in a world without an origin, where it can run its own scripts and load nothing from any server. */
function alone(what: string, r: Response) {
  const p = policy(r), box = p.get("sandbox"), fallback = p.get("default-src");
  expect([what, !!box, !!fallback]).toEqual([what, true, true]);
  expect(box).toContain("allow-scripts");
  for (const no of ["allow-same-origin", "allow-popups-to-escape-sandbox", "allow-top-navigation"]) expect(box).not.toContain(no);
  // A source that is neither a word for what stands in the page itself nor made by it is a server: 'self', *, https:, a name.
  const own = /^(data:|blob:|'(none|unsafe-inline|unsafe-eval|wasm-unsafe-eval)')$/;
  expect([what, ...LOADS.flatMap(l => (p.get(l) ?? fallback!).filter(s => !own.test(s)).map(s => `${l} ${s}`))]).toEqual([what]);
  expect(p.get("script-src") ?? fallback).toContain("'unsafe-inline'");
  // What a form sends is not under default-src.
  expect(box!.includes("allow-forms") && p.get("form-action")?.join() !== "'none'").toBe(false);
}
const typeOf = (r: Response) => (r.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
const howGiven = (r: Response) => (r.headers.get("content-disposition") ?? "").split(";")[0]!.trim().toLowerCase();

test("an agent's page and drawing run their own scripts, but alone: not as Fetch's page, and with no way to any server", async () => {
  const names = ["report.html", "old.htm", "LOUD.HTML", "drawing.svg", "Drawing.SvG"], { get } = await attached(Object.fromEntries(names.map(n => [n, "<script>1</script>"])));
  for (const name of names) for (const Range of ["", "bytes=0-7"]) {
    const r = await get(name, { Range });
    expect([name, Range, r.status, typeOf(r), howGiven(r)]).toEqual([name, Range, Range ? 206 : 200, /svg/i.test(name) ? "image/svg+xml" : "text/html", "inline"]);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    alone(`${name} ${Range}`, r);
  }
});

test("source code and notes come as plain text, and what nobody knows as a download, however the name is written", async () => {
  const text = ["a.md", "a.csv", "a.json", "a.txt", "a.log", "a.js", "a.mjs", "a.ts", "a.css", "a.py", "a.rs", "a.sh", "a.yaml", "a.toml", "a.xml", "A.JS", "A.Css", "A.MD", "a.html.txt"], unknown = ["b.zzz", "b", "b.html.zzz", "b.html.", ".html", "b.exe", "b.zip", "b.constructor", "b.__proto__"];
  const { get } = await attached(Object.fromEntries([...text, ...unknown].map(n => [n, "<script>alert(1)</script>"])));
  for (const name of text) { const r = await get(name); expect([name, typeOf(r), howGiven(r), r.headers.get("x-content-type-options"), await r.text()]).toEqual([name, "text/plain", "inline", "nosniff", "<script>alert(1)</script>"]); }
  for (const name of unknown) { const r = await get(name); expect([name, r.status, howGiven(r), r.headers.get("x-content-type-options")]).toEqual([name, 200, "attachment", "nosniff"]); }
});

test("no file, whatever it is called, comes as a script or a style that the page could load as its own, or as a page that is not alone", async () => {
  // All that a browser or a system's list of types knows as a script, a style, or a document with scripts in it, and what Fetch shows itself.
  const ends = "js mjs cjs es jsx ts mts cts tsx coffee jsonp json jsonld map wasm vbs ls css scss html htm shtml xhtml xht htc hta mht mhtml svg svgz xml xsl xslt rdf rss atom mathml swf pdf appcache webmanifest manifest vtt md txt mp4 webm mov mkv ogg mp3 wav png jpg gif webp avif bmp ico".split(" ");
  const names = ends.flatMap(e => [`x.${e}`, `Y.${e.toUpperCase()}`]), { get } = await attached(Object.fromEntries(names.map(n => [n, "alert(1)"])));
  const bad: string[] = [];
  for (const name of names) for (const Range of ["", "bytes=0-4", "bytes=99-"]) {
    const r = await get(name, { Range }), type = typeOf(r);
    // Under nosniff a script needs a script's type, and a style a style's. Without a type a browser guesses.
    if (r.headers.get("x-content-type-options") !== "nosniff") bad.push(`${name} ${Range}: may be guessed`);
    if (r.status !== 416 && !type) bad.push(`${name} ${Range}: no type`);
    if (/(java|ecma|j|live)script|text\/css|wasm/.test(type)) bad.push(`${name} ${Range}: ${type}`);
    if (/html|xml|multipart|message/.test(type)) alone(`${name} ${Range}`, r);
  }
  expect(bad).toEqual([]);
});

test("a film or a sound opened in a tab of its own may load itself there, and nothing else", async () => {
  const names = ["a.mp4", "b.WEBM", "c.mov", "d.mp3", "e.wav", "f.flac"], { get } = await attached(Object.fromEntries(names.map(n => [n, "0123456789"])));
  for (const name of names) for (const Range of ["", "bytes=0-4"]) {
    const p = policy(await get(name, { Range }));
    // In a world without an origin the player's own request would be a stranger's.
    expect([name, p.has("sandbox"), p.get("default-src"), p.get("media-src"), p.has("script-src")]).toEqual([name, false, ["'none'"], ["'self'"], false]);
  }
});

// ---- called what ----

test("no name of a file breaks or adds to the headers, and it arrives as it is", async () => {
  const plain = "plain.txt", names = [`say "hi".txt`, "two\r\nSet-Cookie: stolen=1\r\nX-Bad: 1\r\n\r\nmore.txt", "one\nline.txt", "100% %0d%0aX-Bad: 1 %41 %22.txt", "湖の調査.txt", "🌊 moon é.txt", `back\\slash"; filename=evil.html; x*='y'(1).txt`, "bell\x07 tab\t.txt", " .txt"];
  const { r, get } = await attached(Object.fromEntries([plain, ...names].map(n => [n, "same"]))), usual = [...(await get(plain)).headers.keys()].sort();
  for (const name of [plain, ...names]) {
    const got = await get(name), how = got.headers.get("content-disposition") ?? "", [, star] = /^inline; filename="[\x20\x21\x23-\x5b\x5d-\x7e]*"; filename\*=UTF-8''((?:[A-Za-z0-9!#$&+.^_`|~-]|%[0-9A-Fa-f]{2})+)$/.exec(how) ?? [];
    expect([name, got.status, await got.text(), [...got.headers.keys()].sort()]).toEqual([name, 200, "same", usual]);
    expect([how, decodeURIComponent(star ?? "")]).toEqual([how, name]);
    expect(JSON.stringify([...got.headers])).not.toContain(r.dir);
  }
});

// ---- named in a text ----

/** The links in a text as the page draws it: their words, and where they lead. */
const linksIn = (text: string, links?: Record<string, string> | null) => elements(prose(text, "", links)).filter(e => e.localName === "a").map(a => [wordsIn(a), a.getAttribute("href")!] as const);
/** A report with this text, as the page gets it, with some files in a folder. */
function named(write: (dir: string) => string) {
  const r = rig(), lake = r.topic("Lake survey"), dir = join(r.dir, "work");
  mkdirSync(join(dir, "folder"), { recursive: true });
  for (const n of ["notes.md", "my plan.txt", "a&b <c>.md", "unsaid.md"]) writeFileSync(join(dir, n), `this is ${n}`);
  expect(Bun.spawnSync(["mkfifo", join(dir, "pipe")]).exitCode).toBe(0);
  const text = write(dir);
  ok(r.store.report(lake.agent, { text }));
  const line = r.page.lines(lake.id).entries[0] as { text: string; links?: Record<string, string> };
  return { r, dir, text, lake, line, drawn: linksIn(line.text, line.links) };
}

test("a file that is there and is named in code by its whole path is a link to it, and nothing else is", async () => {
  const { r, dir, text, lake } = named(d => [
    `Wrote \`${d}/notes.md\` and **\`${d}/my plan.txt\`**; see \`${d}/notes.md:12\`.`, `| file |\n|---|\n| \`${d}/a&b <c>.md\` |`,
    `Not \`notes.md\`, \`./notes.md\`, \`work/notes.md\`, \`~notes.md\`, \`${d}\`, \`${d}/folder\`, \`${d}/folder/\`, \`${d}/pipe\`, \`${d}/gone.md\`, \`${d}/gone.md:12\`, \`cat ${d}/notes.md\`, \`file://${d}/notes.md\`.`,
    `Nor ${d}/unsaid.md, [this](${d}/unsaid.md) or "${d}/unsaid.md".`, `\`\`\`\n${d}/unsaid.md\n\`\`\``,
  ].join("\n\n"));
  const p = r.open(), [line] = (await p.json(`/chat?id=${lake.id}`)).entries, drawn = linksIn(line.text, line.links);
  expect(line.text).toBe(text);
  expect(drawn.map(([words]) => words)).toEqual([`${dir}/notes.md`, `${dir}/my plan.txt`, `${dir}/notes.md:12`, `${dir}/a&b <c>.md`]);
  for (const [i, name] of ["notes.md", "my plan.txt", "notes.md", "a&b <c>.md"].entries()) expect(await (await p.get(drawn[i]![1])).text()).toBe(`this is ${name}`);
  // Beyond the agent's own words there is no path in it.
  expect(JSON.stringify({ ...line, text: "", links: Object.values(line.links) })).not.toContain(r.dir);
});

test("a film or a sound that a text names plays with it, once, unless it came with the message", () => {
  const r = rig(), lake = r.topic("Lake survey"), dir = join(r.dir, "work");
  mkdirSync(dir, { recursive: true });
  for (const n of ["dive.mp4", "bell.wav", "map.png", "notes.md"]) writeFileSync(join(dir, n), `this is ${n}`);
  const all = `\`${dir}/dive.mp4\`, again \`${dir}/dive.mp4\`, \`${dir}/bell.wav\`, \`${dir}/map.png\`, \`${dir}/notes.md\`, \`${dir}/gone.mp4\``;
  const plays = (files: string[], text = all) => { ok(r.store.report(lake.agent, { text, files })); return ((r.page.lines(lake.id).entries.at(-1) as { plays?: { name: string; kind: string }[] }).plays ?? []).map(f => `${f.kind} ${f.name}`); };
  expect(plays([])).toEqual(["video dive.mp4", "audio bell.wav"]);
  r.clock.now += 1000;
  expect(plays([join(dir, "dive.mp4")])).toEqual(["audio bell.wav"]);
  r.clock.now += 1000;
  expect(plays([], "Nothing to see.")).toEqual([]);
});

test("code before a slash does not hide the file that is named after it", () => {
  const { dir, drawn } = named(d => `Made it as \`png\`/jpg, and wrote it down in \`${d}/notes.md\`.`);
  expect(drawn.map(([words]) => words)).toEqual([`${dir}/notes.md`]);
});

test("a question's files are links as well, in what it asks", () => {
  const r = rig(), lake = r.topic("Lake survey"), path = join(r.dir, "plan.md");
  writeFileSync(path, "the plan");
  ok(r.store.ask(lake.agent, { kind: "look", text: `Is \`${path}\` right, or \`plan.md\`?` }));
  const [q] = r.page.kept().queue as { question: string; links?: Record<string, string> }[];
  expect(linksIn(q!.question, q!.links).map(([words]) => words)).toEqual([path]);
});

test("words that every object has are no files, and one text's files are not another's", () => {
  const words = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"], text = words.map(w => `\`${w}\``).join(" "), { line, dir } = named(d => `${text} \`${d}/notes.md\``);
  expect(linksIn(line.text, line.links).map(([w]) => w)).toEqual([`${dir}/notes.md`]);
  // The one above has drawn with links; these have none of their own.
  for (const links of [undefined, null, {}]) expect(linksIn(line.text, links)).toEqual([]);
});

test("a path from the home folder is a link, and the page is not told where that is", () => {
  // The home folder is read once by a program, so this is one of its own, with another home.
  const home = join(tempHome(), "home");
  writeFileSync(join(home, "notes.md"), "notes");
  const code = `const { Page } = await import(${JSON.stringify(join(import.meta.dir, "page.ts"))}); const p = new Page(null); console.log(JSON.stringify([p.named(process.argv.at(-1)), [...p.pictures]]));`;
  const run = Bun.spawnSync([process.execPath, "-e", code, "--", "`~/notes.md` `~/notes.md:3` `~/gone.md` `~` `~/` `notes.md` ~/notes.md"], { env: { ...process.env, HOME: home }, timeout: 10_000 });
  expect([run.exitCode, run.stderr.toString()]).toEqual([0, ""]);
  const [given, kept] = JSON.parse(run.stdout.toString()) as [{ links: Record<string, string> }, [string, string][]];
  expect(Object.keys(given.links).sort()).toEqual(["~/notes.md", "~/notes.md:3"]);
  for (const [id, name, ...more] of Object.values(given.links).map(a => a.split("/"))) expect([new Map(kept).get(id!), name, more]).toEqual([join(home, "notes.md"), "notes.md", []]);
  expect(JSON.stringify(given)).not.toContain(home);
});

// ---- attached ----

test("each file that goes with a report or a question is told once with its name, kind and size, and whether it is gone; a relative path is left out", () => {
  const r = rig(), lake = r.topic("Lake survey"), at = (n: string) => join(r.dir, n), sizes = { "film.mp4": ["video", 5], "Film.MOV": ["video", 6], "bell.ogg": ["audio", 7], "moon.PNG": ["picture", 8], "report.html": ["page", 9], "stars.fits": ["other", 1234], "empty.wav": ["audio", 0] } as const;
  for (const [n, [, size]] of Object.entries(sizes)) writeFileSync(at(n), "x".repeat(size));
  const files = [...Object.keys(sizes).map(at), at("film.mp4"), at("gone.webm"), "relative.mp4", "./film.mp4"];
  ok(r.store.report(lake.agent, { text: "Done.", files }));
  ok(r.store.ask(lake.agent, { kind: "look", text: "Which?", files }));
  const given = { topic: r.page.lines(lake.id).entries[0], main: r.page.lines("").entries[0], question: r.page.kept().queue[0] } as unknown as Record<string, { files: File[] }>;
  for (const [where, { files }] of Object.entries(given)) {
    expect([where, files.map(f => [f.name, f.kind, f.gone ? "gone" : f.size])]).toEqual([where, [...Object.entries(sizes).map(([n, [kind, size]]) => [n, kind, size]), ["gone.webm", "video", "gone"]]]);
    expect(new Set(files.map(f => f.id)).size).toBe(files.length);
    expect(files.every(f => typeof f.id === "string" && f.id && typeof f.size === "number")).toBe(true);
    expect(JSON.stringify(files)).not.toContain(r.dir);
  }
});

// ---- what agents show is kept ----

test("a picture and a film from an agent stay what they were when it writes over them or removes their folder, also those that came before Fetch ran; a document is always the newest", async () => {
  const r = rig({ file: true }), lake = r.topic("Lake survey"), out = join(r.dir, "out"), at = (n: string) => join(out, n), png = (s: string) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from(s)]);
  mkdirSync(out);
  for (const n of ["old.png", "shore.png"]) writeFileSync(at(n), png(n));
  writeFileSync(at("tide.mp4"), "the first film");
  writeFileSync(at("plan.md"), "one");
  ok(r.store.report(lake.agent, { text: "From before.", pictures: [at("old.png"), at("never.png")] }));
  const p = r.open();
  ok(r.store.ask(lake.agent, { kind: "look", text: "Which shore?", pictures: [at("shore.png")], files: [at("tide.mp4"), at("plan.md")] }));
  const mine = () => r.store.withFiles().flatMap(w => [...w.pictures, ...w.files]).filter(f => f.startsWith(out + "/")).sort();
  // Only the document and what never was there are left where they lay, in the message and in the question.
  await until("copies are kept", () => new Set(mine()).size === 2);
  expect([...new Set(mine())]).toEqual([at("never.png"), at("plan.md")]);
  writeFileSync(at("shore.png"), png("another"));
  for (const n of ["old.png", "tide.mp4"]) rmSync(at(n));
  writeFileSync(at("plan.md"), "two");

  const { said, asked } = await p.json(`/chat?id=${lake.id}`).then(c => ({ said: c.entries, asked: (r.page.kept().queue as any[])[0] }));
  const before = said.find((e: any) => e.text === "From before.").pictures;
  expect(before).toMatchObject([{ name: "old.png" }, { name: "never.png", gone: true }]);
  const read = async (path: string) => Buffer.from(await (await p.get(path)).arrayBuffer());
  expect(await read(`/picture/${before[0].id}`)).toEqual(png("old.png"));
  expect(asked.pictures.map((x: any) => x.name)).toEqual(["shore.png"]);
  expect(await read(`/picture/${asked.pictures[0].id}`)).toEqual(png("shore.png"));
  expect(await Promise.all(asked.files.map(async (f: File) => [f.name, String(await read(`/file/${f.id}`))]))).toEqual([["tide.mp4", "the first film"], ["plan.md", "two"]]);
});
