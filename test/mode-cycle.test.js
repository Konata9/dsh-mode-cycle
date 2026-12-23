/**
 * Unit tests for the mode cycle. Loads client.js with a stubbed module loader,
 * then drives the registered command against fake services: the session list
 * and projections, the command and goal Remotes, the composer input, and the
 * shortcut registry. No browser, no Harness packages.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

let captured = null
globalThis.window = {
  __ModuleLoader__: {
    load(registration) {
      captured = registration
    },
  },
}

/** The default React stand-in: renders one snapshot; hooks are inert. */
const snapshotReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
}
let activeReact = snapshotReact
const fakeReact = {
  createElement: (...args) => activeReact.createElement(...args),
  useState: (...args) => activeReact.useState(...args),
  useEffect: (...args) => activeReact.useEffect(...args),
}

globalThis.document = { querySelector: () => null, querySelectorAll: () => [] }

await import(pathToFileURL(new URL('../client.js', import.meta.url).pathname).href)
const plugin = captured.factory(() => fakeReact)

/** Let every pending microtask and timer callback of one switch settle. */
async function flush() {
  for (let index = 0; index < 8; index += 1) await new Promise(resolve => setImmediate(resolve))
}

/** A DOM stand-in that answers the two closest() probes the plugin asks. */
function element({ composer = false, side = false } = {}) {
  return {
    closest(selector) {
      if (selector.includes('data-composer-input')) return composer ? {} : null
      if (selector.includes('data-sidebar-right-session')) return side ? {} : null
      return null
    },
  }
}

/** A minimal element chain for a localized Send button inside a composer card. */
function sendButtonTarget(label = 'input.send') {
  const button = { getAttribute: name => (name === 'aria-label' ? label : null) }
  return {
    closest(selector) {
      if (selector === 'button[aria-label]') return button
      if (selector.includes('data-composer-card')) return {}
      return null
    },
  }
}

const page = () => ({ modal: null, region: 'page', target: null })
const composer = () => ({ modal: null, region: 'editable', target: element({ composer: true }) })
const foreignInput = () => ({ modal: null, region: 'editable', target: element() })

const success = { ok: true, value: { result: { kind: 'success', text: '' } } }

/** Collect every element node of a rendered createElement tree. */
function nodesOf(tree, out = []) {
  if (Array.isArray(tree)) {
    for (const child of tree) nodesOf(child, out)
  } else if (tree !== null && typeof tree === 'object') {
    out.push(tree)
    if (tree.children !== undefined) nodesOf(tree.children, out)
  }
  return out
}

/** The rendered button whose text is `label`. */
function buttonOf(tree, label) {
  return nodesOf(tree).find(node => node.type === 'button' && node.children.includes(label))
}

/** The single svg icon inside a chip, if there is one. */
function svgOfChip(tree) {
  return nodesOf(tree).find(node => node.type === 'svg')
}

/** The path data of the icon inside a chip. */
function glyphPathsOf(tree) {
  return nodesOf(tree)
    .filter(node => node.type === 'path')
    .map(node => node.props.d)
}

/**
 * Build one fake Client context and apply the plugin to it.
 * @param options - session rows, plan and goal projections, draft, and Remote answers.
 * @returns the registered command, recorded calls, and a toast reader.
 */
