// The cards that ask, as a stack. One is in front, and it stays there until the owner answers it, puts it off or turns to
// another: what comes in goes behind it. An answer begun on a card, the choice, the words and the pictures, is that
// card's own and waits with it. Nothing here touches the page, so the rules can be tried by themselves.

/** Picked when the owner answers in their own words. No option can be called this. */
export const OWN = "\n";

/** What is in the box. `about` is the card that was in front when it was begun; `asks` is what that card asked when an
 * answer was picked, and `changed` says that it asks something else since. */
const nothing = () => ({ chosen: "", text: "", pics: [], about: "", asks: "", changed: false });
const blank = b => !b.text.trim() && !b.pics.length;
const unused = b => blank(b) && !b.chosen;
/** The same card asking something new is a new question. */
const asksOf = c => JSON.stringify([c.question ?? c.why, c.said?.length ?? 0, (c.options ?? []).map(o => [o.label, o.line])]);

export class Stack {
  /** The chat on the screen: a topic's id, "" for the main one. Each has its own card in front. */
  chat = "";
  box = nothing();
  /** Put away in the topic chat on the screen. They ask again when that chat is opened again. */
  hushed = new Set();
  /** Everything open: what waits for a yes, then the questions in the order they are brought. */
  #open = [];
  #front = new Map();
  /** Turned past without an answer: they come up again after the others. Turning back does not count, as the card left
   * that way is the one to go on to. */
  #passed = new Set();
  /** Answered or put off here, and maybe still in what the server said last. */
  #dealt = new Map();
  /** Acts waiting for a yes that were on the screen or in the stack before. */
  #met = new Set();
  /** Answers and words begun and left. An answer belongs to its card in every chat; words to Fetch also to their chat. */
  #begun = new Map();

