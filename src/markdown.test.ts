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
    ["markers behind a backslash are signs, and the backslash stays", "\\*a\\* \\# \\`b\\`", "p(\\*a\\* \\# \\`b\\`)"],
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

/** What the buttons in this hand to the clipboard, pressed one after the other. */
function copiedFrom(page: Element): string[] {
  const got: string[] = [], was = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { got.push(t); } } });
  try { for (const b of all(page, "button")) b.click(); } finally { if (was) Object.defineProperty(navigator, "clipboard", was); else delete (navigator as { clipboard?: unknown }).clipboard; }
  return got;
}
/** The boxes of code in a text: what each shows, and that its button copies the same. */
function boxes(text: string): string[] {
  const page = prose(text), shown = all(page, "pre").map(wordsIn);
  expect([text, copiedFrom(page)]).toEqual([text, shown]);
  return shown;
}
const raw = String.raw;

describe("a backslash is always shown", () => {
  for (const [where, text, want] of [
    ["plain text, before letters, signs and another one", raw`C:\new\_old\\x \[default\]+= \<b\> \&amp; 1\. a\|b`, raw`p(C:\new\_old\\x \[default\]+= \<b\> \&amp; 1\. a\|b)`],
    ["a heading, also at its end", "# a\\_b\\*c \\#\n\n### d\\", raw`h3(a\_b\*c \#) h4(d\)`],
    ["a list and a task", "- a\\*b\n  - c\\_d\\\n- [ ] \\# e", "ul(li(a\\*bul(li(c\\_d\\)))li(span(☐) \\# e))"],
    ["a quote", "> a\\*b\n> \\> c\\", "blockquote(p(a\\*b⏎\\> c\\))"],
    ["the name of a link, to the web and to nowhere", raw`x [a\]b\*](https://example.org/) [c\_d\\](a.md)`, raw`p(x a(a\]b\*) span(c\_d\\))`],
    ["bold, slanted and struck words", raw`x **a\*b** *c\_d* ~~e\~f~~`, raw`p(x strong(a\*b) em(c\_d) del(e\~f))`],
    ["the end of a line, one and three", "a\\\nb\\\\\\\nc", "p(a\\⏎b\\\\\\⏎c)"],
    ["the end of the text, and a text of nothing else", "a\\\\\n\n\\", raw`p(a\\) p(\)`],
    ["a table, where only the one before a | goes", "| a\\_b | c\\|d |\n|---|---|\n| \\[e\\] | f\\\\g |\n| h\\|i | j | k\\*l |", raw`table(thead(tr(th(a\_b)th(c|d)))tbody(tr(td(\[e\])td(f\\g))tr(td(h|i)td(j | k\*l))))`],
  ] as const) test(`in ${where}`, () => expect(drawnAs(text)).toBe(want));

  test("in the name of a picture", () => {
    for (const to of ["https://example.org/a.png", "a.png"]) for (const name of [raw`a\*b\_c`, raw`a\[0\]`]) expect(wordsIn(prose(`x ![${name}](${to})`))).toBe(`x ${name}`);
  });

  test("a sign behind one is no markdown, so words with any signs behind backslashes are shown exactly, wherever they stand", () => {
    const signs = [..."!\"#$%&'()*+,-./:;<=>?@[]^_`{}~\\"];
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed), s = `a${Array.from({ length: 1 + r.below(12) }, () => r.one([() => "word", () => " b", () => `\\${r.one(signs)}`, () => "\\n", () => ` \\${r.one(signs)}`])()).join("")}`;
      for (const [text, tag] of [[s, "p"], [`# ${s}`, "h3"], [`- x\n- ${s}`, "ul"], [`> ${s}`, "blockquote"], [`x **${s}** y`, "strong"], [`x *${s}* y`, "em"], [`x [${s}](https://example.org/) y`, "a"]] as const) {
        const e = all(prose(text), tag)[0];
        if (!e || wordsIn(e) !== (tag === "ul" ? `x${s}` : s) || all(e, "strong", "em", "del", "code", "a").some(x => x !== e)) throw Error(`seed ${seed}: ${JSON.stringify(text)} is drawn as ${shape(prose(text))}`);
      }
    }
  });
});

