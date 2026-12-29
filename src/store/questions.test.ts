// A question's life, from the table in docs/REBUILD.md, "A question"; what an answer sets going; and what an agent reads around it.
import { afterEach, expect, test } from "bun:test";
import { phrase } from "../words";
import { breakTable, cleanUp, DAY, dump, mend, open, random, tablesOf, tempFile } from "../testing/store";
import type { Store } from "./store";
import { KINDS, type Delivery, type Done, type Option, type Settled } from "./types";

afterEach(cleanUp);

const AB: Option[] = [{ label: "A", line: "keep it" }, { label: "B", line: "drop it" }];
const good = <T>(d: Done<T>): T => { if (!d.ok) throw Error(`refused: ${d.why}`); return d as T; };
/** Ada and Bo work on one topic, Cy on another. */
function crew(path?: string) {
  const { store, clock } = open(path);
  const topic = store.makeTopic({ title: "Lake" }).id, other = store.makeTopic({ title: "Site" }).id;
  const [ada, bo, cy] = [["ada", topic], ["bo", topic], ["cy", other]].map(([session, topic]) => store.seen({ provider: "claude", session: session!, topic, name: session }).id) as [string, string, string];
  return { store, clock, topic, other, ada, bo, cy };
}
const ask = (store: Store, agent: string, over: Partial<Parameters<Store["ask"]>[1]> = {}) => good(store.ask(agent, { kind: "direction", text: "Keep the lake?", options: AB, ...over })).id;
const openIds = (store: Store) => store.open().map(q => q.id).sort();

test("over random events, nothing leads from settled to open, and only asking opens a question", () => {
  interface Known { asker: string; forms: { options: Option[]; pictures: string[] }[]; settled: null | string; follows: string }
  const TEXTS = ["Shall I go on?", "Done.", "What now??", "Which one? A or B?", "¿Seguimos?", "それでいい？"];
  for (let seed = 1; seed <= 25; seed++) {
    const path = tempFile(), { store, clock, ada, bo, cy } = crew(path), r = random(seed), known = new Map<string, Known>(), trail: string[] = [];
    const some = () => r.one([...known.keys()]), choices = (): Option[] => ["A", "B", "C"].slice(0, 1 + r.below(3)).map(label => ({ label, line: r.one(["keep it", "drop it"]) }));
    const change = (k: Known, options?: Option[], pictures?: string[]) => {
      const newest = k.forms.at(-1)!;
      k.forms.push({ options: options ?? newest.options, pictures: options ? pictures ?? [] : pictures ?? newest.pictures });
    };
    try {
      for (let step = 0; step < 35; step++) {
        clock.now += DAY; // a day a step: ids start with the day, so two of them cannot meet by chance
        const before = dump(path), agent = r.one([ada, bo, cy]), text = r.one(TEXTS);
        const options = r.chance(0.5) ? choices() : undefined, pictures = r.chance(0.3) ? [`/p/${step}.png`] : undefined;
        const what = known.size ? r.one(["ask", "ask", "revise", "reply", "reply", "answer", "close", "withdraw", "report"]) : "ask";
        const id = known.size ? some() : "", k = known.get(id)!, mine = k?.asker === agent, near = mine || (!!k && store.agent(agent)!.topic === store.question(id)!.topic);
        trail.push(`${step}: ${what} ${id} by ${agent} options=${options?.map(o => o.label + o.line[0])} pictures=${pictures}`);
        /** What the table says: true, false, or undefined where it leaves it open (another agent's hand on a question). */
        let should: boolean | undefined, did: Done<any>;
        if (what === "ask") {
          const follows = known.size && r.chance(0.5) ? id : "";
          did = store.ask(agent, { kind: "direction", text, options, pictures, follows });
          should = !follows || (k.settled ? near : undefined); // nobody goes on from a question of another topic
          if (did.ok) known.set(did.id, { asker: agent, forms: [{ options: options ?? (follows ? k.forms.at(-1)!.options : []), pictures: pictures ?? [] }], settled: null, follows });
        } else if (what === "revise") {
          did = store.revise(id, agent, { text, options, pictures });
          should = k.settled ? false : mine ? true : undefined;
          if (did.ok) change(k, options, pictures);
        } else if (what === "reply") {
          did = store.reply(id, agent, { text, options, pictures });
          should = k.settled ? !options || near : mine ? true : undefined;
          if (did.ok) {
            expect(did.as).toBe(!k.settled ? "changed" : options ? "asked" : "news");
            if (did.as === "asked") known.set(did.id, { asker: agent, forms: [{ options: options!, pictures: pictures ?? [] }], settled: null, follows: id });
            if (did.as === "changed" && (options || pictures)) change(k, options, pictures);
          }
        } else if (what === "answer") {
          const newest = store.question(id)!.asked, rev = r.chance(0.5) ? newest.rev : 1 + r.below(newest.rev), shown = store.formOf(id, rev)!;
          const option = shown.options.length && r.chance(0.7) ? r.one(shown.options) : undefined;
          did = store.answer(id, { option: option?.label, words: option && r.chance(0.5) ? "" : text, rev });
          should = !k.settled && (!option || newest.options.some(o => o.label === option.label && o.line === option.line));
          if (did.ok) k.settled = "answered";
        } else if (what === "close") {
          did = store.closeQuestion(id);
          should = !k.settled;
          if (did.ok) k.settled = "closed";
        } else if (what === "withdraw") {
          did = store.withdraw(id, agent);
          should = k.settled ? false : mine ? true : undefined;
          if (did.ok) k.settled = "withdrawn";
        } else {
          did = store.report(agent, { text, card: r.chance(0.5) ? id : undefined });
          should = true;
        }
        if (should !== undefined) expect(did.ok).toBe(should);
        if (!did.ok) expect(dump(path)).toBe(before);
        expect(openIds(store)).toEqual([...known].filter(([, k]) => !k.settled).map(([id]) => id).sort());
        for (const [id, k] of known) {
          const q = store.question(id)!;
          expect({ how: q.settled?.how ?? null, options: q.asked.options, pictures: q.asked.pictures, follows: q.follows, agent: q.agent })
            .toEqual({ how: k.settled as Settled["how"] | null, options: k.forms.at(-1)!.options, pictures: k.forms.at(-1)!.pictures, follows: k.follows, agent: k.asker });
        }
      }
    } catch (e) { throw Error(`seed ${seed}, after\n${trail.join("\n")}\n${(e as Error).message}`); }
  }
}, 15_000);

