// As much of a page's elements as `web/dom.js` uses, and no more: a tree whose nodes can be moved, with attributes and text. Nothing here reads markup, and
// a test that would need it to fails, so all that comes out as an element was made as one.
class Node {
  parent: Element | null = null;
  constructor(readonly nodeType: number, readonly nodeName: string) {}
  get nextSibling(): Node | null { const l = this.parent?.childNodes; return l?.[l.indexOf(this) + 1] ?? null; }
  remove() { const l = this.parent?.childNodes; if (l) l.splice(l.indexOf(this), 1); this.parent = null; }
}
class Text extends Node { constructor(public data: string) { super(3, "#text"); } }
class Element extends Node {
  childNodes: Node[] = [];
  readonly kept = new Map<string, string>();
  readonly style: { cssText: string };
  readonly heard = new Map<string, () => void>();
  constructor(readonly localName: string) {
    super(1, localName.toUpperCase());
    const { kept } = this;
    this.style = { get cssText() { return kept.get("style") ?? ""; }, set cssText(v: string) { kept.set("style", v); } };
  }
  get children() { return this.childNodes.filter(n => n instanceof Element); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes.at(-1) ?? null; }
  get attributes() { return [...this.kept].map(([name, value]) => ({ name, value })); }
  get dataset(): Record<string, string | undefined> { return Object.fromEntries([...this.kept].filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5), v])); }
  hasAttribute(k: string) { return this.kept.has(k); }
  getAttribute(k: string) { return this.kept.get(k) ?? null; }
  setAttribute(k: string, v: unknown) { this.kept.set(k, String(v)); }
  removeAttribute(k: string) { this.kept.delete(k); }
  insertBefore(n: Node, at: Node | null) {
    if (at && at.parent !== this) throw Error("the place to insert at is not in this element");
    if (n === at) return;
    n.remove();
    n.parent = this;
    this.childNodes.splice(at ? this.childNodes.indexOf(at) : this.childNodes.length, 0, n);
  }
  addEventListener(what: string, f: () => void) { this.heard.set(what, f); }
  click() { this.heard.get("click")?.(); }
  get textContent() { return wordsIn(this); }
  set textContent(v: string) { for (const n of [...this.childNodes]) n.remove(); this.append(v); }
  append(...all: unknown[]) { for (const n of all) this.insertBefore(n instanceof Node ? n : new Text(String(n)), null); }
}
for (const [k, name] of [["className", "class"], ...["title", "href", "target", "rel", "type", "src", "alt"].map(k => [k, k])] as [string, string][])
  Object.defineProperty(Element.prototype, k, { get() { return this.getAttribute(name) ?? ""; }, set(v) { this.setAttribute(name, v); } });
for (const k of ["innerHTML", "outerHTML"]) Object.defineProperty(Element.prototype, k, { set() { throw Error(`${k} makes markup of text`); } });

export type { Element, Node };
export const element = (tag: string) => new Element(tag);
/** The tree in one line. Text stands in quotes, so an element and words that look like one differ. */
export const drawn = (n: Node): string => (n instanceof Text ? JSON.stringify(n.data) : n instanceof Element ? `<${[n.localName, ...[...n.kept].sort().map(([k, v]) => `${k}=${JSON.stringify(v)}`)].join(" ")}>${n.childNodes.map(drawn).join("")}</>` : "");
export const wordsIn = (n: Node): string => (n instanceof Text ? n.data : n instanceof Element ? n.childNodes.map(wordsIn).join("") : "");
export const within = (n: Node): Element[] => (n instanceof Element ? [n, ...n.childNodes.flatMap(within)] : []);
/** Puts these in the place of the browser's while a test runs. Returns a function that takes them away. */
export function useDom() {
  const was = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: element } });
  return () => { if (was) Object.defineProperty(globalThis, "document", was); else delete (globalThis as { document?: unknown }).document; };
}
