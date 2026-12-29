//! Follow labd jobs as Fetch tasks. Only the status command runs, and only one at a time.
import { isAbsolute, resolve } from "node:path";
import type { Live } from "../agents/types";
import type { Store, TaskPatch } from "../store/store";
import type { Task } from "../store/types";
import type { Outside, Source } from "./types";

type Options = { /** `all`: with everything that ended, for a job that is not among the last ones. */ run?: (all: boolean) => Promise<string>; everyMs?: number; slowMs?: number; now?: () => number };
type Row = Record<string, unknown>;
const row = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** Without a limit only the 200 newest are looked at, and one that runs for days is not among them. */
async function status(signal: AbortSignal, all: boolean) {
  const p = Bun.spawn(["lab", "status", "--json", "--limit", "5000", ...(all ? ["--all"] : ["--recent", "100"])], { signal, timeout: 10_000, killSignal: "SIGKILL", stdout: "pipe", stderr: "ignore" });
  const [code, text] = await Promise.all([p.exited, new Response(p.stdout).text()]);
  if (code !== 0) throw Error();
  return text;
}

function specOf(job: Row): Row {
  try {
    const spec = typeof job.spec === "string" ? JSON.parse(job.spec) : job.spec;
    return row(spec) ? spec : {};
  } catch { return {}; }
}

/** Whose shell submitted it, as labd noted it. A Codex run inside a Claude session names both: it is that run's job, which counts for the topic of the session. */
function submitter(store: Store, spec: Row) {
  const by = row(spec._by) ? spec._by : {}, codex = line(by.codex), claude = line(by.claude);
  const own = store.agent(codex ? `codex:${codex}` : `claude:${claude}`);
  return { own, topic: (own ?? store.agent(`claude:${claude}`))?.topic ?? "" };
}

/** Without a note, only ties at the deepest folder matter. Two agents there may be on the same topic. */
function owner(store: Store, live: readonly Live[], by: ReturnType<typeof submitter>, cwd: unknown) {
  if (by.topic) return { topic: by.topic, agent: by.own?.id ?? "", project: "" };
  const path = typeof cwd === "string" && isAbsolute(cwd) ? resolve(cwd) : "";
  function depth(folder: string) {
    if (!path || !isAbsolute(folder)) return 0;
    const dir = resolve(folder);
    return path === dir || path.startsWith(dir === "/" ? "/" : dir + "/") ? dir.length : 0;
  }
  const near = live.filter(a => a.state !== "asleep" && a.topic && depth(a.folder));
  const best = Math.max(0, ...near.map(a => depth(a.folder)));
  const here = near.filter(a => depth(a.folder) === best);
  if (here.length && here.every(a => a.topic === here[0].topic))
    return { topic: here[0].topic, agent: here.length === 1 ? here[0].id : "", project: "" };
  let project = "", deepest = 0;
  for (const p of store.projects()) for (const f of p.folders) {
    const d = depth(f);
    if (d > deepest) { project = p.id; deepest = d; }
  }
  return { topic: "", agent: "", project };
}

function ended(state: unknown): Task["how"] {
  switch (state) {
    case "done": return "done";
    case "cancelled": return "dropped";
    case "failed": case "rejected": case "aborted": return "failed";
    default: return "";
  }
}

const waiting = (s: unknown) => ["waiting", "pending", "queued", "preflight", "spooled"].includes(line(s));

