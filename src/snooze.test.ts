// Until when a card can be snoozed, how that and what is over is said, and the list of the snoozed ones: `web/snooze.js`. The hours it offers are its own to choose; here
// is only what must hold for them. Moments are made by the local clock, and the days on which that jumps are tried in zones where it does.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
// @ts-expect-error the page's own script has no types
import { briefly, drawSnoozed, times, usual, was, when } from "../web/snooze.js";
import { useDom, within, wordsIn, type Element } from "./testing/page-dom";

let noDom = () => {};
beforeEach(() => { noDom = useDom(); });
afterEach(() => noDom());

/** A moment in December 2026 by the local clock. The 23rd is a Wednesday. */
const dec = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();

test("the usual end is the next morning, and the one after it when that is about to begin", () => {
  for (const [day, hour, minute, morning] of [[23, 14, 0, 24], [23, 23, 50, 24], [24, 0, 10, 24], [24, 8, 0, 25], [31, 20, 0, 32]] as const) {
    const at = new Date(usual(dec(day, hour, minute)));
    expect([day, hour, new Date(at).setHours(0, 0, 0, 0), at.getHours() >= 5 && at.getHours() < 12]).toEqual([day, hour, dec(morning, 0), true]);
  }
});

test("this evening is offered in the morning, and not any more when it is there", () => {
  const evening = (hour: number) => (times(dec(23, hour)) as { label: string; until: number }[]).filter(t => /evening/i.test(t.label)).map(t => new Date(t.until).getDate());
  expect([evening(8), evening(21), evening(0)]).toEqual([[23], [], [23]]);
});

test("an end is said as one would say it: the time for today, tomorrow by that word, and else the day; midnight parts them, not a count of hours", () => {
  for (const [now, until, says] of [
    [dec(23, 9), dec(23, 14, 20), "at 14:20"], [dec(23, 0, 5), dec(23, 23, 59), "at 23:59"], [dec(23, 23, 50), dec(24, 0, 20), "tomorrow at 00:20"], [dec(23, 0, 5), dec(24, 23, 0), "tomorrow at 23:00"],
    [dec(23, 23, 50), dec(25, 0, 0), "on Fri 25 Dec at 00:00"], [dec(23, 9), dec(30, 9), "on Wed 30 Dec at 09:00"], [dec(31, 22), dec(32, 9), "tomorrow at 09:00"],
  ] as const) expect(when(until, now)).toBe(says);
});

test("a moment that is over is said by its time today, by yesterday with its time, and else by the day; midnight parts them, not a count of hours", () => {
  for (const [now, at, says] of [
    [dec(23, 16), dec(23, 14, 20), "at 14:20"], [dec(23, 23, 59), dec(23, 0, 0), "at 00:00"], [dec(23, 14, 20), dec(23, 14, 20), "at 14:20"], [dec(23, 0, 5), dec(22, 23, 59), "yesterday at 23:59"], [dec(23, 23, 50), dec(22, 0, 0), "yesterday at 00:00"],
    [dec(23, 0, 5), dec(21, 23, 59), "on Mon 21 Dec at 23:59"], [dec(23, 16), dec(21, 14, 20), "on Mon 21 Dec at 14:20"], [dec(32, 8), dec(31, 20), "yesterday at 20:00"],
  ] as const) expect([now, was(at, now)]).toEqual([now, says]);
});

test("in a list a moment that is over is its time today, its weekday and time in the last six days, and its date before that; midnight parts today, not a count of hours", () => {
  for (const [now, at, says] of [
    [dec(23, 16), dec(23, 14, 20), "14:20"], [dec(23, 23, 59), dec(23, 0, 0), "00:00"], [dec(23, 14, 20), dec(23, 14, 20), "14:20"], [dec(23, 0, 5), dec(22, 23, 59), "Tue 23:59"], [dec(23, 16), dec(21, 9), "Mon 09:00"],
    [dec(23, 16), dec(17, 16, 1), "Thu 16:01"], [dec(23, 16), dec(16, 23, 59), "16 Dec"], [dec(23, 16), dec(14, 9), "14 Dec"], [dec(33, 9), dec(30, 9), "Wed 09:00"], [dec(33, 9), dec(5, 9), "5 Dec"],
  ] as const) expect([at, briefly(at, now)]).toEqual([at, says]);
});

