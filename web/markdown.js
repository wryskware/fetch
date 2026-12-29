// Agents write markdown. `marked` only reads it here: the elements are made one by one from what it found, and text goes in as text. So markup in
// what an agent wrote is shown as the words it is, and nothing it names is loaded.
import { commands } from "./commands.js";
import { copyButton, el } from "./dom.js";
import { marked } from "./marked.js";

const NAMED = new Map([["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"], ["nbsp", "\u00a0"]]);
const words = s => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, d, x, n) => {
  const code = d ? +d : x ? parseInt(x, 16) : 0;
  return NAMED.get(n?.toLowerCase()) ?? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all);
});

/** A line break an agent wrote stays one, as in a chat. */
class Rules extends marked.Tokenizer {
  lheading(src) { const t = super.lheading(src); return t && !commands.among(t.raw) ? t : undefined; }
}
const how = { gfm: true, breaks: true, extensions: { block: [commands.read], startBlock: [commands.start], renderers: {}, childTokens: {} } };
/** Reading takes the square of a paragraph's length, or of the depth, at worst. What goes on past any sense is shown as it was written. */
const LONG = 10_000, DEEP = 24;
class Reader extends marked.Lexer {
  deep = 0;
  blockTokens(src, tokens = [], ...rest) {
    if (this.deep >= DEEP) { if (src) tokens.push({ type: "text", raw: src, text: src }); return tokens; }
    this.deep++;
    try { return super.blockTokens(src, tokens, ...rest); } finally { this.deep--; }
  }
  inlineTokens(src, tokens = []) {
    if (src.length > LONG || this.deep >= DEEP) { tokens.push({ type: "escape", raw: src, text: src }); return tokens; }
    this.deep++;
    try { return super.inlineTokens(src, tokens); } finally { this.deep--; }
  }
}
/** The addresses that the text being drawn gives for its [links]. */
let links = {};
const line = text => { const r = new Reader({ ...how, tokenizer: new Rules() }); r.tokens.links = links; return r.inlineTokens(text); };
/** What a picture is called, with its backslashes: `marked` takes them out of it. */
const called = t => words(/^!\[([^]*)\](?:\(|\[)/.exec(t.raw ?? "")?.[1] ?? t.text) || words(t.href);

/** Where a link leads, when that is a web address. */
const web = href => { const to = words(href); return /^https?:\/\//i.test(to) ? to : ""; };
const link = (to, inside) => el("a", { href: to, target: "_blank", rel: "noreferrer" }, inside);

/** `__init__` is a name in a program, and agents make words bold with stars. */
const NAMELIKE = /^__\w+__$/;
/** The files that the text being drawn names, by the words it names them with. */
let files = null;
const spans = tokens => (tokens ?? []).map(t => {
  switch (t.type) {
    case "strong": case "em": return NAMELIKE.test(t.raw) ? t.raw : el(t.type, {}, spans(t.tokens));
    // One ~ is how agents write "about".
    case "del": return t.raw.startsWith("~~") ? el("del", {}, spans(t.tokens)) : ["~", spans(t.tokens), "~"];
    case "codespan": return files && Object.hasOwn(files, t.text) ? el("a", { class: "file", href: `/file/${files[t.text]}`, target: "_blank" }, el("code", {}, t.text)) : el("code", {}, t.text);
    // What agents write is mostly not written for markdown: a path, a pattern, a command that goes on in the next line. So a backslash is always shown.
    case "br": return t.raw.startsWith("\\") ? ["\\", el("br")] : el("br");
    case "checkbox": return [el("span", { class: "box", role: "img", "aria-label": t.checked ? "done" : "to do" }, t.checked ? "☑" : "☐"), " "];
    // Only a web address is a link. A file's name says where it is when pointed at.
    case "link": {
      const to = web(t.href), named = spans((t.tokens ?? []).map(x => (x.type === "image" ? { type: "escape", raw: called(x) } : x))), inside = named.length ? named : words(t.href);
      return to ? link(to, inside) : t.href === t.text || t.autolink ? inside : el("span", { title: words(t.href) }, inside);
    }
    case "image": { const to = web(t.href), name = called(t); return to ? link(to, name) : name; }
    case "html": return /^<br\s*\/?>$/i.test(t.raw) ? el("br") : t.raw;
    case "escape": return t.raw ?? t.text;
    default: return t.tokens ? spans(t.tokens) : words(t.text ?? t.raw);
  }
}).flat(9);

// One line is shown whole, since who runs it wants to see all of it. More of them keep their columns.
const code = text => el("div", { class: text.includes("\n") ? "code" : "code one" }, el("pre", { tabIndex: 0 }, text), copyButton(text));

/** The cells of a row with more of them than the table has columns: a | inside code is no border, and what is still too much stays in the last one. */
function cells(row, columns) {
  const all = [""];
  for (const [bit] of row.trim().replace(/^\||(?<!\\)\|$/g, "").matchAll(/(`+)(?!`)[^]*?(?<!`)\1(?!`)|\\\||[^]/g)) if (bit === "|") all.push(""); else all[all.length - 1] += bit === "\\|" ? "|" : bit;
  return [...all.slice(0, columns - 1), all.slice(columns - 1).join("|")].map(c => ({ tokens: line(c.trim()) }));
}

/** The text being drawn, in small letters. */
let whole = "";
const blocks = tokens => tokens.map(t => {
  switch (t.type) {
    case "space": return null;
    // The address of a [link] in the text. One that nothing in the text uses is something the agent wants read.
    case "def": return whole.split(`[${t.tag}]`).slice(1).some(after => after[0] !== ":") ? null : el("p", {}, spans(line(t.raw.trim())));
    case "heading": return el(t.depth < 3 ? "h3" : "h4", {}, spans(t.tokens));
    // A line of nothing but bold words is how agents mostly write a heading.
    case "paragraph": return el(t.tokens.length === 1 && t.tokens[0].type === "strong" ? "h4" : "p", {}, spans(t.tokens));
    case "text": case "checkbox": return spans(t.type === "text" && t.tokens ? t.tokens : [t]);
    case "command": return code(t.text);
    case "code": return code(t.text);
    case "blockquote": return el("blockquote", {}, blocks(t.tokens));
    case "hr": return el("hr");
    case "list": return el(t.ordered ? "ol" : "ul", { class: t.loose ? "loose" : null, start: t.ordered && t.start !== 1 ? t.start : null }, t.items.map(i => el("li", { class: i.task ? "task" : null }, blocks(i.tokens))));
    case "table": {
      const lines = t.raw.split("\n"), more = l => l.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).length > t.header.length;
      const row = (all, tag) => el("tr", {}, all.map((c, i) => el(tag, { style: t.align[i] ? `text-align:${t.align[i]}` : null }, spans(c.tokens))));
      return el("div", { class: "table" }, el("table", {}, el("thead", {}, row(t.header, "th")), el("tbody", {}, t.rows.map((r, i) => row(more(lines[i + 2]) ? cells(lines[i + 2], t.header.length) : r, "td")))));
    }
    default: return el("p", {}, t.raw.trim());
  }
}).flat(9);

const read = (f, text) => { try { return f(); } catch { return [text]; } };

/** What an agent wrote, as elements. `named` has the addresses of files it names. */
export const prose = (text, cls = "", named = null) => el("div", { class: `prose ${cls}`.trim() }, read(() => { whole = text.toLowerCase(); files = named; try { const all = new Reader({ ...how, tokenizer: new Rules() }).lex(text); links = all.links; return blocks(all); } finally { files = null; links = {}; } }, text));
/** One line of it, where there is no place for a list or a heading. */
export const inline = text => (text ? read(() => spans(line(text)), text) : []);
