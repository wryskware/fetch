// The cards that wait, as a stack: what asks, and under it what agents reported. One is in front, and it stays there until the
// owner answers it, puts it away, snoozes it or turns to another: what comes in goes behind it. Only a question goes on top of a
// report, once nothing is being written there. An answer begun on a card, the choice, the words and the pictures, is that
// card's own and waits with it. Nothing here touches the page, so the rules can be tried by themselves.
import { fold, holds, idsOf } from "./fold.js";

/** Picked when the owner answers in their own words. No option can be called this. */
export const OWN = "\n";

/** What is in the box. `about` is the card that was in front when it was begun; `asks` is what that card asked when an
 * answer was picked, and `changed` says that it asks something else since. */
const nothing = () => ({ chosen: "", text: "", pics: [], about: "", asks: "", changed: false });
const blank = b => !b.text.trim() && !b.pics.length;
const unused = b => blank(b) && !b.chosen;
/** The same card asking something new is a new question. */
const asksOf = c => JSON.stringify([c.question ?? c.text ?? c.why, c.said?.length ?? 0, (c.options ?? []).map(o => [o.label, o.line])]);

/** Whether it stands in this topic's chat: its own, and that of the planning thread it is a piece of. */
export const of = (c, chat) => c.topic === chat || c.plan === chat;
/** A question that time brought back is new again. */
const askOf = c => `${c.id} ${c.back ?? 0}`;

