//! Where Fetch keeps its things.
import { homedir } from "node:os";
import { join } from "node:path";

type Env = Record<string, string | undefined>;
export const stateDir = (env: Env = process.env) => env.FETCH_STATE || join(env.XDG_STATE_HOME || join(env.HOME || homedir(), ".local", "state"), "fetch");
export const databaseIn = (dir: string) => join(dir, "fetch.db");
