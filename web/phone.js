// Notifications on a phone. Browsers there show none for a page itself: they go through the maker's service to a small program the browser wakes (`sw.js`), and so
// they come while the page is closed, too. Which of them to send Fetch works out by itself (`src/push.ts`), with the choices made here.

/** Whether this is a phone or a tablet. An iPad says that it is a Mac, but no Mac has a touch screen. */
export const isPhone = ({ userAgent, maxTouchPoints }) => /iPhone|iPod|iPad|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
/** What is missing for them here, "" when nothing is: "https", "home" (the page has to be opened from the Home Screen), "old" or "none". `has`: the browser has all it takes. */
export function lacks({ userAgent, secure, standalone, has }) {
  if (!secure) return "https";
  if (/Android/.test(userAgent)) return has ? "" : "none";
  return !standalone ? "home" : has ? "" : "old";
}

const bytes = key => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const HAD = "phone calls";
/** A line that only told of what was settled. The program from before 29 December 2026, which a phone may run for a while yet, marks it by nothing but its title. */
const isLine = n => !!n.data?.clear || (/^(Settled|\d+ settled)$/.test(n.title) && !n.data?.what?.length);
/** Safari refuses to close a notification in its first 30 seconds, and says so to nobody. */
const YOUNG = 31_000;

/** `ask(path, body)` as the page asks; `key()` is Fetch's own, null when it can't send. */
export function phone({ ask, key }) {
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const missing = lacks({ userAgent: navigator.userAgent, secure: isSecureContext, standalone: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches, has });
  const program = async () => { await navigator.serviceWorker.register("/sw.js"); return navigator.serviceWorker.ready; };
  const same = (a, b) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);
  /** The browser's address for Fetch, a new one when it has none or one that was made for another key. */
  async function address(anew = false) {
    const { pushManager } = await program(), own = bytes(key());
    let sub = await pushManager.getSubscription();
    if (sub && (anew || !same(sub.options.applicationServerKey, own))) { await sub.unsubscribe(); sub = null; }
    return sub ?? pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: own });
  }
  /** Which notifications Fetch was told are still there. While the page was away some may have come and been swiped off, so then it is told anew. */
  let left = null;
  /** The numbers of those that were closed once already, and the look at whether they went. */
  const closed = new Set();
  let again = 0;
  if (has) document.addEventListener("visibilitychange", () => { left = null; });
  return {
    missing,
    /** Whether a notification can't be taken away without another one that stays. So it is wherever Apple passes them on. */
    stays: /iPhone|iPod|iPad|Macintosh/.test(navigator.userAgent),
    /** Asks the browser for leave when it was never asked. This has to come straight from a tap. */
    async leave() { if (Notification.permission === "default") await Notification.requestPermission(); return Notification.permission === "granted"; },
    /** Lets Fetch know where to call and for what. */
    async on(choices) {
      if (!key()) throw Error("This Fetch can't send to a phone.");
      const sub = await address(), { endpoint } = sub, r = await ask("/push", { sub, choices, clears: true, had: localStorage.getItem(HAD) === endpoint });
      const now = r.lost ? await address(true) : sub;
      if (r.lost) await ask("/push", { sub: now, choices, clears: true });
      localStorage.setItem(HAD, now.endpoint);
    },
    async off() {
      localStorage.removeItem(HAD);
      await ask("/push", { off: true });
      await (await (await program()).pushManager.getSubscription())?.unsubscribe();
    },
    /** A service that no longer knows this address leaves none with Fetch, and then a new one is tried, once. */
    async trial(choices) {
      try { await ask("/push", { try: true }); } catch { await this.on(choices); await ask("/push", { try: true }); }
    },
    /** Takes away those that `done` says have done their work, and lets Fetch know which are still there, so that it calls for no others to be taken away. */
    async sweep(done) {
      const all = (await (await navigator.serviceWorker?.getRegistration())?.getNotifications?.()) ?? [], stay = [];
      for (const n of all) if (isLine(n) || (n.data?.what?.length && done(n.data.what))) {
        n.close();
        if (closed.has(n.data?.n)) continue;
        closed.add(n.data?.n);
        clearTimeout(again);
        again = setTimeout(() => this.sweep(done).catch(() => {}), YOUNG);
      } else if (n.data?.n) stay.push(n.data.n);
      if (stay.join() === left) return;
      await ask("/push", { left: stay });
      left = stay.join();
    },
  };
}
