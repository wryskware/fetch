// Calls the user when something comes: a notification of the browser's, a sound, or both. What for is in `alerts.js`. Several tabs may be open. They agree
// through the browser's locks, which end with the tab that holds them: each says so which chat is looked at in it, and whether it can sound.
import { arrived, choicesFrom, over, placeOf, pressing, seenIn, standing, wanted, wording } from "./alerts.js";
import { isPhone, phone } from "./phone.js";

const CHOICES = "alerts", TOLD = "alerted", LOOK = "fetch looks at ", SOUND = "fetch can sound";
/** What comes this close together is one call. */
const GATHER = 600;
/** By then a tab that was left the call has made it, or is gone. */
const LEFT = 4000;

/** Two notes up: something needs you. One low one: something is finished. */
const NOTES = { needs: [[659.3, 0], [987.8, .13]], done: [[392, 0]] };
const LONG = .9;

/** `view()` is the page's state, `chat()` the chat on the screen, `visit(place)` goes there, `ask(path, body)` asks Fetch, `tell(on)` lets Fetch know whether this page calls for questions. */
export function alarm({ view, chat, titleOf, visit, ask, tell }) {
  // A phone shows none for a page itself. There Fetch sends them, and this page only says what for.
  const far = isPhone(navigator) ? phone({ ask, key: () => view()?.push?.key }) : null;
  let choices = choicesFrom(localStorage.getItem(CHOICES)), broken = false, sent = false, due = [], timer = 0;
  const watchers = new Set(), shown = new Map(), between = new BroadcastChannel("fetch looks");

  // ---- the two ways ----

  /** "granted", "denied" or "default" as the browser says, "none" when it can't do it, and on a phone what is missing there. */
  const leave = () => (far?.missing ? far.missing : broken || typeof Notification === "undefined" ? "none" : Notification.permission);
  let audio = null, awake = false, resting = 0;
  /** Browsers let a page sound only once it was clicked or typed in. Asked for at every such moment until it worked. */
  function wake() {
    if (awake || !choices.sound || typeof AudioContext === "undefined") return;
    if (!audio) { audio = new AudioContext(); audio.addEventListener("statechange", woke); }
    audio.resume().catch(() => {});
    woke();
  }
  function woke() {
    if (awake || audio.state !== "running") return;
    awake = true;
    rest();
    changed();
  }
  /** An open one that plays nothing would keep the computer's sound at work. */
  function rest() { clearTimeout(resting); resting = setTimeout(() => audio.suspend().catch(() => {}), (LONG + .6) * 1000); }
  async function play(kind, after = 0) {
    if (!audio) return;
    clearTimeout(resting);
    await audio.resume();
    const soft = new BiquadFilterNode(audio, { type: "lowpass", frequency: 2400 }), from = audio.currentTime + .03 + after;
    soft.connect(audio.destination);
    for (const [pitch, at] of NOTES[kind]) for (const [times, loud] of [[1, .11], [2, .025]]) {
      const note = new OscillatorNode(audio, { frequency: pitch * times }), level = new GainNode(audio, { gain: 0 }), t = from + at;
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(loud, t + .012);
      level.gain.exponentialRampToValueAtTime(.0001, t + LONG - .2);
      note.connect(level).connect(soft);
      note.start(t);
      note.stop(t + LONG - .15);
    }
    setTimeout(rest, after * 1000);
  }
  function notify(list, silent) {
    const { title, body } = wording(list, titleOf), place = placeOf(list);
    const n = popUp(title, { body, silent }, () => visit(place));
    if (!n) return;
    shown.set(n, list);
    n.addEventListener("close", () => shown.delete(n));
  }
  function popUp(title, how, does = () => {}) {
    try {
      const n = new Notification(title, how);
      n.addEventListener("click", () => { window.focus(); n.close(); does(); });
      return n;
    } catch { broken = true; changed(); return null; } // Some browsers have it by name only.
  }

  // ---- between the tabs ----

  /** Holds a lock until the function it gives back is called, or the tab ends. */
  function hold(name) {
    const { promise, resolve } = Promise.withResolvers();
    navigator.locks.request(name, { mode: "shared" }, () => promise).catch(() => {});
    return resolve;
  }
  let looked = null, lookAway = null, soundless = null;
  /** Which chat is looked at in this tab, null for none. */
  function look() {
    const now = document.visibilityState === "visible" && document.hasFocus() ? chat() : null;
    if (now === looked) return;
    lookAway?.();
    looked = now;
    lookAway = now === null ? null : hold(LOOK + now);
    if (now !== null) { between.postMessage(now); sweep([now]); }
  }
  between.addEventListener("message", e => sweep([e.data]));
  /** Takes away the notifications that have done their work. */
  function sweep(looks) {
    if (!view()) return;
    if (far && choices.notify) far.sweep(list => over(list, view(), looks)).catch(() => {});
    for (const [n, list] of shown) if (over(list, view(), looks)) { shown.delete(n); n.close(); }
  }

  const told = () => { try { return JSON.parse(localStorage.getItem(TOLD)) ?? []; } catch { return []; } };
  /** One tab at a time, so that each thing is told by one of them, once. */
  const call = (left = null) => navigator.locks.request("fetch calls", async () => {
    const had = new Set(told()), list = standing(left ?? due.splice(0), view()).filter(x => wanted(x, choices) && !had.has(x.told ?? x.id));
    const notes = !far && choices.notify && leave() === "granted", sounds = choices.sound && awake;
    if (!list.length || (!notes && !sounds)) return;
    look();
    const held = (await navigator.locks.query()).held.map(l => l.name), looks = [...held.filter(n => n.startsWith(LOOK)).map(n => n.slice(LOOK.length)), ...(looked === null ? [] : [looked])];
    const loud = list.filter(x => !looks.some(chat => seenIn(x, chat)));
    // Another tab can sound and this one can't: that one does both.
    if (!left && loud.length && choices.sound && !sounds && held.includes(SOUND)) return void setTimeout(() => call(list).catch(() => {}), LEFT);
    localStorage.setItem(TOLD, JSON.stringify([...had, ...list.flatMap(x => (x.told ? [x.id, x.told] : [x.id]))].slice(-500)));
    if (!loud.length) return;
    if (notes) notify(loud, sounds);
    if (sounds) await play(loud.some(pressing) ? "needs" : "done").catch(() => {});
  });

  // ---- what the settings show ----

  function changed() {
    if (choices.sound && awake) soundless ??= hold(SOUND); else { soundless?.(); soundless = null; }
    const on = !far && choices.questions && ((choices.notify && leave() === "granted") || (choices.sound && awake));
    if (on !== sent) tell(sent = on);
    for (const f of watchers) f();
  }
  function set(some) {
    choices = { ...choices, ...some };
    localStorage.setItem(CHOICES, JSON.stringify(choices));
    if (far && choices.notify && !("notify" in some)) far.on(choices).catch(() => {});
    wake();
    changed();
  }
  /** Asks the browser for leave when it was never asked. */
  async function mayNotify() {
    if (leave() === "default") await Notification.requestPermission().catch(() => {});
    changed();
    return leave() === "granted";
  }

  addEventListener("storage", e => { if (e.key === CHOICES) { choices = choicesFrom(e.newValue); wake(); changed(); } });
  for (const what of ["pointerdown", "pointerup", "keydown", "click"]) addEventListener(what, wake, { capture: true, passive: true });
  for (const what of ["focus", "blur"]) addEventListener(what, look);
  document.addEventListener("visibilitychange", look);
  // A click on one that is left behind would lead nowhere.
  addEventListener("pagehide", () => { for (const n of shown.keys()) n.close(); });
  navigator.permissions?.query({ name: "notifications" }).then(p => p.addEventListener("change", changed)).catch(() => {});
  wake();

  return {
    get choices() { return choices; },
    leave, set, look,
    watch: f => watchers.add(f),
    /** The state of the page changed. */
    heard(before, now) {
      look();
      sweep(looked === null ? [] : [looked]);
      const news = arrived(before, now);
      if (!news.length) return;
      due.push(...news);
      timer ||= setTimeout(() => { timer = 0; call().catch(() => {}); }, GATHER);
    },
    /** A new connection, for which Fetch takes it that this page doesn't call. */
    connected() {
      sent = false;
      changed();
      // The browser may have been given another address meanwhile, or Fetch have lost the old one.
      if (far && choices.notify && leave() === "granted") far.on(choices).catch(() => {});
    },
    /** Whether they come while the page is closed, too: by way of a phone's maker. */
    far: far && { stays: far.stays },
    /** Says whether it went on. */
    async notifications(on) {
      if (far) {
        if (on && (far.missing || !(await far.leave()))) return changed(), false;
        await (on ? far.on(choices) : far.off());
        set({ notify: on });
        return true;
      }
      const may = !on || (await mayNotify()); if (may) set({ notify: on }); return may;
    },
    async tryNotification() {
      if (far) { if (choices.notify) await far.trial(choices); return choices.notify; }
      return (await mayNotify()) && !!popUp("This is how Fetch calls you", { body: "A click on it brings you to the place it is about." });
    },
    /** Both sounds, one after the other. This is a click, so it may sound also when the switch is off. */
    async trySounds() {
      if (typeof AudioContext === "undefined") return false;
      const own = !audio;
      if (own) { audio = new AudioContext(); audio.addEventListener("statechange", woke); }
      await play("needs");
      await play("done", 1.1);
      return true;
    },
  };
}
