// A thread's own checklist, put together from its calls to Claude Code's task tools, so that Fetch can show how far the work is.

export interface Item { text: string; doing: string; status: "pending" | "in_progress" | "completed" }
export type Checklist = Map<string, Item>;
/** A call that was answered: the tool, what it was given and what came of it. */
export interface Use { tool: string; input: Record<string, any>; result?: any }

const TOOLS = ["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList"];
export const isAboutTasks = (tool: string) => TOOLS.includes(tool);

/** The list after one more call. */
export function after(list: Checklist, { tool, input, result }: Use): Checklist {
  const next = new Map(list);
  if (tool === "TodoWrite") return new Map((result?.newTodos ?? input.todos ?? []).map((t: any, i: number) => [`todo ${i}`, { text: t.content, doing: t.activeForm ?? "", status: t.status }]));
  if (tool === "TaskList") return new Map((result?.tasks ?? []).map((t: any) => [t.id, { text: t.subject, doing: list.get(t.id)?.doing ?? "", status: t.status }]));
  if (tool === "TaskCreate" && result?.task?.id) {
    // The first of a new list. What was all done before is over.
    if ([...list.values()].every(t => t.status === "completed")) next.clear();
    next.set(String(result.task.id), { text: result.task.subject ?? input.subject, doing: input.activeForm ?? "", status: "pending" });
  }
  if (tool === "TaskUpdate" && result?.success !== false) {
    const id = String(input.taskId), old = next.get(id), status = result?.statusChange?.to ?? input.status;
    if (status === "deleted") next.delete(id);
    else if (old || input.subject) next.set(id, { text: input.subject ?? old!.text, doing: input.activeForm ?? old?.doing ?? "", status: status ?? old?.status ?? "pending" });
  }
  return next;
}

/** As the `fetch` program takes it. */
export function asSteps(list: Checklist) {
  const all = [...list.values()], now = all.find(t => t.status === "in_progress");
  return { steps: all.map(t => ({ text: t.text, done: t.status === "completed" })), now: now ? now.doing || now.text : "" };
}

/** The ids labd gives its jobs: `1222-143000-label-1a2b`. */
const JOB = /\b\d{4}-\d{6}-[A-Za-z0-9_-]{1,24}-[0-9a-f]{4}\b/g;
/** The jobs a shell command sent off, by `lab` itself or a script named for it, by what it was and what it printed. What stands in quotes or in a here-document is text and no command. */
export function jobsOf(command: string, printed: string): string[] {
  const bare = command.replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, " ").replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''"), sent = bare.match(/(?:^|[\s;&|(`/])lab\s+(?:submit|quick)\b|\b(?:re)?sub(?:mit)?\.(?:py|sh)\b/g) ?? [];
  const ids = sent.length ? [...new Set(printed.match(JOB) ?? [])] : [];
  // A look at the queue after it prints everybody's jobs.
  return /\blab\s+(?!submit|quick)\w/.test(bare) ? ids.slice(0, sent.length) : ids;
}
