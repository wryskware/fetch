// What the browser wakes when Fetch calls while the page is closed. It keeps nothing and loads nothing: it shows the call, and a tap on it opens the page.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("push", e => {
  let v = null;
  try { v = e.data.json(); } catch {}
  e.waitUntil((async () => {
    // Always something, and before anything is taken away: a browser takes the leave away from a page that is called and shows nothing.
    await self.registration.showNotification(v?.title || "Fetch", { body: v?.body || "Something came for you.", tag: v?.place?.id || undefined, ...(v?.clear && { silent: true }), data: { place: v?.place ?? { chat: "", id: "" }, what: v?.what ?? [], n: v?.n, clear: !!v?.clear } });
    // Those that were settled elsewhere go, and so does each older line that only told of such. The line that came for that goes with them, but not on an iPhone:
    // Safari refuses to close what was shown less than 30 seconds ago, so there it `stays` until the next call or until Fetch is opened.
    const own = !!v?.clear && !v.stays, over = [...(v?.over ?? []), ...(own ? [v.n] : [])];
    // The program from before 29 December 2026 marked such a line by nothing but its title.
    const line = n => n.data?.n !== v?.n && (n.data?.clear || (/^(Settled|\d+ settled)$/.test(n.title) && !n.data?.what?.length));
    // The list can be a moment behind what was just shown.
    for (let i = 0, left = true; left && i < 8; i++) {
      if (i) await new Promise(r => setTimeout(r, 150));
      const all = await self.registration.getNotifications();
      for (const n of all) if ((n.data?.n && over.includes(n.data.n)) || line(n)) n.close();
      left = own && !all.some(n => n.data?.n === v.n);
    }
  })());
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const place = e.notification.data?.place ?? { chat: "", id: "" };
  e.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!open) return self.clients.openWindow(`/#${new URLSearchParams({ topic: place.chat, card: place.id })}`);
    await open.focus().catch(() => {});
    open.postMessage({ visit: place });
  })());
});