function createHarness(options = {}) {
  const state = {
    rows: options.rows ?? [{ id: 's1', retainedBy: { mainView: 1 } }],
    plan: 'plan' in options ? options.plan : { active: false, pending: false },
    askActive: options.askActive ?? false,
    goal: options.goal ?? null,
    goalView: options.goalView,
    commands: options.commands ?? {},
    draft: options.draft ?? '',
    phase: options.phase ?? 'plain',
    attachments: options.attachments ?? [],
    pending: options.pending ?? new Map(),
    openState: options.openState ?? 'open',
    create: options.create,
    menuOpen: options.menuOpen ?? false,
    modalOpen: options.modalOpen ?? false,
    registerThrows: options.registerThrows ?? false,
    askEnabled: options.askEnabled ?? true,
    goalEnabled: options.goalEnabled ?? true,
  }
  const commands = []
  const goalReads = []
  const goalCreates = []
  const draftWrites = []
  const registered = []
  const overlays = []
  const slotEntries = []
  const documentListeners = new Map()
  const listListeners = new Set()

  const documentListenerSet = type => {
    let listeners = documentListeners.get(type)
    if (listeners === undefined) {
      listeners = new Set()
      documentListeners.set(type, listeners)
    }
    return listeners
  }

  globalThis.document = {
    querySelector: selector => {
      if (state.menuOpen && /trigger-menu|listbox/u.test(selector)) return {}
      if (state.modalOpen && /dialog|menu-popup|role="menu"/u.test(selector)) return {}
      return null
    },
    querySelectorAll: () => [element({ composer: true, side: true }), element({ composer: true })],
    addEventListener: (type, listener) => documentListenerSet(type).add(listener),
    removeEventListener: (type, listener) => documentListenerSet(type).delete(listener),
  }
  const dispatch = (type, event) => {
    for (const listener of [...documentListenerSet(type)]) listener(event)
    return event
  }

  const bindingOf = id => ({
    sessionId: id,
    session: {
      getSnapshot: () => ({ openState: state.openState }),
      projections: {
        faceOf: key => ({
          getSnapshot: () =>
            key === 'plan'
              ? state.plan
              : key === 'goal'
                ? state.goal
                : key === 'ask'
                  ? { active: state.askActive }
                  : undefined,
        }),
      },
    },
  })

  const ctx = {
    locale: { bind: () => key => key, register: () => () => {} },
    shortcuts: {
      register(definition) {
        if (state.registerThrows) throw new Error('duplicate shortcut command')
        registered.push(definition)
        return () => {}
      },
    },
    slots: {
      inject: (_name, callback) => {
        callback()
        return () => {}
      },
      register: (registration, component) => {
        if (registration.name === 'shell.overlay') overlays.push({ registration, component })
        else slotEntries.push({ registration, component })
        return () => {}
      },
    },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: Object.fromEntries(state.rows.map(row => [row.id, row])) }),
        subscribe: listener => {
          listListeners.add(listener)
          return () => listListeners.delete(listener)
        },
      },
      binding: id => (state.rows.some(row => row.id === id) ? bindingOf(id) : undefined),
      using: async (target, _options, operation) => operation({ sessionId: target, binding: bindingOf(target) }),
    },
    remote: {
      commands: {
        execute: async (_id, line) => {
          commands.push(line)
          const answer = state.commands[line]
          if (typeof answer === 'function') return answer(line)
          return answer ?? success
        },
      },
      goals: {
        get: async id => {
          goalReads.push(id)
          return { ok: true, value: state.goalView }
        },
        ...(state.create === undefined
          ? {}
          : {
              create: async (_id, request) => {
                goalCreates.push(request)
                return state.create(request)
              },
            }),
      },
    },
    $on: () => () => {},
    uiSession: {
      bindingSource: reference => ({
        getSnapshot: () => ({
          key: reference.sessionId,
          hooks: {
            input: {
              getSnapshot: () => ({ draft: state.draft, phase: state.phase, attachmentIds: state.attachments }),
            },
          },
          props: {
            inputActions: {
              setDraft: text => {
                state.draft = text
                draftWrites.push(text)
              },
              persistDraft: () => {},
            },
          },
        }),
      }),
      pendingInteractions: { getSnapshot: () => state.pending },
    },
    on: () => () => {},
    effect: callback => {
      const dispose = callback()
      return typeof dispose === 'function' ? dispose : () => {}
    },
  }

  /** Volatile config refs the Host would sync; the cycle reads them live through .get(). */
  const config = {
    ask: { get: () => state.askEnabled, subscribe: () => () => {} },
    goal: { get: () => state.goalEnabled, subscribe: () => () => {} },
  }
  plugin.apply(ctx, config)

  /** The id of the session the main conversation shows, matching the plugin's own dock gate. */
  const mainId = () => {
    const row = state.rows.find(entry => (entry.retainedBy.mainView ?? 0) > 0)
    return row === undefined ? undefined : row.id
  }

  const harness = {
    state,
    commands,
    goalReads,
    goalCreates,
    draftWrites,
    registered,
    overlays,
    slotEntries,
    definition: registered[0],
    /** Text of the toast the overlay would render right now, or null. */
    toast() {
      const rendered = overlays[0].component({ sessionId: mainId() })
      return rendered !== null && rendered.props.role === 'status' ? rendered.children[0] : null
    },
    /** The rendered confirmation card, or null. */
    confirmation() {
      const rendered = overlays[0].component({ sessionId: mainId() })
      return rendered !== null && rendered.props.role === 'alertdialog' ? rendered : null
    },
    /** The button of the rendered confirmation card with the given label. */
    button(label) {
      return buttonOf(overlays[0].component({ sessionId: mainId() }), label)
    },
    /** Change the session rows and notify the list subscribers. */
    setRows(rows) {
      state.rows = rows
      for (const listener of [...listListeners]) listener()
    },
    /** Deliver an Escape keydown to the document capture listener. */
    escape() {
      return dispatch('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })
    },
    /** Deliver a document-level keydown to every capture listener. */
    keydown(fields = {}) {
      const event = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        repeat: false,
        isComposing: false,
        defaultPrevented: false,
        target: element({ composer: true }),
        getModifierState: () => false,
        preventDefault() {
          this.defaultPrevented = true
        },
        stopPropagation() {},
        stopImmediatePropagation() {},
        ...fields,
      }
      return dispatch('keydown', event)
    },
    /** Deliver a document-level click to every capture listener. */
    click(fields = {}) {
      const event = {
        target: sendButtonTarget(),
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true
        },
        stopPropagation() {},
        stopImmediatePropagation() {},
        ...fields,
      }
      return dispatch('click', event)
    },
    /** Render one composer toolbar chip with the slot's standard projection hook. */
    chip(id) {
      const entry = slotEntries.find(row => row.registration.id === id)
      return entry.component({
        useProjection: key =>
          key === 'plan'
            ? state.plan
            : key === 'ask'
              ? { active: state.askActive }
              : key === 'goal'
                ? state.goal
                : undefined,
        sessionId: 's1',
      })
    },
    /** Render the registered Ask chip with the slot's standard projection hook. */
    askChip() {
      return harness.chip('konata9-mode-cycle.ask')
    },
    /** Render the registered Goal chip with the slot's standard projection hook. */
    goalChip() {
      return harness.chip('konata9-mode-cycle.goal')
    },
    /** Resolve one keystroke and, when handled, run the switch and wait for it. */
    async press(context = page()) {
      const resolution = harness.definition.resolve(context)
      if (resolution.status === 'handled') resolution.run()
      await flush()
      return resolution
    },
  }
  return harness
}

