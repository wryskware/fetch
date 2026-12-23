// What agents write, drawn. The expectations come from docs/page.md ("Agents write markdown") and the rules given for it: agents' text is words and never
// markup, only web addresses are links, and nothing that was written gets lost. Words that must not get lost are written z1z, z2z, … here.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
// @ts-expect-error the page is plain JavaScript, without types
import * as markdown from "../web/markdown.js";
import { element, useDom, within, wordsIn, type Element, type Node } from "./testing/page-dom";
import { random } from "./testing/store";

const { prose } = markdown as { prose(text: string, cls?: string): Element };
/** `inline` gives nodes and strings; here they stand in one element. */
const inline = (text: string): Element => { const box = element("div"); box.append(...(markdown.inline(text) as unknown[])); return box; };
let end: () => void;
beforeAll(() => { end = useDom(); });
afterAll(() => end());

const all = (e: Element, ...tags: string[]) => within(e).filter(x => tags.includes(x.localName));
/** Elements and their words, without attributes and without what stands around a block of code or a table: `ul(li("a"))`. */
const shape = (n: Node): string => {
  if (n.nodeType === 3) return wordsIn(n);
  const e = n as Element, kids = e.childNodes.filter(k => k.nodeName !== "BUTTON").map(shape).join("");
  return e.localName === "div" ? kids : e.localName === "br" ? "⏎" : `${e.localName}(${kids})`;
};
const drawnAs = (text: string) => prose(text).childNodes.map(shape).join(" ");