  /** The card in front, null when nothing asks. `closed`: it is no longer open, and stays because an answer was begun. */
  get card() { return this.#front.get(this.chat) ?? null; }
  /** Which card of how many the one in front is. */
  get place() {
    const all = this.#cards();
    return { at: all.findIndex(c => c.id === this.card?.id) + 1, of: all.length };
  }

  /** What the server says is open now. `holds` are the acts that wait for a yes, each with the chat it is `in`. */
  heard(holds, queue) {
    this.#open = [...holds.map(h => ({ ...h, held: true, options: [] })), ...queue];
    for (const [id, how] of this.#dealt) {
      const c = this.#open.find(c => c.id === id);
      if (!c || (how === "later" && c.later)) this.#dealt.delete(id);
    }
    this.#settle();
  }

  // ---- what the owner does ----

  typed(text) {
    if (blank(this.box) && !this.box.chosen) this.box.about = this.card?.id ?? "";
    this.box.text = text;
  }
  pin(pic) {
    if (unused(this.box)) this.box.about = this.card?.id ?? "";
    this.box.pics = [...this.box.pics, pic];
  }
  unpin(pic) { for (const b of [this.box, ...this.#begun.values()]) b.pics = b.pics.filter(p => p !== pic); }

  /** Picks an answer on the card in front, or lets go of it when it was picked already. */
  choose(label) {
    const c = this.card, b = this.box;
    if (!c || c.closed) return;
    Object.assign(b, { chosen: b.chosen === label ? "" : label, about: c.id, asks: asksOf(c), changed: false });
  }

  /** The next card, or with -1 the one before; the last leads to the first. False when there is no other. */
  turn(step) {
    const all = this.#cards(), at = all.findIndex(c => c.id === this.card?.id);
    if (all.length < 2 || at < 0) return false;
    const next = all[(at + step + all.length) % all.length];
    this.#stash();
    if (step > 0) this.#passed.add(this.card.id);
    this.#bring(next);
    return true;
  }

  /** Brings one card to the front, for a user who asked for that one. False when this chat doesn't have it. */
  to(id) {
    const c = this.#cards().find(c => c.id === id);
    if (c && id !== this.card?.id) { this.#stash(); this.#bring(c); }
    return !!c;
  }

  /** Opens another chat. */
  go(chat) {
    const was = this.card, answering = !!this.box.chosen;
    this.#stash();
    this.hushed.clear();
    this.chat = chat;
    // Someone who looks a topic up while answering its question finds that question there.
    if (answering && was?.topic === chat) this.#front.set(chat, was);
    this.box = this.#take(this.card) ?? nothing();
    this.#settle();
  }

  /** Not now. What was begun waits with it. */
  putOff() {
    const c = this.card;
    if (!c) return;
    this.#stash();
    this.#dealt.set(c.id, "later");
    if (this.chat) this.hushed.add(c.id);
    this.#settle();
  }

  /** What was put away in this chat asks again. */
  recall() {
    this.hushed.clear();
    for (const [id, how] of this.#dealt) if (how === "later") this.#dealt.delete(id);
    this.#settle();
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
    else this.#settle();
    return sent;
  }
  /** Yes or no to an act, or a question closed: it leaves the stack. An answer picked on it goes too; words stay. */
  settled(card) {
    this.#dealt.set(card.id, "answered");
    if (this.card?.id === card.id) this.box.chosen = "";
    for (const [key, b] of [...this.#begun]) if (b.card?.id === card.id) {
      this.#begun.delete(key);
      this.#keep({ ...b, chosen: "" }, b.chat, null);
    }
    this.#settle();
  }
  /** The server is done with a card. One that is still open then asks again. */
  done(id) { this.#dealt.delete(id); this.#settle(); }
  /** What was taken did not go out. An answer is on its card again, and that card in front; words to Fetch are in the box
   * again. Something else begun meanwhile is left alone, and what came back waits its turn. */
  back(sent) {
    const { chat, card, chosen } = sent, free = chat === this.chat && unused(this.box);
    if (chosen) this.#dealt.delete(card.id);
    this.#keep({ ...nothing(), ...sent, asks: card ? asksOf(card) : "" }, chat, chosen ? card : null);
    if (chosen && free && this.#open.some(c => c.id === card.id)) this.#front.set(chat, card);
    this.#settle();
  }

  // ---- over a refresh ----

  /** All that was begun, as plain data; pictures by their id. */
  save() {
    const begun = new Map(this.#begun);
    this.#keep(this.box, this.chat, this.card, begun);
    const slim = c => c && { id: c.id, topic: c.topic, in: c.in, held: c.held, kind: c.kind, question: c.question, why: c.why };
    return { chat: this.chat, front: [...this.#front].map(([chat, c]) => [chat, slim(c)]), passed: [...this.#passed], met: [...this.#met],
      begun: [...begun.values()].map(b => ({ ...b, card: slim(b.card), pics: b.pics.flatMap(p => p.id || []) })).filter(b => !unused(b)) };
  }
  /** Before anything was heard. `pic` makes a picture of its id. The main chat is on the screen. */
  restore(kept, pic) {
    for (const [chat, c] of kept.front ?? []) this.#front.set(chat, c);
    for (const id of kept.passed ?? []) this.#passed.add(id);
    for (const id of kept.met ?? []) this.#met.add(id);
    for (const b of kept.begun ?? []) this.#keep({ ...nothing(), ...b, pics: b.pics.map(pic) }, b.chat, b.card);
    this.box = this.#take(this.card) ?? nothing();
  }

  // ---- how it works ----

  /** The cards of this chat, the one in front among them. One with an answer begun on it does not go by itself. */
  #cards() {
    const chat = this.chat, open = new Set(this.#open.map(c => c.id));
    const here = this.#open.filter(c => !this.#dealt.has(c.id) && (c.held ? c.in === chat : chat ? c.topic === chat && !this.hushed.has(c.id) : !c.later));
    const left = [...this.#begun.values()].filter(b => b.card && (b.chosen ? !chat || b.card.topic === chat : b.chat === chat)).map(b => b.card);
    if (this.card?.closed || (this.card && this.box.chosen)) left.push(this.card);
    for (const c of left) if (!open.has(c.id) && !this.#dealt.has(c.id) && !here.some(h => h.id === c.id)) here.push({ ...c, closed: true });
    return here;
  }

  #settle() {
    const all = this.#cards(), check = all.find(c => c.held && !this.#met.has(c.id));
    for (const c of all) if (c.held) this.#met.add(c.id);
    let next = all.find(c => c.id === this.card?.id);
    // Fetch checking what it was just told comes up at once, but never over an answer or words that were begun.
    if (check && unused(this.box)) next = check;
    this.#bring(next ?? all.find(c => !this.#passed.has(c.id)) ?? all[0] ?? null);
  }

  /** Puts a card in front, with what was begun on it. Words to Fetch that were not put away stay in the box. */
  #bring(card) {
    // An answer never moves on to the next card, whatever took its own away.
    if (this.box.chosen && card?.id !== this.card?.id) this.#stash();
    this.#front.set(this.chat, card);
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
  #stash() {
    this.#keep(this.box, this.chat, this.card);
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
