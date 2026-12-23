// What the mod passes on by itself: the thread's own checklist. The tools beneath are fakes that answer as Claude Code's own do,
// and the `fetch` program is a fake that remembers what it was given.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Sent = { steps: { text: string; done: boolean }[]; now: string }
type Answer = { result?: unknown; isError?: true; deny?: string }
type World = {
  /** The checklists the program was given, in order. */
  lists: Sent[]
  /** What a tool answers, in place of the fake's own. */
  answers: Record<string, Answer>
  /** Runs of the program end only once this has. */
  gate: Promise<unknown>
  isMissing: boolean
  /** What the session holds from before. */
  before: { tool: string; input: Record<string, unknown>; result?: unknown; isError?: true }[]
}

function world(on: On, init: Partial<World> = {}) {
  const w: World = { lists: [], answers: {}, gate: Promise.resolve(), isMissing: false, before: [], ...init }
  const clock = mock.clock(on, { now: 0 })
  let ids = w.before.filter(u => u.tool === 'TaskCreate').length
  mock.env(on, { FETCH_EXE: '/opt/fetch/fetch' })
  on('process.hookEnv', () => ({ value: { CLAUDE_CODE_SESSION_ID: 'S1' } }))
  on('process.run', async (_, e) => {
    const [exe, command, ...args] = e.argv
    if (command === 'checklist') w.lists.push(JSON.parse(e.init?.stdin ?? 'null'))
    await w.gate
    return w.isMissing ? { deny: `spawn ${exe} ENOENT` } : { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.messages', () => ({ value: w.before.map((use, i) => ({ role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: `u${i}`, text: 'ok', ...use }] })) }))
  on('tool.call', (_, e) => {
    const { tool, ...input } = e as unknown as { tool: string } & Record<string, any>
    const own = w.answers[tool]
    if (own) return own as { result: unknown }
    if (tool === 'TaskCreate') return { result: { task: { id: String(++ids), subject: input.subject } } }
    if (tool === 'TaskUpdate') return { result: { success: true, taskId: input.taskId, updatedFields: [], ...(input.status && { statusChange: { from: 'pending', to: input.status } }) } }
    if (tool === 'TodoWrite') return { result: { oldTodos: [], newTodos: input.todos } }
    return { result: { stdout: '', stderr: '' } }
  })
  return { w, clock }
}

const use = ($: Engine, tool: string, input: Record<string, unknown>) => $.tool.call({ tool, ...input } as Parameters<Engine['tool']['call']>[0])
const create = ($: Engine, subject: string) => use($, 'TaskCreate', { subject, description: subject })
const update = ($: Engine, taskId: string, more: Record<string, unknown>) => use($, 'TaskUpdate', { taskId, ...more })
const todo = (content: string, status = 'pending') => ({ content, status, activeForm: `${content}ing` })
/** `+dig` is a step that is done. */
const steps = (...l: string[]) => l.map(t => ({ text: t.replace('+', ''), done: t.startsWith('+') }))

describe('the checklist', () => {
  test("follows the thread's tasks as they are made, worked on, renamed and removed", async ($, on) => {
    const { w, clock } = world(on)
    for (const s of ['dig', 'fill', 'plant']) await create($, s)
    await clock.settle()
    expect(w.lists.at(-1)).toEqual({ steps: steps('dig', 'fill', 'plant'), now: '' })
    await update($, '1', { status: 'completed' })
    await update($, '2', { status: 'in_progress', activeForm: 'Filling it' })
    await clock.settle()
    expect(w.lists.at(-1)).toEqual({ steps: steps('+dig', 'fill', 'plant'), now: 'Filling it' })
    await update($, '3', { subject: 'plant reeds' })
    await update($, '2', { status: 'deleted' })
    await clock.settle()
    expect(w.lists.at(-1)).toEqual({ steps: steps('+dig', 'plant reeds'), now: '' })
  })

  test('is the whole list each time when the thread writes it with TodoWrite', async ($, on) => {
    const { w, clock } = world(on)
    await use($, 'TodoWrite', { todos: [todo('dig', 'completed'), todo('fill', 'in_progress')] })
    await clock.settle()
    expect(w.lists.at(-1)).toEqual({ steps: steps('+dig', 'fill'), now: 'filling' })
    await use($, 'TodoWrite', { todos: [todo('paint')] })
    await clock.settle()
    expect(w.lists.at(-1)).toEqual({ steps: steps('paint'), now: '' })
  })

  test('keeps its order when several tasks are made at once', async ($, on) => {
    const { w, clock } = world(on)
    await Promise.all(['dig', 'fill', 'plant'].map(s => create($, s)))
    await clock.settle()
    expect(w.lists.at(-1)!.steps).toEqual(steps('dig', 'fill', 'plant'))
  })

  test('that was all done is over: the next task begins a new one', async ($, on) => {
    const { w, clock } = world(on)
    for (const s of ['dig', 'fill']) await create($, s)
    for (const id of ['1', '2']) await update($, id, { status: 'completed' })
    await create($, 'paint')
    await clock.settle()
    expect(w.lists.at(-1)!.steps).toEqual(steps('paint'))
  })

  test('that was all done is told as done also when the next one begins while the program still runs', async ($, on) => {
    const { w, clock } = world(on)
    let open = () => {}
    w.gate = new Promise<void>(r => { open = r })
    await create($, 'dig')
    await update($, '1', { status: 'completed' })
    await create($, 'paint')
    open()
    await clock.settle()
    // Without the second of these the program can only take the new list for the old one, changed.
    expect(w.lists.map(l => l.steps)).toEqual([steps('dig'), steps('+dig'), steps('paint')])
  })

  test('counts what the session did before the mod was loaded, and nothing that failed', async ($, on) => {
    const { w, clock } = world(on, { before: [
      { tool: 'TaskCreate', input: { subject: 'dig' }, result: { task: { id: '1', subject: 'dig' } } },
      { tool: 'TaskCreate', input: { subject: 'never made' }, result: 'refused', isError: true },
      { tool: 'TaskCreate', input: { subject: 'fill' }, result: { task: { id: '2', subject: 'fill' } } },
    ] })
    await update($, '1', { status: 'completed' })
    await clock.settle()
    expect(w.lists.at(-1)!.steps).toEqual(steps('+dig', 'fill'))
    w.answers.TaskUpdate = { result: { success: false, taskId: '2', updatedFields: [], error: 'blocked' } }
    await update($, '2', { status: 'completed' })
    w.answers.TaskUpdate = { result: 'refused', isError: true }
    await update($, '2', { status: 'completed' })
    await clock.settle()
    expect(w.lists.at(-1)!.steps).toEqual(steps('+dig', 'fill'))
  })

  test("is the thread's own: a subagent's list does not take its place", async ($, on) => {
    const { w, clock } = world(on)
    await use($, 'TodoWrite', { todos: [todo('dig'), todo('fill')] })
    await use($, 'TodoWrite', { todos: [todo('look around')], agentId: 'a1' })
    await clock.settle()
    expect(w.lists.at(-1)!.steps).toEqual(steps('dig', 'fill'))
  })
})

describe("the thread's own call", () => {
  const calls: [string, Record<string, unknown>, unknown][] = [
    ['TodoWrite', { todos: [todo('dig')] }, { oldTodos: [], newTodos: [todo('dig')] }],
    ['TaskCreate', { subject: 'dig', description: 'dig' }, { task: { id: '1', subject: 'dig' } }],
  ]

  test('is answered at once and unchanged while the program hangs, and when it cannot run', async ($, on) => {
    const { w, clock } = world(on)
    let open = () => {}
    w.gate = new Promise<void>(r => { open = r })
    w.isMissing = true
    for (const [tool, input, result] of calls) {
      w.answers[tool] = { result }
      expect((await use($, tool, input)).result).toEqual(result)
    }
    open()
    await clock.settle()
    expect(w.lists.length).toBeGreaterThan(0)
  })

  test('is answered unchanged when its result is not of the form expected, or it was refused', async ($, on) => {
    const { w } = world(on)
    for (const [tool, input] of calls) {
      for (const result of [null, 'text', { task: null, newTodos: 7 }]) {
        w.answers[tool] = { result }
        expect((await use($, tool, input)).result).toEqual(result)
      }
      w.answers[tool] = { deny: 'not now' }
      expect((await use($, tool, input)).deny).toBe('not now')
    }
  })
})