const LAKE_LINE = raw`sudo sed -i 's/^LAKE_OPTIONS\[default\]+="/&lake.depth=4096 /' /etc/default/lake && sudo update-lake`;
describe("a command is taken whole before markdown sees it", () => {
  const boxes = (text: string) => all(prose(text), "pre").map(wordsIn);
  test("a line of --- or === below it makes no heading of it", () => {
    for (const under of ["---", "==="]) for (const text of [`cp *.log b/*\n${under}\nafter`, `Run *this*:\ncp *.log b/*\n${under}\nafter`]) expect([text, boxes(text), all(prose(text), "h3", "h4").length]).toEqual([text, ["cp *.log b/*"], 0]);
    expect(all(prose("A title\n==="), "h3").length).toBe(1);
  });
  test("what is put in up to a closing word belongs to it, with its empty lines; without the closing word only the line does", () => {
    const whole = "sudo tee /etc/x.conf <<'EOF'\n# *a* &amp; b\n\n- c\\_d\nEOF";
    expect(boxes(`Run:\n${whole}\nand *look*`)).toEqual([whole]);
    expect(boxes("sudo tee /etc/x.conf <<'EOF'\n# a\n\n- b")).toEqual(["sudo tee /etc/x.conf <<'EOF'"]);
  });
  test("one line is shown whole, more of them keep their columns", () => {
    const kinds = (text: string) => all(prose(text), "div").map(e => e.getAttribute("class")).filter(c => c?.startsWith("code"));
    expect([kinds(LAKE_LINE), kinds("```\na  b\nc  d\n```")]).toEqual([["code one"], ["code"]]);
  });
  test("many lines below each other are read at once", () => {
    const began = performance.now();
    for (const bit of ["cat <<EOF\n", "word word\n", "ls -la ~/a \\\n", "ls -la ~/a\n\nword\n\n"]) prose(bit.repeat(5000));
    expect(performance.now() - began).toBeLessThan(5000);
  });
});