/** Mount the Goal chip with a tiny hook runtime so its activation effect can update state. */
function mountGoalChip(harness, chipName = 'goalChip') {
  const hooks = []
  let cursor = 0
  let tree = null
  let scheduled = false
  let dead = false

  const render = () => {
    if (dead) return
    cursor = 0
    tree = harness[chipName]()
    for (const hook of hooks) {
      if (hook === undefined || typeof hook.pending !== 'function') continue
      const effect = hook.pending
      hook.pending = undefined
      if (typeof hook.cleanup === 'function') hook.cleanup()
      const cleanup = effect()
      hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
  }
  const schedule = () => {
    if (scheduled || dead) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      render()
    })
  }
  const hookReact = {
    ...snapshotReact,
    useState(initial) {
      const index = cursor++
      if (hooks[index] === undefined) {
        hooks[index] = { value: typeof initial === 'function' ? initial() : initial }
      }
      const hook = hooks[index]
      return [
        hook.value,
        next => {
          const value = typeof next === 'function' ? next(hook.value) : next
          if (Object.is(value, hook.value)) return
          hook.value = value
          schedule()
        },
      ]
    },
    useEffect(effect, deps) {
      const index = cursor++
      const hook = hooks[index] ?? (hooks[index] = {})
      const changed =
        deps === undefined || hook.deps === undefined || deps.some((value, i) => !Object.is(value, hook.deps[i]))
      if (!changed) return
      hook.deps = deps
      hook.pending = effect
    },
  }

  activeReact = hookReact
  render()
  return {
    get tree() {
      return tree
    },
    async settle() {
      await flush()
      return tree
    },
    restore() {
      dead = true
      for (const hook of hooks) {
        if (typeof hook?.cleanup === 'function') hook.cleanup()
      }
      activeReact = snapshotReact
    },
  }
}

const pausedGoal = { goal: { id: 'g1', revision: 2, objective: 'ship it', phase: 'paused', maxGoalRounds: 256 } }
const activeGoal = { goal: { id: 'g1', revision: 3, objective: 'ship it', phase: 'active', maxGoalRounds: 256 } }
const armedView = { id: 'g1', revision: 3, phase: 'active', activation: 'armed' }
const disarmedView = { id: 'g1', revision: 3, phase: 'active', activation: 'disarmed' }

test('registers one command bound to Shift+Tab on Desktop macOS and Windows only', () => {
  const harness = createHarness()
  assert.equal(harness.registered.length, 1)
  const definition = harness.definition
  assert.equal(definition.id, 'konata9.mode.cycle')
  assert.equal(definition.label(), 'cyclePrefixnameAction / namePlan / nameAsk / nameGoal')
  assert.deepEqual(definition.defaults, {
    'desktop:macos': { code: 'Tab', modifiers: ['shift'] },
    'desktop:windows': { code: 'Tab', modifiers: ['shift'] },
  })
  assert.deepEqual(definition.regions, ['page', 'editable'])
  assert.deepEqual(definition.modals, [])
  assert.equal(harness.overlays.length, 1)
  assert.equal(harness.overlays[0].registration.name, 'shell.overlay')
  assert.equal(harness.toast(), null)
})

test('confirmation buttons use the host primary fill/foreground pair and a neutral cancel', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  const create = harness.button('confirmCreate')
  const cancel = harness.button('confirmCancel')
  assert.equal(create.props.style.background, 'var(--dsw-alias-button-primary-fill)')
  assert.equal(create.props.style.color, 'var(--dsw-alias-label-primary-foreground)')
  assert.equal(cancel.props.style.background, 'var(--dsw-alias-bg-layer-1)')
  assert.equal(cancel.props.style.color, 'var(--dsw-alias-label-primary)')
})

test('the floating overlay is frame-wide and ignores a passed session id', async () => {
  const harness = createHarness()
  await harness.press()
  assert.equal(harness.toast(), 'modePlan')
  const rendered = harness.overlays[0].component({ sessionId: 's2' })
  assert.equal(rendered.props.role, 'status')
  assert.equal(rendered.children[0], 'modePlan')
})

test('the floating overlay renders nothing without a main session', () => {
  const harness = createHarness({ rows: [] })
  assert.equal(harness.overlays[0].component(), null)
})

test('with ask and goal disabled the cycle is action -> plan -> action', async () => {
  const harness = createHarness({ askEnabled: false, goalEnabled: false })
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan'])
  assert.equal(harness.toast(), 'modePlan')
  harness.state.plan = { active: true, pending: false }
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan', '/plan off'])
  assert.equal(harness.toast(), 'modeAction')
})