const SPANS = ["strong", "em", "b", "i", "del", "s", "code", "br", "a", "span"];
const BLOCKS = ["div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "pre", "blockquote", "hr", "button"];
const FIELDS = new Set(Object.keys(element("p")));
/** All that has no business in the page: an element beyond the few for text, or an attribute, property or handler beyond those the page itself gives them. */
function foreign(root: Element, tags: readonly string[]): string[] {
  return within(root).slice(1).flatMap(e => {
    const bad: string[] = [], t = e.localName;
    if (!tags.includes(t)) bad.push(`<${t}>`);
    for (const { name, value } of e.attributes) {
      const ok = name === "class" ? /^[a-z ]*$/.test(value) : name === "style" ? /^(th|td)$/.test(t) && /^text-align:\s*(left|right|center);?$/.test(value)
        : t === "a" ? (name === "href" && /^https?:\/\//i.test(value)) || (name === "target" && value === "_blank") || (name === "rel" && /\bnoreferrer\b/.test(value))
        : t === "button" ? name === "type" && value === "button" : t === "span" && ["title", "role", "aria-label"].includes(name);
      if (!ok) bad.push(`<${t} ${name}=${value}>`);
    }
    if (t === "a" && !["href", "target", "rel"].every(k => e.hasAttribute(k))) bad.push("a link without its address, a new window or noreferrer");
    const own = e as unknown as Record<string, unknown>;
    for (const k of Object.keys(e)) if (!FIELDS.has(k) && !(t === "pre" && k === "tabIndex") && !(t === "ol" && k === "start" && Number.isInteger(own.start))) bad.push(`<${t}>.${k}`);
    for (const k of e.heard.keys()) if (t !== "button" || k !== "click") bad.push(`<${t}> hears ${k}`);
    return bad;
  });
}
const told = (s: string) => s.match(/z\d+z/g) ?? [];

describe("an agent's text is words", () => {
  const BAD = `<img src=x onerror="alert(1)"><script>alert(1)</script>`;
  for (const [where, text] of Object.entries({
    "a paragraph": `so ${BAD} there`, "a block of its own": BAD, "a block with lines": `<div onclick="x()">\n${BAD}\n</div>`, "a heading": `# ${BAD}`, "an underlined heading": `so ${BAD}\n===`, "a list": `- ${BAD}`, "a task": `- [ ] ${BAD}`,
    "bold words": `**so ${BAD}**`, "inline code": `\`${BAD}\``, "a block of code": `\`\`\`html\n${BAD}\n\`\`\``, "a quote": `> ${BAD}`, "a table's head": `| ${BAD} | b |\n|---|---|\n| c | d |`, "a table's cell": `| a | b |\n|---|---|\n| ${BAD} | d |`,
    "the words of a link": `[${BAD}](https://example.org/)`, "the words of a link to nowhere": `[${BAD}](javascript:alert)`,
    "entities": BAD.replaceAll("<", "&lt;").replaceAll(">", "&gt;"), "entities by number": BAD.replaceAll("<", "&#60;").replaceAll(">", "&#x3E;"),
  })) test(`markup in ${where} is shown as it was written`, () => {
    const page = prose(text);
    expect([foreign(page, [...SPANS, ...BLOCKS]), wordsIn(page).split(BAD).length - 1]).toEqual([[], 1]);
  });

  test("an address or a title cannot break out into an attribute", () => {
    for (const s of [`[a](https://example.org/"onclick="x)`, `[a](https://example.org/ "t\\" onclick=\\"x")`, `![a" onerror="x](https://example.org/)`, `<https://example.org/"onclick="x>`, "```js\" onclick=\"x\na\n```", `|a|\n|:-:|\n|" style="x|`])
      expect([s, foreign(prose(s), [...SPANS, ...BLOCKS])]).toEqual([s, []]);
  });
});

describe("links and pictures", () => {
  const PLAIN = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "javascript&colon;alert(1)", "&#106;avascript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "/home/me/a.md", "a.md", "/stop", "//evil.example", "mailto:a@example.org", "blob:https://example.org/x", "https:/one.slash"];
  test("nothing but a web address is a link, however it is written", () => {
    for (const to of PLAIN) for (const s of [`[look](${to})`, `[look](<${to}>)`, `[look][1]\n\n[1]: ${to}`, `![look](${to})`, `[![look](${to})](${to})`]) {
      const page = prose(s);
      expect([s, all(page, "a", "img").length, wordsIn(page)]).toEqual([s, 0, "look"]);
    }
    for (const s of ["<javascript:alert(1)>", "<mailto:a@example.org>", "a@example.org", "<file:///etc/passwd>"]) expect([s, all(prose(s), "a").length, wordsIn(prose(s))]).toEqual([s, 0, s.replace(/^<|>$/g, "")]);
  });
  test("a web address is one, in a new window that tells the other side nothing", () => {
    for (const [s, to, words] of [["[the *paper*](https://example.org/a?b=1)", "https://example.org/a?b=1", "the paper"], ["http://example.org/a_b_c", "http://example.org/a_b_c", "http://example.org/a_b_c"], ["<https://example.org/>", "https://example.org/", "https://example.org/"], ["[x][1]\n\n[1]: https://example.org/r", "https://example.org/r", "x"]] as const) {
      const page = prose(`see ${s}`), [a, ...more] = all(page, "a");
      expect([more.length, wordsIn(page), wordsIn(a!), a!.getAttribute("href"), a!.getAttribute("target"), a!.getAttribute("rel")]).toEqual([0, `see ${words}`, words, to, "_blank", "noreferrer"]);
    }
  });
  test("a picture outside is a link, or its address where it has no words, and is not loaded", () => {
    for (const [s, words] of [["![the plan](https://example.org/a.png)", "the plan"], ["![](https://example.org/a.png)", "https://example.org/a.png"]] as const) {
      const page = prose(s);
      expect([shape(page), all(page, "a")[0]!.getAttribute("href"), foreign(page, [...SPANS, ...BLOCKS])]).toEqual([`p(a(${words}))`, "https://example.org/a.png", []]);
    }
  });
});

describe("code", () => {
  const CODE = "if (a < b) {}\n\n- **no** list &lt; `x`\n\tz  | y\n<b>";
  for (const [what, s] of Object.entries({
    "with backticks": `\`\`\`\n${CODE}\n\`\`\``, "with a language": `\`\`\`ts\n${CODE}\n\`\`\``, "with tildes": `~~~\n${CODE}\n~~~`, "with tildes and a language": `~~~sh\n${CODE}\n~~~`,
    "still being written": `\`\`\`ts\n${CODE}`, "still being written, with tildes": `~~~\n${CODE}`, "with more backticks around three": `\`\`\`\`\n${CODE}\n\`\`\`\``,
  })) test(`a block ${what} is one block with exactly its text, and the button copies that`, () => {
    const page = prose(`before\n${s}`), pre = all(page, "pre"), button = all(page, "button"), copied: string[] = [], was = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    expect([pre.length, wordsIn(pre[0]!), button.length, wordsIn(button[0]!), all(page, "ul", "strong", "table").length]).toEqual([1, CODE, 1, "Copy", 0]);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    try { button[0]!.click(); } finally { if (was) Object.defineProperty(navigator, "clipboard", was); else delete (navigator as { clipboard?: unknown }).clipboard; }
    expect(copied).toEqual([CODE]);
  });
  test("what follows a block is no longer code, and one in a list or a quote has none of their marks in it", () => {
    expect(drawnAs("```\na\n```\nb\n\n```\nc\n```")).toBe("pre(a) p(b) pre(c)");
    expect(drawnAs("- a\n  ```\n  x\n    y\n  ```\n- b")).toBe("ul(li(apre(x\n  y))li(b))");
    expect(drawnAs("> ```\n> x\n>\n>   y\n> ```")).toBe("blockquote(pre(x\n\n  y))");
  });
  test("inline code keeps its characters", () => {
    for (const s of ["a  < b", "&lt;b&gt;", "**x** _y_ ~~z~~", "<br>", "\\*", "[a](https://example.org)", "https://example.org", "![a](b)"]) for (const page of [prose(`so \`${s}\``), inline(`so \`${s}\``)])
      expect([all(page, "code").map(wordsIn), all(page, "a", "br", "strong", "em", "del").length]).toEqual([[s], 0]);
    expect(all(prose("`` a ` b ``"), "code").map(wordsIn)).toEqual(["a ` b"]);
  });
});

describe("the shape of a text", () => {
  for (const [what, text, want] of [
    ["lists stay nested under their item", "- a\n  - b\n    - c\n  - d\n- e", "ul(li(aul(li(bul(li(c)))li(d)))li(e))"],
    ["lists of two kinds stay nested", "1. a\n   - b\n   - c\n2. d", "ol(li(aul(li(b)li(c)))li(d))"],
    ["a quote holds its paragraphs and lists", "> a\n>\n> - b\n\nc", "blockquote(p(a)ul(li(b))) p(c)"],
    ["a single line break stays one", "a\nb\n\nc", "p(a⏎b) p(c)"],
    ["a line break in a list item stays one", "- a\n  b", "ul(li(a⏎b))"],
    ["bold, slanted and struck words, one in the other", "**a *b*** ~~c **d**~~", "p(strong(a em(b)) del(c strong(d)))"],
    ["a single ~ means about", "~5 to ~7 and ~8~ or a~b~c", "p(~5 to ~7 and ~8~ or a~b~c)"],
    ["a rule", "a\n\n---\n\nb", "p(a) hr() p(b)"],
    ["markers behind a backslash are signs", "\\*a\\* \\# \\`b\\`", "p(*a* # `b`)"],
    ["names with underscores and sums stay as they are", "snake_case_name 2 * 3 * 4", "p(snake_case_name 2 * 3 * 4)"],
  ] as const) test(what, () => expect(drawnAs(text)).toBe(want));

  test("an ordered list keeps its start number, also 0", () => {
    const start = (s: string) => (all(prose(s), "ol")[0] as unknown as { start?: number }).start ?? 1;
    expect([start("1. a\n2. b"), start("7. a\n8. b"), start("0. a\n1. b"), start("3) a")]).toEqual([1, 7, 0, 3]);
  });
  test("a task list shows what is done and what is not", () => {
    const items = all(prose("- [x] a\n- [ ] b\n- c"), "li").map(wordsIn);
    expect(items.map(s => [/☑/.test(s), /☐/.test(s), s.replace(/[☑☐\s]/g, "")])).toEqual([[true, false, "a"], [false, true, "b"], [false, false, "c"]]);
  });
  test("a table has its rows, its alignment, and code with a | in a cell", () => {
    const page = prose("| a | b | c | d |\n|---|:--|:-:|--:|\n| 1 | **2** | `x \\| y` | |\n\nafter"), align = (tag: string) => all(page, tag).map(e => /text-align:\s*(\w+)/.exec(e.getAttribute("style") ?? "")?.[1] ?? "");
    expect(shape(page)).toBe("table(thead(tr(th(a)th(b)th(c)th(d)))tbody(tr(td(1)td(strong(2))td(code(x | y))td())))p(after)");
    expect([align("th"), align("td")]).toEqual([["", "left", "center", "right"], ["", "left", "center", "right"]]);
  });
  test("a heading is one, and so is a paragraph of nothing but bold words; one with more in it is not", () => {
    for (const s of ["# a", "###### a", "a\n===", "**a**", "__a__"]) expect([s, prose(`${s}\n\nb`).children.map(e => e.localName.replace(/^h\d$/, "heading"))]).toEqual([s, ["heading", "p"]]);
    for (const s of ["**a** b", "**a** **b**", "*a*", "#a"]) expect([s, prose(s).children.map(e => e.localName)]).toEqual([s, ["p"]]);
  });
});

describe("no words are lost", () => {
  test("a cell more than the head has, as a | in code makes one, keeps its words", () => expect(told(wordsIn(prose("| a | b |\n|---|---|\n| z1z | `z2z || z3z` |\n| z4z | z5z | z6z |")))).toEqual(["z1z", "z2z", "z3z", "z4z", "z5z", "z6z"]));
  test("a line that only looks like the address of a link nobody uses is still shown", () => expect(told(wordsIn(prose("z1z\n\n[z2z]: z3z\n\nz4z")))).toEqual(["z1z", "z2z", "z3z", "z4z"]));
  test("an entity nobody knows stays as it was written", () => {
    for (const s of ["&nosuch;", "&constructor;", "a & b", "&", "&;", "AT&T;"]) expect([s, wordsIn(prose(s)), wordsIn(inline(s))]).toEqual([s, s, s]);
  });
});

// Pieces of markdown and markup, put together at random. What stands in no reader's sight in markdown (an address, a title, the language of a block of code)
// holds no z-word, so every z-word of the text has to come out, once and in order.
const PIECES = ["Z", "Z", "Z", "Z ", " Z", "\n", "\n", "\n\n", " ", "    ", "  ", "*", "**", "***", "_", "__", "~", "~~", "`", "``", "\\", "|", "[", "]", "!", "&", ">", "<", "#", "- ", "\n- Z", "\n  - Z", "\n1. Z", "\n    2) ", "\n- [ ] Z", "\n- [x] ", "\n> ", "\n> > Z", "\n# Z", "\n### ",
  "\n---\n", "\n===\n", "\n```\n", "\n```ts\n", "\n~~~\n", "\n\n| Z | *Z* |\n|---|:-:|\n| `Z \\| Z` | <b>Z |\n\n", "**Z**", "*Z*", "`Z`", "~~Z~~", "[Z](https://example.org/a)", "[Z](javascript:alert(1))", "[**Z** Z](/etc/passwd)", "![Z](https://example.org/a.png)", "![Z](data:image/svg+xml,x)", "[![Z](https://example.org/a.png)](https://example.org/b)",
  "https://example.org/Z", "<https://example.org/Z>", "<javascript:Z>", "Z@example.org", "<script>", "</script>", "<script>Z</script>", `<img src=x onerror="Z">`, `<a href="javascript:Z" onclick='Z'>`, "</a>", "<div>", "\n<div onclick=Z>\n", "</div>", "<!-- Z -->", "<!--", "-->", "<svg/onload=Z>", "<style>", "<pre>", "\n<pre>Z\n", "<![CDATA[Z]]>", "<?php Z ?>", "<br>", "<iframe src=//Z>", "&lt;script&gt;Z", "&#60;b Z&#x3e;", "&amp;lt;", "\n[Z]"];
const written = (pieces: string[]) => { let n = 0; return pieces.join("").replace(/`{3,}(?!`|\n)|~{3,}(?!~|\n)/g, "$&\n").replace(/Z/g, () => `z${++n}z`); };
/** What is wrong with how this is drawn, "" for nothing. */
function wrong(text: string): string {
  for (const [name, page, tags] of [["prose", prose(text), [...SPANS, ...BLOCKS]], ["inline", inline(text), SPANS]] as const) {
    const bad = foreign(page, tags), want = told(text).join(" "), got = told(wordsIn(page)).join(" ");
    if (bad.length) return `${name}: ${bad.join(", ")}`;
    if (want !== got) return `${name}: the words are ${got}, not ${want}`;
  }
  return "";
}
test("whatever markdown and markup is mixed, only the few elements for text come of it, and every word once and in order", () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const r = random(seed);
    let pieces = Array.from({ length: 2 + r.below(24) }, () => r.one(PIECES));
    if (!wrong(written(pieces))) continue;
    // Down to the pieces it takes.
    for (let i = 0; i < pieces.length;) { const less = pieces.toSpliced(i, 1); if (wrong(written(less))) { pieces = less; i = 0; } else i++; }
    throw Error(`seed ${seed}: ${wrong(written(pieces))}\nin ${JSON.stringify(written(pieces))}`);
  }
});

