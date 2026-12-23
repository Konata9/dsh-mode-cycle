/**
 * Unit tests for the Host half of Ask mode: the `/ask` command, the ask
 * projection, the prompt sections and the read-only tool guard. The plugin
 * module is imported directly and applied to a fake Cordis context: no real
 * harness services are involved.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const host = await import(pathToFileURL(new URL('../index.js', import.meta.url).pathname).href)

/**
 * Every tool the read-only guard must refuse while Ask mode is active. This mirrors the
 * deny list in index.js: a name dropped there by mistake has to fail here.
 */
const DENIED_TOOLS = [
  'write',
  'edit',
  'apply_patch',
  'str_replace_editor',
  'bash',
  'pwsh',
  'terminal',
  'subagent',
  'subagent_fork',
  'send_message',
  'workflow',
  'job_kill',
  'schedule_create',
  'schedule_edit',
  'create_goal',
  'update_goal',
  'generate_image',
  'generate_images',
  'edit_image',
  'decompose_image_layers',
  'cua_run_code',
  'plugin_manager',
  'run_code',
]

/** Fold a projection state from the recorded events, like the real registry does. */
function fold(definition, events) {
  let state = definition.init()
  for (const event of events) state = definition.apply(state, event)
  return state
}

/** Build a fake Host context that records everything the plugin registers. */
async function createHost(options = {}) {
  const sections = []
  const commands = []
  const guards = []
  const warnings = []
  const optional = options.services ?? {}
  const sessions = new Map()
  const sessionOf = id => {
    if (!sessions.has(id)) sessions.set(id, { id, events: [] })
    return sessions.get(id)
  }
  const emit = (session, event) => {
    session.events.push(event)
  }

  const ctx = {
    logger: { warn: (...args) => warnings.push(args) },
    sessionProjections: {
      async register(definition) {
        ctx.projection = definition
        return {
          stateOf: session => {
            if (options.stateOfThrows === true) throw new Error('projection unavailable')
            return fold(definition, session.events)
          },
        }
      },
    },
    systemPrompt: {
      section(section) {
        sections.push(section)
        return () => {}
      },
    },
    tools: {
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
    },
    commands: {
      register(definition) {
        commands.push(definition)
        return () => {}
      },
    },
    inject(names, callback) {
      callback(ctx)
      return () => {}
    },
    get(name) {
      return optional[name]
    },
    effect(callback) {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
  }

  await host.apply(ctx)

  const agentOf = session => {
    const agent = {
      session,
      steered: [],
      steer(message) {
        agent.steered.push(message)
      },
    }
    return agent
  }
  const run = (definition, rawInput, attachments = []) => {
    const session = sessionOf('s1')
    const agent = agentOf(session)
    return {
      agent,
      result: definition.handler({ agent, rawInput, attachments }),
    }
  }
  const askRun = (commandId, args) =>
    emit(sessionOf('s1'), { type: 'command/run', data: { name: 'ask', args, commandId } })
  const askDone = (commandId, kind = 'success') =>
    emit(sessionOf('s1'), { type: 'command/done', data: { commandId, kind } })
  const state = () => ctx.projection.wire.view(fold(ctx.projection, sessionOf('s1').events))

  return { ctx, sections, commands, guards, warnings, sessionOf, agentOf, run, askRun, askDone, state, emit }
}

test('the Host half registers the ask command, two prompt sections and a guard', async () => {
  const harness = await createHost()
  assert.equal(harness.commands.length, 1)
  const command = harness.commands[0]
  assert.equal(command.name, 'ask')
  assert.deepEqual(command.input, { hint: '[off|question]', attachments: true })
  assert.deepEqual(
    harness.sections.map(section => section.name),
    ['ask:policy', 'ask:status'],
  )
  assert.equal(harness.guards.length, 1)
})

test('the ask projection folds command records and survives reload', async () => {
  const harness = await createHost()
  const definition = harness.ctx.projection
  const fresh = definition.init()
  assert.deepEqual(fresh, { active: false, entered: false, running: null })
  assert.equal(definition.apply(fresh, { type: 'session/title', data: {} }), fresh)

  harness.askRun('c1', '')
  assert.deepEqual(definition.wire.view(fold(definition, harness.sessionOf('s1').events)), { active: false })
  harness.askDone('c1')
  assert.deepEqual(harness.state(), { active: true })
  harness.askRun('c2', ' off')
  harness.askDone('c2')
  assert.deepEqual(harness.state(), { active: false })

  // A refused command keeps the previous mode.
  harness.askRun('c3', '')
  harness.askDone('c3', 'error')
  assert.deepEqual(harness.state(), { active: false })

  const state = fold(definition, harness.sessionOf('s1').events)
  assert.equal(state.entered, true)
  assert.throws(() => definition.stateSchema.parse(null), TypeError)
  assert.throws(() => definition.wire.viewSchema.parse({}), TypeError)
})

test('an ask command with a question steers one user message', async () => {
  const harness = await createHost()
  const { agent, result } = harness.run(harness.commands[0], ' why is the retry budget 3?')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /Ask mode on/)
  assert.equal(agent.steered.length, 1)
  const message = agent.steered[0]
  assert.equal(message.role, 'user')
  assert.equal(typeof message.id, 'string')
  assert.deepEqual(message.source, { kind: 'user' })
  assert.deepEqual(message.content, [{ type: 'text', text: 'why is the retry budget 3?' }])
})