/** Parallel parts share a clock. Older jobs have only the start time, in seconds. */
function progress(job: Row, spec: Row, old: Task | null, how: Task["how"], now: number) {
  const parts = Array.isArray(job.tasks) ? job.tasks.filter(row) : [];
  const title = line(job.name) || old?.title || line(job.id);
  const active = parts.some(t => t.state === "running");
  const waits = !how && (waiting(job.state) || (!active && parts.some(t => waiting(t.state))));
  const running = !how && !waits && (job.state === "running" || job.state === "aborting" || active);
  if (!how && !waits && !running) return;
  const times = parts.map(t => t.ran_s).filter(number);
  const spent = times.length ? Math.max(...times) * 1000 : number(job.started) ? Math.max(0, now - job.started * 1000) : undefined;
  if (!old && (spec.quick || title.startsWith("slot-")) && (!running || (spent ?? 0) < 120_000)) return;
  const time = running && spent !== undefined && number(spec.est_h) && spec.est_h > 0
    ? { spent: Math.round(spent), expected: Math.round(spec.est_h * 3_600_000), at: now } : null;
  const count = parts.length > 1 ? { done: parts.filter(t => ended(t.state)).length, total: parts.length, unit: "parts" } : null;
  const hosts = new Set(parts.filter(t => !t.state || t.state === "running").map(t => line(t.host)).filter(Boolean));
  const where = hosts.size ? "on " + [...hosts].sort().join(", ") : "running";
  const words: string[] = [how || (waits ? "waiting for a free machine" : where)];
  // Said after "waits for".
  const why = (line(job.reason) || line(parts.find(t => waiting(t.state) && t.reason)?.reason) || "a free machine").replace(/^waiting(?: for|:)\s*/i, "");
  if (parts.some(t => t.test_failed)) words.push("a test failed");
  const slow = running && (parts.some(t => number(t.overrun_level) && t.overrun_level >= 1)
    || (time && time.spent >= Math.max(3 * time.expected, 1_800_000))), hangs = running && parts.some(t => number(t.idle_s) && t.idle_s >= 900);
  if (running && found(job)) words.push("a check found something to look at");
  if (slow) words.push("far over its estimate");
  if (hangs) words.push("seems to hang");
  return { title, now: words.filter(Boolean).join(", "), time, count, waits: waits ? { on: "job" as const, why } : null };
}

/** Save the elapsed time along with changes, never just because the clock ticked. */
function changed(t: Task, p: TaskPatch) {
  return t.title !== p.title || t.now !== p.now || t.topic !== p.topic || t.agent !== p.agent || t.project !== p.project
    || t.waits?.why !== p.waits?.why || t.waits?.on !== p.waits?.on || t.time?.expected !== p.time?.expected
    || t.count?.done !== p.count?.done || t.count?.total !== p.count?.total;
}

/** What labd's own check of the output (a small model beside the job's criteria) last found wrong, until its agent said what came of it. */
function found(job: Row) {
  const c = row(job.check) ? job.check : {};
  return number(c.level) && line(c.why) && !line(c.came_of) ? { level: c.level, met: c.verdict === "answered", why: line(c.why), line: line(c.evidence) } : null;
}

/** What the agent that submitted it may wait for. */
function tell(o: Outside, job: Row, spec: Row, how: Task["how"], now: number) {
  const { own } = submitter(o.store, spec), ref = String(job.id), name = line(job.name) || ref;
  // A build slot is waited for by the script that asked for it, and a part of a job by the job.
  if (!own || job.parent || name.startsWith("slot-")) return;
  const parts = Array.isArray(job.tasks) ? job.tasks.filter(row) : [], said = `Your run "${name}" (${ref})`;
  const trouble = {
    slow: parts.some(t => number(t.overrun_level) && t.overrun_level >= 1) && "is far over the time it was expected to take",
    hangs: parts.some(t => number(t.idle_s) && t.idle_s >= 900) && "seems to hang: it has done nothing for 15 minutes",
    stuck: parts.some(t => waiting(t.state) && number(t.stuck_level) && t.stuck_level >= 1) && `has waited long to start: ${line(parts.find(t => waiting(t.state) && t.reason)?.reason) || "no reason given"}`,
  };
  for (const [k, so] of Object.entries(trouble)) {
    const key = `labd ${ref} ${k}`;
    if (how || !so) o.over(key);
    else o.news({ key, agent: own.id, at: now, kind: "trouble", short: `the run ${name} ${so.split(":")[0]}`, words: `${said} ${so}.` });
  }
  const check = found(job), last = row(job.check) && number(job.check.level) ? job.check.level : 0;
  if (check && !how)
    o.news({ key: `labd ${ref} check ${check.level}`, agent: own.id, at: now, kind: "trouble", short: `the run ${name} ${check.met ? "may have its answer already" : "may be off track"}`,
      words: `${said} was checked by labd's small model, which ${check.met ? "thinks its question is already answered" : "thinks it is off track"}: ${check.why}${check.line ? ` The line: ${check.line.slice(0, 300)}` : ""} It can be wrong, and it stopped nothing: look at the output and decide. Then note what came of it: lab checks ${ref} --came-of stopped|changed|nothing|false-alarm` });
  else if (last) o.over(`labd ${ref} check ${last}`);
  const at = number(job.finished) ? job.finished * 1000 : now;
  if (how !== "done" && how !== "failed") return;
  const why = how === "failed" && (line(job.reason) || line(job.summary)), out = line(job.out) || line(spec.out);
  o.news({ key: `labd ${ref}`, agent: own.id, at, kind: how, short: `the run ${name} ${how === "done" ? "has ended" : "failed"}`, words: `${said} ended: ${how}${why ? ` (${why.slice(0, 300)})` : ""}.${out ? ` Output: ${out}` : ""}` });
}

