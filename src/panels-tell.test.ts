// The machinery behind the check for the native panels (`testing/panels.ts`), on made-up servers, rules and panels: whether it tells of what is new, gone or
// changed, and keeps quiet about what is neither. Whether everything there is today has its word is in panels.test.ts; what the page is sent is held against
// its types, by `bun run check`, and not here.
import { expect, test } from "bun:test";
import { against, CALLED, callsIn, codeOf, lacking, markOf, RULES, unsaidOf, words, type Word } from "./testing/panels";

/** A server written like ours: `gets` are the lines that answer a GET, `before` stands between the reading of the body and the switch, `cases` in it. */
const server = (cases: string, { gets = "", before = "" } = {}) => `
      if (req.method === "GET") {
        if (url.pathname === "/chat") {
          const id = url.searchParams.get("id") ?? "";
          return json(page.lines(id, Number(url.searchParams.get("before"))));
        }
${gets}
        return json(null, 404);
      }
      if (req.method !== "POST" || req.headers.get("origin") !== here()) return json(null, 403);
      const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      const s = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : "");
      const ids = (): string[] => (Array.isArray(b?.ids) ? b.ids : [b?.id]).filter(Boolean);
${before}
      try {
        switch (url.pathname) {
${cases}
          default: return json(null, 404);
        }
        return json({ ok: true });
      } catch (e) { return json({ error: (e as Error).message }, 409); }
`;
const HUSH = `          case "/hush": fetch.hush(s("topic")); break;`;
const CHAT = { "GET /chat": { id: "has", before: "lacks: the older lines" } } as const;
/** What the check says of a server when these words were given. */
const says = (code: string, said: Record<string, Word | Record<string, Word>>) => unsaidOf(callsIn(code), { ...CHAT, ...said });
/** The names in such a sentence that it is about: the call, and the thing told with it. */
const about = (l: string[]) => l.map(x => /^(?:GET )?\/[\w/-]*(?: with “\w+”)?/.exec(x)?.[0] ?? x);

test("a server that has its words is met with silence, whichever way it reads what it is told", () => {
  const code = server(`${HUSH}
          case "/later": fetch.snooze(ids(), typeof b?.until === "number" ? b.until : undefined); break;
          case "/line": {
            const text = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : undefined);
            took(edit(s("id"), { why: text("why") }));
            break;
          }`);
  expect(says(code, { "/hush": { topic: "has" }, "/later": { ids: "has", until: "has" }, "/line": { id: "has", why: "has" } })).toEqual([]);
});

test("a new call is told of, by name and with where its word goes", () => {
  const all = says(server(`${HUSH}\n          case "/mute": fetch.mute(s("topic")); break;`), { "/hush": { topic: "has" } });
  expect(about(all)).toEqual(["/mute"]);
  expect(all[0]).toContain("src/testing/panels.ts");
});

test("a new thing told with a call that is there already is told of, and only that", () => {
  const code = server(`          case "/hush": fetch.hush(s("topic"), b?.long === true); break;`);
  expect(about(says(code, { "/hush": { topic: "has" } }))).toEqual(["/hush with “long”"]);
  // One word for all of it is enough only where the panels don't have the call.
  expect(says(code, { "/hush": "has" })).toHaveLength(1);
  expect(says(code, { "/hush": "has" })[0]).toContain("topic, long");
  for (const word of ["not: for Settings", "lacks: quiet for a while"] as const) expect(says(code, { "/hush": word })).toEqual([]);
});

test("a call that is gone, and a thing no longer told with one, may not keep their words", () => {
  expect(about(says(server(HUSH), { "/hush": { topic: "has" }, "/mute": "not: for Settings" }))).toEqual(["/mute"]);
  expect(about(says(server(HUSH), { "/hush": { topic: "has", long: "lacks: for how long" } }))).toEqual(["/hush with “long”"]);
});

test("a call with another name is both: a new one, and one that is gone", () => {
  expect(about(says(server(HUSH.replace("/hush", "/quiet")), { "/hush": { topic: "has" } })).toSorted()).toEqual(["/hush", "/quiet"]);
});

test("a new GET is told of, and what a chat can be asked", () => {
  expect(about(says(server(HUSH, { gets: `        if (url.pathname === "/week") return json(page.week());\n        if (url.pathname.startsWith("/sound/")) return sound(url.pathname);` }), { "/hush": { topic: "has" } })).toSorted()).toEqual(["GET /sound/", "GET /week"]);
  expect(about(unsaidOf(callsIn(server(HUSH)), { "/hush": { topic: "has" }, "GET /chat": { id: "has" } }))).toEqual(["GET /chat with “before”"]);
});

test("a call is found wherever the server takes it", () => {
  const found = (cases: string, more = {}) => Object.keys(callsIn(server(cases, more))).toSorted();
  expect(found(HUSH, { before: `      if (url.pathname === "/mute") return json(fetch.mute(s("topic")));` })).toEqual(["/hush", "/mute", "GET /chat"]);
  expect(found(`          case "/hush":\n          case "/mute": fetch.hush(s("topic")); break;`)).toEqual(["/hush", "/mute", "GET /chat"]);
});