test('with goal disabled the cycle is action -> plan -> ask -> action', async () => {
  const harness = createHarness({ goalEnabled: false })
  await harness.press()
  harness.state.plan = { active: true, pending: false }
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan', '/plan off', '/ask'])
  assert.equal(harness.toast(), 'modeAsk')
  harness.state.plan = { active: false, pending: false }
  harness.state.askActive = true
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan', '/plan off', '/ask', '/ask off'])
  assert.equal(harness.toast(), 'modeAction')
})

test('a disabled current mode still advances to the next enabled mode', async () => {
  const harness = createHarness({ askActive: true, askEnabled: false })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.equal(harness.toast(), 'goalPrompt')
})

test('the command label lists only the enabled modes', () => {
  const full = createHarness()
  assert.equal(full.definition.label(), 'cyclePrefixnameAction / namePlan / nameAsk / nameGoal')
  const trimmed = createHarness({ askEnabled: false, goalEnabled: false })
  assert.equal(trimmed.definition.label(), 'cyclePrefixnameAction / namePlan')
})

test('the configure page is registered under the bundle row key', () => {
  const harness = createHarness()
  const entry = harness.slotEntries.find(row => row.registration.name === 'plugins.row.config')
  assert.ok(entry)
  assert.equal(entry.registration.key, '@konata9/dsh-mode-cycle#mode-cycle')
})

test('reports a refused registration instead of breaking the page', () => {
  const harness = createHarness({ registerThrows: true })
  assert.equal(harness.registered.length, 0)
  assert.equal(harness.toast(), 'duplicate shortcut command')
})

test('blocks without a session on screen', () => {
  const harness = createHarness({ rows: [] })
  const resolution = harness.definition.resolve(page())
  assert.equal(resolution.status, 'blocked')
  assert.equal(resolution.reason, 'noSession')
})

test('passes the keystroke to dialogs, terminals, other inputs, menus and approvals', () => {
  const cases = [
    ['modal', { modal: 'settings', region: 'page', target: null }, {}],
    ['terminal', { modal: null, region: 'terminal', target: null }, {}],
    ['foreign input', foreignInput(), {}],
    ['side conversation', { modal: null, region: 'editable', target: element({ composer: true, side: true }) }, {}],
    ['open menu', composer(), { menuOpen: true }],
    ['command adjudication', composer(), { phase: 'adjudicating' }],
    ['pending approval', composer(), { pending: new Map([['s1', { key: 'k', kind: 'approval', sessionId: 's1' }]]) }],
  ]
  for (const [name, context, options] of cases) {
    const harness = createHarness(options)
    assert.equal(harness.definition.resolve(context).status, 'pass', name)
  }
})

test('handles the keystroke on the page and inside the composer', () => {
  const harness = createHarness()
  assert.equal(harness.definition.resolve(page()).status, 'handled')
  assert.equal(harness.definition.resolve(composer()).status, 'handled')
})

test('action -> plan runs /plan', async () => {
  const harness = createHarness()
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan'])
  assert.equal(harness.toast(), 'modePlan')
})

test('plan -> ask leaves plan mode and enters ask mode', async () => {
  const harness = createHarness({ plan: { active: true, pending: false } })
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan off', '/ask'])
  assert.equal(harness.toast(), 'modeAsk')
})

test('plan -> ask pauses an armed goal before leaving plan', async () => {
  const harness = createHarness({
    plan: { active: true, pending: false },
    goal: activeGoal,
    goalView: armedView,
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/goal pause', '/plan off', '/ask'])
  assert.equal(harness.toast(), 'modeAsk')
})

test('ask -> goal leaves ask mode and resumes an unfinished goal', async () => {
  const harness = createHarness({ askActive: true, goal: pausedGoal })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal resume'])
  assert.equal(harness.toast(), 'modeGoal')
  assert.deepEqual(harness.goalReads, [])
})

test('ask -> goal resumes an active goal whose continuation is disarmed', async () => {
  const harness = createHarness({ askActive: true, goal: activeGoal, goalView: disarmedView })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal resume'])
  assert.deepEqual(harness.goalReads, ['s1'])
  assert.equal(harness.toast(), 'modeGoal')
})

test('ask -> goal keeps an already armed goal running', async () => {
  const harness = createHarness({ askActive: true, goal: activeGoal, goalView: armedView })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.equal(harness.toast(), 'modeGoal')
})

test('ask -> goal with a draft waits without creating anything', async () => {
  const harness = createHarness({
    askActive: true,
    draft: '  ship it  ',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalReady')
  assert.equal(harness.confirmation(), null)
})

test('leaving the draft goal asks first, then creates it on confirm', async () => {
  const harness = createHarness({
    askActive: true,
    draft: '  ship it  ',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.confirmation().props.role, 'alertdialog')
  assert.equal(harness.toast(), null)
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.confirmation(), null)
  assert.equal(harness.toast(), 'modeGoal')
})

test('cancelling the goal confirmation clears the draft and enters action', async () => {
  const harness = createHarness({
    askActive: true,
    draft: 'ship it',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  harness.button('confirmCancel').props.onClick()
  await flush()
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.confirmation(), null)
  assert.equal(harness.toast(), 'modeAction')
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/plan'])
})

test('pressing Shift+Tab while the goal confirmation is open cancels it', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  await harness.press()
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.confirmation(), null)
  assert.equal(harness.toast(), 'modeAction')
})

test('Escape cancels the goal confirmation', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  harness.escape()
  await flush()
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.confirmation(), null)
  assert.equal(harness.toast(), 'modeAction')
})

test('a failed confirmation keeps the draft and reports the reason', async () => {
  const harness = createHarness({
    askActive: true,
    draft: 'ship it',
    create: () => ({ ok: false, error: { code: 'GOAL_ALREADY_EXISTS', message: 'exists' } }),
  })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.confirmation(), null)
  assert.equal(harness.toast(), 'exists (GOAL_ALREADY_EXISTS)')
})

