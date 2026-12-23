//! Who is sending what right now. Two calls, or two programs with the same database, must never send the same words twice, nor one agent's words out of order.
//! A claim is taken before anything leaves, so one whose holder died says: this may have arrived.
import type { Store } from "../store/store";
import type { Id } from "../store/types";

/** Longer than any command to Corgi may take. */
const SENDING = 3 * 60_000;
/** How long an agent may take to show up in its new tab. */
const OPENING = 90_000;

export class Claims {
  constructor(private readonly store: Store) {
    store.db.change(() => {
      store.db.run("create table if not exists claim(delivery text primary key, agent text not null, until integer not null)");
      store.db.run("create table if not exists opening(what text primary key, until integer not null)");
    });
  }

  /** The right to send this to that agent. held: somebody is sending to it now. gone: it was sent or given up already. */
  take(delivery: Id, agent: Id): "mine" | "held" | "gone" {
    const { db } = this.store;
    return db.change(() => {
      if (this.store.delivery(delivery)?.state !== "waiting") return "gone";
      if (db.one("select 1 from claim where delivery = ? or agent = ?", delivery, agent)) return "held";
      db.insert("claim", { delivery, agent, until: this.store.clock() + SENDING });
      return "mine";
    });
  }
  /** Only after the delivery was marked. */
  drop(delivery: Id) { this.store.db.run("delete from claim where delivery = ?", delivery); }
  /** Gives up what was being sent when its sender died: sending it again could make it twice. */
  bury() {
    const { db } = this.store, now = this.store.clock();
    for (const { delivery } of db.all("select delivery from claim where until <= ?", now)) {
      if (this.store.delivery(delivery)?.state === "waiting") this.store.mark(delivery, "failed", "Fetch stopped while it was being sent. It may have arrived: look in its session before you send it again");
      this.drop(delivery);
    }
  }

  /** A tab is being opened for a session or a topic. false when somebody is at it already. */
  open(what: string, again = false): boolean {
    const { db } = this.store;
    return db.change(() => {
      if (!again && db.one("select 1 from opening where what = ?", what)) return false;
      db.run("insert or replace into opening(what, until) values (?, ?)", what, this.store.clock() + OPENING);
      return true;
    });
  }
  /** late: it had its time and nobody showed up. */
  opening(what: string): "no" | "coming" | "late" {
    const r = this.store.db.one("select until from opening where what = ?", what);
    return !r ? "no" : r.until > this.store.clock() ? "coming" : "late";
  }
  opened(what: string) { this.store.db.run("delete from opening where what = ?", what); }
}