test("a reply without choices on a settled question is news in its topic, with every end of it left as it was", () => {
  const { store, ada, topic } = crew(), id = ask(store, ada);
  good(store.answer(id, { words: "why not both?" }));
  const settled = store.question(id)!;
  const news = good(store.reply(id, ada, { text: "Because they clash. Which one, then?" }));
  expect(news.as).toBe("news");
  expect(store.question(id)).toEqual(settled);
  expect(store.open()).toEqual([]);
  expect(store.chat(topic).at(-1)).toMatchObject({ id: news.id, kind: "report", text: "Because they clash. Which one, then?", card: id });
});

test("asking again takes over the choices it leaves out, and none of the old answer or pictures", () => {
  const { store, ada } = crew(), first = ask(store, ada, { pick: { label: "B", why: "it leaks" }, pictures: ["/p/old.png"] });
  good(store.answer(first, { option: "A", words: "but why?" }));
  const again = store.question(ask(store, ada, { text: "It leaks. Still keep it?", options: undefined, follows: first }))!;
  expect(again).toMatchObject({ follows: first, settled: null, asked: { text: "It leaks. Still keep it?", options: AB, pictures: [] } });
  good(store.closeQuestion(again.id));
  const own = [{ label: "C", line: "fill it in" }];
  expect(store.question(ask(store, ada, { follows: first, options: own }))!.asked.options).toEqual(own);
});

