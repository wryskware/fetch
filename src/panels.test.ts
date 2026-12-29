// Whether everything the page has got a word on what becomes of it in the native panels (`testing/panels.ts`). What the page is sent is held against its types
// there, by `bun run check`; here is what has none: the calls, the rest of the stream, the rules the panels have in their own words, and what users were told.
// Each failure is a sentence that says what to do.
import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changesIn } from "./changes";
import { CALLED, callsIn, CHAT, codeOf, KNOWN, markOf, NEWS, REST, RULES, unsaidOf, type Word } from "./testing/panels";
import { cleanUp, rig, until } from "./testing/page-rig";

afterEach(cleanUp);
const root = join(import.meta.dir, ".."), read = (path: string) => readFileSync(join(root, path), "utf8");

test("every call the page can make has a word, and so has each thing it can be told with it", () => {
  const calls = callsIn(read("src/server.ts"));
  // It reads the code of the server, so it has to find what is surely there.
  expect(Object.keys(calls).length).toBeGreaterThan(40);
  expect(calls["/pick"]!.toSorted()).toEqual(["id", "label", "note", "pictures", "rev", "topic"]);
  expect(unsaidOf(calls, CALLED)).toEqual([]);
});

test("everything that comes over the stream or with a chat has a word", async () => {
  const updates = { state: () => ({}) as never, restart: async () => {} }, r = rig({ page: { updates } }), topic = r.topic("Lake survey"), film = join(r.dir, "lake.mp4");
  // The agent's last words name a film, so that all there can be comes along.
  writeFileSync(film, "a film");
  r.agents.lastWords = async () => ({ text: `The lake is in \`${film}\``, at: r.clock.now });
  const p = r.open(), stream = await p.events(), first = (await stream.next()) as Record<string, object>;
  stream.close();
  await until("the agent was read", () => r.fetch.lastWords(topic.id));
  const { own, kept: _, live: __, doing: ___, talk: ____, ...rest } = first, under = (x: Record<string, unknown>, k: string) => Object.fromEntries(Object.keys(x).map(n => [n, n === k ? Object.keys(x[k] as object) : []]));
  expect(unsaidOf(under({ ...rest, own }, "own"), REST)).toEqual([]);
  expect(unsaidOf(under(await (await p.get(`/chat?id=${topic.id}`)).json() as Record<string, unknown>, "said"), CHAT)).toEqual([]);
});

test("the rules the panels have in their own words are as they were when the panels were last held against them", () => {
  expect(RULES.flatMap(({ file, name, mark }) => {
    const code = codeOf(read(`web/${file}`), name), now = markOf(code), what = `web/${file}${name && `, ${name}`}`;
    return !code ? [`${what} is gone: RULES in src/testing/panels.ts still names it`]
      : now !== mark ? [`${what} is another than the panels go by: put “${now}” as its mark in RULES in src/testing/panels.ts, and as its word what the panels lack now, or “has” when they behave the same`] : [];
  })).toEqual([]);
});

test("everything users were told of since the panels caught up has a word", () => {
  const titles = changesIn(read("CHANGES.md")).map(c => c.title), until = titles.indexOf(KNOWN.title);
  if (until < 0) throw Error(`“${KNOWN.title}” is no longer in CHANGES.md, and KNOWN in src/testing/panels.ts goes by it: put its new title there`);
  if (titles.length - until !== KNOWN.lines) throw Error(`From “${KNOWN.title}” down CHANGES.md has ${titles.length - until} lines and had ${KNOWN.lines}. A new line stands above it, so that it is asked for its word`);
  const fresh = titles.slice(0, until);
  expect(fresh.filter(t => !NEWS[t]).map(t => `“${t}” in CHANGES.md has no word yet: put one in NEWS in src/testing/panels.ts`)).toEqual([]);
  expect(Object.keys(NEWS).filter(t => !fresh.includes(t)).map(t => `“${t}” is in NEWS in src/testing/panels.ts, but not in CHANGES.md above “${KNOWN.title}”`)).toEqual([]);
});

test("a word says what is missing or why not", () => {
  const all: Word[] = [...Object.values(CALLED), ...Object.values(REST), ...Object.values(CHAT)].flatMap(w => (typeof w === "string" ? [w] : Object.values(w))).concat(RULES.map(r => r.word), Object.values(NEWS));
  expect(all.filter(w => w !== "has" && !/^(not|lacks): \S.{5,}/.test(w))).toEqual([]);
});
