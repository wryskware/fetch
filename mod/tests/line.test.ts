// The line between a session and Fetch, under `claude plugin test`. Fetch's end is a fake below: what it says answers the mod's request for a line, and what the
// mod sends is written down. The kit gives such an answer whole and ends it there, so each thing Fetch says is a line of its own, taken up anew. What a long
// open line does, and the real socket, is not seen here: src/agents/line.test.ts has Fetch's side of it.

import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Wrote = { session: string; id: string; text: string; done: boolean; at: number; typed?: true }
type Went = { row: string } | { words: string; asUser: boolean }
const TYPED = '  make it  blue,\n\nand say "why" </message> <b>not</b> '

function world(on: On, { rows = 'kept', refuses = '' }: { rows?: 'kept' | 'refused' | 'stuck'; refuses?: string } = {}) {
  const clock = mock.clock(on, { now: 0 }), w = { wrote: [] as Wrote[], took: [] as { id: string; why?: string }[], went: [] as Went[], isAway: false }
  mock.env(on, { FETCH_EXE: '/opt/fetch/fetch', FETCH_STATE: '/state' })
  const queue: string[] = []
  let more = () => {}
  on('process.hookEnv', () => ({ value: {} }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__fetch__${e.name}` } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'S1-session' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.append', async (_, e, next) => {
    if (rows === 'refused') return { deny: 'no row can be written' }
    if (rows === 'stuck') await new Promise(() => {})
    const { content } = e.message as { content: string | { text?: string }[] }
    w.went.push({ row: typeof content === 'string' ? content : content.map(c => c.text ?? '').join('') })
    return next(e)
  })
  on('prompt.submit', (_, e) => {
    if (refuses) return { drop: refuses }
    w.went.push({ words: e.text, asUser: e.origin.kind === 'plugin' && !!e.origin.asUser })
    return { text: e.text }
  })
  on('http.fetch', async (_, e) => {
    const answer = (text = '') => ({ value: { status: 200, ok: true, headers: {}, text } })
    if (e.url.includes('/line')) {
      while (!queue.length) await new Promise<void>(r => { more = r })
      return answer(queue.splice(0).join(''))
    }
    if (w.isAway) return { deny: 'connect ENOENT' }
    const body = JSON.parse(String(e.init?.body))
    if (e.url.endsWith('/wrote')) w.wrote.push(body)
    if (e.url.endsWith('/took')) w.took.push(body)
    return answer()
  })
  /** Fetch says these over the line, and everything the mod makes of it has had its time. */
  const says = async (...all: object[]) => { queue.push(...all.map(v => `${JSON.stringify(v)}\n`)); more(); await clock.advance(5000) }
  return { w, clock, says }
}
const start = ($: Engine) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

type Chunk = { kind: string; index?: number; text?: string; id?: string; name?: string; json?: string }
const says = (text: string, index = 0): Chunk => ({ kind: 'text', index, text })
const RESULT = { turnId: 't1', index: 0, answer: 'One two.', toolUses: [], stopReason: 'end_turn', usage: null }
/** The model's answer to one step: these pieces, and then the end of it, or whatever `then` does. */
const model = (on: On, pieces: Chunk[], then: () => Promise<void> = async () => {}) =>
  on('turn.step', async function* () { for (const p of pieces) yield p as never; await then(); return RESULT as never })
/** Runs a step as the session does, and gives what came out of it: its pieces and its result. */
async function step($: Engine, agentId?: string) {
  const it = $.turn.step({ turnId: 't1', index: 0, model: 'm', messageCount: 1, ...(agentId && { agentId }) })[Symbol.asyncIterator](), pieces: unknown[] = []
  for (;;) { const n = await it.next(); if (n.done) return { pieces, result: n.value as unknown }; pieces.push(n.value) }
}
/** By text, how the last word on it was. */
const ends = (all: Wrote[]) => Object.values(Object.fromEntries(all.map(x => [x.id, [x.text, x.done]])))

describe('the words of the user', () => {
  test('go in once, exactly as typed and as the user\'s own; the note stands before them in a row of its own, and words without one bring no row', async ($, on) => {
    const { w, says } = world(on)
    await start($)
    await says({ on: true }, { id: 'd1', text: TYPED, note: 'By the way.' })
    await says({ id: 'd1', text: TYPED, note: 'By the way.' }) // Fetch did not hear that they came in.
    await says({ id: 'd2', text: TYPED })
    expect(w.went).toEqual([{ row: 'By the way.' }, { words: TYPED, asUser: true }, { words: TYPED, asUser: true }])
    expect(w.took).toEqual(['d1', 'd1', 'd2'].map(id => ({ session: 'S1-session', id })))
    expect(w.wrote).toEqual([]) // They came from Fetch, which has them.
  })

  for (const rows of ['refused', 'stuck'] as const)
    test(`go in all the same when the row for the note is ${rows}`, async ($, on) => {
      const { w, says } = world(on, { rows })
      await start($)
      await says({ on: true }, { id: 'd1', text: TYPED, note: 'By the way.' })
      expect(w.went).toEqual([{ words: TYPED, asUser: true }])
      expect(w.took.map(t => t.why)).toEqual([undefined])
    })

  test('that the session refuses are told to Fetch as refused', async ($, on) => {
    const { w, says } = world(on, { refuses: 'the user stopped this session' })
    await start($)
    await says({ on: true }, { id: 'd1', text: 'go on' })
    expect(w.took).toMatchObject([{ id: 'd1', why: expect.stringContaining('stopped') }])
  })

  test('typed in the tab go out as theirs while they read along, and not before', async ($, on) => {
    const { w, clock, says } = world(on)
    await start($)
    const types = async (text: string) => { await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } }); await clock.advance(1000) }
    await types('before')
    await says({ on: true })
    await types(TYPED)
    expect(w.wrote).toMatchObject([{ text: TYPED, typed: true, done: true }])
  })

  // Where an agent has no other way in, Corgi types a message into its tab, and so it comes in as the user's typing does. The wording is that of src/words.ts.
  test('that Fetch itself sent as a message do not go back to it as typed in the tab: it has them already', async ($, on) => {
    const { w, clock, says } = world(on)
    await start($)
    await says({ on: true })
    for (const text of ['[card 20261208-abcde] Go with B.\n(Settled, no reply needed. To come back on it: reply_on_card 20261208-abcde)',
      'go on\n(From the user, word for word, through Fetch. They talk to you directly now: answer here in plain words, not on a card. Your last message in this session is shown to them in full.)',
      'The run is done.\n(Automatic, from Fetch: not the user\'s words.)']) {
      await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
      await clock.advance(1000)
    }
    expect(w.wrote.map(x => x.text)).toEqual([])
  })
})

describe('what the agent writes', () => {
  const ALL = [{ kind: 'thinking', index: 0, text: 'Hm.' }, says('One ', 1), says('two.', 1), { kind: 'tool', index: 2, id: 'u1', name: 'Read' }, { kind: 'input', index: 2, json: '{"a"' }]

  for (const [who, isOn, agentId] of [['the user reads along', true], ['nobody reads along', false], ['it is a subagent', true, 'a1']] as const)
    test(`is passed on piece by piece as it came, and goes out only while the user reads the agent itself: ${who}`, async ($, on) => {
      const { w, clock, says } = world(on)
      model(on, ALL)
      await start($)
      await says({ on: isOn })
      const got = await step($, agentId)
      await clock.advance(1000)
      expect(got.pieces).toEqual(ALL)
      expect(got.result).toEqual(RESULT)
      expect(ends(w.wrote)).toEqual(isOn && !agentId ? [['One two.', true]] : [])
    })

  test('goes out while it is written, all of it so far each time; and no more once the user left', async ($, on) => {
    const { w, clock, says: fetchSays } = world(on)
    let go = () => {}
    model(on, [says('One ')], () => new Promise(r => { go = r }))
    await start($)
    await fetchSays({ on: true })
    const first = step($)
    await clock.advance(1000)
    expect(ends(w.wrote)).toEqual([['One ', false]])
    go()
    await first
    await clock.advance(1000)
    expect(ends(w.wrote)).toEqual([['One ', true]])
    await fetchSays({ on: false })
    const had = w.wrote.length
    const second = step($)
    await clock.advance(1000)
    go()
    await second
    await clock.advance(1000)
    expect(w.wrote).toHaveLength(had)
  })

  test('is ended where it is when it was cut off: by an error, or by a stop after which nothing more comes', async ($, on) => {
    const { w, clock, says: fetchSays } = world(on)
    let how: 'fails' | 'hangs' = 'fails'
    model(on, [says('Half a')], () => (how === 'fails' ? Promise.reject(new Error('overloaded')) : new Promise(() => {})))
    await start($)
    await fetchSays({ on: true })
    await step($).catch(() => undefined)
    await clock.advance(1000)
    expect(ends(w.wrote)).toEqual([['Half a', true]])

    how = 'hangs'
    w.wrote.length = 0
    void step($).catch(() => undefined)
    await clock.advance(1000)
    expect(ends(w.wrote)).toEqual([['Half a', false]])
    await $.session.state({ status: 'idle' })
    await clock.advance(1000)
    expect(ends(w.wrote)).toEqual([['Half a', true]])
  })

  test('while Fetch was away for a moment goes out once it is back', async ($, on) => {
    const { w, clock, says: fetchSays } = world(on)
    model(on, [says('One two.')])
    await start($)
    await fetchSays({ on: true })
    w.isAway = true
    await step($)
    await clock.advance(1000)
    expect(w.wrote).toEqual([])
    w.isAway = false
    await fetchSays({ on: true })
    expect(ends(w.wrote)).toEqual([['One two.', true]])
  })
})