const WHOLE = written(["# Z *Z*\n\nZ **Z** and `Z`, [Z](https://example.org/a \"t\") and ![Z](https://example.org/b.png) <b title=\"Z\">Z</b> &lt;Z&gt; ~5 ~~Z~~\nZ\n\n- Z\n  - [x] Z\n    1. Z\n\n    ```ts\n    Z < Z\n\n    Z\n    ```\n- Z\n\n| Z | Z |\n|:--|--:|\n| `Z \\| Z` | **Z** |\n| Z | Z |\n\n> Z\n> - Z\n\n~~~\nZ\n~~~\n\n<div>\nZ\n</div>\n\n**Z**\n\n---\nZ https://example.org/Z\n"]);
test("a text can be drawn at every point while it is being written, and no whole word is missing then", () => {
  for (let n = 0; n <= WHOLE.length; n++) { const s = WHOLE.slice(0, n), w = wrong(s); if (w) throw Error(`after ${n} signs, ${w}\nin ${JSON.stringify(s.slice(-60))}`); }
  // Were it drawn as bare words because something failed inside, none of this would be there.
  expect(["h3", "ul", "ol", "pre", "table", "blockquote", "a", "del", "hr"].filter(t => !all(prose(WHOLE), t).length)).toEqual([]);
});

