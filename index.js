/**
 * Host half of @konata9/dsh-mode-cycle — the Ask mode (read-only Q&A).
 *
 * The mode is derived from the durable `/ask` command records, never from a new
 * session event type (an out-of-tree plugin cannot extend the log vocabulary).
 * While it is active an `ask:policy` prompt section explains the stance and a
 * monotonic tool guard denies state-changing tools. The client half lives in
 * client.js and renders the mode cycle, the confirmation card and the Ask chip.
 */
import { randomUUID } from 'node:crypto'
import z from '@deepseek-ai/schemastery'

const ASK_COMMAND = 'ask'

/**
 * Which optional modes the Shift+Tab cycle visits. Action and plan are always in
 * the cycle and the order is fixed (action -> plan -> ask -> goal -> action);
 * ask and goal can each be left out. Both fields are volatile so they sync to the
 * browser and stay editable on the Configure page without a remount.
 */
export const Config = z.object({
  ask: z.boolean().default(true).volatile(),
  goal: z.boolean().default(true).volatile(),
})

/**
 * Tools a question may not call while Ask mode is active. This is a fixed deny list, not a
 * sandbox: unknown third-party or MCP write tools are not blocked (README, Known limitations).
 */
const ASK_DENIED_TOOLS = new Set([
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
])

const ASK_POLICY = `Ask mode is a read-only question-and-answer stance: answer the user's question about the code in this workspace and the running session, without changing anything.

- Explore only: read files, search the codebase, inspect the session and search the web when that helps.
- Base every claim on what you actually read; cite the file paths and line numbers you rely on.
- Do not modify, create or delete files. Do not run shell commands. Do not change goals, schedules, settings or other session state. Do not delegate to sub-agents or workflows.
- Tools that would change something are blocked while Ask mode is active. If a call is refused, do not try to work around it — explain what you could not verify instead.
- Answer in chat. Ask mode ends when the user switches to another mode.`

/** Validate one persisted ask-unit state before it seeds the fold. */
function parseAskState(value) {
  if (value === null || typeof value !== 'object') throw new TypeError('ask state must be an object')
  if (typeof value.active !== 'boolean' || typeof value.entered !== 'boolean') {
    throw new TypeError('ask state must carry boolean active and entered flags')
  }
  if (value.running !== null && value.running !== undefined) {
    const running = value.running
    if (typeof running !== 'object' || typeof running.commandId !== 'string' || typeof running.wanted !== 'boolean') {
      throw new TypeError('ask state.running must be null or a command record')
    }
  }
  return value
}

/** Validate the client view of the ask projection. */
function parseAskView(value) {
  if (value === null || typeof value !== 'object' || typeof value.active !== 'boolean') {
    throw new TypeError('ask view must carry a boolean active flag')
  }
  return value
}

/** The ask projection: folds durable `/ask` command records into the mode flag. */
const askProjectionDefinition = {
  key: 'ask',
  stateVersion: 1,
  stateSchema: { parse: parseAskState },
  init: () => ({ active: false, entered: false, running: null }),
  apply(state, event) {
    if (event.type === 'command/run' && event.data.name === ASK_COMMAND) {
      const raw = typeof event.data.args === 'string' ? event.data.args : ''
      return {
        ...state,
        running: { commandId: event.data.commandId, wanted: raw.trim() !== 'off' },
      }
    }
    if (event.type === 'command/done' && state.running !== null && event.data.commandId === state.running.commandId) {
      const active = event.data.kind === 'success' ? state.running.wanted : state.active
      // `entered` latches on the first successful entry: the policy text then stays in the prompt
      // (behind its "only while active" preamble) so leaving Ask mode does not rewrite the prefix.
      return { active, entered: state.entered || active, running: null }
    }
    return state
  },
  wire: {
    viewSchema: { parse: parseAskView },
    view: state => ({ active: state.active }),
  },
}

/** Whether one folded ask state currently selects the mode. */
function isAskActive(state) {
  return state?.active === true
}

export const inject = ['tools', 'systemPrompt', 'sessionProjections']