test('switching sessions dismisses the goal confirmation without executing it', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  harness.setRows([{ id: 's2', retainedBy: { mainView: 1 } }])
  assert.equal(harness.confirmation(), null)
  assert.deepEqual(harness.goalCreates, [])
  harness.setRows([{ id: 's1', retainedBy: { mainView: 1 } }])
  await harness.press()
  assert.ok(harness.confirmation())
})

test('confirming falls back to /goal when the goal Remote has no create', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/ask off', '/goal ship it'])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeGoal')
})

test('a draft that /goal would read as a control verb is refused and kept', async () => {
  const harness = createHarness({ askActive: true, draft: 'edit the docs' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalReserved')
  assert.equal(harness.confirmation(), null)
})

test('ask -> goal with an empty draft leaves the composer empty and asks for an objective', async () => {
  const harness = createHarness({ askActive: true, draft: '   ' })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalPrompt')
})

test('leaving the goal prompt for action clears the composer and does not go back to plan', async () => {
  const harness = createHarness({ askActive: true, draft: '   ' })
  await harness.press()
  assert.equal(harness.toast(), 'goalPrompt')
  harness.state.askActive = false
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeAction')
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/plan'])
  assert.equal(harness.toast(), 'modePlan')
})

test('leaving the goal prompt with an objective asks instead of clearing', async () => {
  const harness = createHarness({ askActive: true, draft: '' })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = '/goal 修好登录'
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
  assert.ok(harness.confirmation())
  assert.equal(harness.toast(), null)
})

test('a claimed command line does not take the keystroke away from the cycle', async () => {
  const harness = createHarness({ phase: 'claimed', draft: '/goal ' })
  const resolution = await harness.press(composer())
  assert.equal(resolution.status, 'handled')
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeAction')
})

test('a bare /goal prompt left in the composer counts as goal mode without a stored flag', async () => {
  const harness = createHarness({ draft: '/goal ' })
  await harness.press()
  assert.deepEqual(harness.commands, [])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeAction')
})

test('a goal that appears after a prompt is treated as a real goal, not as a prompt', async () => {
  const harness = createHarness({ askActive: true, draft: '' })
  await harness.press()
  harness.state.askActive = false
  harness.state.goal = activeGoal
  harness.state.goalView = armedView
  harness.state.draft = '/goal 修好登录'
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal pause'])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'modeAction')
})

test('a draft that is only a slash-command token is never turned into a goal', async () => {
  for (const draft of ['/goal ', '/goal', '  /goal  ', '/目标', '/plan']) {
    const harness = createHarness({
      askActive: true,
      draft,
      create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
    })
    await harness.press()
    assert.deepEqual(harness.commands, ['/ask off'], draft)
    assert.deepEqual(harness.goalCreates, [], draft)
    assert.deepEqual(harness.draftWrites, [], draft)
    assert.equal(harness.toast(), 'goalPrompt', draft)
  }
})

test('a /goal command draft uses its objective, not the command token', async () => {
  const harness = createHarness({
    askActive: true,
    draft: '/goal 修好登录',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.goalCreates, [])
  assert.equal(harness.toast(), 'goalReady')
  harness.state.askActive = false
  await harness.press()
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.goalCreates, [{ objective: '修好登录' }])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeGoal')
})

test('a /目标 command draft also uses its objective', async () => {
  const harness = createHarness({
    askActive: true,
    draft: '/目标 修好登录',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  assert.equal(harness.toast(), 'goalReady')
  harness.state.askActive = false
  await harness.press()
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.goalCreates, [{ objective: '修好登录' }])
})

test('a /goal control command in the draft is not created as a goal', async () => {
  const harness = createHarness({
    askActive: true,
    draft: '/goal clear',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalPrompt')
})

test('entering goal clears a placeholder goal instead of resuming it', async () => {
  const harness = createHarness({
    askActive: true,
    goal: { goal: { id: 'g1', revision: 1, objective: '/goal', phase: 'paused', maxGoalRounds: 256 } },
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal clear'])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalPrompt')
})

test('an armed placeholder goal is cleared before the goal prompt', async () => {
  const harness = createHarness({
    askActive: true,
    goal: { goal: { id: 'g1', revision: 1, objective: '', phase: 'active', maxGoalRounds: 256 } },
    goalView: { id: 'g1', revision: 1, phase: 'active', activation: 'armed' },
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal clear'])
  assert.equal(harness.toast(), 'goalPrompt')
})

test('leaving a goal without an objective clears it instead of pausing', async () => {
  const harness = createHarness({
    goal: { goal: { id: 'g1', revision: 1, objective: '/goal', phase: 'active', maxGoalRounds: 256 } },
    goalView: { id: 'g1', revision: 1, phase: 'active', activation: 'armed' },
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/goal clear'])
  assert.equal(harness.toast(), 'modeActionCleared')
})

test('an unarmed goal without an objective runs no goal command', async () => {
  const harness = createHarness({
    goal: { goal: { id: 'g1', revision: 1, objective: '/goal', phase: 'paused', maxGoalRounds: 256 } },
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan'])
  assert.equal(harness.toast(), 'modePlan')
})

test('a pending /plan selection already counts as plan mode', async () => {
  const harness = createHarness({ plan: { active: false, pending: true } })
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan off', '/ask'])
  assert.equal(harness.toast(), 'modeAsk')
})

test('goal -> action pauses the goal', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: armedView })
  await harness.press()
  assert.deepEqual(harness.commands, ['/goal pause'])
  assert.equal(harness.toast(), 'modeAction')
})

test('a goal whose live read failed is not treated as running', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: { id: 'other', revision: 1, activation: 'armed' } })
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan'])
  assert.equal(harness.toast(), 'modePlan')
})

test('an unopened session cannot read activation, so its goal does not count as running', async () => {
  const harness = createHarness({ openState: 'closed', goal: activeGoal, goalView: armedView })
  await harness.press()
  assert.deepEqual(harness.goalReads, [])
  assert.deepEqual(harness.commands, ['/plan'])
})

test('reports a session without plan mode', async () => {
  const harness = createHarness({ plan: undefined })
  await harness.press()
  assert.deepEqual(harness.commands, [])
  assert.equal(harness.toast(), 'planUnavailable')
})

test('reports a refused command with its reason', async () => {
  const harness = createHarness({ commands: { '/plan': { ok: false, error: { code: 'E', message: 'boom' } } } })
  await harness.press()
  assert.equal(harness.toast(), 'boom (E)')
})

test('reports a command handler error', async () => {
  const harness = createHarness({
    askActive: true,
    goal: pausedGoal,
    commands: { '/goal resume': { ok: true, value: { result: { kind: 'error', text: 'rounds exhausted' } } } },
  })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off', '/goal resume'])
  assert.equal(harness.toast(), 'rounds exhausted')
})

test('ignores a second press while a switch is in flight', async () => {
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  const harness = createHarness({ commands: { '/plan': () => gate.then(() => success) } })
  harness.definition.resolve(page()).run()
  await flush()
  harness.definition.resolve(page()).run()
  await flush()
  assert.equal(harness.toast(), 'busy')
  release()
  await flush()
  assert.deepEqual(harness.commands, ['/plan'])
  assert.equal(harness.toast(), 'modePlan')
})

test('a bare edit draft is reserved and kept when falling back to /goal', async () => {
  const harness = createHarness({ askActive: true, draft: 'edit' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  await harness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
  assert.equal(harness.toast(), 'goalReserved')
  assert.equal(harness.confirmation(), null)
})

test('Escape passes to an open modal instead of cancelling the confirmation', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  assert.ok(harness.confirmation())
  harness.state.modalOpen = true
  harness.escape()
  await flush()
  assert.ok(harness.confirmation())
  assert.deepEqual(harness.draftWrites, [])
  assert.deepEqual(harness.goalCreates, [])
})

test('cycles action -> plan -> ask -> goal -> action', async () => {
  const harness = createHarness()
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan'])
  harness.state.plan = { active: true, pending: false }
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan', '/plan off', '/ask'])
  assert.equal(harness.toast(), 'modeAsk')
  harness.state.plan = { active: false, pending: false }
  harness.state.askActive = true
  await harness.press()
  assert.deepEqual(harness.commands, ['/plan', '/plan off', '/ask', '/ask off'])
  assert.equal(harness.toast(), 'goalPrompt')
  harness.state.askActive = false
  await harness.press()
  assert.equal(harness.toast(), 'modeAction')
  assert.deepEqual(harness.draftWrites, [''])
  await harness.press()
  assert.equal(harness.toast(), 'modePlan')
  assert.deepEqual(harness.commands, ['/plan', '/plan off', '/ask', '/ask off', '/plan'])
})

test('the ask chip is registered and leaves ask mode when clicked', async () => {
  const harness = createHarness({ askActive: true })
  const entry = harness.slotEntries.find(row => row.registration.name === 'conversation.input.left')
  assert.ok(entry)
  assert.equal(entry.registration.id, 'konata9-mode-cycle.ask')
  const chip = harness.askChip()
  assert.equal(chip.type, 'button')
  assert.ok(chip.children.includes('askChip'))
  assert.equal(svgOfChip(chip).props['aria-hidden'], true)
  chip.props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.equal(harness.toast(), 'modeAction')
})

test('the ask chip renders nothing while ask mode is off', () => {
  const harness = createHarness()
  assert.equal(harness.askChip(), null)
})

test('Enter in the goal prompt creates the goal from the plain objective', async () => {
  const harness = createHarness({
    askActive: true,
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  assert.equal(harness.toast(), 'goalPrompt')
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  const event = harness.keydown()
  await flush()
  assert.equal(event.defaultPrevented, true)
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }])
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.equal(harness.state.draft, '')
  assert.equal(harness.toast(), 'modeGoal')
})

test('clicking the Send button in the goal prompt creates the goal from the draft', async () => {
  const harness = createHarness({
    askActive: true,
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  const event = harness.click()
  await flush()
  assert.equal(event.defaultPrevented, true)
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }])
  assert.equal(harness.state.draft, '')
  assert.equal(harness.toast(), 'modeGoal')
})

test('goal prompt submission leaves guarded keys, inputs and modes to their owners', async () => {
  const cases = [
    ['Shift+Enter', () => ({ shiftKey: true })],
    ['Alt+Enter', () => ({ altKey: true })],
    ['IME composition', () => ({ isComposing: true })],
    ['IME keyCode', () => ({ keyCode: 229 })],
    ['a repeated Enter', () => ({ repeat: true })],
    ['a non-composer input', () => ({ target: element() })],
    ['a side conversation', () => ({ target: element({ composer: true, side: true }) })],
    [
      'an open menu',
      harness => {
        harness.state.menuOpen = true
        return {}
      },
    ],
    [
      'an open dialog',
      harness => {
        harness.state.modalOpen = true
        return {}
      },
    ],
    [
      'a pending interaction',
      harness => {
        harness.state.pending.set('s1', {})
        return {}
      },
    ],
    [
      'an adjudicating input',
      harness => {
        harness.state.phase = 'adjudicating'
        return {}
      },
    ],
    [
      'a slash-command draft',
      harness => {
        harness.state.draft = '/plan'
        return {}
      },
    ],
    [
      'an empty draft',
      harness => {
        harness.state.draft = '   '
        return {}
      },
    ],
    [
      'an active plan',
      harness => {
        harness.state.plan = { active: true, pending: false }
        return {}
      },
    ],
    [
      'an active ask mode',
      harness => {
        harness.state.askActive = true
        return {}
      },
    ],
    [
      'a paused goal',
      harness => {
        harness.state.goal = pausedGoal
        return {}
      },
    ],
  ]
  for (const [name, setup] of cases) {
    const harness = createHarness({
      askActive: true,
      draft: 'ship it',
      create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
    })
    await harness.press()
    harness.state.askActive = false
    const event = harness.keydown(setup(harness))
    await flush()
    assert.equal(event.defaultPrevented, false, name)
    assert.deepEqual(harness.goalCreates, [], name)
  }
})

test('a goal objective with attachments is refused without sending the draft', async () => {
  const harness = createHarness({ askActive: true, draft: '' })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  harness.state.attachments = ['a1']
  const event = harness.keydown()
  await flush()
  assert.equal(event.defaultPrevented, true)
  assert.deepEqual(harness.goalCreates, [])
  assert.equal(harness.state.draft, 'ship it')
  assert.equal(harness.toast(), 'goalAttachments')
})

test('a failed goal submission keeps the pending draft for another Enter', async () => {
  let attempts = 0
  const harness = createHarness({
    askActive: true,
    create: () => {
      attempts += 1
      return attempts === 1
        ? { ok: false, error: { code: 'E', message: 'boom' } }
        : { ok: true, value: { ref: { id: 'g2', revision: 1 } } }
    },
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  harness.keydown()
  await flush()
  assert.equal(harness.state.draft, 'ship it')
  assert.equal(harness.toast(), 'boom (E)')
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }])

  harness.keydown()
  await flush()
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }, { objective: 'ship it' }])
  assert.equal(harness.state.draft, '')
  assert.equal(harness.toast(), 'modeGoal')
})

test('a completed goal does not swallow the goal prompt', async () => {
  const completeGoal = {
    goal: { id: 'g1', revision: 1, objective: 'done', phase: 'complete', maxGoalRounds: 256 },
  }
  const harness = createHarness({
    askActive: true,
    goal: completeGoal,
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  assert.equal(harness.goalChip().type, 'button')
  harness.state.draft = 'second goal'
  harness.keydown()
  await flush()
  assert.deepEqual(harness.goalCreates, [{ objective: 'second goal' }])
  assert.equal(harness.toast(), 'modeGoal')
})

test('a second Enter while goal creation is in flight is swallowed', async () => {
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  const harness = createHarness({
    askActive: true,
    create: () => gate.then(() => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } })),
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  const first = harness.keydown()
  await flush()
  const second = harness.keydown()
  await flush()
  assert.equal(first.defaultPrevented, true)
  assert.equal(second.defaultPrevented, true)
  assert.equal(harness.goalCreates.length, 1)
  release()
  await flush()
  assert.equal(harness.state.draft, '')
  assert.equal(harness.toast(), 'modeGoal')
})

test('text typed while goal creation is in flight is kept', async () => {
  let release
  const gate = new Promise(resolve => {
    release = resolve
  })
  const harness = createHarness({
    askActive: true,
    create: () => gate.then(() => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } })),
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  harness.keydown()
  await flush()
  harness.state.draft = 'the next objective'
  release()
  await flush()
  assert.equal(harness.state.draft, 'the next objective')
  assert.deepEqual(harness.goalCreates, [{ objective: 'ship it' }])
  assert.equal(harness.toast(), 'modeGoal')
})

test('a click on another composer button does not submit the goal draft', async () => {
  const harness = createHarness({
    askActive: true,
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  const event = harness.click({ target: sendButtonTarget('input.stop') })
  await flush()
  assert.equal(event.defaultPrevented, false)
  assert.deepEqual(harness.goalCreates, [])
})

test('the pending goal objective prompt is restored from localStorage after a reload', async () => {
  const previous = globalThis.localStorage
  const memory = new Map()
  globalThis.localStorage = {
    getItem: key => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
    removeItem: key => memory.delete(key),
  }
  try {
    const first = createHarness({ askActive: true })
    await first.press()
    assert.ok(String(memory.get('dsh.mode-cycle.goal-prompts.v1')).includes('s1'))
    const second = createHarness({
      create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
    })
    assert.equal(second.goalChip().type, 'button')
    second.state.draft = 'ship it'
    const event = second.keydown()
    await flush()
    assert.equal(event.defaultPrevented, true)
    assert.deepEqual(second.goalCreates, [{ objective: 'ship it' }])
    assert.equal(memory.get('dsh.mode-cycle.goal-prompts.v1'), '[]')
  } finally {
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})

test('the goal chip is registered and appears while a goal objective is pending', async () => {
  const harness = createHarness({ askActive: true })
  const entry = harness.slotEntries.find(row => row.registration.id === 'konata9-mode-cycle.goal')
  assert.ok(entry)
  assert.equal(entry.registration.name, 'conversation.input.left')
  assert.equal(entry.registration.order, 60)
  assert.equal(harness.goalChip(), null)
  await harness.press()
  harness.state.askActive = false
  const chip = harness.goalChip()
  assert.equal(chip.type, 'button')
  assert.ok(chip.children.includes('goalChip'))
  chip.props.onClick()
  await flush()
  assert.equal(harness.toast(), 'modeAction')
})

test('clicking the goal chip with a pending draft still asks for confirmation', async () => {
  const harness = createHarness({ askActive: true })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  const chip = harness.goalChip()
  chip.props.onClick()
  await flush()
  assert.ok(harness.confirmation())
  assert.deepEqual(harness.goalCreates, [])
})

test('the goal chip is hidden when plan, ask or a non-armed goal owns the mode', () => {
  const planHarness = createHarness({ plan: { active: true, pending: false } })
  assert.equal(planHarness.goalChip(), null)
  const askHarness = createHarness({ askActive: true })
  assert.equal(askHarness.goalChip(), null)
  const pausedHarness = createHarness({ goal: pausedGoal })
  assert.equal(pausedHarness.goalChip(), null)
})

test('the goal chip appears for an armed active goal and pauses it when clicked', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: armedView })
  const ui = mountGoalChip(harness)
  await ui.settle()
  const tree = ui.tree
  ui.restore()
  assert.equal(tree.type, 'button')
  assert.ok(tree.children.includes('goalChip'))
  tree.props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/goal pause'])
  assert.equal(harness.toast(), 'modeAction')
})

test('the goal chip stays hidden for an active but disarmed goal', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: disarmedView })
  const ui = mountGoalChip(harness)
  await ui.settle()
  const tree = ui.tree
  ui.restore()
  assert.equal(tree, null)
})