// Each in a program of its own, which is ended when it takes too long: a text that takes minutes would hold up all tests. Most take 0.2 s, with the program's start.
describe("100 kB of nested or odd markers are drawn within 2 seconds", () => {
  const drawing: { kill(): void }[] = [];
  afterEach(() => { for (const p of drawing.splice(0)) p.kill(); });
  const code = `const { useDom } = await import(${JSON.stringify(resolve(import.meta.dir, "testing/page-dom.ts"))}); useDom();
    const { prose, inline } = await import(${JSON.stringify(resolve(import.meta.dir, "../web/markdown.js"))}); const s = process.env.PIECE.repeat(Math.ceil(1e5 / process.env.PIECE.length)) + "a";
    console.log("ready"); prose(s); inline(s); console.log("drawn");`;
  for (const piece of ["> ", "- ", "1. ", "> - ", "**a ", "*_a ", "[", "[a](", "![", "`a``b", "<a ", "~~a ", "- a\n", "|a|b", "&lt;"]) test(JSON.stringify(piece), async () => {
    const p = Bun.spawn([process.execPath, "-e", code], { stdout: "pipe", stderr: "inherit", env: { PATH: process.env.PATH, PIECE: piece } }), late = { it: false };
    drawing.push(p);
    let out = "", timer: ReturnType<typeof setTimeout> | undefined;
    const d = new TextDecoder();
    for await (const c of p.stdout) { out += d.decode(c, { stream: true }); if (out.includes("ready")) timer ??= setTimeout(() => { late.it = true; p.kill(9); }, 2000); }
    await p.exited;
    clearTimeout(timer);
    expect([late.it ? "not drawn after 2 seconds" : "", out]).toEqual(["", "ready\ndrawn\n"]);
  });
});