test("only a question of the same kind takes over choices and recommendation: a chore has none but its own, and another kind has to bring its own", () => {
  const path = tempFile(), { store, clock, ada } = crew(path), own: Option[] = [{ label: "C", line: "fill it in" }], mine = { label: "C", why: "it is dry" }, leaks = { label: "B", why: "it leaks" };
  for (const was of KINDS) for (const kind of KINDS) for (const had of [AB, undefined]) {
    const on = `${kind} after ${was} ${had ? "with" : "without"} choices`;
    if (!had && was === kind && kind !== "chore") continue;
    clock.now += DAY; // so that ids made here cannot meet by chance
    const first = ask(store, ada, { kind: was, options: had, pick: had && leaks });
    good(store.answer(first, { words: "why not both?" }));
    const settled = store.question(first), before = dump(path);
    const next = (over: Partial<Parameters<Store["ask"]>[1]>) => store.ask(ada, { kind, text: "And now?", follows: first, ...over }), of = (over: Parameters<typeof next>[0]) => { const { follows, asked: { options, pick } } = store.question(good(next(over)).id)!; return { on, follows, options, pick }; };
    for (const left of [{}, { options: [] }]) {
      if (kind === "chore") for (const pick of [undefined, { label: "A", why: "simpler" }]) expect(of({ ...left, pick })).toEqual({ on, follows: first, options: [], pick: null });
      else if (kind === was) for (const pick of [undefined, { label: "A", why: "simpler" }]) expect(of({ ...left, pick })).toEqual({ on, follows: first, options: AB, pick: pick ?? leaks });
      else for (const pick of [undefined, leaks]) {
        const r = next({ ...left, pick });
        expect({ on, ok: r.ok, why: r.ok ? "" : r.why }).toEqual({ on, ok: false, why: expect.stringMatching(/give the options/) });
        expect(dump(path), on).toBe(before);
      }
    }
    for (const pick of [undefined, mine]) expect(of({ options: own, pick })).toEqual({ on, follows: first, options: own, pick: pick ?? null });
    expect(store.question(first)).toEqual(settled);
  }
  // A report or a note asked nothing, so there is nothing to take over and nothing to miss.
  for (const card of [good(store.report(ada, { text: "It is full." })).id, good(store.note(ada, "Mind the gap.")).id]) for (const kind of KINDS)
    expect(store.question(good(store.ask(ada, { kind, text: "And now?", follows: card })).id)).toMatchObject({ kind, follows: card, asked: { options: [], pick: null } });
});

test("a recommendation said on a chore without choices recommends nothing", () => {
  const { store, ada } = crew(), id = ask(store, ada, { kind: "chore", options: undefined });
  good(store.reply(id, ada, { text: "Mind the cable.", pick: { label: "A", why: "simpler" } }));
  expect(store.question(id)!.asked).toMatchObject({ options: [], pick: null });
});

test("new choices do away with the earlier form's pictures and its recommendation; new words alone keep both", () => {
  const { store, ada } = crew(), id = ask(store, ada, { pick: { label: "A", why: "simpler" }, pictures: ["/p/ab.png"] });
  good(store.revise(id, ada, { text: "Keep the small lake?" }));
  expect(store.question(id)!.asked).toMatchObject({ text: "Keep the small lake?", options: AB, pictures: ["/p/ab.png"], pick: { label: "A" } });
  good(store.revise(id, ada, { options: [{ label: "C", line: "fill it in" }] }));
  expect(store.question(id)!.asked).toMatchObject({ text: "Keep the small lake?", options: [{ label: "C", line: "fill it in" }], pictures: [], pick: null });
});

test("an answer to an older form counts unless the choice it picked has come to mean something else", () => {
  const { store, ada } = crew();
  const changed = (options: Option[]) => { const id = ask(store, ada), shown = store.question(id)!.asked.rev; good(store.revise(id, ada, { options })); return { id, rev: shown }; };
  const swapped = changed([{ label: "A", line: "drop it" }, { label: "B", line: "keep it" }]);
  expect(store.answer(swapped.id, { option: "A", rev: swapped.rev }).ok).toBe(false);
  expect(store.question(swapped.id)!.settled).toBeNull();
  const gone = changed([{ label: "B", line: "drop it" }]);
  expect(store.answer(gone.id, { option: "A", rev: gone.rev }).ok).toBe(false);
  const added = changed([...AB, { label: "C", line: "fill it in" }]);
  expect(store.answer(added.id, { option: "A", rev: added.rev }).ok).toBe(true);
  // Words say what they say, whatever the choices became.
  expect(store.answer(swapped.id, { words: "keep it", rev: swapped.rev }).ok).toBe(true);
});

