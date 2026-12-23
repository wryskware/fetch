//! The assistant's own tools: what they are called, what they take, and how a call becomes an act with real ids. Nothing is done here.
import type { Id } from "../store/types";
import type { Handles } from "./picture";

export const ASK_FIRST = ["none", "unsure", "money", "public", "irreversible"] as const;
export type AskFirst = (typeof ASK_FIRST)[number];
/** When an act needs the owner's yes first, and the question that asks for it. */
export interface Doubt { first: AskFirst; ask: string }

export type Act =
  | { do: "answer"; question: Id; /** The form of the question the assistant was shown. */ rev?: number; option: string; words: string; wants: boolean; doubt: Doubt }
  | { do: "tell"; topic: Id; words: string; wants: boolean; doubt: Doubt }
  | { do: "start"; title: string; goal: string; folder: string; runner: string; words: string; from: Id; offer: Id; doubt: Doubt }
  | { do: "stop"; topic: Id; doubt: Doubt }
  | { do: "lines"; topics: Lines[] }
  | { do: "task"; task: Id; topic: Id; title: string; steps: { text: string; done: boolean }[] | null; now: string | null; end: "" | "done" | "dropped" }
  | { do: "remember"; words: string }
  | { do: "held"; act: Id; yes: boolean }
  | { do: "look"; words: string; topic: Id; card: Id };
export interface Lines { topic: Id; title?: string; project?: string; goal?: string; status?: string; next?: string; done?: boolean }

const text = (description: string) => ({ type: "string", description }) as const;
const flag = (description: string) => ({ type: "boolean", description }) as const;
const object = (properties: Record<string, object>, required: string[]) => ({ type: "object", additionalProperties: false, properties, required });
const WORDS = "What to pass on. Leave it out to pass on the owner's message exactly as typed.";
const DOUBT = {
  ask_first: { type: "string", enum: ASK_FIRST, description: "none unless the act needs the owner's yes first; then it is held until they give it." },
  ask: text("With ask_first: the question for the owner, one sentence, answerable with yes or no."),
};

export const TOOLS = [
  { name: "answer", description: "The owner's message settles a question an agent asked, or answers it in words. Whatever they answer settles it.",
    inputSchema: object({ question: text("A D name."), option: text("The option's label when the owner chose one."), words: text(WORDS), wants_reply: flag("The owner asked the agent something back and waits for its reply."), ...DOUBT }, ["question"]) },
  { name: "tell", description: "Pass words on to the agent on a topic: the message is about its work, corrects it or adds to it. A topic without an agent gets one.",
    inputSchema: object({ topic: text("A K name."), words: text(WORDS), wants_reply: flag("The owner asked something you cannot answer yourself."), ...DOUBT }, ["topic"]) },
  { name: "start", description: "Set an agent going on new work that no topic covers.",
    inputSchema: object({ title: text("A few plain words naming the work."), goal: text("What done looks like, one sentence."), folder: text("An F name, or the full path of any other folder. Left out, the folder of `from`."), runner: text("An M name; left out, the usual one."),
      words: text("What the agent needs beyond the owner's message, which is always sent along: where to look, what was decided before."), from: text("The K name of the topic it grows out of."), offer: text("The R name of the report whose offer it takes."), ...DOUBT }, ["title", "goal"]) },
  { name: "stop", description: "Stop the agent on a topic.", inputSchema: object({ topic: text("A K name."), ...DOUBT }, ["topic"]) },
  { name: "lines", description: "Keep what the owner sees about topics true. Give only what changes.",
    inputSchema: object({ topics: { type: "array", items: object({ topic: text("A K name."), title: text("A better title, a few plain words."), project: text("The name of the project it belongs to."), goal: text("What done looks like, one sentence."), status: text("Where it stands, at most about 12 words."), next: text("What happens next, at most about 12 words."), done: flag("Its goal is met, or the owner is finished with it.") }, ["topic"]) } }, ["topics"]) },
  { name: "task", description: "Keep a piece of work the owner gave a go for in sight, until its agent does so itself: they see it with its steps under the topic. Never tick a step nobody showed to be done.",
    inputSchema: object({ task: text("A T name, to change that one."), topic: text("A K name, for a new one."), title: text("A few plain words."), steps: { type: "array", items: object({ text: text("One step."), done: flag("It is done.") }, ["text"]) }, now: text("What it is on now, one line."), end: { type: "string", enum: ["done", "dropped"] } }, []) },
  { name: "remember", description: "A standing wish, a rule or a larger aim the owner states for the future.", inputSchema: object({ words: text("One sentence.") }, ["words"]) },
  { name: "settle_held", description: "An act was held for the owner's yes, and this message gives it or refuses it.", inputSchema: object({ act: text("Its A name."), yes: flag("True lets it go as it stands; false drops it.") }, ["act", "yes"]) },
  { name: "look_up", description: "Read what is not in the picture: one topic in full, one question or report in full, or messages with certain words.",
    inputSchema: object({ words: text("Words to find in everything said so far."), topic: text("A K name: with words, only there; alone, that whole topic."), card: text("A D or R name.") }, []) },
] as const;
export type ToolName = (typeof TOOLS)[number]["name"];