test("two calls on one line are two", () => {
  const found = Object.keys(callsIn(server(`          case "/hush": case "/mute": fetch.hush(s("topic")); break;`, { gets: `        if (url.pathname === "/day" || url.pathname === "/week") return json(page.day());` })));
  expect(["/hush", "/mute", "GET /day", "GET /week"].filter(c => !found.includes(c))).toEqual([]);
});

test("a call may have a hyphen or a second part in its name", () => {
  const found = Object.keys(callsIn(server(`${HUSH}\n          case "/mute-all": fetch.mute(); break;\n          case "/plan/share": fetch.share(s("topic")); break;`)));
  expect(["/mute-all", "/plan/share"].filter(c => !found.includes(c))).toEqual([]);
});

test("what a call is told is found however it is read", () => {
  const read = (code: string) => callsIn(server(`          case "/hush": ${code} break;`))["/hush"];
  const ways = [`fetch.hush(s("topic"));`, `fetch.hush(b?.topic);`, `fetch.hush(b.topic);`, `fetch.hush(b!.topic);`, `fetch.hush(b?.["topic"]);`, `{ const { topic } = b ?? {}; fetch.hush(topic); }`];
  expect(ways.filter(code => read(code)?.join() !== "topic")).toEqual([]);
});

test("what a call before the switch is told is found, too", () => {
  expect(callsIn(server(HUSH, { before: `      if (url.pathname === "/mute") return json(fetch.mute(s("topic"), b?.long === true));` }))["/mute"]?.toSorted()).toEqual(["long", "topic"]);
});

test("what another GET is asked is not laid at the chat's door", () => {
  const code = server(HUSH, { gets: `        if (url.pathname === "/day") return json(page.day(url.searchParams.get("since")));` });
  expect(says(code, { "/hush": { topic: "has" }, "GET /day": "not: for the drawn threads" })).toEqual([]);
});

test("what only a comment names is told with no call", () => {
  const { "GET /chat": _, ...calls } = callsIn(server(`${HUSH}\n          // An older page sent b.agent, or s("name").\n          case "/stop": await fetch.stop(s("id")); break; // was b?.on`));
  expect(calls).toEqual({ "/hush": ["topic"], "/stop": ["id"] });
});

test("the order of the calls says nothing", () => {
  const stop = `          case "/stop": await fetch.stop(s("id")); break;`;
  expect(callsIn(server(`${HUSH}\n${stop}`))).toEqual(callsIn(server(`${stop}\n${HUSH}`)));
});

// ---- the rules ----

const RULE = `/** The next morning. */
export function morning(now, days = [0, 1]) {
  // One that is about to begin doesn't count.
  const at = days.map(n => day(now, 9, n));
  return at.find(at => at - now >= 4 * HOUR);
}`;

test("a rule that says another thing has another mark", () => {
  const was = markOf(codeOf(RULE, "morning"));
  for (const [a, b] of [["4 * HOUR", "3 * HOUR"], [">=", ">"], ["9, n", "8, n"], ["[0, 1]", "[0, 1, 2]"]] as const) expect([b, markOf(codeOf(RULE.replace(a, b), "morning")) === was]).toEqual([b, false]);
});

test("a comment line, an empty one and the indent leave the mark as it was", () => {
  const was = markOf(codeOf(RULE, "morning")), same = (code: string) => markOf(codeOf(code, "morning")) === was;
  expect(same(RULE.replace("doesn't count", "is no morning to sleep until"))).toBe(true);
  expect(same(RULE.replace(/^ *\/\/.*\n/m, ""))).toBe(true);
  expect(same(RULE.replace("  return", "\n  /* So the first of them.\n   * There is one. */\n    return"))).toBe(true);
  expect(same(RULE.replace("The next morning", "Tomorrow, mostly"))).toBe(true);
});

test("a comment behind the code, and where a line is broken, leave the mark as it was", () => {
  const was = markOf(codeOf(RULE, "morning")), now = (a: string, b: string) => markOf(codeOf(RULE.replace(a, b), "morning")) === was;
  expect([now("n));", "n)); // the hour is the user's"), now("at.find(at => at - now >= 4 * HOUR)", "at.find(\n    at => at - now >= 4 * HOUR\n  )"), now("[0, 1]", "[ 0, 1 ]")]).toEqual([true, true, true]);
});

test("an address in a text is no comment: another one is another rule", () => {
  expect(markOf(`const at = "http://one.example/a";`)).not.toBe(markOf(`const at = "http://one.example/b";`));
});

const FILE = `import { el } from "./dom.js";
const HOUR = 36e5, MORNING = 9;
const alone = r => !r.agent || !!r.urgent;
${RULE}
export function when(until) {
  return until;
}
export const usual = now => times(now).find(t => t.usual).until;
`;