describe("a line that is plainly a command is a box of code, character for character", () => {
  const COMMANDS = [LAKE_LINE, "cp *.log b/*", "mv __init__.py ~/_old_/__init__.py", "rm -r ~~/a~~ ./b", "grep  -rn   'a    b'  ./src", `echo '&amp; &lt;b> "x"' >> ~/notes.txt`, raw`find . -name '*.tmp' -exec rm {} \;`, "FOO=1 bun run dev --port 5000", "./go.sh --all | tee /tmp/out.txt",
    `git commit -m "The end, and that is what it's for."`, `grep -r '<img src=x onerror="alert(1)">' ./web`, "curl -L javascript:alert(1) -o /tmp/<b>x</b>"];
  for (const c of COMMANDS) test(c, () => {
    for (const [text, want] of [[c, `pre(${c})`], [`Run *this*:\n${c}\nThen **look**.`, `p(Run em(this):) pre(${c}) p(Then strong(look).)`], [`- *a*\n- ${c}\n- b:\n  ${c}\n  \\_c_`, `ul(li(em(a))li(pre(${c}))li(b:pre(${c})\\_c_))`], [`> *a*\n> ${c}\n> b`, `blockquote(p(em(a))pre(${c})p(b))`]] as const) {
      expect(drawnAs(text)).toBe(want);
      expect(new Set(boxes(text))).toEqual(new Set([c]));
      expect(foreign(prose(text), [...SPANS, ...BLOCKS])).toEqual([]);
    }
  });

  test("lines that follow each other are one box, a backslash at the end takes the next line with it, and only the indentation of the whole goes", () => {
    for (const [text, want] of [
      ["cd ~/a\ncp *.b c/*\n\nls -la *_*_", ["cd ~/a\ncp *.b c/*", "ls -la *_*_"]],
      ["docker run --rm \\\n  -v ~/a:/b \\\n    some *image*\nand *more*", ["docker run --rm \\\n  -v ~/a:/b \\\n    some *image*"]],
      ["so:\n  cp ~/*a* \\\n      ~/*b*\n  ls -la", ["cp ~/*a* \\\n    ~/*b*\nls -la"]],
      ["1. a\n   cp ~/*a* \\\n     ~/*b*\n2. b", ["cp ~/*a* \\\n  ~/*b*"]],
      ["> cp ~/*a* \\\n>   ~/*b*", ["cp ~/*a* \\\n  ~/*b*"]],
      // Two backslashes are one that is meant, so the command ends there.
      ["ls ~/a\\\\\nand *more*", ["ls ~/a\\\\"]],
    ] as [string, string[]][]) expect([text, boxes(text)]).toEqual([text, want]);
  });
  test("a line taken along keeps its first sign, also one that markdown would read as a quote", () => expect(boxes("ls -la ~/b \\\n  > ~/out.txt")).toEqual(["ls -la ~/b \\\n  > ~/out.txt"]));
  test("a backslash and a blank at the very end, which name a file that ends in a blank, stay", () => expect(boxes("ls ~/a\\ ")).toEqual(["ls ~/a\\ "]));
  test("a link in the text beside a command still leads where its address is given below", () => {
    const [a] = all(prose("see [the *paper*][1]\ncp *.a ~/b\n\n[1]: https://example.org/p"), "a");
    expect([a && wordsIn(a), a?.getAttribute("href")]).toEqual(["the paper", "https://example.org/p"]);
  });
  test("a line with a backtick is left to markdown, and marked code is as before", () => {
    expect(drawnAs("cp `a*b*` ~/c")).toBe("p(cp code(a*b*) ~/c)");
    expect(boxes(`\`\`\`sh\n  ${LAKE_LINE}  \nThe end.\n\`\`\``)).toEqual([`  ${LAKE_LINE}  \nThe end.`]);
    expect(drawnAs(`\`${LAKE_LINE}\``)).toBe(`p(code(${LAKE_LINE}))`);
  });

  test("any command put together from programs, options, paths, quotes and pipes comes back exactly, alone or in a list or a quote", () => {
    const BEFORE = ["", "", "sudo ", "sudo -E ", "A_B=1 "], PROGRAMS = ["git", "cp", "ls", "sed", "docker", "curl", "python3", "tar", "./run.sh", "~/bin/tool"], OPTIONS = ["-la", "--name=*_x_*", "--no-*", "-v ~/a:/b"];
    const MORE = [...OPTIONS, "/etc/a_b_/c.conf", "*.log", "__a__.py", "~~b~~/c", raw`'s/^a\[b\]+="/&c /'`, `"*so*  that is the end, &amp; <b>it</b>."`, "'[a](https://example.org)'", raw`c\ d\*`, "| tee /tmp/x", "> /tmp/_o_ 2>&1", "&& ls -l", "$HOME/*a*", `"$(pwd)/a"`, "<script>", "https://example.org/a_b_?c=1&lt;=2", raw`{} \;`];
    for (let seed = 1; seed <= 400; seed++) {
      const r = random(seed), blanks = () => " ".repeat(1 + r.below(3));
      const c = Array.from({ length: 1 + r.below(3) }, () => r.one(BEFORE) + r.one(PROGRAMS) + blanks() + r.one(OPTIONS) + (r.chance(0.3) ? ` \\\n${blanks()}${r.one(OPTIONS)}` : "") + Array.from({ length: r.below(5) }, () => blanks() + r.one(MORE)).join("")).join("\n");
      for (const text of [c, `so:\n${c}\nyes`, `- a\n- ${c.replaceAll("\n", "\n  ")}\n- b`, `> ${c.replaceAll("\n", "\n> ")}`]) {
        const got = boxes(text);
        if (got.length !== 1 || got[0] !== c) throw Error(`seed ${seed}: of ${JSON.stringify(text)}\nthe boxes are ${JSON.stringify(got)}`);
      }
    }
  });
});

