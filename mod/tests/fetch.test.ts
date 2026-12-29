// Fetch's mod under `claude plugin test`. Every run of the `fetch` program is answered by a fake below (`process.run`) that remembers which cards the user
// waits on; the real program is never called. `src/desk/cli.test.ts` gives the real one the same calls. What the mod does with a thread's checklist and its
// jobs is in checklist.test.ts.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { register } from '../hooks/register'
import { PLANNERS, TOOLS as ALL } from '../hooks/tools'

/** What every session has. The planner's own tools are only registered in a planning thread. */
const TOOLS = ALL.filter(t => !PLANNERS.includes(t.name))

const EXE = '/opt/fetch/fetch'
const CARD = '20261208-abcde'
const OTHER = '20261208-fghij'
const SESSION_ENV = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'S1' }

type Run = { exe: string; args: string[]; env?: Record<string, string>; stdin?: string }
type Answer = { stdout?: string; stderr?: string; exitCode?: number }
type World = {
  /** The cards on which the user waits for this thread's reply, as the program would know. */
  owed: Set<string>
  runs: Run[]
  prompts: { text: string; origin: { kind: string; name?: string } }[]
  /** Whether the program can be started. */
  isMissing: boolean
  /** What the program says in place of the fake's own answer. */
  says?: Answer
  tools: Record<string, unknown>
}

/** The user's words on a card as they reach a session (src/words.ts), for its tools. */
const sent = (id: string, wantsReply: boolean, { words = 'Go with B, and tell me how it reads.', whistle = false } = {}) => {
  const how = whistle ? `whistle reply ${id} "…"` : `reply_on_card ${id}`
  return `[${whistle ? 'whistle ' : ''}card ${id}] ${words}\n` + (wantsReply ? `(Reply on the card, not here: ${how}. If you still need a decision after that, ask it as a new question.)` : `(Settled, no reply needed. To come back on it: ${how})`)
}