test("a rule is the whole of its function and nothing of the next, exported or not", () => {
  expect(codeOf(FILE, "morning")).toBe(RULE.slice(RULE.indexOf("export")));
  expect(codeOf(FILE, "when")).toBe("export function when(until) {\n  return until;\n}");
  expect(codeOf(FILE, "alone")).toBe("const alone = r => !r.agent || !!r.urgent;");
  expect(codeOf(FILE, "usual")).toBe("export const usual = now => times(now).find(t => t.usual).until;");
  expect(codeOf(FILE, "HOUR")).toContain("MORNING = 9");
  expect(codeOf(FILE, "")).toBe(FILE);
});

test("a rule that is gone, or was given another name, is not found, and a name that only begins like one is another", () => {
  for (const name of ["evening", "morn", "mornings", "until", "el"]) expect([name, codeOf(FILE, name)]).toEqual([name, ""]);
});

test("a rule written as a const with a body is taken whole", () => {
  const long = `const alone = r => {\n  if (!r.agent) return true;\n  return !!r.urgent;\n};`;
  expect(codeOf(`${long}\nconst next = 1;\n`, "alone")).toBe(long);
});

test("a function on one line ends there", () => {
  const short = `export function idsOf(c) { return [c.id, ...c.with]; }`;
  expect(codeOf(`${short}\n${RULE}\n`, "idsOf")).toBe(short);
});

test("the rules that are kept are each found in one piece", async () => {
  for (const { file, name } of RULES) {
    const code = codeOf(await Bun.file(new URL(`../web/${file}`, import.meta.url)).text(), name);
    // A piece that was cut short leaves a brace open, and one that runs on holds a second function.
    if (name) expect([file, name, code.split(/[({[]/).length, code.match(/^(export )?(function|const) /gm)?.length]).toEqual([file, name, code.split(/[)}\]]/).length, 1]);
  }
});

// ---- the panels' own code ----

/** Panels that have all they are said to have: they name everything and call what they should. */
const last = (at: string) => at.split(/[. ]/).at(-1)!, has = words().filter(w => w.word === "has");
const calls = Object.entries(CALLED).filter(([c, w]) => c.startsWith("/") && (w === "has" || (typeof w === "object" && Object.values(w).includes("has")))).map(([c]) => c);
const PANELS = [...new Set(has.map(w => last(w.at)).filter(n => /^\w+$/.test(n)))].map(n => `p.${n};`).concat(calls.map(c => `ask("${c}");`));
const without = (...lines: string[]) => PANELS.filter(l => !lines.includes(l)).join("\n");

test("panels that name and call all they are said to have are met with silence", () => {
  expect(against(PANELS.join("\n"))).toEqual([]);
});

test("what the panels are said to have and never name is told, wherever it stands", () => {
  const wrong = against(without("p.rests;"));
  expect(wrong.length).toBeGreaterThan(0);
  expect(wrong.filter(w => !/\brests: “has”/.test(w))).toEqual([]);
  expect(wrong).toHaveLength(has.filter(w => last(w.at) === "rests").length);
});

test("a name within a longer one is not that name", () => {
  expect(against(`${without("p.rests;")}\np.restsOn; p.unrests; p.$rests;`).length).toBeGreaterThan(0);
});

test("a call the panels are said to have and never make is told", () => {
  // The word alone is there: only the call is not.
  expect(against(`${without('ask("/hush");')}\nhush();`)).toEqual([expect.stringMatching(/^\/hush: .*never call/)]);
});

test("a call the panels are said to lack, or not to need, and make is told", () => {
  for (const [call, w] of Object.entries(CALLED)) if (call.startsWith("/") && !calls.includes(call))
    expect([call, against(`${PANELS.join("\n")}\nask("${call}");`)]).toEqual([call, [expect.stringContaining(typeof w === "string" ? w : call)]]);
});

test("a call that only begins with another's name is not that call", () => {
  expect(against(`${without('ask("/hush");')}\nhush(); ask("/hush-all");`)).toHaveLength(1);
});

// ---- the list ----

test("each word stands in one place, and what is lacking is told once with every place it is lacking in", () => {
  const all = words(), lack = lacking();
  expect(new Set(all.map(w => w.at)).size).toBe(all.length);
  expect(new Set(lack.map(l => l.what)).size).toBe(lack.length);
  expect(lack.flatMap(l => l.at.map(at => `${at}: lacks: ${l.what}`)).toSorted()).toEqual(all.filter(w => w.word.startsWith("lacks: ")).map(w => `${w.at}: ${w.word}`).toSorted());
});

test("the list has the calls, what is told with them, and the rules, by the names they go by", () => {
  const at = new Set(words().map(w => w.at));
  for (const [call, w] of Object.entries(CALLED)) for (const name of typeof w === "string" ? [call] : Object.keys(w).map(k => `${call}.${k}`)) expect([name, at.has(name)]).toEqual([name, true]);
  for (const r of RULES) expect([r.file, r.name, [...at].some(a => a.includes(r.file) && a.endsWith(r.name || r.file))]).toEqual([r.file, r.name, true]);
});
