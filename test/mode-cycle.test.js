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
  /** The overlay anchor listens for resizes; no test needs to react to one. */
  innerHeight: 900,
  addEventListener() {},
  removeEventListener() {},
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
    focused: 0,
    closest(selector) {
      if (selector.includes('data-composer-input')) return composer ? {} : null
      if (selector.includes('data-sidebar-right-session')) return side ? {} : null
      return null
    },
    focus() {
      this.focused += 1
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
  const eventListeners = new Map()
  const disposers = []

  const documentListenerSet = type => {
    let listeners = documentListeners.get(type)
    if (listeners === undefined) {
      listeners = new Set()
      documentListeners.set(type, listeners)
    }
    return listeners
  }

  /** One registry for `ctx.remote.$on` and `ctx.on`, so a test can emit and count subscribers. */
  const eventSet = key => {
    let listeners = eventListeners.get(key)
    if (listeners === undefined) {
      listeners = new Set()
      eventListeners.set(key, listeners)
    }
    return listeners
  }
  const onEvent = (key, listener) => {
    const listeners = eventSet(key)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  /** The composer inputs on screen: one in the side conversation, then the main one. */
  const composerNodes = [element({ composer: true, side: true }), element({ composer: true })]

  globalThis.document = {
    querySelector: selector => {
      if (state.menuOpen && /trigger-menu|listbox/u.test(selector)) return {}
      if (state.modalOpen && /dialog|menu-popup|role="menu"/u.test(selector)) return {}
      return null
    },
    querySelectorAll: () => composerNodes,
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
      $on: onEvent,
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
    on: onEvent,
    effect: callback => {
      const dispose = callback()
      const off = typeof dispose === 'function' ? dispose : () => {}
      disposers.push(off)
      return off
    },
  }

  /** Volatile config refs the Host would sync; the cycle reads them live through .get(). */
  const overrides = options.configValues ?? {}
  const configRef = (key, fallback) => {
    if (options.omitConfig?.includes(key)) return undefined
    return {
      get: () => (key in overrides ? overrides[key] : fallback),
      subscribe: () => () => {},
    }
  }
  const config = { ask: configRef('ask', state.askEnabled), goal: configRef('goal', state.goalEnabled) }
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
    composerNodes,
    definition: registered[0],
    /** Render the floating overlay the way the shell slot does. */
    overlay() {
      return overlays[0].component({ sessionId: mainId() })
    },
    /** Text of the toast the overlay would render right now, or null. */
    toast() {
      const rendered = harness.overlay()
      return rendered !== null && rendered.props.role === 'status' ? rendered.children[0] : null
    },
    /** The rendered confirmation card, or null. */
    confirmation() {
      const rendered = harness.overlay()
      return rendered !== null && rendered.props.role === 'alertdialog' ? rendered : null
    },
    /** The button of the rendered confirmation card with the given label. */
    button(label) {
      return buttonOf(harness.overlay(), label)
    },
    /** Deliver one event to every `ctx.remote.$on` / `ctx.on` subscriber of that key. */
    emit(key, event = {}) {
      for (const listener of [...eventSet(key)]) listener(event)
    },
    /** How many subscribers one event key currently has. */
    eventListeners: key => eventSet(key).size,
    /** How many document listeners of one type the plugin currently has. */
    documentListeners: type => documentListenerSet(type).size,
    /** How many subscribers the session list currently has. */
    listSubscribers: () => listListeners.size,
    /** Dispose the plugin the way the Host would: run every effect disposer. */
    dispose() {
      for (const off of disposers.splice(0)) off()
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

/**
 * Mount one registered component with a tiny hook runtime: a state update schedules a
 * re-render, effects run after each render, and unmounting runs every effect cleanup.
 * A state update that arrives after unmounting is recorded instead of being dropped
 * silently, so a test can tell a missing cleanup from a clean one.
 * @param render - renders the component under test.
 */
function mount(render) {
  const hooks = []
  const lateUpdates = []
  let cursor = 0
  let tree = null
  let scheduled = false
  let dead = false

  const rerender = () => {
    if (dead) return
    cursor = 0
    tree = render()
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
      rerender()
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
          if (dead) {
            lateUpdates.push(index)
            return
          }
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
  rerender()
  return {
    get tree() {
      return tree
    },
    /** Hook indexes that received a state update after unmounting. */
    get lateUpdates() {
      return [...lateUpdates]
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

test('leaving the goal prompt for action clears the composer and does not go back to plan', async () => {
  const harness = createHarness({ askActive: true, draft: '   ' })
  await harness.press()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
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

test('a claimed command line still belongs to the cycle keystroke', () => {
  const harness = createHarness({ phase: 'claimed' })
  assert.equal(harness.definition.resolve(composer()).status, 'handled')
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
  const placeholder = { id: 'g1', revision: 1, objective: '/goal', maxGoalRounds: 256 }
  const cases = [
    ['paused', { goal: { ...placeholder, phase: 'paused' } }, undefined],
    [
      'armed',
      { goal: { ...placeholder, phase: 'active' } },
      { id: 'g1', revision: 1, phase: 'active', activation: 'armed' },
    ],
    [
      'armed with a blank objective',
      { goal: { ...placeholder, objective: '', phase: 'active' } },
      { id: 'g1', revision: 1, phase: 'active', activation: 'armed' },
    ],
  ]
  for (const [name, goal, goalView] of cases) {
    const harness = createHarness({ askActive: true, goal, goalView })
    await harness.press()
    assert.deepEqual(harness.commands, ['/ask off', '/goal clear'], name)
    assert.deepEqual(harness.draftWrites, [], name)
    assert.equal(harness.toast(), 'goalPrompt', name)
  }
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
  const ui = mount(() => harness.goalChip())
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
  const ui = mount(() => harness.goalChip())
  await ui.settle()
  const tree = ui.tree
  ui.restore()
  assert.equal(tree, null)
})

test('Ask and Goal chips carry their own tint and glyph, and hovering Ask shows the close glyph', async () => {
  const askHarness = createHarness({ askActive: true })
  const askUi = mount(() => askHarness.askChip())
  let askPaths
  try {
    await askUi.settle()
    const ask = askUi.tree
    assert.equal(ask.props.style.background, 'var(--dsw-alias-state-success-tertiary)')
    assert.equal(ask.props.style.color, 'var(--dsw-alias-state-success-primary)')
    assert.equal(svgOfChip(ask).props.width, 14)
    askPaths = glyphPathsOf(ask)
    assert.equal(askPaths.length, 3)
    ask.props.onMouseEnter()
    await askUi.settle()
    assert.equal(glyphPathsOf(askUi.tree).length, 1)
  } finally {
    askUi.restore()
  }

  const goalHarness = createHarness({ askActive: true })
  await goalHarness.press()
  goalHarness.state.askActive = false
  const goal = goalHarness.goalChip()
  assert.equal(goal.props.style.background, 'var(--dsw-alias-state-warn-tertiary)')
  assert.equal(goal.props.style.color, 'var(--dsw-alias-state-warn-primary)')
  assert.equal(glyphPathsOf(goal).length, 4)
  assert.notDeepEqual(askPaths, glyphPathsOf(goal))
})

test('the goal chip shows the tint and close glyph on hover and focus', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: armedView })
  const ui = mount(() => harness.goalChip())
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

test('the goal chip re-reads activation when the goal activation changes or the connection resets', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: disarmedView })
  const ui = mount(() => harness.goalChip())
  try {
    await ui.settle()
    assert.equal(ui.tree, null)
    assert.deepEqual(harness.goalReads, ['s1'])

    harness.state.goalView = armedView
    harness.emit('goal/activation-changed', { sessionId: 's1', goal: armedView })
    await ui.settle()
    assert.equal(harness.goalReads.length, 2)
    assert.equal(ui.tree.type, 'button')

    // Another session's activation edge is not this chip's business.
    harness.emit('goal/activation-changed', { sessionId: 's2', goal: armedView })
    await ui.settle()
    assert.equal(harness.goalReads.length, 2)

    harness.state.goalView = disarmedView
    harness.emit('connection/reset')
    await ui.settle()
    assert.equal(harness.goalReads.length, 3)
    assert.equal(ui.tree, null)
  } finally {
    ui.restore()
  }
})

test('an unmounted goal chip drops its activation subscriptions', async () => {
  const harness = createHarness({ goal: activeGoal, goalView: armedView })
  const ui = mount(() => harness.goalChip())
  await ui.settle()
  assert.equal(harness.eventListeners('goal/activation-changed'), 1)
  assert.equal(harness.eventListeners('connection/reset'), 1)
  ui.restore()
  assert.equal(harness.eventListeners('goal/activation-changed'), 0)
  assert.equal(harness.eventListeners('connection/reset'), 0)

  harness.emit('goal/activation-changed', { sessionId: 's1', goal: armedView })
  harness.emit('connection/reset')
  await flush()
  assert.equal(harness.goalReads.length, 1)
  assert.deepEqual(ui.lateUpdates, [])
})

test('a toast pushed after mounting re-renders the overlay and clears itself after its display time', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const harness = createHarness()
  const ui = mount(() => harness.overlay())
  try {
    await ui.settle()
    assert.equal(ui.tree, null)

    await harness.press()
    await ui.settle()
    assert.equal(ui.tree.props.role, 'status')
    assert.equal(ui.tree.children[0], 'modePlan')

    t.mock.timers.tick(1799)
    await ui.settle()
    assert.equal(ui.tree.props.role, 'status')
    t.mock.timers.tick(1)
    await ui.settle()
    assert.equal(ui.tree, null)
  } finally {
    ui.restore()
  }
})

test('an unmounted overlay unsubscribes from the toast store and the session list', async () => {
  const harness = createHarness()
  const ui = mount(() => harness.overlay())
  try {
    await ui.settle()
    assert.equal(harness.listSubscribers(), 2)
    await harness.press()
    await ui.settle()
    assert.equal(ui.tree.props.role, 'status')
  } finally {
    ui.restore()
  }
  assert.equal(harness.listSubscribers(), 1)

  // A new toast and a session-list change must not reach the unmounted overlay.
  await harness.press()
  harness.setRows([{ id: 's1', retainedBy: { mainView: 1 } }])
  await flush()
  assert.deepEqual(ui.lateUpdates, [])
})

test('disposing the plugin removes its document listeners and session subscription', async () => {
  const harness = createHarness({
    askActive: true,
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  harness.state.draft = 'ship it'
  assert.ok(harness.documentListeners('keydown') > 0)
  assert.ok(harness.documentListeners('click') > 0)

  harness.dispose()
  assert.equal(harness.documentListeners('keydown'), 0)
  assert.equal(harness.documentListeners('click'), 0)
  assert.equal(harness.listSubscribers(), 0)

  const event = harness.keydown()
  await flush()
  assert.equal(event.defaultPrevented, false)
  assert.deepEqual(harness.goalCreates, [])
})

test('the goal prompt focuses the main composer and leaves the side conversation alone', async () => {
  const harness = createHarness({ askActive: true, draft: '   ' })
  await harness.press()
  assert.equal(harness.toast(), 'goalPrompt')
  assert.deepEqual(
    harness.composerNodes.map(node => node.focused),
    [0, 1],
  )
})

test('a refused leave aborts the switch before the next command', async () => {
  const refused = { ok: false, error: { code: 'E', message: 'refused' } }
  const placeholder = { goal: { id: 'g1', revision: 1, objective: '/goal', phase: 'paused', maxGoalRounds: 256 } }
  const cases = [
    ['ask -> goal, leaving ask', { askActive: true }, '/ask off', ['/ask off']],
    [
      'ask -> goal, clearing a placeholder goal',
      { askActive: true, goal: placeholder },
      '/goal clear',
      ['/ask off', '/goal clear'],
    ],
    [
      'plan -> ask, pausing a goal',
      { plan: { active: true, pending: false }, goal: activeGoal, goalView: armedView },
      '/goal pause',
      ['/goal pause'],
    ],
    ['plan -> ask, leaving plan', { plan: { active: true, pending: false } }, '/plan off', ['/plan off']],
    ['ask -> action, leaving ask', { askActive: true, goalEnabled: false }, '/ask off', ['/ask off']],
    [
      'plan -> action, leaving plan',
      { plan: { active: true, pending: false }, askEnabled: false, goalEnabled: false },
      '/plan off',
      ['/plan off'],
    ],
    ['goal -> action, pausing the goal', { goal: activeGoal, goalView: armedView }, '/goal pause', ['/goal pause']],
  ]
  for (const [name, options, refusedLine, expected] of cases) {
    const harness = createHarness({ ...options, commands: { [refusedLine]: refused } })
    await harness.press()
    assert.deepEqual(harness.commands, expected, name)
    assert.deepEqual(harness.draftWrites, [], name)
    assert.equal(harness.toast(), 'refused (E)', name)
  }
})

test('a confirmation button that outlives its cancelled card does nothing', async () => {
  const harness = createHarness({
    askActive: true,
    draft: 'ship it',
    create: () => ({ ok: true, value: { ref: { id: 'g2', revision: 1 } } }),
  })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  const create = harness.button('confirmCreate')
  const cancel = harness.button('confirmCancel')
  assert.ok(create && cancel)

  harness.escape()
  await flush()
  assert.equal(harness.confirmation(), null)
  assert.deepEqual(harness.draftWrites, [''])

  create.props.onClick()
  cancel.props.onClick()
  await flush()
  assert.deepEqual(harness.goalCreates, [])
  assert.deepEqual(harness.draftWrites, [''])
  assert.equal(harness.toast(), 'modeAction')
})

test('a confirmation dismissed by a session switch ignores its buttons', async () => {
  const harness = createHarness({ askActive: true, draft: 'ship it' })
  await harness.press()
  harness.state.askActive = false
  await harness.press()
  const create = harness.button('confirmCreate')
  const cancel = harness.button('confirmCancel')
  assert.ok(create && cancel)

  harness.setRows([{ id: 's2', retainedBy: { mainView: 1 } }])
  assert.equal(harness.confirmation(), null)

  create.props.onClick()
  cancel.props.onClick()
  await flush()
  assert.deepEqual(harness.commands, ['/ask off'])
  assert.deepEqual(harness.draftWrites, [])
})

test('a thrown Remote call reports its message and changes nothing else', async () => {
  const commandHarness = createHarness({
    commands: {
      '/plan': () => {
        throw new Error('network down')
      },
    },
  })
  await commandHarness.press()
  assert.deepEqual(commandHarness.commands, ['/plan'])
  assert.equal(commandHarness.toast(), 'network down')

  const goalHarness = createHarness({
    askActive: true,
    draft: 'ship it',
    create: () => {
      throw new Error('goal service offline')
    },
  })
  await goalHarness.press()
  goalHarness.state.askActive = false
  await goalHarness.press()
  await goalHarness.button('confirmCreate').props.onClick()
  await flush()
  assert.deepEqual(goalHarness.draftWrites, [])
  assert.equal(goalHarness.toast(), 'goal service offline')
})

test('a command answer without a result, or a failure without a message, is reported generically', async () => {
  const noResult = createHarness({ commands: { '/plan': { ok: true } } })
  await noResult.press()
  assert.equal(noResult.toast(), 'failed: /plan')

  const answers = [
    ['no error', { ok: false }],
    ['an error without a message', { ok: false, error: { code: 'E' } }],
    ['an error with an empty message', { ok: false, error: { message: '' } }],
  ]
  for (const [name, answer] of answers) {
    const harness = createHarness({ commands: { '/plan': answer } })
    await harness.press()
    assert.equal(harness.toast(), 'failed', name)
  }
})

test('a config field the Host has not handed over counts as enabled', async () => {
  const missing = createHarness({ omitConfig: ['goal'] })
  assert.equal(missing.definition.label(), 'cyclePrefixnameAction / namePlan / nameAsk / nameGoal')

  const notBoolean = createHarness({ askActive: true, configValues: { goal: 'yes' } })
  await notBoolean.press()
  assert.deepEqual(notBoolean.commands, ['/ask off'])
  assert.equal(notBoolean.toast(), 'goalPrompt')
})