/** Runs in a program of its own, whose clock is that of the zone: through a year, what is offered at each moment and how ends are said. Prints what is wrong. */
const YEAR = `
const { times, usual, was, when } = await import(process.argv.at(-1)), HOUR = 36e5, wrong = [], two = n => String(n).padStart(2, "0");
const date = at => { const d = new Date(at); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
const offsets = new Set();
for (let now = Date.UTC(2026, 0, 1); now < Date.UTC(2027, 0, 1); now += 47 * 6e4) {
  offsets.add(new Date(now).getTimezoneOffset());
  const bad = (what, at) => { if (wrong.length < 5) wrong.push(what + " at " + new Date(now) + (at ? ": " + new Date(at) : "")); };
  const all = times(now), next = usual(now), hour = new Date(next).getHours();
  if (all.filter(t => t.usual).length !== 1 || all.find(t => t.usual).until !== next) bad("not one usual end");
  for (const t of all) if (!(t.until > now && t.until <= now + 31 * 24 * HOUR)) bad(t.label + " is not within a month", t.until);
  if (hour < 5 || hour > 11) bad("the usual end is no morning", next);
  // About four hours, and no morning left out that was further off than that. A day has up to 25 hours.
  if (next - now < 3.5 * HOUR || next - now > 29.5 * HOUR) bad("the usual end is too near or not the next one", next);
  for (const t of all) if (/evening/i.test(t.label) && (date(t.until) !== date(now) || new Date(t.until).getHours() < 17 || t.until - now < HOUR)) bad("this evening is not that, or about to begin", t.until);
  for (const until of [...all.map(t => t.until), ...[.02, 1, 5, 13, 23, 24, 25, 47, 49, 24 * 30].map(h => now + h * HOUR)]) {
    const d = new Date(until), time = two(d.getHours()) + ":" + two(d.getMinutes()), says = when(until, now), rest = says.replace(time, ""), days = date(until) - date(now);
    if (!says.includes(time) || /tomorrow/.test(says) !== (days === 1) || (days < 2 ? /\\d/.test(rest) : !new RegExp("\\\\b" + d.getDate() + "\\\\b").test(rest))) bad('it says "' + says + '"', until);
  }
  for (const at of [0, .02, 1, 5, 13, 23, 24, 25, 47, 49, 24 * 30].map(h => now - h * HOUR)) {
    const d = new Date(at), time = two(d.getHours()) + ":" + two(d.getMinutes()), days = date(now) - date(at);
    const day = d.toLocaleDateString("en-GB", { weekday: "short" }) + " " + d.getDate() + " " + d.toLocaleDateString("en-GB", { month: "short" });
    if (was(at, now) !== ["", "yesterday "][days] + "at " + time && (days < 2 || was(at, now) !== "on " + day + " at " + time)) bad('of the past it says "' + was(at, now) + '"', at);
  }
}
console.log(JSON.stringify({ wrong, jumps: offsets.size > 1 }));
`;
// Havana's clock goes back to midnight and forward from it, so one day has two and one has none; Lord Howe's goes by half an hour.
for (const [zone, jumps] of [["UTC", false], ["America/Los_Angeles", true], ["America/Havana", true], ["Australia/Lord_Howe", true]] as const)
  test(`all through a year in ${zone} every end offered is ahead and within a month, one is the usual, and each is said by its day, as is what is over`, () => {
    const p = Bun.spawnSync([process.execPath, "-e", YEAR, join(import.meta.dir, "../web/snooze.js")], { env: { ...process.env, TZ: zone }, timeout: 20_000, stdout: "pipe", stderr: "pipe" });
    expect([p.exitCode, p.stderr.toString()]).toEqual([0, ""]);
    expect(JSON.parse(p.stdout.toString())).toEqual({ wrong: [], jumps });
  }, 25_000); // It takes seconds, and more while the computer is busy.

// ---- the list ----

const row = (id: string, question: string, later: number) => ({ id, topic: `topic-${id}`, question, later });
const draw = (...list: object[]) => { const box = document.createElement("div") as unknown as Element; box.append(...drawSnoozed(list, (id: string) => `the ${id}`, () => "#123456", dec(23, 9))); return box; };
const pressed = (box: Element, what: string) => within(box).filter(e => e.hasAttribute(what)).map(e => e.getAttribute(what));

test("each snoozed question has a row with its topic, what it asks and when it is back, to look at it or bring it back; with several, all can be brought back at once", () => {
  const box = draw(row("a", "## Which **blue**?\n\nThe rest of it.", dec(23, 14, 20)), row("b", "Which red?", dec(24, 9)));
  expect([pressed(box, "data-look"), pressed(box, "data-wake")]).toEqual([["a", "b"], ["a", "b", ""]]); // the empty one is all
  const looks = within(box).filter(e => e.hasAttribute("data-look")).map(wordsIn);
  for (const words of ["the topic-a", "Which blue?", "at 14:20"]) expect(looks[0]).toContain(words);
  for (const words of ["the topic-b", "Which red?", "tomorrow at 09:00"]) expect(looks[1]).toContain(words);
  expect(looks[0]).not.toContain("The rest");
  expect(pressed(draw(row("a", "Which blue?", dec(24, 9))), "data-wake")).toEqual(["a"]);
});

test("markup in an agent's question is shown in the list as the words it is", () => {
  const odd = `<img src=x onerror="go()"> <b>now</b>?`, box = draw(row("a", odd, dec(24, 9)));
  expect(wordsIn(box)).toContain(odd);
  expect(within(box).filter(e => e.localName === "img")).toEqual([]);
});
