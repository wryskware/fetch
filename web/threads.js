// The main chat drawn as threads, in three ways over the same messages. `gather` makes the lines into messages that know their
// topics; each view places them and draws the threads.

/** A topic keeps its place in this list. Neighbours are far apart, since new topics take them in order. */
const COLOURS = ["#3fd8e8", "#ff4fd8", "#7b72ff", "#ff9ae8", "#5aa8ff", "#b08aff", "#a5ecf3", "#ff5f8f", "#d3b8ff", "#4f94ad", "#c46bab", "#8f88c4"];
/** What asks for the owner, everywhere. */
export const WARM = "#ffb454";
/** What only tells the owner something. */
export const INDIGO = "#818cf8";
export const hue = n => COLOURS[n % COLOURS.length];
const GROUND = "#0e0c1c", FAINT = "#8d86b2", TEXT = "#d6d2ee";
/** Quiet for this long, a thread ends; it starts again when something happens. */
const QUIET = 100 * 60_000;

const svg = (tag, props = {}, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};
/** A colour lighter (over 0) or darker, for the round of a strand. */
const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), t = k > 0 ? 255 : 10; return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(v + (t - v) * Math.abs(k))).join(" ")})`; };

// ---- lines into messages ----

const isStart = e => e.who === "act" && (e.do === "start" || e.line.startsWith("Started "));
/** The topic an entry is about: for a start the one it made, and none until that is there. */
export const aboutOf = e => (e.who === "act" ? e.made || (isStart(e) ? "" : e.topic) : e.topic);

/** Messages with the topics they touch. What was done about the owner's words belongs to the reply to them, whichever came first, and the words touch
 * whatever that did. `known` says whether a topic is still there. Lines come in order of time. */
export function gather(lines, known) {
  const out = [], words = new Map(), replies = new Map(), only = ids => [...new Set(ids)].filter(id => id && known(id));
  const add = (e, more = {}) => { const m = { id: e.id, at: e.at, who: e.who, e, topics: [...(e.about ?? []), ...(aboutOf(e) ? [aboutOf(e)] : [])], ...more }; out.push(m); return m; };
  // The reply is found by the words it answers. Lines from before there were such links go by their order.
  const loose = new Map();
  let last = null;
  for (const e of lines) {
    if (e.who === "you") last = { you: e.id };
    else if (e.who === "fetch") { if (e.to) replies.set(e.to, null); last = e.brief ? null : { you: e.to || last?.you, reply: e.id }; if (last?.you && !e.to) loose.set(e.id, last.you); }
    else if (e.who === "act" && !e.to && last) loose.set(e.id, last.reply ?? last.you);
  }
  const waiting = new Map();
  for (const e of lines) {
    if (e.who === "you") { words.set(e.id, add(e)); continue; }
    const to = e.to || loose.get(e.id), mine = words.get(to);
    if (e.who === "fetch") {
      const m = add(e, { acts: waiting.get(to) ?? [], words: mine });
      waiting.delete(to);
      if (mine) mine.reply = m;
      replies.set(e.to || e.id, m);
      replies.set(e.id, m);
      m.topics.push(...m.acts.map(aboutOf));
      continue;
    }
    // One that waited for a yes stands where the yes came.
    if (e.who === "act" && !e.late && to) {
      const reply = replies.get(to);
      if (reply) { reply.acts.push(e); reply.topics.push(aboutOf(e)); continue; }
      if (replies.has(to)) { waiting.set(to, [...(waiting.get(to) ?? []), e]); continue; }
    }
    add(e, { words: mine });
  }
  for (const m of out) {
    m.topics = only(m.topics);
    if (m.words) m.words.topics = only([...m.words.topics, ...m.topics]);
  }
  return out;
}

/** A topic's stretches between long silences. One that still goes on at the end stays `open`. A brief looks back at a
 * topic and does not wake it. */
export function stretches(items, goesOn, quiet = QUIET) {
  const now = new Map(), out = [];
  items.forEach((m, i) => {
    if (m.e.brief) return;
    for (const id of m.topics) {
      let s = now.get(id);
      if (!s || m.at - items[s.last].at > quiet) { s = { id, first: i, last: i, open: false }; now.set(id, s); out.push(s); }
      s.last = i;
    }
  });
  for (const s of now.values()) s.open = goesOn(s.id);
  return out;
}

// ---- the views ----

/** `page` is what a view needs to know of the page it is on: `scroll`, `talk`, `head` elements; `colour(id)`, `title(id)`,
 * `goesOn(id)`; `lit(id)`; `row(id)`, the topic's place in the sidebar; `question()`, the card in front: its box, topic and `tone`, or null;
 * `day()`, the messages of the day; `reach(message)`, which scrolls to one. */
export const views = {
  /** Every message in view hangs on a string from each of its topics in the sidebar. */
  strings(page) {
    const over = overlay();
    return {
      place() {},
      paint(items) {
        const box = page.scroll.getBoundingClientRect(), edge = page.side(), lines = [], knots = [], pegs = new Map();
        for (const m of items) {
          // Words and the reply to them are one thing: the reply holds the strings.
          if (m.who === "you" && m.reply) continue;
          const r = m.node.getBoundingClientRect();
          if (r.bottom < box.top || r.top > box.bottom) continue;
          for (const id of m.topics) {
            const t = m.node.querySelector(`[data-peg="${CSS.escape(id)}"]`)?.getBoundingClientRect(), y0 = page.row(id);
            if (!t || y0 === null) continue;
            const y = t.top + 11, x = t.left - 9, fade = Math.min(1, Math.max(0, (y - box.top) / 46), Math.max(0, (box.bottom - y) / 30));
            if (!fade) continue;
            const c = page.colour(id), lit = page.lit(id), near = 1 - Math.min(1, Math.abs(y - box.top - box.height * .62) / box.height), w = x - edge;
            pegs.set(id, y0);
            const line = svg("path", { d: `M${edge} ${y0}C${edge + w * .48} ${y0} ${x - w * .55} ${y} ${x} ${y}`, fill: "none", stroke: c, "stroke-width": page.lit(id, true) ? 3.2 : 2.2, "stroke-linecap": "round", opacity: fade * (lit ? .45 + near * .55 : .08) });
            lit ? lines.push(line) : lines.unshift(line);
            knots.push(svg("circle", { cx: x, cy: y, r: m.who === "settled" ? 5.5 : m.who === "report" ? 4 : 5, fill: m.who === "fetch" ? GROUND : c, stroke: c, "stroke-width": 2.2, opacity: fade * (lit ? 1 : .15) }));
          }
        }
        for (const [id, y] of pegs) knots.push(svg("circle", { cx: edge, cy: y, r: 4, fill: page.colour(id), opacity: page.lit(id) ? 1 : .2 }));
        over.replaceChildren(...lines, ...knots, ...tie(page));
      },
      end() { over.remove(); },
    };
  },

  /** One rope of topic strands runs down the middle: what the owner says on its right, what comes to them on its left. */
  rope(page) {
    const canvas = document.createElement("canvas"), over = overlay(), REACH = 60, STEP = 1.5, WIDE = 4.6;
    let strands = [], height = 0, drawn = null, middle = 0, asks = "", placed = [], ys = [];
    const ease = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
    const right = m => m.who === "you" || m.who === "settled";
    /** Where each strand is at a height, and how far to the front. */
    const lay = (Y, some) => {
      // Its place in the round of the rope moves smoothly as others come and go.
      const on = some.map(s => ease((Y - s.y0 + 6) / 60) * ease((s.y1 - Y) / 60)), n = on.reduce((a, b) => a + b, 0);
      let sum = 0;
      return some.map((s, k) => {
        const w = on[k], angle = (2 * Math.PI * (sum + w / 2)) / Math.max(n, 1) + Y / 46;
        sum += w;
        if (Y < s.y0 - 1 || Y > s.y1) return null;
        let x = Math.sin(angle) * (n < 1.3 ? 2 : 2.2 + n * 1.9), z = Math.cos(angle), out = 0;
        const to = p => p.side * (REACH - 3 - p.nth * 6), rest = x;
        for (let i = 1; i < s.pulls.length; i++) {
          const p = s.pulls[i], d = Math.abs(Y - p.y) / 58, b = d < 1 ? (1 - d * d) ** 2 : 0;
          if (b > out) { out = b; x = rest * (1 - b) + to(p) * b; z = Math.cos(angle) * (1 - b) + 2 * b; }
        }
        // It comes in from the message it began with, and leaves with a loose end.
        if (Y - s.y0 < 60) { const b = Math.max(0, 1 - (Y - s.y0) / 60) ** 1.6; x = x * (1 - b) + to(s.pulls[0]) * b; z += b; }
        if (s.y1 - Y < 60) { const b = 1 - ease((s.y1 - Y) / 60); x = x * (1 - b) - 24 * b; z -= b; }
        return { x: middle + x, z };
      });
    };
    const alive = (a, b) => strands.filter(s => s.y1 > a && s.y0 < b);
    return {
      /** The two sides run beside each other: a reply begins a little below the words it answers. */
      place(items) {
        const talk = page.talk, low = [0, 0], kids = [...talk.children].filter(n => n !== canvas);
        let last = -54;
        const tops = kids.map(n => ({ n, high: n.offsetHeight, day: n.classList.contains("day"), k: n.classList.contains("right") ? 1 : 0 })).map(({ n, high, day, k }) => {
          const t = day ? Math.max(...low) + 14 : Math.max(low[k] + 4, last + 54);
          if (day) { low[0] = low[1] = t + high + 6; last = low[0] - 54; } else { low[k] = t + high; last = t; }
          return [n, t];
        });
        const total = Math.max(...low) + 26, room = page.scroll.clientHeight - talk.offsetTop, down = Math.max(0, room - total);
        height = total + down;
        for (const [n, t] of tops) n.style.top = `${t + down}px`;
        talk.style.height = `${height}px`;
        talk.prepend(canvas);
        middle = talk.clientWidth / 2;
        const top = talk.getBoundingClientRect().top;
        ys = items.map(m => { const r = (m.node.querySelector(".you, .fetch, .a, .gist") ?? m.node).getBoundingClientRect(); return r.top + Math.min(r.height / 2, 26) - top; });
        placed = items;
        weave();
      },
      paint(_, moved) {
        // An agent may have started or stopped, too.
        if (!moved || (page.question()?.topic ?? "") !== asks) weave();
        const talk = page.talk.getBoundingClientRect(), box = page.scroll.getBoundingClientRect(), from = box.top - talk.top, to = box.bottom - talk.top;
        // Drawn some way past the view, so most scrolling moves a picture that is there already.
        if (!moved || !drawn || from < drawn[0] || to > drawn[1]) {
          const a = Math.max(0, Math.floor(from - box.height * .7)), b = Math.min(height, Math.ceil(to + box.height * .7));
          drawn = [a <= 0 ? -Infinity : a, b >= height ? Infinity : b];
          rope(a, b);
        }
        const q = page.question(), k = q ? alive(to - 1, to + 1).findIndex(s => s.id === q.topic) : -1, p = k >= 0 && lay(Math.min(to, height), alive(to - 1, to + 1))[k];
        if (!p || q.beside) return over.replaceChildren();
        const x = talk.left + p.x, y = q.box.getBoundingClientRect().top, o = page.lit(q.topic) ? 1 : .22;
        over.replaceChildren(svg("path", { d: `M${x} ${box.bottom - 1}V${y}`, stroke: q.tone, "stroke-width": WIDE, opacity: o }), svg("circle", { cx: x, cy: y, r: 5.5, fill: q.tone, opacity: o }));
      },
      end() { canvas.remove(); over.remove(); page.talk.style.height = ""; },
    };
    function weave() {
      asks = page.question()?.topic ?? "";
      strands = stretches(placed, page.goesOn, 2 * QUIET).map(s => {
        const pulls = placed.slice(s.first, s.last + 1).flatMap((m, i) => { const nth = m.topics.indexOf(s.id); return nth < 0 ? [] : [{ y: ys[s.first + i] + nth * 8, side: right(m) ? 1 : -1, nth }]; });
        return { id: s.id, pulls, y0: pulls[0].y, y1: s.open ? height + 60 : pulls.at(-1).y + 70 };
      });
      // The one that asks runs into its question, also when it was last spoken of before what is loaded.
      if (asks && !strands.some(s => s.id === asks && s.y1 > height)) strands.push({ id: asks, pulls: [{ y: -60, side: 0, nth: 0 }], y0: -60, y1: height + 60 });
      drawn = null;
    }
    function rope(a, b) {
      const W = page.talk.clientWidth, H = Math.max(1, b - a), dpr = devicePixelRatio, wide = 2 * REACH + 16, left = middle - wide / 2, c = canvas.getContext("2d");
      canvas.width = wide * dpr; canvas.height = H * dpr;
      Object.assign(canvas.style, { width: `${wide}px`, height: `${H}px`, top: `${a}px`, left: `${Math.min(left, W)}px` });
      c.setTransform(dpr, 0, 0, dpr, -left * dpr, -a * dpr);
      const some = alive(a - 10, b + 10), pts = [];
      for (let Y = a; Y <= b + STEP; Y += STEP) pts.push(lay(Y, some));
      // Short pieces, the ones at the back first, each with an edge of its own so that it passes over the others.
      const LONG = 5;
      for (let i = 0; i < pts.length - 1; i += LONG) {
        const j = Math.min(i + LONG, pts.length - 1), m = pts[(i + j) >> 1];
        for (const k of some.map((_, k) => k).filter(k => m[k] && pts[i][k] && pts[j][k]).sort((p, q) => m[p].z - m[q].z)) {
          const colour = page.colour(some[k].id), deep = Math.max(-1, Math.min(1, m[k].z));
          const stroke = (style, width, more, dx = 0) => {
            c.strokeStyle = style; c.lineWidth = width; c.beginPath();
            let begun = false;
            for (let n = Math.max(0, i - more); n <= Math.min(pts.length - 1, j + more); n++) { const p = pts[n][k]; if (!p) continue; begun ? c.lineTo(p.x + dx, a + n * STEP) : c.moveTo(p.x + dx, a + n * STEP); begun = true; }
            c.stroke();
          };
          c.globalAlpha = 1;
          stroke(GROUND, WIDE + 2.6, 0);
          c.globalAlpha = page.lit(some[k].id) ? 1 : .22;
          stroke(deep < 0 ? shade(colour, deep * .42) : colour, WIDE, 1);
          if (deep > -.3) stroke(shade(colour, .4), 1.1, 1, -1);
        }
      }
      // Slanted plies along each strand, the look of yarn.
      c.strokeStyle = GROUND; c.lineWidth = .9;
      some.forEach((s, k) => {
        c.globalAlpha = page.lit(s.id) ? .3 : .06;
        c.beginPath();
        for (let n = 2; n < pts.length - 2; n += 4) {
          const o = pts[n - 2][k], p = pts[n][k], q = pts[n + 2][k];
          if (!o || !p || !q || p.z < .15) continue;
          const dx = q.x - o.x, dy = 4 * STEP, l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l, y = a + n * STEP;
          c.moveTo(p.x - uy * 2 - ux * 1.3, y + ux * 2 - uy * 1.3); c.lineTo(p.x + uy * 2 + ux * 1.3, y - ux * 2 + uy * 1.3);
        }
        c.stroke();
      });
      c.globalAlpha = 1;
    }
  },

  /** The chat as it is, under a line map of the whole day, which is also the way to move about in it. */
  map(page) {
    const plan = document.createElement("div"), pic = svg("svg", { role: "img", "aria-label": "Map of the day: a click goes there" }), over = overlay();
    plan.id = "plan";
    plan.append(pic);
    page.head.append(plan);
    const ROW = 21;
    let xs = [], all = [];
    pic.addEventListener("click", ev => {
      if (!all.length) return;
      const x = ev.clientX - pic.getBoundingClientRect().left;
      page.reach(all[xs.reduce((b, v, k) => (Math.abs(v - x) < Math.abs(xs[b] - x) ? k : b), 0)]);
    });
    return {
      place() {},
      paint(items) {
        over.replaceChildren(...tie(page));
        all = page.day();
        plan.hidden = all.length < 2;
        if (plan.hidden) return;
        // Even steps, so an hour of talk and a night of nothing both read; a pause only gets a little room.
        const W = Math.max(200, plan.clientWidth - 64), long = i => all[i].at - all[i - 1].at > 75 * 60_000;
        let x = 0;
        xs = all.map((_, i) => (x += i ? (long(i) ? 2.6 : 1) : 0));
        const step = (W - 62) / Math.max(1, xs.at(-1)), end = W - 4;
        xs = xs.map(v => 22 + v * step);
        // Above and below the line by turns, the nearest free lane first. Names need room, in steps.
        const most = Math.max(2, Math.floor((innerHeight * .28 - 40) / ROW / 2)), room = Math.max(1, Math.ceil(110 / step)), sides = [[], []];
        const lanes = stretches(all, page.goesOn).filter(s => {
          for (let k = 0; k < most; k++) for (const side of [0, 1]) if ((sides[side][k] ?? -1e9) < s.first - 2) {
            Object.assign(s, { side, k });
            sides[side][k] = s.open ? 1e9 : Math.max(s.last, s.first + room);
            return true;
          }
          return false; // More at once than there is room for.
        });
        const mid = 16 + sides[0].length * ROW, H = mid + sides[1].length * ROW + 24, back = [], dots = [], names = [];
        pic.setAttribute("viewBox", `0 0 ${W} ${H}`); pic.setAttribute("width", W); pic.setAttribute("height", H);
        const box = page.scroll.getBoundingClientRect(), at = new Map(all.map((m, i) => [m.id, i]));
        const seen = items.filter(m => { const r = m.node.getBoundingClientRect(); return r.bottom > box.top + 20 && r.top < box.bottom - 20; }).flatMap(m => at.get(m.id) ?? []);
        if (seen.length) back.push(svg("rect", { x: xs[Math.min(...seen)] - step / 2, y: 1, width: xs[Math.max(...seen)] - xs[Math.min(...seen)] + step, height: H - 20, rx: 8, fill: TEXT, opacity: .12 }));
        back.push(svg("path", { d: `M${xs[0]} ${mid}H${end}`, stroke: FAINT, "stroke-width": 3, opacity: .7 }));
        for (const s of lanes) {
          const y = s.side ? mid + (s.k + 1) * ROW : mid - (s.k + 1) * ROW, c = page.colour(s.id), o = page.lit(s.id) ? 1 : .15, from = xs[s.first], r = Math.min(step * .9, 16);
          back.push(svg("path", { d: `M${from - r} ${mid}C${from - r / 3} ${mid} ${from - r / 1.5} ${y} ${from + 2} ${y}H${s.open ? end : Math.max(xs[s.last], from + 3)}`, fill: "none", stroke: c, "stroke-width": page.lit(s.id, true) ? 5 : 3.4, "stroke-linecap": "round", opacity: o, "data-hot": s.id }));
          for (let i = s.first; i <= s.last; i++) if (all[i].who !== "you" && !all[i].e.brief && all[i].topics.includes(s.id))
            dots.push(svg("circle", { cx: xs[i], cy: y, r: all[i].who === "settled" ? 5 : 3.6, fill: all[i].who === "settled" ? c : GROUND, stroke: all[i].who === "settled" ? GROUND : c, "stroke-width": 2, opacity: o }));
          const next = lanes.filter(q => q !== s && q.side === s.side && q.k === s.k && q.first > s.first).map(q => xs[q.first] - 18), fits = Math.floor((Math.min(...next, end) - from) / 6.9), title = page.title(s.id);
          if (fits > 3) names.push(svg("text", { x: from + 2, y: y - 6, fill: c, opacity: o, "data-hot": s.id }, title.length > fits ? title.slice(0, fits - 1).trim() + "…" : title));
        }
        all.forEach((m, i) => { if (m.who === "you") dots.push(svg("circle", { cx: xs[i], cy: mid, r: 4.5, fill: TEXT, stroke: GROUND, "stroke-width": 1.5 })); });
        let was = -99;
        all.forEach((m, i) => {
          const d = new Date(m.at), newDay = !i || d.toDateString() !== new Date(all[i - 1].at).toDateString(), gap = xs[i] - was;
          if (gap < (newDay ? 78 : 66) || xs[i] > W - 60 || !(newDay || long(i) || gap > 130)) return;
          was = xs[i];
          names.push(svg("text", { x: xs[i], y: H - 5, class: "clock" }, d.toLocaleString(undefined, { ...(newDay && { weekday: "short" }), hour: "numeric", minute: "2-digit" })));
        });
        pic.replaceChildren(...back, ...dots, ...names);
      },
      end() { plan.remove(); over.remove(); },
    };
  },
};

function overlay() {
  const s = svg("svg", { class: "threads", "aria-hidden": "true" });
  document.body.append(s);
  return s;
}
/** The line from its topic to the card in front. */
function tie(page) {
  const q = page.question();
  if (!q || q.beside) return [];
  const y0 = page.row(q.topic), box = q.box.getBoundingClientRect(), x0 = page.side(), x1 = box.left, y1 = box.top + 27, o = page.lit(q.topic) ? 1 : .2;
  if (y0 === null || x1 - x0 < 12) return [];
  return [svg("path", { d: `M${x0} ${y0}C${x0 + (x1 - x0) * .32} ${y0} ${x0 + 6} ${y1} ${x1} ${y1}`, fill: "none", stroke: q.tone, "stroke-width": 2.6, opacity: o }), svg("circle", { cx: x0, cy: y0, r: 4, fill: q.tone, opacity: o }), svg("circle", { cx: x1, cy: y1, r: 5, fill: q.tone, opacity: o })];
}
