// The mod in the session of a planning thread's agent, and in every other: `fetch role` says which it is. The program and the tools beneath are fakes; the
// real `fetch role` is in src/desk/cli.ts.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Answer = { stdout?: string; stderr?: string; exitCode?: number }
const FREE = ['/tmp', '/home/me/.claude/projects']
const PLANNER: Answer = { stdout: `${JSON.stringify({ planner: true, free: FREE })}\n` }

/** Everything beneath the mod. `role` is what the program answers to `fetch role`, null when it can't be started. */
function world(on: On, role: Answer | null) {
  const w = { registered: [] as string[], ran: [] as { tool: string; input: Record<string, unknown> }[], runs: [] as { args: string[]; stdin?: string }[] }
  mock.clock(on, { now: 0 })
  mock.env(on, { FETCH_EXE: '/opt/fetch/fetch' })
  on('process.hookEnv', () => ({ value: { CLAUDE_CODE_SESSION_ID: 'S1' } }))
  on('process.run', (_, e) => {
    const [exe, ...args] = e.argv
    w.runs.push({ args, stdin: e.init?.stdin })
    if (args[0] === 'role' && !role) return { deny: `spawn ${exe} ENOENT` }
    const { stdout = '', stderr = '', exitCode = 0 } = args[0] === 'role' ? role! : args[0] === 'tool' ? { stdout: 'The plan as it is.' } : {}
    return { value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.register', (_, e) => { w.registered.push(e.name); return { value: { tool: `mcp__fetch__${e.name}` } } })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.messages', () => ({ value: [] }))
  on('tool.call', (_, e) => {
    const { tool, tool_use_id: _id, ...input } = e as unknown as { tool: string } & Record<string, unknown>
    w.ran.push({ tool, input })
    return { result: 'done' }
  })
  return w
}
const start = ($: Engine) => $.session.start({ cwd: '/w/lake', surface: 'terminal', isInteractive: true })
/** Whether the call went through to the tool itself, and as it was. */
async function goes($: Engine, w: ReturnType<typeof world>, tool: string, input: Record<string, unknown>) {
  const before = w.ran.length, done = await $.tool.call({ tool, ...input } as Parameters<Engine['tool']['call']>[0]), through = w.ran.slice(before)
  if (through.length) expect(through).toEqual([{ tool, input }])
  // Refused, it says why.
  else expect(String(done.deny ?? '').length).toBeGreaterThan(0)
  return through.length > 0
}
/** Each tool that changes a file, with the name of its path. */
const EDITS = [['Edit', 'file_path'], ['Write', 'file_path'], ['MultiEdit', 'file_path'], ['NotebookEdit', 'notebook_path']] as const
const WHO = [{}, { agentId: 'a1' }]
const PUTS_UP = [['AskUserQuestion', { questions: [] }], ['EnterPlanMode', {}]] as const
const OTHERS = [['Bash', { command: 'rm -r /w/lake/src' }], ['Read', { file_path: '/w/lake/a.ts' }], ['Grep', { pattern: 'x', path: '/w/lake' }], ['WebSearch', { query: 'piers' }], ['mcp__other__Write', { file_path: '/w/lake/a.ts' }]] as const

describe("a planning thread's agent", () => {
  test('has the tool plan beside the others, and a call to it reaches the program with its input', async ($, on) => {
    const w = world(on, PLANNER)
    await start($)
    expect(w.registered.filter(n => n === 'plan')).toHaveLength(1)
    expect(w.registered).toContain('topic')
    const input = { goal: 'A pier', pieces: [{ text: 'Lay the planks', done: 'one can walk on it' }], start: ['P1'], go: 'send it all' }
    const done = await $.tool.call({ tool: 'mcp__fetch__plan', ...input } as Parameters<Engine['tool']['call']>[0])
    expect(done.result).toBe('The plan as it is.')
    expect(w.runs.filter(r => r.args[0] === 'tool').map(r => [r.args, JSON.parse(r.stdin!)])).toEqual([[['tool', 'plan'], input]])
  })

  test('changes files in its free folders only, by itself and through its subagents', async ($, on) => {
    const w = world(on, PLANNER)
    await start($)
    const inside = ['/tmp/try.ts', '/tmp/deep/down/try.ts', '/tmp/a..b/try.ts', '/home/me/.claude/projects/lake/memory/x.md']
    const outside = ['/w/lake/src/a.ts', '/tmpother/a.ts', '/tmp-2/a.ts', '/tmp/../w/lake/a.ts', '/tmp/x/../../w/lake/a.ts', '/tmp/..', '/home/me/.claude/projects-old/a.md', '/home/me/.claude/settings.json', '/w/tmp/a.ts', 'src/a.ts', 'tmp/a.ts', '../a.ts', '']
    for (const [tool, path] of EDITS) for (const who of WHO) {
      for (const p of inside) expect([tool, who, p, await goes($, w, tool, { [path]: p, ...who })]).toEqual([tool, who, p, true])
      for (const p of outside) expect([tool, who, p, await goes($, w, tool, { [path]: p, ...who })]).toEqual([tool, who, p, false])
    }
  })

  test("can't put up a question or a plan in its tab, and neither can its subagents", async ($, on) => {
    const w = world(on, PLANNER)
    await start($)
    for (const [tool, input] of PUTS_UP) for (const who of WHO) expect([tool, who, await goes($, w, tool, { ...input, ...who })]).toEqual([tool, who, false])
  })

  test('uses every other tool as it is', async ($, on) => {
    const w = world(on, PLANNER)
    await start($)
    for (const [tool, input] of OTHERS) for (const who of WHO) expect([tool, who, await goes($, w, tool, { ...input, ...who })]).toEqual([tool, who, true])
  })
})

describe('every other session has no plan and is not held up', () => {
  const ANSWERS: [string, Answer | null][] = [
    ['no planner', {}],
    ["the program can't run", null],
    ['the program fails, whatever it printed', { ...PLANNER, stderr: 'no such command', exitCode: 1 }],
    ['words in place of JSON', { stdout: 'fetch: what is role?' }],
    ['half of the JSON', { stdout: '{"planner":true,"free":["/tmp"' }],
    ['null', { stdout: 'null' }],
    ['a number', { stdout: '7' }],
    ['no folders in it', { stdout: '{"planner":true}' }],
    ['free that is no list', { stdout: '{"planner":true,"free":"/tmp"}' }],
  ]
  for (const [what, role] of ANSWERS)
    test(what, async ($, on) => {
      const w = world(on, role)
      await start($)
      expect(w.registered).toContain('ask_user')
      expect(w.registered).not.toContain('plan')
      const calls: [string, Record<string, unknown>][] = [...EDITS.map(([tool, path]): [string, Record<string, unknown>] => [tool, { [path]: '/w/lake/src/a.ts' }]), ...PUTS_UP.map(([t, i]): [string, Record<string, unknown>] => [t, i]), ...OTHERS.map(([t, i]): [string, Record<string, unknown>] => [t, i])]
      for (const [tool, input] of calls) expect([tool, await goes($, w, tool, input)]).toEqual([tool, true])
    })
})