/**
 * Register the Ask mode: its projection, `/ask` command, prompt sections and tool guard.
 * @param ctx - Host plugin context.
 */
export async function apply(ctx) {
  /** The projection handle's synchronous state reader; set once registration resolves. */
  const askHandle = await ctx.sessionProjections.register(askProjectionDefinition)
  const askStateOf = session => {
    try {
      return askHandle.stateOf(session)
    } catch (error) {
      ctx.logger?.warn?.('[mode-cycle] ask state is unavailable: %o', error)
      return undefined
    }
  }
  const isAskActiveFor = agent => isAskActive(agent ? askStateOf(agent.session) : undefined)

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'ask:policy',
        retirement: 'Ask mode is no longer available. Its instructions no longer apply.',
        order: 510,
        text: context => {
          if (context.agent === undefined) return ''
          const state = askStateOf(context.agent.session)
          return state && state.entered
            ? `The following instructions apply only while Ask mode is active.\n\n${ASK_POLICY}`
            : ''
        },
      }),
    'mode-cycle: ask:policy section',
  )

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'ask:status',
        retirement: 'Ask mode is inactive.',
        order: 511,
        replacement: '',
        text: context => {
          if (context.agent === undefined) return ''
          const state = askStateOf(context.agent.session)
          if (!state || !state.entered) return ''
          return state.active
            ? 'Ask mode is active. Answer the user read-only, following the ask-mode instructions.'
            : 'Ask mode is inactive. Its read-only instructions no longer apply.'
        },
      }),
    'mode-cycle: ask:status section',
  )

  ctx.effect(
    () =>
      ctx.tools.guard(execution => {
        if (!ASK_DENIED_TOOLS.has(execution.name)) return undefined
        if (!isAskActiveFor(execution.agent)) return undefined
        return `Ask mode is read-only: the ${execution.name} tool is disabled. Answer from what you can read instead.`
      }),
    'mode-cycle: ask tool guard',
  )

  /** Best-effort supersede: Ask keeps one mode at a time even when entered with a direct /ask. */
  const settleOtherModes = agent => {
    try {
      const planMode = ctx.get('planMode')
      if (planMode && typeof planMode.get === 'function' && typeof planMode.set === 'function') {
        const plan = planMode.get(agent)
        if (plan && (plan.active === true || plan.pending === true)) planMode.set(agent, false)
      }
    } catch (error) {
      ctx.logger?.warn?.('[mode-cycle] could not leave plan mode before /ask: %o', error)
    }
    try {
      const goals = ctx.get('goals')
      if (goals && typeof goals.get === 'function' && typeof goals.pause === 'function') {
        const goal = goals.get(agent)
        if (goal && goal.phase === 'active' && goal.activation === 'armed') {
          goals.pause(agent, { id: goal.id, revision: goal.revision })
        }
      }
    } catch (error) {
      ctx.logger?.warn?.('[mode-cycle] could not pause the goal before /ask: %o', error)
    }
  }

  ctx.inject(['commands'], commandCtx => {
    commandCtx.commands.register({
      name: ASK_COMMAND,
      description: 'Enter or leave Ask mode (read-only Q&A)',
      input: { hint: '[off|question]', attachments: true },
      handler: ({ agent, rawInput, attachments = [] }) => {
        const message = rawInput.trim()
        if (message === 'off' && attachments.length > 0) {
          return { kind: 'error', text: 'Attachments cannot accompany /ask off.' }
        }
        if (message === 'off') {
          const state = askStateOf(agent.session)
          return {
            kind: 'success',
            text: state && state.active ? 'Ask mode off.' : 'Ask mode is already off.',
          }
        }
        settleOtherModes(agent)
        if (message !== '' || attachments.length > 0) {
          agent.steer({
            id: randomUUID(),
            role: 'user',
            content: [...attachments, ...(message === '' ? [] : [{ type: 'text', text: message }])],
            source: { kind: 'user' },
          })
        }
        return {
          kind: 'success',
          text: 'Ask mode on. Read-only Q&A; use /ask off or Shift+Tab to leave.',
        }
      },
    })
  })
}