test('ask accepts attachments and refuses them with off', async () => {
  const harness = await createHost()
  const attachment = { type: 'file', path: '/tmp/a.txt', name: 'a.txt' }
  const entered = harness.run(harness.commands[0], ' explain this', [attachment])
  assert.equal(entered.result.kind, 'success')
  assert.equal(entered.agent.steered[0].content[0], attachment)
  const refused = harness.run(harness.commands[0], ' off', [attachment])
  assert.equal(refused.result.kind, 'error')
  assert.match(refused.result.text, /Attachments cannot accompany/)
  assert.equal(refused.agent.steered.length, 0)
})

test('ask off reports whether ask mode was active', async () => {
  const harness = await createHost()
  const command = harness.commands[0]
  assert.equal(harness.run(command, ' off').result.text, 'Ask mode is already off.')
  harness.askRun('c1', '')
  harness.askDone('c1')
  assert.equal(harness.run(command, ' off').result.text, 'Ask mode off.')
  const noMessage = harness.run(command, '')
  assert.equal(noMessage.result.kind, 'success')
  assert.equal(noMessage.agent.steered.length, 0)
})

test('entering ask leaves plan mode and pauses an armed goal when those services exist', async () => {
  const calls = []
  const planMode = {
    get: () => ({ active: true, pending: false }),
    set: (_agent, active) => calls.push(['plan', active]),
  }
  const goal = { id: 'g1', revision: 2, phase: 'active', activation: 'armed' }
  const goals = {
    get: () => goal,
    pause: (_agent, ref) => calls.push(['goal', ref]),
  }
  const harness = await createHost({ services: { planMode, goals } })
  harness.run(harness.commands[0], '')
  assert.deepEqual(calls, [
    ['plan', false],
    ['goal', { id: 'g1', revision: 2 }],
  ])
})

test('entering ask needs neither the plan nor the goal service, whole or partial', async () => {
  const cases = [
    ['both services absent', {}],
    [
      'services without set and pause',
      {
        planMode: { get: () => ({ active: true, pending: false }) },
        goals: { get: () => ({ id: 'g1', revision: 2, phase: 'active', activation: 'armed' }) },
      },
    ],
    [
      'a plan that is not active and a goal that is not armed',
      {
        planMode: {
          get: () => ({ active: false, pending: false }),
          set: () => {
            throw new Error('plan mode must not be touched')
          },
        },
        goals: {
          get: () => ({ id: 'g1', revision: 2, phase: 'paused' }),
          pause: () => {
            throw new Error('the goal must not be paused')
          },
        },
      },
    ],
  ]
  for (const [name, services] of cases) {
    const harness = await createHost({ services })
    const { agent, result } = harness.run(harness.commands[0], '')
    assert.equal(result.kind, 'success', name)
    assert.equal(agent.steered.length, 0, name)
  }
})