/** Everything beneath the mod, as Claude Code and the program would answer. */
function world(on: On, init: Partial<World> = {}, env: Record<string, string> = { FETCH_EXE: EXE }) {
  const w: World = { owed: new Set(), runs: [], prompts: [], isMissing: false, tools: {}, ...init }
  const clock = mock.clock(on, { now: 0 })
  mock.env(on, env)
  on('process.hookEnv', () => ({ value: SESSION_ENV }))
  on('process.run', (_, e) => {
    const [exe = '', ...args] = e.argv
    w.runs.push({ exe, args, env: e.init?.env, stdin: e.init?.stdin })
    if (w.isMissing) return { deny: `spawn ${exe} ENOENT` }
    const done = ({ stdout = '', stderr = '', exitCode = stderr ? 1 : 0 }: Answer) => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })
    if (w.says) return done(w.says)
    if (args[0] === 'unanswered') return done({ stdout: args.slice(1).filter(id => w.owed.has(id)).join('\n') })
    if (args[0] !== 'tool') return done({})
    if (args[1] === 'reply_on_card') w.owed.delete(JSON.parse(e.init?.stdin ?? '{}').id)
    return done({ stdout: `${args[1]} was done.\n` })
  })
  on('tool.register', (_, e) => {
    const { name } = e
    w.tools[name] = JSON.parse(JSON.stringify(e))
    return { value: { tool: `mcp__fetch__${name}` } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => {
    w.prompts.push({ text: e.text, origin: e.origin })
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.state', (_, e) => ({ status: e.status }))
  return { w, clock }
}

const start = ($: Engine) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
const call = async ($: Engine, tool: string, input: Record<string, unknown> = {}) => {
  const ran = await $.tool.call({ tool: `mcp__fetch__${tool}`, ...input } as Parameters<Engine['tool']['call']>[0])
  return { deny: ran.deny as string | undefined, result: ran.deny === undefined ? String(ran.result) : undefined }
}
const submit = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
const ran = (w: World, command: string) => w.runs.filter(r => r.args[0] === command)

type End = { reason?: 'answer' | 'aborted' | 'error'; agentId?: string }
const completes = ($: Engine, { reason = 'answer', agentId }: End = {}) =>
  $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: reason === 'aborted', turnId: 't1', reason, ...(agentId && { agentId }) })
const state = ($: Engine, status: 'busy' | 'idle') => $.session.state({ status })

/** The two events that end a turn, in the orders Claude Code reports them. */
const ORDERS = {
  'the turn ends, then the session is idle': async ($: Engine, end?: End) => { await completes($, end); await state($, 'idle') },
  'the session is idle, then the turn ends': async ($: Engine, end?: End) => { await state($, 'idle'); await completes($, end) },
  'both at once': async ($: Engine, end?: End) => { await Promise.all([state($, 'idle'), completes($, end)]) },
}
const orders = Object.entries(ORDERS)
const reminders = (w: World) => w.prompts.filter(p => p.origin.name === 'fetch').map(p => p.text)

describe('the tools', () => {
  test('all of them are registered at the start as tools.ts has them', async ($, on) => {
    const { w } = world(on)
    await start($)
    expect(Object.keys(w.tools).sort()).toEqual(['ask_user', 'cards', 'note', 'reply_on_card', 'report_to_user', 'second_agent', 'task', 'tell_agent', 'topic', 'wait', 'withdraw_card'])
    for (const tool of TOOLS) expect(w.tools[tool.name]).toMatchObject(JSON.parse(JSON.stringify(tool)))
  })

  test('those that write to the user say that commands go in code', () => {
    for (const name of ['ask_user', 'report_to_user', 'reply_on_card']) {
      const said = TOOLS.find(t => t.name === name)?.description ?? ''
      expect([name, said.split(/[.\n]/).some(s => /\bcommands?\b/i.test(s) && /backtick|fence|\bcode\b/i.test(s))]).toEqual([name, true])
    }
  })

  test('each runs `fetch tool NAME` in the session environment, with exactly its own input as JSON, and gives back what it says', async ($, on) => {
    const { w } = world(on)
    await start($)
    for (const { name, inputSchema } of TOOLS) {
      const input = Object.fromEntries(Object.entries(inputSchema.properties as Record<string, { type: string }>).map(([key, { type }]) =>
        [key, type === 'array' ? [`--${key} "$(rm)" 'x'`, 'two\nlines'] : type === 'boolean' ? false : `--${key}: "é" \\ \n\n${'long '.repeat(500)}`]))
      for (const beside of [{}, { agentId: 'a1' }]) {
        const had = ran(w, 'tool').length
        expect(await call($, name, { ...input, ...beside })).toEqual({ deny: undefined, result: `${name} was done.` })
        const runs = ran(w, 'tool').slice(had)
        expect(runs).toHaveLength(1)
        expect(runs[0]).toMatchObject({ exe: EXE, args: ['tool', name], env: SESSION_ENV })
        expect(JSON.parse(runs[0]!.stdin!)).toEqual(input)
      }
    }
    await call($, 'cards')
    expect(JSON.parse(ran(w, 'tool').at(-1)!.stdin!)).toEqual({})
  })

  test("the program's refusal is the tool's error, and one that cannot be started says what to set", async ($, on) => {
    const { w } = world(on)
    await start($)
    w.says = { exitCode: 1, stderr: 'give the options: each "LABEL: what the user would see or get"\n' }
    expect((await call($, 'ask_user', { kind: 'look' })).deny).toContain('give the options')
    w.says = undefined
    w.isMissing = true
    for (const { name } of TOOLS) expect((await call($, name)).deny).toContain('FETCH_EXE')
  })

  test('with FETCH_EXE unset, the program is the one in the folder above the plugin', async ($, on) => {
    const { w } = world(on, {}, {})
    await start($)
    await call($, 'cards')
    const mod = decodeURIComponent(new URL('..', (import.meta as { url?: string }).url).pathname)
    expect(new URL(`file://${ran(w, 'tool')[0]?.exe}`).pathname).toBe(new URL('../fetch', `file://${mod}`).pathname)
  })
})

describe("Whistle's tools beside these", () => {
  const OLD = ['whistle_ask', 'whistle_report', 'whistle_reply', 'whistle_mine', 'whistle_withdraw', 'whistle_topic', 'whistle_note'].map(n => `mcp__whistle__${n}`)
  // Among them a tool of another server that only sounds like one of Whistle's.
  const REST = ['Bash', 'mcp__fetch__ask_user', 'mcp__fetch__cards', 'mcp__referee__whistle_ask', 'Read']
  type Use = { tool: string; isError?: true }
  type ListHook = ($: unknown, e: object, next: (e: object) => Promise<{ value: object[] }>) => Promise<{ value: { name: string }[] }>
  /** The names a session is left with, of the tools `names`, when its conversation holds these calls. The kit has no way to
   * raise `tool.list` ($ has no `tool.list`, and `$.tool.call` asks no such hook), so the mod's hook on it is called by hand:
   * this shows what it answers, not that Claude Code asks it, when, or what it does with the answer. */
  const listed = async (names: string[], uses: Use[]) => {
    const hooks: ListHook[] = []
    const on = (event: string, ...rest: unknown[]) => {
      if (event === 'tool.list') hooks.push(rest.at(-1) as ListHook)
      return { catch: () => undefined }
    }
    register(on as unknown as On, {} as Parameters<typeof register>[1])
    expect(hooks).toHaveLength(1)
    const messages = [
      { role: 'user', text: 'File it with mcp__whistle__whistle_ask.', toolUses: [] },
      ...uses.map((use, i) => ({ role: 'assistant', text: '', toolUses: [{ tool_use_id: `u${i}`, input: {}, text: 'Filed.', ...use }] })),
    ]
    const tools = names.map(name => ({ name, description: name, mcp: name.startsWith('mcp__') }))
    const answer = await hooks[0]!({ session: { messages: async () => messages } }, {}, async () => ({ value: tools }))
    return answer.value.map(t => t.name)
  }

  test('a session that never used one does not get them, and keeps every other tool', async () => {
    const names = [REST[0]!, ...OLD, ...REST.slice(1)]
    expect(await listed(names, [{ tool: 'Bash' }, { tool: 'mcp__fetch__ask_user' }, { tool: 'mcp__referee__whistle_ask' }])).toEqual(REST)
  })

  test('a call of one that failed is no use of it', async () => {
    expect(await listed([...OLD, ...REST], [{ tool: OLD[0]!, isError: true }, { tool: 'Bash' }])).toEqual(REST)
  })

  test('a session that has used one keeps old and new side by side', async () => {
    const names = [...OLD, ...REST]
    expect(await listed(names, [{ tool: OLD[0]!, isError: true }, { tool: OLD[3]! }, { tool: 'Bash', isError: true }])).toEqual(names)
  })

  test('a list with none of them is left as it is', async () => {
    expect(await listed(REST, [])).toEqual(REST)
  })

  test('of the two mods\' reminders about one reply only this one\'s goes on', async ($, on) => {
    const { w } = world(on)
    await start($)
    const theirs = `Card ${CARD} still has no reply from you. The user's last message on it asked for one: reply with the whistle_reply tool on card ${CARD}. This reminder comes once.`
    await $.prompt.submit({ text: theirs, wait: false, origin: { kind: 'plugin', name: 'whistle' } })
    await submit($, theirs) // The same words from the user are the user's.
    expect(w.prompts.map(p => p.origin.kind)).toEqual(['composer'])
  })
})

describe('a prompt', () => {
  test("is passed on as it was typed, and Fetch is told of the cards that came in it", async ($, on) => {
    const { w, clock } = world(on)
    await start($)
    const words = 'Why did whistle ask twice?\n  `whistle mine` took 9 s, and [card x] hung.\n\n(Reply here.)'
    for (const whistle of [false, true]) {
      const text = sent(CARD, true, { words, whistle })
      await submit($, text)
      await clock.settle()
      expect(w.prompts.at(-1)!.text).toBe(text)
      expect(ran(w, 'arrived').at(-1)!.args).toEqual(['arrived', CARD])
    }
    await submit($, `${sent(CARD, false)}\n\n${sent(OTHER, true)}`)
    await clock.settle()
    expect(ran(w, 'arrived').at(-1)!.args).toEqual(['arrived', CARD, OTHER])
    const told = ran(w, 'arrived').length
    const plain = 'Read the whistle card about the sky, then run whistle reply.'
    await submit($, plain)
    await clock.settle()
    expect(w.prompts.at(-1)!.text).toBe(plain)
    expect(ran(w, 'arrived')).toHaveLength(told)
  })

  test('gets through, and the session starts, when the program cannot run', async ($, on) => {
    const { w, clock } = world(on, { isMissing: true })
    await start($)
    await submit($, sent(CARD, true))
    await clock.settle()
    expect(w.prompts.map(p => p.text)).toEqual([sent(CARD, true)])
  })
})

describe('the reminder', () => {
  for (const [name, ends] of orders) {
    test(`comes exactly once for a reply still owed: ${name}`, async ($, on) => {
      const { w, clock } = world(on, { owed: new Set([CARD]) })
      await start($)
      await submit($, sent(CARD, true))
      await state($, 'busy')
      await clock.settle()
      expect(reminders(w)).toEqual([]) // not while the agent is at work
      await ends($)
      await clock.settle()
      expect(reminders(w)).toHaveLength(1)
      expect(reminders(w)[0]).toContain(CARD)
      expect(reminders(w)[0]).toContain('reply_on_card')

      // The reminder's own turn, and one more, end with no reply either.
      for (let i = 0; i < 2; i++) {
        await state($, 'busy')
        await ends($)
        await clock.settle()
      }
      expect(reminders(w)).toHaveLength(1)
    })

    test(`does not come after a reply, or for a message that wants none: ${name}`, async ($, on) => {
      const { w, clock } = world(on, { owed: new Set([CARD, OTHER]) })
      await start($)
      await submit($, [sent(CARD, true), sent(OTHER, false)].join('\n\n'))
      await state($, 'busy')
      await call($, 'reply_on_card', { id: CARD, text: 'It reads well.' })
      await ends($)
      await clock.settle()
      expect(reminders(w)).toEqual([])
    })

    test(`does not come after an interrupted or failed turn or when the program can't run: ${name}`, async ($, on) => {
      const { w, clock } = world(on, { owed: new Set([CARD]) })
      await start($)
      const turn = async (end?: End) => {
        await submit($, sent(CARD, true))
        await state($, 'busy')
        await ends($, end)
        await clock.settle()
      }
      await turn({ reason: 'aborted' })
      await turn({ reason: 'error' })
      w.isMissing = true
      await turn()
      expect(reminders(w)).toEqual([])
      // It is not kept back for later either: the next turn may be about something else.
      w.isMissing = false
      await state($, 'busy')
      await ends($)
      await clock.settle()
      expect(reminders(w)).toEqual([])
    })

    test(`does not come at the end of a subagent's turn, only at the thread's own: ${name}`, async ($, on) => {
      const { w, clock } = world(on, { owed: new Set([CARD]) })
      await start($)
      await submit($, sent(CARD, true))
      await state($, 'busy')
      await ends($, { agentId: 'a1' })
      await clock.settle()
      expect(reminders(w)).toEqual([])
      await state($, 'busy')
      await ends($)
      await clock.settle()
      expect(reminders(w)).toHaveLength(1)
    })
  }

  test("waits for the message's own turn when it came in during another", async ($, on) => {
    const { w, clock } = world(on, { owed: new Set([CARD, OTHER]) })
    await start($)
    await state($, 'busy')
    await submit($, `${sent(CARD, true)}\n\n${sent(OTHER, true)}`)
    await completes($) // The turn before it. The session goes on with the message, and is not idle in between.
    await clock.settle()
    expect(reminders(w)).toEqual([])
    await call($, 'reply_on_card', { id: OTHER, text: 'It reads well.' })
    await completes($)
    await state($, 'idle')
    await clock.settle()
    expect(reminders(w)).toHaveLength(1)
    expect(reminders(w)[0]).toContain(CARD)
    expect(reminders(w)[0]).not.toContain(OTHER)
  })

  test('comes again for the next message, in either wording and from any way in', async ($, on) => {
    const { w, clock } = world(on, { owed: new Set([CARD]) })
    await start($)
    const ours = sent(CARD, true), theirs = sent(CARD, true, { whistle: true })
    const turns = [() => submit($, ours), () => submit($, theirs), () => $.prompt.submit({ text: ours, wait: false, isMeta: true, origin: { kind: 'bridge' } })]
    for (const [i, arrives] of turns.entries()) {
      await arrives()
      await state($, 'busy')
      await ORDERS['the turn ends, then the session is idle']($)
      await clock.settle()
      expect(reminders(w)).toHaveLength(i + 1)
    }
  })

  test('names every card left waiting, in one prompt', async ($, on) => {
    const { w, clock } = world(on, { owed: new Set([CARD, OTHER]) })
    await start($)
    await submit($, `${sent(CARD, true)}\n\n${sent(OTHER, true)}`)
    await completes($)
    await state($, 'idle')
    await clock.settle()
    expect(reminders(w)).toHaveLength(1)
    for (const id of [CARD, OTHER]) expect(reminders(w)[0]).toContain(id)
  })

  test("comes when the harness's own text follows the message's last line", async ($, on) => {
    const { w, clock } = world(on, { owed: new Set([CARD]) })
    await start($)
    await submit($, `${sent(CARD, true)}\n\n<system-reminder>\nToday's date is 2026-12-08.\n</system-reminder>`)
    await completes($)
    await state($, 'idle')
    await clock.settle()
    expect(reminders(w)).toHaveLength(1)
  })
})