export class Stack {
  /** The chat on the screen: a topic's id, "" for the main one. Each has its own card in front. */
  chat = "";
  box = nothing();
  /** Minimized: none is in front, and what is typed is for Fetch, until the owner opens the stack again. In a chat with a direct talk that is so from the
   * start and only there: the talk is what the owner reads. */
  get small() { return this.#talks.get(this.chat) ?? this.#small; }
  set small(v) { if (this.#talks.has(this.chat)) this.#talks.set(this.chat, v); else this.#small = v; }
  #small = false;
  /** The chats with a direct talk, and whether the stack is minimized there. */
  #talks = new Map();
  /** Maximized: the card in front fills the window, and so does the next one the owner turns to or that comes after it. It ends with the last card, in another
   * chat, and once words go to Fetch, as its reply is in the chat underneath. */
  large = false;
  /** In a direct talk a question is no card: it stands in the talk. This is the one there that an answer was picked for, and the box is for it until that goes out
   * or is let go of. */
  #picked = null;
  /** A snoozed card the owner looks at. It is one of the stack for as long as it is in front. */
  #looked = "";
  /** How it was before that. */
  #before = { front: null, small: false };
  /** Everything open: what waits for a yes, then the questions and then the reports, in the order they are brought. */
  #open = [];
  #front = new Map();
  /** Turned past without an answer: they come up again after the others. Turning back does not count, as the card left
   * that way is the one to go on to. */
  #passed = new Set();
  /** What asked when the owner turned to a report: that does not come up over it. */
  #seen = new Set();
  /** Answered or put off here, and maybe still in what the server said last: each question and report, `how`, and `on` which card. */
  #dealt = new Map();
  /** Acts waiting for a yes that were on the screen or in the stack before. */
  #met = new Set();
  /** Answers and words begun and left. An answer belongs to its card in every chat; words to Fetch also to their chat. */
  #begun = new Map();

  /** The card in front, null when nothing asks. `closed`: it is no longer open, and stays because an answer was begun. */
  get card() { return this.#picked ?? (this.small ? null : this.#front.get(this.chat) ?? null); }
  /** Whether what is in the box answers a question that stands in the talk, not on a card. */
  get inTalk() { return !!this.#picked; }
  /** The questions that stand in the talk of this chat. One that is snoozed is in none, and comes as a card to whoever looks at it. */
  get asked() { return this.#talks.has(this.chat) ? this.#open.filter(c => this.#stands(c) && !c.later && !this.#dealt.has(c.id)) : []; }
  #stands(c) { return this.#talks.has(this.chat) && !c.report && !c.held && !c.closed && of(c, this.chat); }
  /** Which card of how many the one in front is. Those that are snoozed don't count: one that is looked at is at 0. */
  get place() {
    const all = this.#cards().filter(c => !c.later);
    return { at: all.findIndex(c => c.id === this.card?.id) + 1, of: all.length };
  }
  /** How many there are to turn to. */
  get behind() { return this.after.length; }
  /** Those, the next one first. */
  get after() {
    const all = this.card ? this.#cards() : [], at = all.findIndex(c => c.id === this.card?.id);
    return [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))];
  }
  /** The reports of this chat that can be put away together: not those with a reply begun on them. */
  get reports() { return this.#cards("").filter(c => c.report && !c.closed && !this.#begun.has(c.id) && !(this.box.chosen && c.id === this.card?.id)); }
  /** Whether it is on a card of this chat now, in front or not. */
  has(id) { return this.#cards().some(c => holds(c, id)); }
  /** What is minimized: how many, and the one that will be in front. An act of Fetch's own goes first, as it is about what was just said. */
  get folded() {
    const all = this.small ? this.#cards() : [];
    return { of: all.length, cards: all, tells: all.length > 0 && all.every(c => c.report), first: all.find(c => c.held) ?? this.#next(all) };
  }

  /** What the server says is open now. `acts` wait for a yes, each with the chat it is `in`. While the owner is `reading`, the report in front stays
   * as it is, and a newer one of its agent is the next card; else it is on top of that one when the owner comes back. */
  heard(acts, queue, reports = [], reading = false) {
    const all = [...acts, ...queue, ...reports];
    for (const [id, { how }] of this.#dealt) {
      const c = all.find(c => c.id === id);
      if (!c || (how === "later" && c.later)) this.#dealt.delete(id);
    }
    const now = this.card, kept = [...this.#begun.values()].map(b => b.card).concat(reading || !unused(this.box) ? now : []).filter(c => c?.report).map(idsOf);
    this.#open = [...acts.map(h => ({ ...h, held: true, options: [] })), ...queue, ...fold(reports.map(r => ({ ...r, report: true })), kept, r => this.#dealt.get(r.id)?.on)];
    if (this.#picked) this.#again(this.#open.find(c => c.id === this.#picked.id && !c.later));
    const asks = new Set(this.#open.map(askOf));
    for (const key of this.#seen) if (!asks.has(key)) this.#seen.delete(key);
    this.#settle();
  }

  /** The question in the talk that is being answered, as it is now. When it is gone, the words written for it stay in the box and are the talk's; when it
   * asks something new, they are still for it and the option isn't. */
  #again(c) {
    const b = this.box, same = c && b.asks === asksOf(c);
    this.#picked = c ?? null;
    if (same) return;
    const own = !!c && (b.chosen === OWN || !blank(b));
    // `about` stays with it, so that the talk can say on the question why nothing is picked any more.
    Object.assign(b, { chosen: own ? OWN : "", about: c?.id ?? "", asks: c ? asksOf(c) : "", changed: !!c });
    if (!own) this.#picked = null;
  }

  /** In which chats the owner talks to the agent directly. */
  talk(chats) {
    const off = this.#picked;
    // Where the stack is minimized once the talk is over, a reply that was begun waits on its card.
    if (!off && this.box.chosen && this.#small && this.#talks.has(this.chat) && !chats.includes(this.chat)) this.#stash();
    if (off && !chats.includes(this.chat)) { this.#stash(); this.#picked = null; this.#front.set(this.chat, off); }
    for (const c of [...this.#talks.keys()]) if (!chats.includes(c)) this.#talks.delete(c);
    for (const c of chats) if (!this.#talks.has(c)) {
      if (c === this.chat && this.card) { if (this.box.chosen) this.#stash(); this.#looked = ""; }
      this.#talks.set(c, true);
    }
    this.#settle();
  }
  /** An answer that was begun for a question of this talk is in the box again: this one, or else the last that was put aside. Words for the talk that are there go first, or Enter
   * would send an answer in their place. */
  #goOn(id) {
    if (!id && !unused(this.box)) return;
    const at = id ?? [...this.#begun.keys()].findLast(k => this.#begun.get(k).chosen && this.asked.some(q => q.id === k)), c = this.#begun.get(at)?.chosen && this.asked.find(q => q.id === at);
    if (!c) return;
    this.#stash();
    this.#looked = "";
    this.#picked = c;
    this.small = true;
    this.large = false;
    this.box = this.#take(c);
    this.#again(c);
  }

  // ---- what the owner does ----

  typed(text) {
    if (blank(this.box) && !this.box.chosen) this.box.about = this.card?.id ?? "";
    this.box.text = text;
    this.#free();
  }
  pin(pic) {
    if (unused(this.box)) this.box.about = this.card?.id ?? "";
    this.box.pics = [...this.box.pics, pic];
  }
  unpin(pic) {
    for (const b of [this.box, ...this.#begun.values()]) b.pics = b.pics.filter(p => p !== pic);
    this.#free();
  }
  /** What was begun over a report was let go of: a question that waited for that comes up. */
  #free() {
    const now = this.card, next = now?.report && unused(this.box) ? this.#next(this.#cards()) : now;
    if (next && next.id !== now.id) this.#bring(next);
  }

  /** Picks an answer on the card in front, or lets go of it when it was picked already. */
  choose(label) {
    if (this.#picked) return this.answer(this.#picked.id, label);
    const c = this.card, b = this.box;
    if (!c || c.closed) return;
    Object.assign(b, { chosen: b.chosen === label ? "" : label, about: c.id, asks: asksOf(c), changed: false });
    this.#free();
  }

  /** Picks an answer to a question in the talk, or lets go of it when it was picked already. What was typed before goes along with it, and stays when it is let
   * go of. Cards are out of the way meanwhile. False when the talk has no such question. */
  answer(id, label) {
    const c = this.asked.find(c => c.id === id);
    if (!c) return false;
    if (this.#picked?.id !== id) {
      if (this.box.chosen) this.#stash();
      this.#looked = "";
      this.#picked = null;
      this.small = true;
      this.large = false;
      if (unused(this.box)) this.box = this.#take(c) ?? nothing();
      this.box.chosen = "";
    }
    const b = this.box, chosen = b.chosen === label ? "" : label;
    Object.assign(b, { chosen, about: chosen ? c.id : "", asks: chosen ? asksOf(c) : "", changed: false });
    this.#picked = chosen ? c : null;
    this.#settle();
    return true;
  }

  /** The next card, or with -1 the one before; the last leads to the first. False when there is no other. */
  turn(step) {
    const all = this.#cards(), at = all.findIndex(c => c.id === this.card?.id);
    if (all.length < 2 || at < 0) return false;
    const next = all[(at + step + all.length) % all.length];
    this.#stash();
    if (step > 0) this.#passed.add(this.card.id);
    this.#chosen(next, all);
    return true;
  }

  /** Brings one card to the front, for a user who asked for that one or for a report on it, also a snoozed one. False when this chat doesn't have it. */
  to(id) {
    const c = this.#cards(id).find(c => holds(c, id));
    if (!c) return false;
    if (c.id === this.card?.id) return true;
    if (c.later) {
      if (!this.#looked) this.#before = { front: this.#front.get(this.chat) ?? null, small: this.small };
      this.#looked = c.id;
    }
    this.#stash();
    this.#picked = null;
    this.small = false;
    this.#chosen(c, this.#cards());
    return true;
  }
  /** The owner's own turn to a card. When it is a report, what asks now is no reason to take it away again. */
  #chosen(card, all) {
    if (card.report) for (const c of all) if (!c.report) this.#seen.add(askOf(c));
    this.#bring(card);
  }

  maximize() { this.large = !!this.card && !this.#picked; }
  restoreSize() { this.large = false; }

  /** Out of the way for a moment. An answer begun waits on its card; words for Fetch stay in the box. */
  minimize() {
    if (!this.card || this.#picked) return;
    if (this.box.chosen) this.#stash();
    this.#looked = "";
    this.small = true;
    this.#settle();
  }
  open() {
    const { first } = this.folded;
    if (this.#picked) { this.#stash(); this.#picked = null; }
    this.small = false;
    if (first) this.#chosen(first, this.#cards());
  }

  /** Opens another chat. */
  go(chat) {
    const was = this.card, answering = !!this.box.chosen;
    this.#stash();
    this.#picked = null;
    if (this.#looked) this.#asBefore();
    this.chat = chat;
    this.large = false;
    // Someone who looks a topic up while answering its question finds that question there.
    if (answering && was && of(was, chat) && !this.asked.some(c => c.id === was.id)) this.#front.set(chat, was);
    this.box = this.#take(this.card) ?? nothing();
    this.#goOn(answering && was ? was.id : undefined);
    this.#settle();
  }

  /** Not now: it is snoozed, in every chat. What was begun waits with it. */
  putOff(c = this.card) {
    if (!c) return;
    if (this.#stands(c) && !c.later) {
      if (this.#picked?.id === c.id) { this.#stash(true); this.#picked = null; }
      this.#deal(c, "later");
      return this.#settle();
    }
    this.#stash(true);
    this.#deal(c, "later");
    if (c.later) this.#asBefore();
    this.#settle();
  }
  /** A snoozed card that was only looked at goes back to the others. */
  leave() {
    if (!this.card?.later) return;
    this.#stash();
    this.#asBefore();
    this.#settle();
  }
  #asBefore() {
    this.#looked = "";
    this.#front.set(this.chat, this.#before.front);
    this.small = this.#before.small;
  }

  /** Lets go of a card that is no longer open. The words written for it stay in the box and are words to Fetch now. */
  letGo() {
    if (!this.card?.closed) return;
    Object.assign(this.box, { chosen: "", changed: false });
    this.#front.delete(this.chat);
    this.#settle();
  }

  /** Takes what is in the box to send it. With an answer picked it goes to the card in front, which leaves the stack;
   * else the words go to Fetch, with that card only if it was there when they were begun. */
  take() {
    const { chosen, text, pics, about } = this.box, card = this.card;
    const sent = { chat: this.chat, card, chosen, text, pics, about: card && about === card.id ? about : "" };
    this.box = nothing();
    if (chosen) this.settled(card);
    else { this.large = false; this.#settle(); }
    return sent;
  }
  /** Yes or no to an act, a question closed, or a report put away: it leaves the stack. An answer picked on it goes too; words stay. */
  settled(card) {
    this.#deal(card, "answered");
    if (this.card?.id === card.id) this.box.chosen = "";
    if (this.#picked?.id === card.id) this.#picked = null;
    for (const [key, b] of [...this.#begun]) if (b.card?.id === card.id) {
      this.#begun.delete(key);
      this.#keep({ ...b, chosen: "" }, b.chat, null);
    }
    this.#settle();
  }
  /** The server is done with a card. One that is still open then asks again. */
  done(...ids) { for (const id of ids) this.#dealt.delete(id); this.#settle(); }
  /** What was taken did not go out. An answer is on its card again, and that card in front; words to Fetch are in the box
   * again. Something else begun meanwhile is left alone, and what came back waits its turn. */
  back(sent) {
    const { chat, card, chosen } = sent, free = chat === this.chat && unused(this.box);
    if (chosen) for (const id of idsOf(card)) this.#dealt.delete(id);
    this.#keep({ ...nothing(), ...sent, asks: card ? asksOf(card) : "" }, chat, chosen ? card : null);
    if (chosen && free && this.#open.some(c => c.id === card.id)) this.asked.some(c => c.id === card.id) ? this.#goOn(card.id) : this.#front.set(chat, card);
    this.#settle();
  }

  // ---- over a refresh ----

  /** All that was begun, as plain data; pictures by their id. */
  save() {
    const begun = new Map(this.#begun), front = new Map(this.#front), looks = !!this.#looked;
    if (looks) front.set(this.chat, this.#before.front);
    this.#keep(this.box, this.chat, this.card, begun);
    const small = looks ? this.#before.small : this.small, talks = new Map(this.#talks);
    if (talks.has(this.chat)) talks.set(this.chat, small);
    const slim = c => c && { id: c.id, topic: c.topic, in: c.in, held: c.held, report: c.report, kind: c.kind, question: c.question, text: c.text, why: c.why, ...(c.report && { with: idsOf(c).slice(1) }) };
    return { chat: this.chat, small: talks.has(this.chat) ? this.#small : small, talks: [...talks], front: [...front].map(([chat, c]) => [chat, slim(c)]), passed: [...this.#passed], met: [...this.#met], seen: [...this.#seen],
      begun: [...begun.values()].map(b => ({ ...b, card: slim(b.card), pics: b.pics.flatMap(p => p.id || []) })).filter(b => !unused(b)) };
  }
  /** Before anything was heard. `pic` makes a picture of its id. The main chat is on the screen. */
  restore(kept, pic) {
    this.#small = !!kept.small;
    this.#talks = new Map(kept.talks ?? []);
    for (const [chat, c] of kept.front ?? []) this.#front.set(chat, c);
    for (const id of kept.passed ?? []) this.#passed.add(id);
    for (const id of kept.met ?? []) this.#met.add(id);
    for (const key of kept.seen ?? []) this.#seen.add(key);
    for (const b of kept.begun ?? []) this.#keep({ ...nothing(), ...b, pics: b.pics.map(pic) }, b.chat, b.card);
    this.box = this.#take(this.card) ?? nothing();
  }

  // ---- how it works ----

  #deal(card, how) { for (const id of idsOf(card)) this.#dealt.set(id, { how, on: card.id }); }

  /** The cards of this chat, the one in front among them, and a snoozed one that is looked at. One with an answer begun on it does not go by itself. */
  #cards(looked = this.#looked) {
    const chat = this.chat, open = new Set(this.#open.map(c => c.id));
    const here = this.#open.filter(c => !this.#dealt.has(c.id) && (c.held ? c.in === chat : !chat || of(c, chat)) && (c.later ? !!looked && holds(c, looked) : !this.#stands(c)));
    const left = [...this.#begun.values()].filter(b => b.card && (b.chosen ? !chat || of(b.card, chat) : b.chat === chat)).map(b => b.card);
    if (!this.#picked && (this.card?.closed || (this.card && this.box.chosen))) left.push(this.card);
    for (const c of left) if (!open.has(c.id) && !this.#dealt.has(c.id) && !here.some(h => h.id === c.id)) here.push({ ...c, closed: true });
    return here;
  }

  #settle() {
    // The box is for a question in the talk, and no card comes up meanwhile.
    if (this.#picked) return;
    const all = this.#cards(), check = all.find(c => c.held && !this.#met.has(c.id));
    for (const c of all) if (c.held) this.#met.add(c.id);
    // Minimized, it opens for that, and once nothing asks any more: then the next one comes up as ever.
    if ((check && unused(this.box)) || (!this.#talks.has(this.chat) && !(all.length || this.#open.some(c => !c.later && !this.#dealt.has(c.id))))) this.small = false;
    // In a direct talk the next one that comes is minimized again.
    else if (this.#talks.has(this.chat) && !all.length) { if (this.box.chosen) this.#stash(); this.small = true; }
    if (this.small) {
      this.large = false;
      if (unused(this.box)) this.box = this.#take(null) ?? (this.box.changed ? this.box : nothing());
      return;
    }
    // Fetch checking what it was just told comes up at once, but never over an answer or words that were begun.
    this.#bring((check && unused(this.box) && check) || this.#next(all));
  }
  /** The one to be in front: the one that is, unless it is a report with nothing begun on it and something new asks. Then what
   * asks, those turned past last, and then the reports. */
  #next(all) {
    const was = this.#front.get(this.chat)?.id, now = was && all.find(c => holds(c, was)), asks = all.filter(c => !c.report), news = c => !c.closed && !this.#seen.has(askOf(c));
    if (now && !(now.report && !now.closed && (this.small || unused(this.box)) && asks.some(news))) return now;
    const open = all.filter(c => c.id !== now?.id), fresh = c => !this.#passed.has(c.id);
    return (now ? asks.find(news) : asks.find(fresh) ?? asks.find(news)) ?? open.find(fresh) ?? open[0] ?? null;
  }

  /** Puts a card in front, with what was begun on it. Words to Fetch that were not put away stay in the box. */
  #bring(card) {
    // An answer never moves on to the next card, whatever took its own away.
    if (this.box.chosen && card?.id !== this.card?.id) this.#stash();
    this.#front.set(this.chat, card);
    if (!card) this.large = false;
    // Another one that is back at the same time can have joined it.
    this.#looked = this.#looked && card && holds(card, this.#looked) ? card.id : "";
    if (card) this.#passed.delete(card.id);
    if (unused(this.box)) this.box = this.#take(card) ?? nothing();
    const b = this.box;
    if (!card || !b.chosen || card.closed || b.asks === asksOf(card)) return;
    // It asks something new. Words still go to this card; an option picked for the old question does not.
    Object.assign(b, { chosen: b.chosen === OWN || !blank(b) ? OWN : "", asks: asksOf(card), changed: true });
  }

  #key(b, chat, card) { return b.chosen && card ? card.id : `${chat}\n${card?.id ?? ""}`; }
  #keep(b, chat, card, into = this.#begun) {
    if (unused(b)) return;
    const key = this.#key(b, chat, card), old = into.get(key);
    into.set(key, { ...b, chat, card, ...(old && { text: [old.text, b.text].filter(t => t.trim()).join("\n"), pics: [...old.pics, ...b.pics] }) });
  }
  /** Puts what is in the box with the card in front. `goes`: that card won't be back soon, so words that aren't about it stay with the chat. */
  #stash(goes = !!this.card?.later) {
    const c = this.card, { chosen, about } = this.box;
    this.#keep(this.box, this.chat, goes && !chosen && about !== c?.id ? null : c);
    this.box = nothing();
  }
  #take(card) {
    // On the card, beside it in this chat, or with none there: such words come up wherever the box is free.
    for (const key of [card?.id, `${this.chat}\n${card?.id ?? ""}`, `${this.chat}\n`]) {
      const b = key !== undefined && this.#begun.get(key);
      if (!b) continue;
      this.#begun.delete(key);
      const { chosen, text, pics, about, asks, changed } = b;
      return { chosen, text, pics, about, asks, changed };
    }
    return null;
  }
}