describe("a sentence is never taken for a command", () => {
  /** Those of them that are drawn with a box, alone, in a list, or as a line of a longer text. */
  const taken = (sentences: string[]) => sentences.filter(s => [s, `- ${s}`, `We looked at it.\n${s}\nMore *tomorrow*.`].some(text => boxes(text).length));
  test("one that begins with a program's name, or holds paths, options and quotes", () => expect(taken([
    "make the /settings page", "git -C works, and the rest is fine.", "cat pictures are in ~/cats", "Find out why --x fails.", "Go to /settings and press \"Save\".", "find out if src/app.ts is still used", "make sure that ~/.config/a.json is there", "test it with --demo first",
    "sort them by name/date, then by size", "python is in /usr/bin here", "git status shows src/a.ts as changed.", "date and time are in \"local\" form", "source: src/a.ts", "sudo is not needed for ~/a", "./go.sh --all is how you start it", "In src/a.ts, use --port instead.", "kill -9 was too much, so it's gone", "/settings has \"Save\" now", "go on with A/B?",
  ])).toEqual([]));
  test("a short one, without a full stop and small words", () => expect(taken([
    "make sure src/app.ts compiles", "go to /settings", "code lives in src/desk", "test passes on --release builds", "export to PDF/PNG", "make \"Save\" bigger", "sort by name/date", "node 20/22 both work", "docker reads ~/.docker/config.json first", "claude --resume brings back old sessions", "sudo reboot fixes everything", "git keeps refs in .git/refs",
  ])).toEqual([]));
});

test("names between double underscores show them, and more than one word between them is bold", () => {
  expect(drawnAs("a __init__ and __init__.py, x.__len__() but __two words__")).toBe("p(a __init__ and __init__.py, x.__len__() but strong(two words))");
  expect(wordsIn(inline("__init__"))).toBe("__init__");
});

/** Every z-word and every backslash, in their order. */
const kept = (s: string) => (s.match(/z\d+z|\\/g) ?? []).join(" ");
/** What of them is missing or moved in how this is drawn, "" for nothing. */
const missing = (text: string) => [prose(text), inline(text)].map(page => (kept(wordsIn(page)) === kept(text) ? "" : `shown is ${kept(wordsIn(page))}, not ${kept(text)}`)).find(Boolean) ?? "";
test("whatever is mixed with commands and backslashes, each word and each backslash is shown, once and in order", () => {
  // No fences, addresses or tables: what those rightly leave out has its own tests.
  const MIX = ["Z", "Z ", " Z", "\\", "\\", "\\\\", "\\\n", "\\ ", "\n", "\n\n", " ", "*", "**", "_", "__", "~~Z", "`Z", "`", "[", "](https://example.org/a)", "<", ">", "&amp;", "\n# ", "\n- ", "\n  - Z", "\n> ", "\n1. Z", "\"", "'", "\nls -la ~/Z", "\nsudo cp ~/Z\\*Z", " \\\n  --Z", "\ncat '\\Z\\'", "<b title=\"\\Z\">", "\n    Z"];
  for (let seed = 1; seed <= 1500; seed++) {
    const r = random(seed), text = (pieces: string[]) => { let n = 0; return pieces.join("").replace(/``+/g, "`").replace(/Z/g, () => `z${++n}z`); };
    let pieces = Array.from({ length: 2 + r.below(20) }, () => r.one(MIX));
    if (!missing(text(pieces))) continue;
    for (let i = 0; i < pieces.length;) { const less = pieces.toSpliced(i, 1); if (missing(text(less))) { pieces = less; i = 0; } else i++; }
    throw Error(`seed ${seed}: ${missing(text(pieces))}\nin ${JSON.stringify(text(pieces))}`);
  }
});
test("a text with commands can be drawn at every point while it is being written, with every whole word and backslash so far", () => {
  let n = 0;
  const text = `Z *Z*:\n${LAKE_LINE}\ncp ~/Z\\*Z \\\n  --Z 'Z\\\\\nZ **Z**\n\n- Z\\_\n- ls -la ~/Z \\\n    "\\Z"\n\n> sudo cp Z\\ Z ~/Z\n> \\*Z\\*\n\n# Z\\\nZ\\`.replace(/Z/g, () => `z${++n}z`);
  for (let i = 0; i <= text.length; i++) { const m = missing(text.slice(0, i)); if (m) throw Error(`after ${i} signs, ${m}\nin ${JSON.stringify(text.slice(0, i).slice(-60))}`); }
  // Bare words, as when something failed inside, would have passed so far.
  expect(["pre", "strong", "ul", "blockquote", "h3"].filter(t => !all(prose(text), t).length)).toEqual([]);
});