function look(o: Outside, rows: unknown[], now: number, missed: Map<string, number>) {
  const { store, live } = o, agents = live();
  const absent = new Map(store.tasks({ since: Number.MAX_SAFE_INTEGER }).filter(t => t.source === "labd").map(t => [t.ref, t]));
  const next = new Map<string, number>();
  let going = false;
  for (const job of rows) {
    if (!row(job) || typeof job.id !== "string" || !job.id.trim()) continue;
    const ref = job.id, how = ended(job.state), spec = specOf(job);
    // One that ended long before is old news, unless it was still followed.
    if (!how || absent.has(ref) || (number(job.finished) && now - job.finished * 1000 < 3_600_000)) tell(o, job, spec, how, now);
    if (how && !absent.has(ref)) continue;
    const old = absent.get(ref) ?? store.taskOf("labd", ref);
    absent.delete(ref);
    if (old?.ended) continue;
    const p = progress(job, spec, old, how, now);
    if (!p) {
      if (old) going = true;
      continue;
    }
    const { topic, agent, project } = old?.topic ? old : owner(store, agents, submitter(store, spec), spec._cwd);
    const patch = { ...p, topic, agent, project };
    if (!old || changed(old, patch)) {
      if (!store.setTask({ source: "labd", ref }, patch).ok) throw Error();
    }
    if (how && old) store.endTask(old.id, how);
    else going = true;
  }
  for (const [ref, task] of absent) {
    const misses = (missed.get(ref) ?? 0) + 1;
    if (misses < 3) next.set(ref, misses);
    else {
      store.setTask({ id: task.id }, { now: "labd no longer lists it", time: null });
      store.endTask(task.id, "dropped");
    }
  }
  return { missed: next, going: going || next.size > 0 };
}

export const labd = ({ run, everyMs = 15_000, slowMs = 60_000, now = Date.now }: Options = {}): Source => ({
  name: "labd",
  start(o) {
    const { signal, log, store } = o;
    if (signal.aborted) return;
    let timer: Timer, failed = false, going = false, missed = new Map<string, number>();
    async function poll() {
      try {
        const read = async (all: boolean) => { const rows = JSON.parse(await (run ? run(all) : status(signal, all))); if (!Array.isArray(rows)) throw Error(); return rows; };
        let rows = await read(false);
        // One that ended after many newer ones is only in the whole list.
        const there = new Set(rows.map(j => row(j) && j.id));
        if (!signal.aborted && store.tasks().some(t => t.source === "labd" && !there.has(t.ref))) rows = await read(true);
        if (signal.aborted) return;
        ({ missed, going } = store.db.change(() => look(o, rows, now(), missed)));
        failed = false;
      } catch (e) {
        if (signal.aborted) return;
        if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return log("labd: lab is not installed");
        if (!failed) log("labd: could not read job status");
        failed = true;
      }
      if (!signal.aborted) timer = setTimeout(poll, going ? everyMs : slowMs);
    }
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    void poll();
  },
});
