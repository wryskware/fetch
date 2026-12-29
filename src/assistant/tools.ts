//! The assistant's own tools: what they are called, what they take, and how a call becomes an act with real ids. Nothing is done here.
import { CHANGES, type FolderChange } from "../belongs";
import { HOWS, subjectOf, type How } from "../crew";
import type { Id } from "../store/types";
import type { Handles } from "./picture";

export const ASK_FIRST = ["none", "unsure", "money", "public", "irreversible"] as const;
export type AskFirst = (typeof ASK_FIRST)[number];
/** When an act needs the owner's yes first, and the question that asks for it. */
export interface Doubt { first: AskFirst; ask: string }

export type Act =
  | { do: "answer"; question: Id; /** The form of the question the assistant was shown. */ rev?: number; option: string; words: string; wants: boolean; doubt: Doubt }
  | { do: "tell"; topic: Id; /** One of several there; without it, the first. */ agent?: Id; words: string; wants: boolean; doubt: Doubt }
  | { do: "start"; title: string; goal: string; folder: string; runner: string; words: string; from: Id; offer: Id; doubt: Doubt }
  | { do: "stop"; topic: Id; /** One of several there; without it, all of them. */ agent?: Id; doubt: Doubt }
  | { do: "second"; topic: Id; subject: string; how: How; runner: string; words: string; doubt: Doubt }
  | { do: "split"; topic: Id; agent: Id; title: string; goal: string; doubt: Doubt }
  | { do: "lines"; topics: Lines[] }
  | { do: "archive"; topic: Id }
  | { do: "rename"; topic: Id; project: string; name: string }
  | { do: "folder"; project: string; folder: string; how: FolderChange; move: boolean }
  | { do: "task"; task: Id; topic: Id; title: string; steps: { text: string; done: boolean }[] | null; now: string | null; end: "" | "done" | "dropped" }
  | { do: "plan"; title: string; topic: Id; project: string }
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
    inputSchema: object({ topic: text("A K name."), agent: text("A G name, where several agents are on the topic: the one whose subject the words are about. Left out, the first one."), words: text(WORDS), wants_reply: flag("The owner asked something you cannot answer yourself."), ...DOUBT }, ["topic"]) },
  { name: "second_agent", description: "Put another agent on a topic, beside the one that is busy there, for new work that can go on at the same time. The first agent is told, and lands what the other one makes.",
    inputSchema: object({ topic: text("A K name."), subject: text("Its part, in two to five plain words: this is what the owner sees and what you tell it apart by."), how: { type: "string", enum: HOWS, description: "fork: a copy of the first agent, which knows all that one knows. fresh: a new one with a short brief." }, runner: text("With fresh: an M name; left out, the usual one."),
      words: text("What it needs beyond the owner's message, which is always sent along."), ...DOUBT }, ["topic", "subject", "how"]) },
  { name: "split_topic", description: "An agent's part of a topic becomes a topic of its own, with that agent, its open questions and its tasks.",
    inputSchema: object({ topic: text("The K name of the topic it is a part of."), agent: text("The G name of the agent with that part."), title: text("A few plain words naming the new topic."), goal: text("What done looks like, one sentence."), ...DOUBT }, ["topic", "agent", "title"]) },
  { name: "start", description: "Set an agent going on new work that no topic covers.",
    inputSchema: object({ title: text("A few plain words naming the work."), goal: text("What done looks like, one sentence."), folder: text("An F name, or the full path of any other folder. Left out, where the project of `from` starts new work, or else the folder of `from`."), runner: text("An M name; left out, the usual one."),
      words: text("What the agent needs beyond the owner's message, which is always sent along: where to look, what was decided before."), from: text("The K name of the topic it grows out of."), offer: text("The R name of the report whose offer it takes."), ...DOUBT }, ["title", "goal"]) },
  { name: "stop", description: "Stop the agent on a topic.", inputSchema: object({ topic: text("A K name."), agent: text("A G name, to stop only that one of several. Left out, all of them."), ...DOUBT }, ["topic"]) },
  { name: "archive", description: "The owner is finished with a topic, or wants it out of sight: it leaves the sidebar, and its agents' tabs close. Nothing is deleted.", inputSchema: object({ topic: text("A K name.") }, ["topic"]) },
  { name: "lines", description: "Keep what the owner sees about topics true. Give only what changes.",
    inputSchema: object({ topics: { type: "array", items: object({ topic: text("A K name."), title: text("A better title, a few plain words."), project: text("The name of the project it belongs to."), goal: text("What done looks like, one sentence."), status: text("Where it stands, at most about 12 words."), next: text("What happens next, at most about 12 words."), done: flag("Its goal is met.") }, ["topic"]) } }, ["topics"]) },
  { name: "rename", description: "The owner asks for another name for a topic or a project. It is theirs from then on, and nobody else changes it.",
    inputSchema: object({ topic: text("A K name, for a topic."), project: text("For a project: what it is called now."), name: text("The new name, as the owner said it.") }, ["name"]) },
  { name: "folder", description: "The owner says which folders a project has, or where its new work starts. A folder is one project's alone.",
    inputSchema: object({ project: text("What the project is called."), folder: text("An F name, or the full path of any other folder. Empty with home: no fixed place."), change: { type: "string", enum: CHANGES, description: "add the folder, drop it (its topics stay), or make it the home where new work starts." },
      move: flag("The folder is another project's, and the owner wants it moved here with its topics. A project left with nothing goes away, so this also joins two.") }, ["project", "change"]) },
  { name: "task", description: "Keep a piece of work the owner gave a go for in sight, until its agent does so itself: they see it with its steps under the topic. Never tick a step nobody showed to be done.",
    inputSchema: object({ task: text("A T name, to change that one."), topic: text("A K name, for a new one."), title: text("A few plain words."), steps: { type: "array", items: object({ text: text("One step."), done: flag("It is done.") }, ["text"]) }, now: text("What it is on now, one line."), end: { type: "string", enum: ["done", "dropped"] } }, []) },
  { name: "offer_plan", description: "Put a button under your reply that opens a planning thread on what the owner just said, with a planner who looks into it and thinks it through with them. It opens nothing by itself.",
    inputSchema: object({ title: text("What there is to think through, a few plain words."), topic: text("The K name of the topic it is about, if it is about one."), project: text("Without a topic: the name of the project it belongs to.") }, ["title"]) },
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
      case "tell": return { do: "tell", topic: id("K", "topic", true), agent: id("G", "agent"), words: s("words"), wants: input.wants_reply === true, doubt: doubt() };
      case "start": {
        if (!s("title")) wrong = "title is missing.";
        const folder = s("folder");
        return { do: "start", title: s("title"), goal: s("goal"), folder: /^[/~]/.test(folder) ? folder : id("F", "folder"), runner: id("M", "runner"), words: s("words"), from: id("K", "from"), offer: id("R", "offer"), doubt: doubt() };
      }
      case "stop": return { do: "stop", topic: id("K", "topic", true), agent: id("G", "agent"), doubt: doubt() };
      case "second_agent": {
        const how = HOWS.find(x => x === input.how), subject = subjectOf(s("subject"));
        if (!subject) wrong = "subject is missing.";
        if (!how) wrong ||= `how is one of ${HOWS.join(", ")}.`;
        return { do: "second", topic: id("K", "topic", true), subject, how: how ?? "fresh", runner: id("M", "runner"), words: s("words"), doubt: doubt() };
      }
      case "split_topic":
        if (!s("title")) wrong = "title is missing.";
        return { do: "split", topic: id("K", "topic", true), agent: id("G", "agent", true), title: s("title"), goal: s("goal"), doubt: doubt() };
      case "lines": return { do: "lines", topics: (Array.isArray(input.topics) ? input.topics : []).map((t: any) => ({ topic: id("K", "topic", true, t?.topic), ...Object.fromEntries((["title", "project", "goal", "status", "next"] as const).flatMap(k => (s(k, t?.[k]) ? [[k, s(k, t[k])]] : []))), ...(typeof t?.done === "boolean" && { done: t.done }) })) };
      case "rename":
        if (!s("name")) wrong = "name is missing.";
        if (!s("topic") === !s("project")) wrong ||= "Give a topic or a project, one of them.";
        return { do: "rename", topic: id("K", "topic"), project: s("project"), name: s("name") };
      case "folder": {
        const how = CHANGES.find(c => c === input.change), folder = s("folder");
        if (!s("project")) wrong = "project is missing.";
        if (input.folder !== undefined && typeof input.folder !== "string") wrong ||= "folder is a text.";
        if (!how || (!folder && how !== "home")) wrong ||= how ? "folder is missing." : `change is one of ${CHANGES.join(", ")}.`;
        return { do: "folder", project: s("project"), folder: /^[/~]/.test(folder) ? folder : id("F", "folder"), how: how ?? "add", move: input.move === true };
      }
      case "task": {
        const task = id("T", "task"), topic = id("K", "topic", !task);
        if (!task && !s("title")) wrong ||= "A new task needs a title.";
        const steps = Array.isArray(input.steps) ? input.steps.flatMap((x: any) => (s("text", x?.text) ? [{ text: s("text", x.text), done: x.done === true }] : [])) : null;
        return { do: "task", task, topic, title: s("title"), steps, now: typeof input.now === "string" ? s("now") : null, end: input.end === "done" || input.end === "dropped" ? input.end : "" };
      }
      case "archive": return { do: "archive", topic: id("K", "topic", true) };
      case "offer_plan": if (!s("title")) wrong = "title is missing."; return { do: "plan", title: s("title"), topic: id("K", "topic"), project: s("project") };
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