// Each in a program of its own, which is ended when it takes too long: a text that takes minutes would hold up all tests. Most take 0.2 s, with the program's start.
const drawing: { kill(): void }[] = [];
afterEach(() => { for (const p of drawing.splice(0)) p.kill(); });
/** Draws the texts that this piece of a program gives, and says after which of them, if any, the time was up. */
async function late(texts: string, seconds: number): Promise<string> {
  const code = `const { useDom } = await import(${JSON.stringify(resolve(import.meta.dir, "testing/page-dom.ts"))}); useDom();
    const { prose, inline } = await import(${JSON.stringify(resolve(import.meta.dir, "../web/markdown.js"))}); const texts = ${texts};
    console.log("ready"); for (const s of texts) { prose(s); inline(s); console.log("drawn"); } console.log("all");`;
  const p = Bun.spawn([process.execPath, "-e", code], { stdout: "pipe", stderr: "inherit", env: { PATH: process.env.PATH } }), d = new TextDecoder();
  drawing.push(p);
  let out = "", isLate = false, timer: ReturnType<typeof setTimeout> | undefined;
  for await (const c of p.stdout) { out += d.decode(c, { stream: true }); if (out.includes("ready")) timer ??= setTimeout(() => { isLate = true; p.kill(9); }, seconds * 1000); }
  await p.exited;
  clearTimeout(timer);
  return isLate ? `not all drawn after ${seconds} seconds, only ${out.split("drawn").length - 1}` : out.endsWith("all\n") ? "" : `ended early: ${out}`;
}
describe("100 kB of nested or odd markers are drawn within 2 seconds", () => {
  for (const piece of ["> ", "- ", "1. ", "> - ", "**a ", "*_a ", "[", "[a](", "![", "`a``b", "<a ", "~~a ", "- a\n", "|a|b", "&lt;"]) test(JSON.stringify(piece), async () => expect(await late(`[${JSON.stringify(piece)}.repeat(${Math.ceil(1e5 / piece.length)}) + "a"]`, 2)).toBe(""));
});
// In one line, which is too long for a command, and in many that are just short enough to be looked at as one; at the beginning, in a quote that has no end, and behind what makes it one.
describe("lines of what the search for commands looks at are drawn within 5 seconds, 9,000 to 200,000 signs of them", () => {
  for (const piece of [" ", "\"", "'", "\\", "=", "sudo ", "sudo -a ", "a= ", "\"\\", "/a", "-a "]) test(JSON.stringify(piece), async () => {
    expect(await late(`["", "ls -a \\"", "sudo A=1 "].flatMap(lead => { const line = n => lead + ${JSON.stringify(piece)}.repeat(n / ${piece.length}) + "\\u0001"; return [line(9000), line(200000), (line(1900) + "\\n").repeat(100)]; })`, 5)).toBe("");
  }, 10_000);
});
