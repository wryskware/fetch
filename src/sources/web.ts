//! Collect what web chats leave at the relay. Only the ids of items we can let go travel back.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Ask, Store } from "../store/store";
import { KINDS, type Offer } from "../store/types";
import type { Source } from "./types";

type Options = { url: string; token: () => string | null; briefs: string; everyMs?: number; fetch?: typeof fetch };
type Item = { session: string; name: string; at?: number } & ({ ask: Ask } | { report: { text: string; urgent: boolean; offer?: Offer } });
const line = (s = "") => Bun.stripANSI(s).replace(/\s+/g, " ").replace(/[\x00-\x1f\x7f-\x9f]/g, "").trim();
const fields = ["service", "chat", "at", "priority", "text", "question", "kind", "pick", "why", "title", "brief", "folder", "to"] as const;

/** Keep ordinary ids readable. An odd id cannot name a path or collide with a cleaned-up neighbour. */
function fileName(id: string) {
  return /^[a-zA-Z0-9_-]{1,100}$/.test(id) ? id : "item." + new Bun.CryptoHasher("sha256").update(id).digest("hex");
}

/** Check the whole item before making even its topic. Only a chore may leave out the choices. */
function read(raw: Record<string, unknown>, doc: string): Item | undefined {
  if (fields.some(k => raw[k] !== undefined && typeof raw[k] !== "string")) return;
  if (raw.options !== undefined && !(Array.isArray(raw.options) && raw.options.every(s => typeof s === "string"))) return;
  const r = raw as Partial<Record<typeof fields[number], string>> & { options?: string[] };
  const service = line(r.service).slice(0, 40), chat = line(r.chat).slice(0, 120);
  const priority = line(r.priority), at = Date.parse(r.at ?? "");
  if (!service || !["", "low", "normal", "high"].includes(priority)) return;
  const from = { session: service + ":" + (chat || "unnamed"), name: chat || service, at: Number.isFinite(at) ? at : undefined };
  const urgent = priority === "high";
  if (raw.tool === "report") {
    const text = r.text?.replaceAll("\r\n", "\n").trim();
    if (text && text.length <= 4000) return { ...from, report: { text, urgent } };
  }
  if (raw.tool === "handoff") {
    const title = line(r.title), brief = r.brief?.replaceAll("\r\n", "\n");
    const folder = line(r.folder), to = line(r.to);
    if (!title || [...title].length > 80 || !brief?.trim() || brief.length > 50_000 || folder.length > 200 || to.length > 200) return;
    const text = [`Handoff of ${title}`, folder && `Folder: ${folder}`, to && `To: ${to}`].filter(Boolean).join("\n");
    return { ...from, report: { text, urgent, offer: { title, doc, brief } } };
  }
  if (raw.tool !== "ask") return;
  const question = line(r.question), requested = line(r.kind), kind = KINDS.find(k => k === requested);
  if (!kind || !question || question.length > 500 || (kind === "approval" && priority && !urgent)) return;
  const choices = r.options ?? [];
  if (choices.length > 9 || (!choices.length && kind !== "chore")) return;
  const options = choices.map(s => {
    const text = line(s), split = text.indexOf(":");
    return split > 0 && split <= 40 ? { label: text.slice(0, split).trim(), line: text.slice(split + 1).trim() } : { label: text, line: "" };
  });
  const labels = options.map(o => o.label.toLowerCase()), pick = line(r.pick), why = line(r.why);
  if (labels.includes("") || new Set(labels).size !== labels.length) return;
  const choice = options[labels.indexOf(pick.toLowerCase())];
  if (options.length ? !choice || !why : pick || why) return;
  // A chat cannot tell us what its question blocks. Only approval requires immediate attention.
  const text = question + "\nA web chat cannot read answers.";
  return { ...from, ask: { kind, text, options, pick: choice ? { label: choice.label, why } : null, urgent: kind === "approval" } };
}

/** Rename a fresh private file so a retry cannot follow a link or expose a partial brief. */
function save(briefs: string, { doc, brief }: Offer) {
  mkdirSync(briefs, { recursive: true, mode: 0o700 });
  const tmp = doc + "." + crypto.randomUUID();
  try {
    writeFileSync(tmp, brief, { mode: 0o600, flag: "wx" });
    renameSync(tmp, doc);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") rmSync(tmp, { force: true });
    throw e;
  }
}

/** If an acknowledgement is lost, the next pull finds the id alongside the words it brought. */
function take(store: Store, briefs: string, id: string, item: Item) {
  store.db.change(() => {
    const taken = store.kept("web:taken", [] as string[]);
    if (taken.includes(id)) return;
    const { session, name, at } = item;
    // On the first sighting, seen makes a topic with the chat's name.
    const agent = store.seen({ provider: "web", session, name, tools: "" });
    const done = "ask" in item ? store.ask(agent.id, item.ask, undefined, at) : store.report(agent.id, item.report, undefined, at);
    if (!done.ok) throw Error();
    store.keep("web:taken", [...taken, id].slice(-500));
    if ("report" in item && item.report.offer) save(briefs, item.report.offer);
  });
}

/** Count bytes as they arrive, even on compressed replies or ones without a length. */
async function request(send: typeof fetch, signal: AbortSignal, url: string, token: string, ids?: string[]) {
  const limit = 5 * 1024 * 1024;
  const response = await send(url + (ids ? "/ack" : "/pull"), {
    method: ids ? "POST" : "GET", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    headers: { authorization: "Bearer " + token, ...(ids && { "content-type": "application/json" }) },
    body: ids ? JSON.stringify({ ids }) : undefined,
  });
  if (!response.ok || Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw Error();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) for await (const bytes of response.body) {
    size += bytes.byteLength;
    if (size > limit) throw Error();
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString();
}

export const web = ({ url, token, briefs, everyMs = 30_000, fetch: send = fetch }: Options): Source => ({
  name: "web",
  start({ signal, log, store }) {
    if (signal.aborted) return;
    const base = url.replace(/\/+$/, "");
    let timer: Timer, delay = everyMs;
    async function pull(key: string) {
      const { protocol, hostname } = new URL(base);
      if (protocol !== "https:" && !(protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(hostname))) throw Error();
      const { items } = JSON.parse(await request(send, signal, base, key));
      if (!Array.isArray(items) || items.length > 100) throw Error();
      const ids = new Set<string>();
      let failed = false;
      for (const raw of items) {
        if (signal.aborted) return;
        const id = raw?.id;
        if (typeof id !== "string" || !id || ids.has(id)) continue;
        const name = fileName(id);
        const item = read(raw, join(briefs, name + ".md"));
        if (!item) log("web: malformed item " + (name.includes(key) ? "[redacted]" : name));
        else {
          try { take(store, briefs, id, item); }
          catch { failed = true; continue; }
        }
        ids.add(id);
      }
      if (ids.size && !signal.aborted) await request(send, signal, base, key, [...ids]);
      if (failed) throw Error();
    }
    async function poll() {
      try {
        const key = token();
        if (key) await pull(key);
        delay = everyMs;
      } catch {
        if (signal.aborted) return;
        if (delay === everyMs) log("web: could not collect from the relay");
        delay = Math.min(600_000, delay * 2);
      }
      if (!signal.aborted) timer = setTimeout(poll, delay);
    }
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    void poll();
  },
});
