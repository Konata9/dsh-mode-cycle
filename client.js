/**
 * Client half of @konata9/dsh-mode-cycle.
 * Registers one keyboard command that cycles the session on screen between
 * action, plan and goal: Shift+Tab goes action -> plan -> goal -> action.
 * Plan mode is DSH's own `/plan` state; goal mode is a persisted goal whose
 * automatic continuation is armed. Mode changes run through DSH's own slash
 * commands, so the plan badge, the goal bar and the session log stay the
 * single source of truth. No Harness Client package is imported as a module;
 * React comes from the browser module table and all collaboration goes
 * through cordis services.
 */
window.__ModuleLoader__.load({
  id: '@konata9/dsh-mode-cycle',
  factory(require) {
    const React = require('react')
    const namespace = 'konata9ModeCycle'
    const commandId = 'konata9.mode.cycle'
    const overlayId = 'konata9-mode-cycle.toast'
    const SHIFT_TAB = { code: 'Tab', modifiers: ['shift'] }
    const TOAST_MS = 1800
    const COMPOSER_INPUT = '[data-composer-input]'
    const SIDE_CONVERSATION = '[data-sidebar-right-session]'
    const OPEN_MENU = '[data-trigger-menu], [role="listbox"]'
    const OPEN_MODAL = '[role="dialog"][aria-modal="true"], [data-menu-popup], [role="menu"]'
    /** The goal command token at the start of a composer draft, in either supported spelling. */
    const GOAL_COMMAND = /^\/(?:goal|目标)(?=\s|$)/iu

    const dictionaries = {
      en: {
        command: 'Cycle action / plan / ask / goal mode',
        noSession: 'Select a session first',
        planUnavailable: 'Plan mode is not available in this session',
        modeAction: 'Mode: action',
        modeActionCleared: 'Mode: action (placeholder goal cleared)',
        modePlan: 'Mode: plan',
        modeGoal: 'Mode: goal',
        modeAsk: 'Mode: ask',
        askChip: 'Ask',
        askChipTitle: 'Ask mode: read-only Q&A. Click to leave.',
        askChipAria: 'Leave Ask mode',
        goalPrompt: 'Type the goal, then press Enter',
        goalNeedsDraft: 'Type a goal in the composer first',
        goalReserved: 'The draft starts with a /goal keyword; rephrase it and try again',
        busy: 'Switching mode…',
        failed: 'Mode switch failed',
        createFailed: 'Could not create the goal',
        clearFailed: 'Could not clear the composer',
        goalReady: 'Draft kept. Press Shift+Tab to confirm or cancel the goal',
        confirmTitle: 'Use this draft as the goal and start running it?',
        confirmCreate: 'Create and run',
        confirmCancel: 'Cancel and clear',
        confirmHint: 'Esc or Shift+Tab again cancels',
      },
      zh: {
        command: '切换 行动 / 计划 / 问答 / 目标 模式',
        noSession: '请先选择一个会话',
        planUnavailable: '当前会话不支持计划模式',
        modeAction: '模式：行动',
        modeActionCleared: '模式：行动（已清除空目标）',
        modePlan: '模式：计划',
        modeGoal: '模式：目标',
        modeAsk: '模式：问答',
        askChip: '问答',
        askChipTitle: '问答模式：只读问答。点击退出。',
        askChipAria: '退出问答模式',
        goalPrompt: '请输入目标后回车',
        goalNeedsDraft: '请先在输入框里输入目标',
        goalReserved: '草稿以 /goal 关键字开头，请换个说法再试',
        busy: '正在切换模式…',
        failed: '模式切换失败',
        createFailed: '创建目标失败',
        clearFailed: '无法清空输入框',
        goalReady: '已保留输入框内容；再按 Shift+Tab 时确认是否作为目标执行',
        confirmTitle: '把输入框里的内容作为目标并开始执行？',
        confirmCreate: '创建并执行',
        confirmCancel: '取消并清空',
        confirmHint: '按 Esc 或再按 Shift+Tab 取消',
      },
    }

    /** Minimal pub-sub signal: one current value with get/set/clear/subscribe. */
    function createSignalStore() {
      let current = null
      const listeners = new Set()
      const publish = () => {
        for (const listener of [...listeners]) listener()
      }
      return {
        get: () => current,
        set(next) {
          current = next
          publish()
        },
        clear() {
          if (current === null) return
          current = null
          publish()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
    }

    /** Latest notice for the overlay; `seq` keeps a repeated text a new notice. */
    function createToastStore() {
      const store = createSignalStore()
      let seq = 0
      return {
        get: store.get,
        push(text, tone) {
          store.set({ text, tone: tone === 'error' ? 'error' : 'info', seq: ++seq })
        },
        clear: store.clear,
        subscribe: store.subscribe,
      }
    }

    /** Effective plan state: a pending selection already targets the other state. */
    function effectivePlan(plan) {
      if (!plan || typeof plan.active !== 'boolean') return undefined
      return plan.pending ? !plan.active : plan.active
    }

    /**
     * The mode on screen: plan wins, then ask, then an armed active goal or a goal prompt awaiting an
     * objective, then plain action.
     * @param planActive - effective plan state.
     * @param askActive - whether the ask projection reports the read-only Q&A stance.
     * @param goal - current goal snapshot, if any.
     * @param promptPending - the user is being asked for a goal objective in the composer.
     */
    function modeOf(planActive, askActive, goal, promptPending) {
      if (planActive) return 'plan'
      if (askActive) return 'ask'
      if (isArmed(goal) || promptPending) return 'goal'
      return 'action'
    }

    /** One step around the cycle. */
    function nextMode(mode) {
      if (mode === 'action') return 'plan'
      if (mode === 'plan') return 'ask'
      if (mode === 'ask') return 'goal'
      return 'action'
    }

    /** `/goal` reads these leading words as control verbs, so such a draft cannot be an objective. */
    function collidesWithGoalGrammar(text) {
      const trimmed = text.trim()
      const control = trimmed.toLowerCase()
      return (
        control === 'clear' ||
        control === 'pause' ||
        control === 'resume' ||
        control === 'edit' ||
        /^edit\s/iu.test(trimmed)
      )
    }

    /** Whether text is a real objective: not blank, and not a bare slash-command token such as `/goal`. */
    function isObjective(text) {
      if (typeof text !== 'string') return false
      const trimmed = text.trim()
      return trimmed.length > 0 && !/^\/\S+$/u.test(trimmed)
    }

    /**
     * The objective a composer draft carries: a leading `/goal` or `/目标` command token is the way
     * the composer submits the goal command, so it is not part of the objective.
     * @param text - composer draft.
     * @returns the objective text without the command token.
     */
    function objectiveOf(text) {
      if (typeof text !== 'string') return ''
      const trimmed = text.trim()
      return GOAL_COMMAND.test(trimmed) ? trimmed.replace(GOAL_COMMAND, '').trim() : trimmed
    }

    /**
     * Whether a draft is a goal command line that names no objective: bare `/goal`, or a control
     * verb the goal command would interpret (`/goal clear`, `/goal edit …`, ...).
     * @param text - composer draft.
     */
    function isGoalPromptText(text) {
      if (typeof text !== 'string' || !GOAL_COMMAND.test(text.trim())) return false
      const rest = objectiveOf(text)
      return rest.length === 0 || collidesWithGoalGrammar(rest)
    }

    /** Whether a goal is running unattended right now. */
    function isArmed(goal) {
      return Boolean(goal && goal.phase === 'active' && goal.activation === 'armed')
    }

    function reasonOf(error, fallback) {
      if (error && typeof error.message === 'string' && error.message.length > 0) return error.message
      return fallback
    }

    /** Typert remotes answer `{ ok, value, error }`; a thrown call is the same failure. */
    function remoteFailure(response, fallback) {
      if (!response || response.ok !== false) return null
      const error = response.error
      if (error && typeof error.message === 'string' && error.message.length > 0) {
        return `${error.message}${error.code ? ` (${error.code})` : ''}`
      }
      return fallback
    }

    /** Text scale shared by the overlay surfaces and their buttons. */
    const overlayFont = { fontSize: '13px', lineHeight: '20px' }

    /** Shared geometry and surface of the bottom overlays; colors come from the host theme tokens. */
    const overlayBaseStyle = {
      ...overlayFont,
      position: 'fixed',
      left: '50%',
      bottom: '132px',
      transform: 'translateX(-50%)',
      zIndex: 1000,
      borderRadius: 'var(--dsw-radius-panel)',
      background: 'var(--dsw-alias-bg-layer-2)',
      border: '1px solid var(--dsw-alias-border-l2)',
      boxShadow: 'var(--dsw-elevation-prominent)',
    }

    /** Toast geometry; colors come from the host theme tokens. */
    function toastStyle(tone) {
      return {
        ...overlayBaseStyle,
        padding: '8px 14px',
        color: tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
      }
    }

    /** Goal-confirmation card geometry; colors come from the host theme tokens. */
    function confirmStyle() {
      return {
        ...overlayBaseStyle,
        width: 'min(440px, calc(100vw - 32px))',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '14px 16px',
        color: 'var(--dsw-alias-label-primary)',
        pointerEvents: 'auto',
      }
    }

    /** One goal-confirmation button; the primary choice carries the brand accent border. */
    function confirmButtonStyle(primary) {
      return {
        ...overlayFont,
        padding: '4px 12px',
        borderRadius: 'var(--dsw-radius-sm)',
        border: `1px solid ${primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'}`,
        background: 'var(--dsw-alias-bg-layer-1)',
        color: primary ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      }
    }

    /** The Ask status chip in the composer toolbar, matching the native plan chip. */
    function askChipStyle() {
      return {
        display: 'inline-flex',
        alignItems: 'center',
        height: '28px',
        padding: '0 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-state-business-tertiary)',
        color: 'var(--dsw-alias-state-business-primary)',
        fontSize: '13px',
        fontWeight: 500,
        lineHeight: '20px',
        cursor: 'pointer',
      }
    }

    return {
      inject: ['locale', 'shortcuts', 'slots', 'sessions', 'remote', 'remote.commands', 'remote.goals', 'uiSession'],
      apply(ctx) {
        const t = ctx.locale.bind(namespace)
        const toasts = createToastStore()
        /** The one pending goal confirmation: the objective the user is deciding whether to run. */
        const confirmations = createSignalStore()
        const inFlight = new Set()
        /** Sessions whose goal mode is only the prompt for an objective; no goal exists yet. */
        const goalPrompts = new Set()

        ctx.effect(() => ctx.locale.register(namespace, dictionaries), 'mode-cycle: dictionaries')

        /** The session the main conversation shows, or undefined without a selected workspace. */
        const mainSession = () =>
          Object.values(ctx.sessions.list.getSnapshot().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)

        /** Composer input of one session: its published state and the public draft actions. */
        const inputOf = sessionId => {
          try {
            const binding = ctx.sessions.binding(sessionId)
            if (binding === undefined) return undefined
            const value = ctx.uiSession.bindingSource({ sessionId, binding }).getSnapshot()
            const input = value && value.hooks ? value.hooks.input : undefined
            if (!input || typeof input.getSnapshot !== 'function') return undefined
            return { state: input.getSnapshot(), actions: value.props ? value.props.inputActions : undefined }
          } catch (error) {
            console.warn('[mode-cycle] composer input is unavailable:', error)
            return undefined
          }
        }

        /** Write one draft through the composer, keeping the persisted draft in step. */
        const writeDraft = (input, text) => {
          const actions = input ? input.actions : undefined
          if (!actions || typeof actions.setDraft !== 'function') return false
          actions.setDraft(text)
          if (typeof actions.persistDraft === 'function') actions.persistDraft()
          return true
        }

        /** The composer draft text of one input binding, or '' when unavailable. */
        const draftOf = input => (input && typeof input.state.draft === 'string' ? input.state.draft : '')

        /** Hand the keyboard back to the main composer, if one is on screen. */
        const focusComposer = () => {
          if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return
          for (const editor of document.querySelectorAll(COMPOSER_INPUT)) {
            if (typeof editor.closest === 'function' && editor.closest(SIDE_CONVERSATION)) continue
            if (typeof editor.focus === 'function') editor.focus()
            return
          }
        }

        /**
         * Whether another owner has this keystroke: dialogs, terminals, other inputs, open menus, approvals.
         * @param context - synchronous input owner and modal state of this keystroke.
         * @param sessionId - session on screen, or undefined without a selected workspace.
         */
        const ownedElsewhere = (context, sessionId) => {
          if (context.modal !== null) return true
          if (context.region === 'terminal') return true
          const target = context.target
          if (target && typeof target.closest === 'function') {
            if (target.closest(SIDE_CONVERSATION)) return true
            if (context.region === 'editable' && !target.closest(COMPOSER_INPUT)) return true
          }
          if (sessionId === undefined) return false
          if (ctx.uiSession.pendingInteractions.getSnapshot().get(sessionId) !== undefined) return true
          const input = inputOf(sessionId)
          if (input && input.state.phase === 'adjudicating') return true
          return typeof document !== 'undefined' && document.querySelector(OPEN_MENU) !== null
        }

        /** Normalize one Typert remote call ({ok,value,error} or a throw) into {ok,value} / {ok:false,reason}. */
        const attemptRemote = async (call, fallback) => {
          try {
            const response = await call()
            const failure = remoteFailure(response, fallback)
            return failure === null ? { ok: true, value: response.value } : { ok: false, reason: failure }
          } catch (error) {
            return { ok: false, reason: reasonOf(error, fallback) }
          }
        }

        /** Run one slash command through the Host; a refused or failed command reports its reason. */
        const runCommand = async (sessionId, line) => {
          const result = await attemptRemote(() => ctx.remote.commands.execute(sessionId, line, []), t('failed'))
          if (!result.ok) return result
          if (result.value === undefined) return { ok: false, reason: `${t('failed')}: ${line}` }
          const outcome = result.value.result
          if (outcome && outcome.kind === 'error') return { ok: false, reason: outcome.text || t('failed') }
          return { ok: true }
        }

        /** Live goal view; activation is process-local and absent from the projection. */
        const readGoal = async sessionId => {
          try {
            return await ctx.sessions.using(sessionId, { source: 'modeCycle' }, async reference => {
              if (reference.binding.session.getSnapshot().openState !== 'open') return undefined
              const response = await ctx.remote.goals.get(sessionId)
              return remoteFailure(response, '') === null ? response.value : undefined
            })
          } catch (error) {
            console.warn('[mode-cycle] goal read failed:', error)
            return undefined
          }
        }

        /** Everything one switch decision needs, read fresh from the session on screen. */
        const readState = async sessionId => {
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) return { ok: false, reason: t('noSession') }
          const plan = effectivePlan(binding.session.projections.faceOf('plan').getSnapshot())
          if (plan === undefined) return { ok: false, reason: t('planUnavailable') }
          const askView = binding.session.projections.faceOf('ask').getSnapshot()
          const askActive = Boolean(askView && askView.active === true)
          const projection = binding.session.projections.faceOf('goal').getSnapshot()
          let goal = projection && projection.goal ? projection.goal : undefined
          if (goal && goal.phase === 'active') {
            const live = await readGoal(sessionId)
            if (live && live.id === goal.id) goal = { ...goal, activation: live.activation }
          }
          return { ok: true, plan, askActive, goal, input: inputOf(sessionId) }
        }

        const leavePlan = (sessionId, planActive) =>
          planActive ? runCommand(sessionId, '/plan off') : Promise.resolve({ ok: true })

        const leaveAsk = (sessionId, askActive) =>
          askActive ? runCommand(sessionId, '/ask off') : Promise.resolve({ ok: true })

        /**
         * Leave goal mode: pause a goal that carries an objective, clear one that does not.
         * @param sessionId - session whose goal is being left.
         * @param goal - current goal snapshot, if any.
         * @returns the command outcome, with `cleared` when a placeholder goal was removed.
         */
        const leaveGoal = async (sessionId, goal) => {
          if (!isArmed(goal)) return { ok: true, cleared: false }
          if (isObjective(goal.objective)) return { ...(await runCommand(sessionId, '/goal pause')), cleared: false }
          const cleared = await runCommand(sessionId, '/goal clear')
          return { ...cleared, cleared: cleared.ok }
        }

        /** Create the goal through the goal Remote when it exposes `create`, else through `/goal`. */
        const createGoal = async (sessionId, objective) => {
          const goals = ctx.remote.goals
          if (goals && typeof goals.create === 'function') {
            return attemptRemote(() => goals.create(sessionId, { objective }), t('createFailed'))
          }
          if (collidesWithGoalGrammar(objective)) return { ok: false, reason: t('goalReserved') }
          return runCommand(sessionId, `/goal ${objective}`)
        }

        /** The user confirmed the objective on the card: create the goal, clear the draft, and leave the prompt. */
        const confirmGoal = async confirmation => {
          if (confirmations.get() !== confirmation) return
          inFlight.add(confirmation.sessionId)
          confirmations.clear()
          try {
            const created = await createGoal(confirmation.sessionId, confirmation.objective)
            if (!created.ok) {
              toasts.push(created.reason, 'error')
              return
            }
            writeDraft(confirmation.input, '')
            goalPrompts.delete(confirmation.sessionId)
            focusComposer()
            toasts.push(t('modeGoal'), 'info')
          } finally {
            inFlight.delete(confirmation.sessionId)
          }
        }

        /** The user cancelled the objective on the card: clear the composer and be in action mode. */
        const cancelGoal = confirmation => {
          if (confirmations.get() !== confirmation) return
          confirmations.clear()
          if (!writeDraft(confirmation.input, '')) {
            toasts.push(t('clearFailed'), 'error')
            return
          }
          goalPrompts.delete(confirmation.sessionId)
          focusComposer()
          toasts.push(t('modeAction'), 'info')
        }

        /** Enter goal mode: resume an unfinished goal, or create one from the draft, or ask for an objective. */
        const enterGoal = async (sessionId, state) => {
          let goal = state.goal
          if (goal && goal.phase !== 'complete' && !isObjective(goal.objective)) {
            // A placeholder goal has nothing to resume: remove it instead of running it again.
            const cleared = await runCommand(sessionId, '/goal clear')
            if (!cleared.ok) return cleared
            goal = undefined
          }
          if (goal && goal.phase !== 'complete') {
            goalPrompts.delete(sessionId)
            if (isArmed(goal)) return { ok: true, text: t('modeGoal') }
            const resumed = await runCommand(sessionId, '/goal resume')
            return resumed.ok ? { ok: true, text: t('modeGoal') } : resumed
          }
          const draft = draftOf(state.input).trim()
          const objective = objectiveOf(draft)
          if (isGoalPromptText(draft) || !isObjective(objective)) {
            // An empty draft gets the `/goal ` prompt; a draft that is already a bare command token is left as it is.
            if (draft.length === 0) {
              if (!writeDraft(state.input, '/goal ')) return { ok: false, reason: t('goalNeedsDraft') }
            }
            goalPrompts.add(sessionId)
            focusComposer()
            return { ok: true, text: t('goalPrompt') }
          }
          // The draft is kept as a pending objective: the goal is only created when the user confirms a
          // leave attempt, so switching into goal mode never starts a round on its own.
          goalPrompts.add(sessionId)
          focusComposer()
          return { ok: true, text: t('goalReady') }
        }

        /** Enter plan mode: leave any running goal first, then /plan. */
        const enterPlan = async (sessionId, state) => {
          // A goal whose activation read failed may still be armed; plan mode keeps one mode at a time.
          const left = await leaveGoal(sessionId, state.goal)
          const entered = left.ok ? await runCommand(sessionId, '/plan') : left
          if (entered.ok) goalPrompts.delete(sessionId)
          return entered.ok ? { ok: true, text: t('modePlan') } : { ok: false, reason: entered.reason }
        }

        /** Enter ask mode: leave any running goal and plan mode first, then /ask. */
        const enterAsk = async (sessionId, state) => {
          const leftGoal = await leaveGoal(sessionId, state.goal)
          if (!leftGoal.ok) return { ok: false, reason: leftGoal.reason }
          const leftPlan = await leavePlan(sessionId, state.plan)
          if (!leftPlan.ok) return { ok: false, reason: leftPlan.reason }
          const entered = await runCommand(sessionId, '/ask')
          if (!entered.ok) return entered
          goalPrompts.delete(sessionId)
          return { ok: true, text: t('modeAsk') }
        }

        /** Enter goal mode: leave ask mode and plan mode first, then the goal entry logic. */
        const enterGoalMode = async (sessionId, state) => {
          const leftAsk = await leaveAsk(sessionId, state.askActive)
          if (!leftAsk.ok) return leftAsk
          const left = await leavePlan(sessionId, state.plan)
          return left.ok ? enterGoal(sessionId, state) : left
        }

        /** Enter action mode: leave plan and goal, then resolve any pending objective prompt. */
        const enterAction = async (sessionId, state, draft, promptPending) => {
          const left = await leavePlan(sessionId, state.plan)
          const gone = left.ok ? await leaveGoal(sessionId, state.goal) : left
          if (!gone.ok) return { ok: false, reason: gone.reason }
          if (!promptPending) return { ok: true, text: gone.cleared ? t('modeActionCleared') : t('modeAction') }
          const objective = objectiveOf(draft)
          if (!isGoalPromptText(draft) && isObjective(objective)) {
            // The draft is a real objective: ask before anything runs; do not clear it yet.
            confirmations.set({ sessionId, objective, input: state.input })
            return { ok: true, pending: true }
          }
          // Leaving the empty objective prompt must not leave a `/goal` line that could run Goal again.
          if (!writeDraft(state.input, '')) return { ok: false, reason: t('clearFailed') }
          goalPrompts.delete(sessionId)
          return { ok: true, text: t('modeAction') }
        }

        /** One press: read the current mode, then move one step around the cycle. */
        const cycle = async sessionId => {
          if (inFlight.has(sessionId)) {
            toasts.push(t('busy'), 'info')
            return
          }
          inFlight.add(sessionId)
          try {
            const asked = confirmations.get()
            if (asked !== null) {
              if (asked.sessionId === sessionId) cancelGoal(asked)
              return
            }
            const state = await readState(sessionId)
            if (!state.ok) {
              toasts.push(state.reason, 'error')
              return
            }
            if (state.goal !== undefined) goalPrompts.delete(sessionId)
            if (state.askActive) goalPrompts.delete(sessionId)
            const draft = draftOf(state.input)
            const promptPending = goalPrompts.has(sessionId) || (state.goal === undefined && isGoalPromptText(draft))
            const target = nextMode(modeOf(state.plan, state.askActive, state.goal, promptPending))
            let entered
            if (target === 'plan') entered = await enterPlan(sessionId, state)
            else if (target === 'ask') entered = await enterAsk(sessionId, state)
            else if (target === 'goal') entered = await enterGoalMode(sessionId, state)
            else entered = await enterAction(sessionId, state, draft, promptPending)
            if (entered.pending) return
            toasts.push(entered.ok ? entered.text : entered.reason, entered.ok ? 'info' : 'error')
          } finally {
            inFlight.delete(sessionId)
          }
        }

        const resolve = context => {
          const session = mainSession()
          if (ownedElsewhere(context, session === undefined ? undefined : session.id)) return { status: 'pass' }
          if (session === undefined) return { status: 'blocked', reason: t('noSession') }
          return { status: 'handled', run: () => void cycle(session.id) }
        }

        ctx.effect(() => {
          try {
            return ctx.shortcuts.register({
              id: commandId,
              label: () => t('command'),
              aliases: ['mode', 'plan', 'ask', 'goal', 'action', 'cycle mode', '切换模式', '问答'],
              defaults: { 'desktop:macos': SHIFT_TAB, 'desktop:windows': SHIFT_TAB },
              regions: ['page', 'editable'],
              modals: [],
              resolve,
            })
          } catch (error) {
            console.error('[mode-cycle] shortcut registration failed', error)
            toasts.push(reasonOf(error, t('failed')), 'error')
            return undefined
          }
        }, 'mode-cycle: shortcut')

        ctx.effect(
          () =>
            ctx.sessions.list.subscribe(() => {
              const pending = confirmations.get()
              if (pending === null) return
              const session = mainSession()
              if (session === undefined || session.id !== pending.sessionId) confirmations.clear()
            }),
          'mode-cycle: confirmation follows the session on screen',
        )

        ctx.effect(() => {
          if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
          const onKeyDown = event => {
            if (event.key !== 'Escape') return
            const pending = confirmations.get()
            if (pending === null) return
            // A dialog or menu owns Escape while it is open; let it close instead of cancelling the card.
            if (document.querySelector(OPEN_MODAL) !== null) return
            event.preventDefault()
            event.stopPropagation()
            cancelGoal(pending)
          }
          document.addEventListener('keydown', onKeyDown, true)
          return () => document.removeEventListener('keydown', onKeyDown, true)
        }, 'mode-cycle: confirmation keys')

        const ModeOverlay = () => {
          const [notice, setNotice] = React.useState(() => toasts.get())
          const [confirmation, setConfirmation] = React.useState(() => confirmations.get())
          React.useEffect(() => toasts.subscribe(() => setNotice(toasts.get())), [])
          React.useEffect(() => confirmations.subscribe(() => setConfirmation(confirmations.get())), [])
          React.useEffect(() => {
            if (notice === null || confirmation !== null) return undefined
            const timer = setTimeout(() => toasts.clear(), TOAST_MS)
            return () => clearTimeout(timer)
          }, [notice, confirmation])
          if (confirmation !== null) {
            return React.createElement(
              'div',
              { role: 'alertdialog', 'aria-label': t('confirmTitle'), style: confirmStyle() },
              React.createElement('div', { style: { fontWeight: 600 } }, t('confirmTitle')),
              React.createElement(
                'div',
                {
                  style: {
                    color: 'var(--dsw-alias-label-secondary)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  },
                },
                confirmation.objective,
              ),
              React.createElement(
                'div',
                { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    style: confirmButtonStyle(true),
                    onClick: () => confirmGoal(confirmation),
                  },
                  t('confirmCreate'),
                ),
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    autoFocus: true,
                    style: confirmButtonStyle(false),
                    onClick: () => cancelGoal(confirmation),
                  },
                  t('confirmCancel'),
                ),
              ),
              React.createElement(
                'div',
                { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } },
                t('confirmHint'),
              ),
            )
          }
          if (notice === null) return null
          return React.createElement(
            'div',
            { key: notice.seq, role: 'status', style: toastStyle(notice.tone) },
            notice.text,
          )
        }

        ctx.effect(
          () =>
            ctx.slots.inject('shell.overlay', () =>
              ctx.slots.register({ name: 'shell.overlay', id: overlayId, order: 200 }, ModeOverlay),
            ),
          'mode-cycle: overlay',
        )

        /** Composer toolbar chip: visible only while the ask projection reports Ask mode. */
        const AskChip = props => {
          const ask = props.useProjection('ask')
          if (!ask || ask.active !== true) return null
          const leave = () => {
            void runCommand(props.sessionId, '/ask off').then(result => {
              toasts.push(result.ok ? t('modeAction') : result.reason, result.ok ? 'info' : 'error')
            })
          }
          return React.createElement(
            'button',
            {
              type: 'button',
              title: t('askChipTitle'),
              'aria-label': t('askChipAria'),
              style: askChipStyle(),
              onClick: leave,
            },
            t('askChip'),
          )
        }

        ctx.effect(
          () =>
            ctx.slots.inject('conversation.input.left', () =>
              ctx.slots.register({ name: 'conversation.input.left', id: 'konata9-mode-cycle.ask', order: 50 }, AskChip),
            ),
          'mode-cycle: ask chip',
        )
      },
    }
  },
})