test("a settled question tells which form its answer was given to", () => {
  const { store, ada } = crew(), id = ask(store, ada), shown = store.question(id)!.asked.rev;
  good(store.revise(id, ada, { options: [...AB, { label: "C", line: "fill it in" }] }));
  good(store.answer(id, { words: "neither of the two", rev: shown }));
  expect(store.question(id)!.settled!.rev).toBe(shown);
});

test("an answer is on its way to the agent that asked, in the user's words; closing and withdrawing wake nobody", () => {
  const { store, ada, topic } = crew(), id = ask(store, ada);
  const { delivery } = good(store.answer(id, { option: "B", words: "it leaks", pictures: ["/p/leak.png"] }));
  expect(store.waiting().map(d => d.id)).toEqual([delivery]);
  expect(store.delivery(delivery)).toMatchObject({ agent: ada, topic, card: id, state: "waiting", pictures: ["/p/leak.png"] });
  for (const words of ["B", "drop it", "it leaks"]) expect(store.delivery(delivery)!.text).toContain(words);
  expect(store.question(id)!.settled).toMatchObject({ how: "answered", option: "B", words: "it leaks", pictures: ["/p/leak.png"] });
  good(store.closeQuestion(ask(store, ada)));
  good(store.withdraw(ask(store, ada), ada));
  expect(store.waiting()).toHaveLength(1);
});

test("whatever write fails, a change is there as a whole or not at all", () => {
  /** What each has to write: the question, the log and the delivery; the question and the log; the question, its form and the log. */
  const actions = {
    answer: { write: (s: Store, q: string) => s.answer(q, { option: "A" }), whole: (s: Store, q: string) => s.question(q)?.settled?.how === "answered" && s.waiting().some(d => d.card === q) && s.onCard(q).some(m => m.kind === "settled"), least: 3 },
    close: { write: (s: Store, q: string) => s.closeQuestion(q), whole: (s: Store, q: string) => s.question(q)?.settled?.how === "closed" && s.onCard(q).some(m => m.kind === "settled"), least: 2 },
    ask: { write: (s: Store, q: string, by: string) => s.ask(by, { kind: "direction", text: "Blue?", follows: q }, `${q}-next`), whole: (s: Store, q: string) => s.open().some(o => o.id === `${q}-next`) && s.onCard(`${q}-next`).some(m => m.kind === "asked"), least: 3 },
  };
  for (const [name, { write, whole, least }] of Object.entries(actions)) {
    const path = tempFile(), { store, clock, ada } = crew(path);
    let failed = 0;
    for (const event of ["insert", "update"] as const) for (const table of tablesOf(path)) {
      clock.now += DAY; // so that ids made here cannot meet by chance
      const id = ask(store, ada), where = `${name}, with every ${event} on ${table} failing`;
      if (name === "ask") good(store.closeQuestion(id));
      if (!breakTable(path, table, event)) continue;
      const before = dump(path);
      let done = false;
      try { done = write(store, id, ada).ok; } catch {}
      if (!done) { failed++; expect(dump(path), where).toBe(before); }
      mend(path);
      if (!done) expect(write(store, id, ada).ok, `${where}, and then mended`).toBe(true);
      expect(whole(store, id), where).toBe(true);
    }
    expect(failed, `writes of "${name}" that were made to fail`).toBeGreaterThanOrEqual(least);
  }
});

test("an agent reads the user's words whole, and only the commands it has", () => {
  const { store, ada } = crew();
  const sent = (wants: boolean): Delivery => { const q = ask(store, ada); return store.delivery(good(store.answer(q, { words: "what does *this* cost?\nper month", pictures: ["/p/bill.png"], wants })).delivery)!; };
  for (const wants of [true, false]) {
    const d = sent(wants);
    for (const tools of ["", "fetch", "whistle"] as const) {
      const text = phrase(d, tools), shown = `tools "${tools}", ${wants ? "a reply is waited for" : "settled"}`;
      expect(text, shown).toContain("what does *this* cost?\nper month");
      expect(text, shown).toContain("/p/bill.png");
      if (tools !== "whistle") expect(text, shown).not.toMatch(/whistle/i);
      if (tools !== "fetch") expect(text, shown).not.toContain("reply_on_card");
      if (tools) expect(text, shown).toContain(d.card);
    }
  }
});