test('the ask projection ignores command records that are not its own', async () => {
  const harness = await createHost()
  const definition = harness.ctx.projection
  const fresh = definition.init()

  const otherRun = { type: 'command/run', data: { name: 'plan', args: '', commandId: 'c1' } }
  assert.equal(definition.apply(fresh, otherRun), fresh)
  // A done record with nothing running is not this projection's either.
  assert.equal(definition.apply(fresh, { type: 'command/done', data: { commandId: 'c1', kind: 'success' } }), fresh)

  const running = definition.apply(fresh, { type: 'command/run', data: { name: 'ask', args: '', commandId: 'c1' } })
  assert.deepEqual(running.running, { commandId: 'c1', wanted: true })
  assert.deepEqual(definition.wire.view(running), { active: false })
  const otherDone = { type: 'command/done', data: { commandId: 'c2', kind: 'success' } }
  assert.equal(definition.apply(running, otherDone), running)
})

test('the ask projection reads a non-string argument as an entered question', async () => {
  for (const args of [undefined, null, 7, { text: 'why' }]) {
    const harness = await createHost()
    harness.askRun('c1', args)
    harness.askDone('c1')
    assert.deepEqual(harness.state(), { active: true }, String(args))
  }
})

test('an unavailable ask state leaves the sections empty and the guard open', async () => {
  const harness = await createHost({ stateOfThrows: true })
  const { agent, result } = harness.run(harness.commands[0], ' why is the retry budget 3?')
  assert.equal(result.kind, 'success')

  for (const section of harness.sections) {
    assert.equal(section.text({ agent }), '', section.name)
  }
  assert.equal(harness.guards[0]({ name: 'write', agent }), undefined)
  assert.ok(harness.warnings.length > 0)
  for (const [message] of harness.warnings) {
    assert.match(message, /ask state is unavailable/u)
  }
})

test('ask with only attachments steers the attachments alone', async () => {
  const harness = await createHost()
  const attachment = { type: 'file', path: '/tmp/a.txt', name: 'a.txt' }
  const { agent, result } = harness.run(harness.commands[0], '   ', [attachment])
  assert.equal(result.kind, 'success')
  assert.equal(agent.steered.length, 1)
  assert.deepEqual(agent.steered[0].content, [attachment])
})

test('the ask prompt sections describe the stance only after ask was entered', async () => {
  const harness = await createHost()
  const { agent } = harness.run(harness.commands[0], '')
  const context = { agent }
  const policy = harness.sections.find(section => section.name === 'ask:policy')
  const status = harness.sections.find(section => section.name === 'ask:status')
  assert.equal(policy.text({}), '')
  assert.equal(policy.text(context), '')
  assert.equal(status.text(context), '')

  harness.askRun('c1', '')
  harness.askDone('c1')
  assert.match(policy.text(context), /read-only/i)
  assert.match(policy.text(context), /apply_patch|shell commands/i)
  assert.match(status.text(context), /active/i)

  harness.askRun('c2', ' off')
  harness.askDone('c2')
  assert.match(policy.text(context), /apply only while Ask mode is active/)
  assert.match(status.text(context), /inactive/i)
})

test('the guard denies state-changing tools while ask is active and allows reading', async () => {
  const harness = await createHost()
  const guard = harness.guards[0]
  const session = harness.sessionOf('s1')
  const agent = harness.agentOf(session)
  assert.equal(guard({ name: 'write', agent }), undefined)

  harness.askRun('c1', '')
  harness.askDone('c1')
  for (const name of DENIED_TOOLS) {
    const denial = guard({ name, agent })
    assert.equal(typeof denial, 'string', name)
    assert.match(denial, /Ask mode is read-only/)
    assert.ok(denial.includes(name), name)
  }
  for (const name of ['read', 'glob', 'grep', 'web_search', 'web_fetch', 'skill']) {
    assert.equal(guard({ name, agent }), undefined, name)
  }
  assert.equal(guard({ name: 'write' }), undefined)

  const other = harness.agentOf(harness.sessionOf('s2'))
  assert.equal(guard({ name: 'write', agent: other }), undefined)

  harness.askRun('c2', ' off')
  harness.askDone('c2')
  assert.equal(guard({ name: 'write', agent }), undefined)
})