/** A call as an act, or what is wrong with it, in words the model can act on. */
export function readCall(name: string, input: Record<string, unknown>, h: Handles): { act: Act } | { wrong: string } {
  let wrong = "";
  const s = (k: string, v: unknown = input[k]) => (typeof v === "string" ? v.trim() : "");
  const id = (letter: string, k: string, needed = false, v: unknown = input[k]) => {
    const said = s(k, v), real = said ? h.real(letter, said) : "";
    if (real === null) wrong ||= `There is no ${said}: ${k} takes ${letter === "A" ? "an" : "a"} ${letter} name you were given.`;
    else if (!real && needed) wrong ||= `${k} is missing.`;
    return real ?? "";
  };
  // A value this program does not know is a doubt, never a go.
  const doubt = (): Doubt => ({ first: input.ask_first === undefined || input.ask_first === "" ? "none" : ASK_FIRST.find(x => x === input.ask_first) ?? "unsure", ask: s("ask") });
  const act = ((): Act | null => {
    switch (name) {
      case "answer": return { do: "answer", question: id("D", "question", true), option: s("option"), words: s("words"), wants: input.wants_reply === true, doubt: doubt() };
      case "tell": return { do: "tell", topic: id("K", "topic", true), words: s("words"), wants: input.wants_reply === true, doubt: doubt() };
      case "start": {
        if (!s("title")) wrong = "title is missing.";
        const folder = s("folder");
        return { do: "start", title: s("title"), goal: s("goal"), folder: /^[/~]/.test(folder) ? folder : id("F", "folder"), runner: id("M", "runner"), words: s("words"), from: id("K", "from"), offer: id("R", "offer"), doubt: doubt() };
      }
      case "stop": return { do: "stop", topic: id("K", "topic", true), doubt: doubt() };
      case "lines": return { do: "lines", topics: (Array.isArray(input.topics) ? input.topics : []).map((t: any) => ({ topic: id("K", "topic", true, t?.topic), ...Object.fromEntries((["title", "project", "goal", "status", "next"] as const).flatMap(k => (s(k, t?.[k]) ? [[k, s(k, t[k])]] : []))), ...(typeof t?.done === "boolean" && { done: t.done }) })) };
      case "task": {
        const task = id("T", "task"), topic = id("K", "topic", !task);
        if (!task && !s("title")) wrong ||= "A new task needs a title.";
        const steps = Array.isArray(input.steps) ? input.steps.flatMap((x: any) => (s("text", x?.text) ? [{ text: s("text", x.text), done: x.done === true }] : [])) : null;
        return { do: "task", task, topic, title: s("title"), steps, now: typeof input.now === "string" ? s("now") : null, end: input.end === "done" || input.end === "dropped" ? input.end : "" };
      }
      case "remember": if (!s("words")) wrong = "words is missing."; return { do: "remember", words: s("words") };
      case "settle_held": if (typeof input.yes !== "boolean") wrong = "yes is missing."; return { do: "held", act: id("A", "act", true), yes: input.yes === true };
      case "look_up": {
        const card = s("card"), real = card ? h.real("D", card) ?? h.real("R", card) : "";
        if (real === null) wrong = `There is no ${card}: card takes a D or R name you were given.`;
        if (!s("words") && !s("topic") && !card) wrong = "Give words, a topic or a card.";
        return { do: "look", words: s("words"), topic: id("K", "topic"), card: real ?? "" };
      }
      default: return null;
    }
  })();
  return !act ? { wrong: `There is no tool ${name}.` } : wrong ? { wrong } : { act };
}