test('Ask uses the success tint and question glyph while Goal uses the warn tint and goal glyph', async () => {
  const askHarness = createHarness({ askActive: true })
  const ask = askHarness.askChip()
  assert.equal(ask.props.style.background, 'var(--dsw-alias-state-success-tertiary)')
  assert.equal(ask.props.style.color, 'var(--dsw-alias-state-success-primary)')
  assert.equal(glyphPathsOf(ask).length, 3)
  assert.equal(svgOfChip(ask).props.width, 14)

  const goalHarness = createHarness({ askActive: true })
  await goalHarness.press()
  goalHarness.state.askActive = false
  const goal = goalHarness.goalChip()
  assert.equal(goal.props.style.background, 'var(--dsw-alias-state-warn-tertiary)')
  assert.equal(goal.props.style.color, 'var(--dsw-alias-state-warn-primary)')
  assert.equal(glyphPathsOf(goal).length, 4)
  assert.notDeepEqual(glyphPathsOf(ask), glyphPathsOf(goal))
})

test('the goal chip shows the tint and close glyph on hover and focus', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: armedView })
  const ui = mountGoalChip(harness)
  try {
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 4)
    ui.tree.props.onMouseEnter()
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 1)
    assert.ok(ui.tree.props.style.background.startsWith('color-mix('))
    ui.tree.props.onMouseLeave()
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 4)
    ui.tree.props.onFocus()
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 1)
    assert.ok(ui.tree.props.style.outline.includes('--dsw-focus-ring-width'))
    ui.tree.props.onBlur()
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 4)
  } finally {
    ui.restore()
  }
})

test('the ask chip gets the same close glyph on hover', async () => {
  const harness = createHarness({ askActive: true })
  const ui = mountGoalChip(harness, 'askChip')
  try {
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 3)
    ui.tree.props.onMouseEnter()
    await ui.settle()
    assert.equal(glyphPathsOf(ui.tree).length, 1)
  } finally {
    ui.restore()
  }
})
