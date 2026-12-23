/**
 * Client half of @konata9/dsh-mode-cycle.
 * Registers one keyboard command that cycles the session on screen through the
 * enabled modes: Shift+Tab goes action -> plan -> ask -> goal -> action, and
 * skips ask or goal when the plugin configuration turns them off.
 * Plan mode is DSH's own `/plan` state; goal mode is a persisted goal whose
 * automatic continuation is armed; ask mode is the Host half's read-only Q&A
 * stance. Mode changes run through DSH's own slash commands, so the plan
 * badge, the goal bar and the session log stay the single source of truth. No
 * Harness Client package is imported as a module; React comes from the browser
 * module table and all collaboration goes through cordis services.
 */
window.__ModuleLoader__.load({
  id: '@konata9/dsh-mode-cycle',
  factory(require) {
    const React = require('react')
    const namespace = 'konata9ModeCycle'
    const commandId = 'konata9.mode.cycle'
    const overlayId = 'konata9-mode-cycle.toast'
    /** DOM id of the confirmation objective text, referenced by the alertdialog's aria-describedby. */
    const OBJECTIVE_ID = 'konata9-mode-cycle-goal-objective'
    /** The fixed cycle order; action and plan are always visited, ask and goal are configurable. */
    const MODE_ORDER = ['action', 'plan', 'ask', 'goal']
    /** Plugin Manager configure-page cell key: <package name>#<row id from the bundle patch>. */
    const rowKey = '@konata9/dsh-mode-cycle#mode-cycle'
    const SHIFT_TAB = { code: 'Tab', modifiers: ['shift'] }
    const TOAST_MS = 1800
    const COMPOSER_INPUT = '[data-composer-input]'
    const SIDE_CONVERSATION = '[data-sidebar-right-session]'
    const OPEN_MENU = '[data-trigger-menu], [role="listbox"]'
    const OPEN_MODAL = '[role="dialog"][aria-modal="true"], [data-menu-popup], [role="menu"]'
    const COMPOSER_CARD = '[data-composer-card]'
    /** The goal command token at the start of a composer draft, in either supported spelling. */
    const GOAL_COMMAND = /^\/(?:goal|目标)(?=\s|$)/iu
    /** Per-session ids waiting for a goal objective; kept across page reloads. */
    const GOAL_PROMPT_STORAGE = 'dsh.mode-cycle.goal-prompts.v1'

    const dictionaries = {
      en: {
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
        goalChip: 'Goal',
        goalChipTitle: 'Goal mode: working toward the goal. Click to leave.',
        goalChipAria: 'Leave Goal mode',
        goalPrompt: 'Type the goal, then press Enter',
        goalReserved: 'The draft starts with a /goal keyword; rephrase it and try again',
        goalAttachments: 'Remove attachments to create a goal from the composer, or use /goal <objective>',
        busy: 'Switching mode…',
        failed: 'Mode switch failed',
        createFailed: 'Could not create the goal',
        clearFailed: 'Could not clear the composer',
        goalReady: 'Press Enter to create the goal, or Shift+Tab to leave',
        confirmTitle: 'Use this draft as the goal and start running it?',
        confirmCreate: 'Create and run',
        confirmCancel: 'Cancel and clear',
        confirmHint: 'Esc or Shift+Tab again cancels',
        cyclePrefix: 'Cycle mode: ',
        nameAction: 'action',
        namePlan: 'plan',
        nameAsk: 'ask',
        nameGoal: 'goal',
        summary: 'Shift+Tab cycles the enabled modes.',
        configAsk: 'Include Ask mode',
        configAskHint: 'Add the read-only Q&A mode to the cycle. Off: the cycle skips ask.',
        configGoal: 'Include Goal mode',
        configGoalHint: 'Add the goal mode to the cycle. Off: the cycle skips goal.',
        configHint:
          'Action and plan are always in the cycle; the order is fixed: action -> plan -> ask -> goal -> action. Changes apply immediately.',
        save: 'Save',
        saved: 'Saved',
        saveFailed: 'Save failed, try again.',
        reset: 'Restore defaults',
        loading: 'Loading configuration…',
        unavailable: 'Configuration is not available in this profile.',
        readonly: 'This profile does not accept configuration writes.',
      },
      zh: {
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
        goalChip: '目标',
        goalChipTitle: '目标模式：正在执行目标。点击退出。',
        goalChipAria: '退出目标模式',
        goalPrompt: '请输入目标后回车',
        goalReserved: '草稿以 /goal 关键字开头，请换个说法再试',
        goalAttachments: '从输入框创建目标需要移除附件，或改用 /goal <目标>',
        busy: '正在切换模式…',
        failed: '模式切换失败',
        createFailed: '创建目标失败',
        clearFailed: '无法清空输入框',
        goalReady: '按回车创建目标，或按 Shift+Tab 离开',
        confirmTitle: '把输入框里的内容作为目标并开始执行？',
        confirmCreate: '创建并执行',
        confirmCancel: '取消并清空',
        confirmHint: '按 Esc 或再按 Shift+Tab 取消',
        cyclePrefix: '循环切换模式：',
        nameAction: '行动',
        namePlan: '计划',
        nameAsk: '问答',
        nameGoal: '目标',
        summary: 'Shift+Tab 循环切换启用的模式。',
        configAsk: '包含问答模式',
        configAskHint: '把只读问答模式加入循环。关闭后循环跳过问答。',
        configGoal: '包含目标模式',
        configGoalHint: '把目标模式加入循环。关闭后循环跳过目标。',
        configHint: '行动与计划始终在循环中，顺序固定：行动 -> 计划 -> 问答 -> 目标 -> 行动。修改即时生效。',
        save: '保存',
        saved: '已保存',
        saveFailed: '保存失败，请重试。',
        reset: '恢复默认',
        loading: '正在读取配置…',
        unavailable: '当前配置无法编辑。',
        readonly: '当前配置不接受写入。',
      },
    }

    /** One listener set: notify every current listener; subscribe returns its own unsubscribe. */
    function createListeners() {
      const listeners = new Set()
      return {
        notify() {
          for (const listener of [...listeners]) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
      }
    }

    /** Minimal pub-sub signal: one current value with get/set/clear/subscribe. */
    function createSignalStore() {
      let current = null
      const { notify: publish, subscribe } = createListeners()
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
        subscribe,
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

    /** Observable per-session goal-objective prompt flags, persisted across page reloads. */
    function createGoalPromptStore() {
      let ids = new Set()
      try {
        const parsed = JSON.parse(localStorage.getItem(GOAL_PROMPT_STORAGE) ?? '[]')
        if (Array.isArray(parsed)) ids = new Set(parsed.filter(id => typeof id === 'string'))
      } catch {
        // Unavailable or malformed storage falls back to the in-memory set.
      }
      const { notify, subscribe } = createListeners()
      const persist = () => {
        try {
          localStorage.setItem(GOAL_PROMPT_STORAGE, JSON.stringify([...ids]))
        } catch {
          // Storage may be unavailable; the in-memory prompt still works.
        }
      }
      return {
        has: id => ids.has(id),
        add(id) {
          if (ids.has(id)) return
          ids.add(id)
          persist()
          notify()
        },
        delete(id) {
          if (!ids.delete(id)) return
          persist()
          notify()
        },
        subscribe,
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

    /** Whether the cycle visits one mode: action and plan always, ask and goal by configuration. */
    function isEnabledMode(mode, enabled) {
      return mode === 'action' || mode === 'plan' || enabled[mode] === true
    }

    /**
     * One step around the cycle over the enabled modes, in the fixed MODE_ORDER.
     * Action and plan are always enabled; ask and goal follow `enabled`. Starting
     * from a mode that is itself disabled still advances to the next enabled one.
     * @param mode - the mode on screen now.
     * @param enabled - `{ ask, goal }` booleans.
     */
    function nextMode(mode, enabled) {
      const start = MODE_ORDER.indexOf(mode)
      for (let step = 1; step <= MODE_ORDER.length; step += 1) {
        const candidate = MODE_ORDER[(start + step) % MODE_ORDER.length]
        if (isEnabledMode(candidate, enabled)) return candidate
      }
    }

    /** Read one volatile boolean config field; defaults to true before the Host hands a schema. */
    function configFlag(config, key) {
      const ref = config && config[key]
      const value = ref && typeof ref.get === 'function' ? ref.get() : undefined
      return typeof value === 'boolean' ? value : true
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

    /** Why one Typert remote answer `{ ok, value, error }` failed, or null when it succeeded. */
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

    /** Shared surface of the floating overlays; colors come from the host theme tokens. */
    const overlayBaseStyle = {
      ...overlayFont,
      boxSizing: 'border-box',
      borderRadius: 'var(--dsw-radius-panel)',
      background: 'var(--dsw-alias-bg-layer-2)',
      border: '1px solid var(--dsw-alias-border-l2)',
      boxShadow: 'var(--dsw-elevation-prominent)',
    }

    /**
     * Fixed placement of a floating overlay: centered on the composer card and sitting just above it,
     * or viewport-centered near the bottom when the card cannot be measured. Out of flow, so it never
     * changes the page layout.
     */
    function floatingStyle(anchor) {
      return {
        position: 'fixed',
        zIndex: 1000,
        left: anchor ? anchor.centerX : '50%',
        bottom: anchor ? Math.max(8, window.innerHeight - anchor.top + 8) : 132,
        transform: 'translateX(-50%)',
      }
    }

    /** Toast geometry; colors come from the host theme tokens. Long text wraps instead of clipping. */
    function toastStyle(tone, anchor) {
      return {
        ...overlayBaseStyle,
        ...floatingStyle(anchor),
        width: 'fit-content',
        maxWidth: 'min(560px, calc(100vw - 32px))',
        padding: '8px 14px',
        color: tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-primary)',
        whiteSpace: 'normal',
        textAlign: 'center',
        overflowWrap: 'anywhere',
        pointerEvents: 'none',
      }
    }

    /** Goal-confirmation card geometry; colors come from the host theme tokens. */
    function confirmStyle(anchor) {
      return {
        ...overlayBaseStyle,
        ...floatingStyle(anchor),
        width: 'min(440px, calc(100vw - 32px))',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '14px 16px',
        color: 'var(--dsw-alias-label-primary)',
        pointerEvents: 'auto',
      }
    }

    /**
     * One goal-confirmation button. The primary choice uses the host's primary-button token pair
     * (fill + foreground), which flips correctly between light and dark; the cancel choice is a neutral
     * outline. `hovered` swaps in the matching host hover fill.
     */
    function confirmButtonStyle(primary, hovered) {
      const fill = primary ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-bg-layer-1)'
      const hoverFill = primary ? 'var(--dsw-alias-button-primary-hover)' : 'var(--dsw-alias-button-floating-hover)'
      return {
        ...overlayFont,
        padding: '4px 12px',
        borderRadius: 'var(--dsw-radius-sm)',
        border: `1px solid ${primary ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-border-l2)'}`,
        background: hovered ? hoverFill : fill,
        color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)',
        fontWeight: primary ? 500 : 400,
        cursor: 'pointer',
      }
    }

    /**
     * Inline copies of the installed DSH primitive icon artwork (a plugin cannot import the
     * primitives package). The question outline marks Ask; the goal outline marks Goal; the close
     * circle is the hover/focus glyph the native Plan chip uses to mean "click to leave".
     */
    const chipGlyphPaths = {
      question: [
        'M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z',
        'M5.75 6.69646C5.75 6.29865 5.88196 5.90976 6.12919 5.57899C6.37643 5.24821 6.72783 4.99041 7.13896 4.83817C7.5501 4.68593 8.0025 4.6461 8.43895 4.72371C8.87541 4.80132 9.27632 4.99289 9.59099 5.27419C9.90566 5.55549 10.12 5.91388 10.2068 6.30406C10.2936 6.69423 10.249 7.09866 10.0787 7.4662C9.90843 7.83373 9.62004 8.14787 9.25003 8.36889C9.19476 8.4019 9.13803 8.43262 9.08004 8.46099C8.52566 8.73217 8 9.20817 8 9.82532',
        'M8 10.7416V11.7416',
      ],
      goal: [
        'M14.5001 8C14.5 9.28552 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.29982 14.4968 7.99295 14.6255 6.73212 14.3747C5.4713 14.124 4.31314 13.505 3.4041 12.596C2.49514 11.687 1.87614 10.5288 1.62537 9.26798C1.37459 8.00716 1.50331 6.70028 1.99525 5.51261C2.48719 4.32494 3.32025 3.30981 4.3891 2.59557C5.45795 1.88134 6.71458 1.50008 8.0001 1.5',
        'M11.5 8C11.5001 8.69227 11.2948 9.36901 10.9102 9.94463C10.5257 10.5202 9.97901 10.9689 9.33944 11.2338C8.69986 11.4987 7.99609 11.5681 7.31712 11.433C6.63816 11.2979 6.01449 10.9645 5.52501 10.475C5.03548 9.98552 4.70209 9.36185 4.56702 8.68289C4.43195 8.00392 4.50127 7.30015 4.76619 6.66057C5.03112 6.021 5.47976 5.47436 6.05538 5.08978C6.631 4.70519 7.30774 4.49995 8.00001 4.5',
        'M8.00024 7.99976L11.2 4.80005',
        'M12.4719 5.62245C12.4246 5.66972 12.3569 5.69025 12.2913 5.67715L10.7814 5.37555C10.7022 5.35972 10.6402 5.29781 10.6244 5.2186L10.3228 3.70866C10.3097 3.6431 10.3302 3.57533 10.3775 3.52806L12.1826 1.723C12.2863 1.61929 12.4627 1.65879 12.5122 1.79684L12.9271 2.95225C12.9472 3.00847 12.9915 3.05272 13.0477 3.07291L14.2031 3.48774C14.3412 3.5373 14.3807 3.71368 14.277 3.81739L12.4719 5.62245Z',
      ],
    }
    const chipCloseGlyphPath =
      'M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM6.409 10.652L5.348 9.591L6.939 8L5.348 6.409L6.409 5.348L8 6.939L9.591 5.348L10.652 6.409L9.061 8L10.652 9.591L9.591 10.652L8 9.061Z'

    /** One 14px line icon in the current text color. */
    function chipGlyph(glyph) {
      if (glyph === 'close') {
        return React.createElement(
          'svg',
          { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
          React.createElement('path', {
            fill: 'currentColor',
            fillRule: 'evenodd',
            clipRule: 'evenodd',
            d: chipCloseGlyphPath,
          }),
        )
      }
      return React.createElement(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1,
          'aria-hidden': true,
        },
        ...chipGlyphPaths[glyph].map((d, index) =>
          React.createElement('path', {
            key: index,
            d,
            stroke: 'currentColor',
            vectorEffect: 'non-scaling-stroke',
          }),
        ),
      )
    }

    /** Semantic state token pairs, parallel to the Plan chip's business primary/tertiary pair. */
    const modeChipTones = {
      ask: {
        background: 'var(--dsw-alias-state-success-tertiary)',
        foreground: 'var(--dsw-alias-state-success-primary)',
      },
      goal: {
        background: 'var(--dsw-alias-state-warn-tertiary)',
        foreground: 'var(--dsw-alias-state-warn-primary)',
      },
    }

    /** Mode chip geometry and interaction states copied from the native Plan mode chip. */
    function modeChipStyle(tone, hovered, focused) {
      const { background, foreground } = modeChipTones[tone]
      return {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        height: '28px',
        minWidth: '34px',
        padding: '0 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: hovered ? `color-mix(in srgb, ${background}, ${foreground} 6%)` : background,
        color: foreground,
        fontSize: '13px',
        fontWeight: 500,
        lineHeight: '20px',
        cursor: 'pointer',
        ...(focused
          ? {
              outline: `var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, ${foreground})`,
              outlineOffset: '2px',
            }
          : {}),
      }
    }

    /**
     * Shared Ask/Goal chip element: tinted background, leading icon, and a close glyph on hover or
     * focus. It is a hook (it owns the hover and focus state), so call it before any early return.
     * @param props - `tone`, `glyph`, `label`, `title`, `ariaLabel` and `onClick` of the chip.
     */
    function useModeChip({ tone, glyph, label, title, ariaLabel, onClick }) {
      const [hovered, setHovered] = React.useState(false)
      const [focused, setFocused] = React.useState(false)
      return React.createElement(
        'button',
        {
          type: 'button',
          title,
          'aria-label': ariaLabel,
          style: modeChipStyle(tone, hovered, focused),
          onClick,
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onFocus: () => setFocused(true),
          onBlur: () => setFocused(false),
        },
        chipGlyph(hovered || focused ? 'close' : glyph),
        label,
      )
    }

    /** Configure-page form styles; colors come from the host theme tokens. */
    const configFormStyles = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '12px', color: 'var(--dsw-alias-label-primary)' },
      check: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' },
      stack: { display: 'flex', flexDirection: 'column', gap: '6px' },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      button: {
        padding: '6px 12px',
        borderRadius: 'var(--dsw-radius-sm)',
        font: 'inherit',
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      hint: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      buttonFor(off) {
        return { ...configFormStyles.button, cursor: off ? 'default' : 'pointer', opacity: off ? 0.6 : 1 }
      },
    }

    /** One hint line of the Configure page, when it has text. */
    function ConfigHint(props) {
      return props.text ? React.createElement('p', { style: configFormStyles.hint }, props.text) : null
    }

    /** One labeled checkbox row with its hint. */
    function ConfigCheckField(props) {
      return React.createElement(
        'div',
        { style: configFormStyles.stack },
        React.createElement(
          'label',
          { style: configFormStyles.check },
          React.createElement('input', {
            type: 'checkbox',
            checked: props.checked,
            disabled: props.disabled,
            onChange: props.onChange,
          }),
          React.createElement('span', null, props.label),
        ),
        React.createElement(ConfigHint, { text: props.hint }),
      )
    }

    /**
     * Draft state of the Configure form: the two flags, the save status, and the actions that write
     * them. The draft follows the accepted value whenever the Host hands a new one.
     * @param form - the row's config form, when the profile exposes one.
     * @param state - the form state snapshot, when there is one.
     * @param acceptedAsk - the accepted `ask` flag.
     * @param acceptedGoal - the accepted `goal` flag.
     */
    function useConfigForm(form, state, acceptedAsk, acceptedGoal) {
      const [draftAsk, setDraftAsk] = React.useState(acceptedAsk)
      const [draftGoal, setDraftGoal] = React.useState(acceptedGoal)
      const [status, setStatus] = React.useState('idle')
      React.useEffect(() => setDraftAsk(acceptedAsk), [acceptedAsk])
      React.useEffect(() => setDraftGoal(acceptedGoal), [acceptedGoal])
      const submit = ops => {
        setStatus('saving')
        Promise.resolve()
          .then(() => form.mutate(ops, state.revision))
          .then(ok => setStatus(ok ? 'saved' : 'failed'))
          .catch(() => setStatus('failed'))
      }
      return {
        draftAsk,
        draftGoal,
        locked: !state || !state.writable || status === 'saving',
        changed: draftAsk !== acceptedAsk || draftGoal !== acceptedGoal,
        editAsk(checked) {
          setDraftAsk(checked)
          setStatus('idle')
        },
        editGoal(checked) {
          setDraftGoal(checked)
          setStatus('idle')
        },
        save() {
          const ops = []
          if (draftAsk !== acceptedAsk) ops.push({ op: 'set', path: ['ask'], value: draftAsk })
          if (draftGoal !== acceptedGoal) ops.push({ op: 'set', path: ['goal'], value: draftGoal })
          if (ops.length > 0) submit(ops)
        },
        reset() {
          submit([
            { op: 'unset', path: ['ask'] },
            { op: 'unset', path: ['goal'] },
          ])
        },
        statusText: translate => {
          if (status === 'saved') return translate('saved')
          if (status === 'failed') return translate('saveFailed')
          return state && state.writable ? '' : translate('readonly')
        },
        statusColor:
          status === 'failed'
            ? 'var(--dsw-alias-state-error-primary)'
            : status === 'saved'
              ? 'var(--dsw-alias-state-success-primary)'
              : 'var(--dsw-alias-label-secondary)',
      }
    }

    /** Save / Restore defaults row of the Configure page, with the status text beside it. */
    function ConfigActions(props) {
      const statusText = props.statusText(props.translate)
      return React.createElement(
        'div',
        { style: configFormStyles.row },
        React.createElement(
          'button',
          {
            type: 'button',
            style: configFormStyles.buttonFor(props.locked || !props.changed),
            disabled: props.locked || !props.changed,
            onClick: props.save,
          },
          props.translate('save'),
        ),
        React.createElement(
          'button',
          {
            type: 'button',
            style: configFormStyles.buttonFor(props.locked),
            disabled: props.locked,
            onClick: props.reset,
          },
          props.translate('reset'),
        ),
        statusText
          ? React.createElement(
              'span',
              { style: { ...configFormStyles.hint, color: props.statusColor }, role: 'status' },
              statusText,
            )
          : null,
      )
    }

    /** The plugin's Configure page, rendered by Plugin Manager into plugins.row.config. */
    function ConfigPage(props) {
      const t = props.translate
      props.useLocale(snapshot => snapshot.revision)
      const form = props.form
      const state = form && form.state
      const value = state && state.value ? state.value : {}
      const acceptedAsk = typeof value.ask === 'boolean' ? value.ask : true
      const acceptedGoal = typeof value.goal === 'boolean' ? value.goal : true
      const draft = useConfigForm(form, state, acceptedAsk, acceptedGoal)
      if (props.view === 'summary') return React.createElement('span', null, t('summary'))
      if (!form || !state || state.status === 'unavailable')
        return React.createElement('p', { style: configFormStyles.wrap }, t('unavailable'))
      if (state.status === 'loading') return React.createElement('p', { style: configFormStyles.wrap }, t('loading'))
      return React.createElement(
        'div',
        { style: configFormStyles.wrap },
        React.createElement(ConfigCheckField, {
          label: t('configAsk'),
          checked: draft.draftAsk,
          disabled: draft.locked,
          onChange: event => draft.editAsk(event.target.checked),
          hint: t('configAskHint'),
        }),
        React.createElement(ConfigCheckField, {
          label: t('configGoal'),
          checked: draft.draftGoal,
          disabled: draft.locked,
          onChange: event => draft.editGoal(event.target.checked),
          hint: t('configGoalHint'),
        }),
        React.createElement(ConfigActions, {
          translate: t,
          locked: draft.locked,
          changed: draft.changed,
          save: draft.save,
          reset: draft.reset,
          statusText: draft.statusText,
          statusColor: draft.statusColor,
        }),
        React.createElement(ConfigHint, { text: t('configHint') }),
      )
    }

    return {
      inject: ['locale', 'shortcuts', 'slots', 'sessions', 'remote', 'remote.commands', 'remote.goals', 'uiSession'],
      apply(ctx, config) {
        const t = ctx.locale.bind(namespace)
        /** Which optional modes the cycle visits right now, read live from the volatile config. */
        const enabledModes = () => ({ ask: configFlag(config, 'ask'), goal: configFlag(config, 'goal') })
        /** The command label lists the enabled modes in cycle order. */
        const cycleLabel = () => {
          const enabled = enabledModes()
          const names = { action: t('nameAction'), plan: t('namePlan'), ask: t('nameAsk'), goal: t('nameGoal') }
          const list = MODE_ORDER.filter(mode => isEnabledMode(mode, enabled)).map(mode => names[mode])
          return `${t('cyclePrefix')}${list.join(' / ')}`
        }
        const toasts = createToastStore()
        /** The one pending goal confirmation: the objective the user is deciding whether to run. */
        const confirmations = createSignalStore()
        const inFlight = new Set()
        /** Sessions whose goal mode is only the prompt for an objective; no goal exists yet. */
        const goalPrompts = createGoalPromptStore()

        /** Report one command outcome as a toast: its text on success, its reason on failure. */
        const report = (result, text) =>
          toasts.push(result.ok ? (text ?? result.text) : result.reason, result.ok ? 'info' : 'error')

        ctx.effect(() => ctx.locale.register(namespace, dictionaries), 'mode-cycle: dictionaries')

        /** The session the main conversation shows, or undefined without a selected workspace. */
        const mainSession = () =>
          Object.values(ctx.sessions.list.getSnapshot().byId).find(row => (row.retainedBy.mainView ?? 0) > 0)

        /** Effective plan state of one session binding, or undefined when plan mode is unavailable. */
        const planOf = binding => effectivePlan(binding.session.projections.faceOf('plan').getSnapshot())

        /** Whether the ask projection of one session binding reports the read-only stance. */
        const askActiveOf = binding => {
          const view = binding.session.projections.faceOf('ask').getSnapshot()
          return Boolean(view && view.active === true)
        }

        /** The projected goal of one session binding, if it has one. */
        const goalOf = binding => {
          const view = binding.session.projections.faceOf('goal').getSnapshot()
          return view && view.goal ? view.goal : undefined
        }

        /** The first element matching `selector` that is not inside a side conversation. */
        const firstMainElement = selector => {
          if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null
          for (const element of document.querySelectorAll(selector)) {
            if (typeof element.closest === 'function' && element.closest(SIDE_CONVERSATION)) continue
            return element
          }
          return null
        }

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
          const editor = firstMainElement(COMPOSER_INPUT)
          if (editor && typeof editor.focus === 'function') editor.focus()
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
          const plan = planOf(binding)
          if (plan === undefined) return { ok: false, reason: t('planUnavailable') }
          const askActive = askActiveOf(binding)
          let goal = goalOf(binding)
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

        /**
         * Create the goal through the goal Remote when it exposes `create`, else through `/goal`.
         * The control-verb check belongs to the command fallback only: `/goal edit …` would be read
         * as a control command, while the Remote takes the objective verbatim.
         */
        const createGoal = async (sessionId, objective) => {
          const goals = ctx.remote.goals
          if (goals && typeof goals.create === 'function') {
            return attemptRemote(() => goals.create(sessionId, { objective }), t('createFailed'))
          }
          if (collidesWithGoalGrammar(objective)) return { ok: false, reason: t('goalReserved') }
          return runCommand(sessionId, `/goal ${objective}`)
        }

        /**
         * A goal now exists: clear its composer draft if it still holds the submitted objective, drop the
         * pending prompt and report goal mode. Text typed while the request was in flight is kept.
         */
        const finishGoal = (sessionId, input, submitted) => {
          const current = inputOf(sessionId) ?? input
          if (draftOf(current).trim() === submitted.trim()) writeDraft(current, '')
          goalPrompts.delete(sessionId)
          focusComposer()
          toasts.push(t('modeGoal'), 'info')
        }

        /**
         * Create the goal from one submitted objective, then clear the draft and report goal mode.
         * The confirmation card and a direct composer submission share this.
         * @param submission - `sessionId`, `input`, `objective`, and the `draft` the objective came from.
         * @param onFailure - runs after a failed creation, once the card is gone.
         */
        const runGoalCreation = async (submission, onFailure) => {
          const { sessionId, input, objective, draft } = submission
          inFlight.add(sessionId)
          try {
            const created = await createGoal(sessionId, objective)
            if (!created.ok) {
              toasts.push(created.reason, 'error')
              if (onFailure) onFailure()
              return
            }
            finishGoal(sessionId, input, draft)
          } finally {
            inFlight.delete(sessionId)
          }
        }

        /** The user confirmed the objective on the card: create the goal, clear the draft, and leave the prompt. */
        const confirmGoal = confirmation => {
          if (confirmations.get() !== confirmation) return
          confirmations.clear()
          // The card is already gone; on failure hand the keyboard back so focus does not fall to <body>.
          void runGoalCreation(confirmation, focusComposer)
        }

        /** Create the goal from a plain objective submitted directly from the composer. */
        const submitGoalDraft = candidate => {
          if (inFlight.has(candidate.sessionId)) return
          void runGoalCreation({
            sessionId: candidate.sessionId,
            input: candidate.input,
            draft: candidate.draft,
            objective: objectiveOf(candidate.draft),
          })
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
            // The composer stays empty: an objective is typed directly and Enter submits it.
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

        /** Enter plan mode: leave ask and any running goal first, then /plan. */
        const enterPlan = async (sessionId, state) => {
          const leftAsk = await leaveAsk(sessionId, state.askActive)
          if (!leftAsk.ok) return leftAsk
          // Only a goal known to be armed is paused; an unknown activation (a failed live read) is
          // treated as not running.
          const left = await leaveGoal(sessionId, state.goal)
          if (!left.ok) return left
          const entered = await runCommand(sessionId, '/plan')
          if (entered.ok) goalPrompts.delete(sessionId)
          return entered.ok ? { ok: true, text: t('modePlan') } : entered
        }

        /** Enter ask mode: leave any running goal and plan mode first, then /ask. */
        const enterAsk = async (sessionId, state) => {
          const leftGoal = await leaveGoal(sessionId, state.goal)
          if (!leftGoal.ok) return leftGoal
          const leftPlan = await leavePlan(sessionId, state.plan)
          if (!leftPlan.ok) return leftPlan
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

        /** Enter action mode: leave ask, plan and goal, then resolve any pending objective prompt. */
        const enterAction = async (sessionId, state, draft, promptPending) => {
          // With goal left out of the cycle, ask can step straight to action; leave it too.
          const leftAsk = await leaveAsk(sessionId, state.askActive)
          if (!leftAsk.ok) return leftAsk
          const left = await leavePlan(sessionId, state.plan)
          if (!left.ok) return left
          const gone = await leaveGoal(sessionId, state.goal)
          if (!gone.ok) return gone
          if (!promptPending) return { ok: true, text: gone.cleared ? t('modeActionCleared') : t('modeAction') }
          const objective = objectiveOf(draft)
          if (!isGoalPromptText(draft) && isObjective(objective)) {
            // The draft is a real objective: ask before anything runs; do not clear it yet.
            confirmations.set({ sessionId, objective, input: state.input, draft })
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
            // A confirmation on screen belongs to the session on screen: the session-list
            // subscription drops it as soon as another session takes the main view.
            const asked = confirmations.get()
            if (asked !== null) {
              cancelGoal(asked)
              return
            }
            const state = await readState(sessionId)
            if (!state.ok) {
              toasts.push(state.reason, 'error')
              return
            }
            if (state.goal !== undefined && state.goal.phase !== 'complete') goalPrompts.delete(sessionId)
            if (state.askActive) goalPrompts.delete(sessionId)
            const draft = draftOf(state.input)
            const promptPending = goalPrompts.has(sessionId) || (state.goal === undefined && isGoalPromptText(draft))
            const target = nextMode(modeOf(state.plan, state.askActive, state.goal, promptPending), enabledModes())
            let entered
            if (target === 'plan') entered = await enterPlan(sessionId, state)
            else if (target === 'ask') entered = await enterAsk(sessionId, state)
            else if (target === 'goal') entered = await enterGoalMode(sessionId, state)
            else entered = await enterAction(sessionId, state, draft, promptPending)
            if (entered.pending) return
            report(entered)
          } finally {
            inFlight.delete(sessionId)
          }
        }

        /** The main composer's pending goal objective, ready for direct submission. */
        const goalSubmission = () => {
          const session = mainSession()
          if (session === undefined) return undefined
          const sessionId = session.id
          if (!goalPrompts.has(sessionId)) return undefined
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) return undefined
          if (planOf(binding) === true) return undefined
          if (askActiveOf(binding)) return undefined
          const goal = goalOf(binding)
          if (goal && goal.phase !== 'complete') return undefined
          if (ctx.uiSession.pendingInteractions.getSnapshot().get(sessionId) !== undefined) return undefined
          const input = inputOf(sessionId)
          if (!input || input.state.phase !== 'plain') return undefined
          const draft = draftOf(input).trim()
          if (draft.length === 0 || draft.startsWith('/') || !isObjective(objectiveOf(draft))) return undefined
          const attachments = Array.isArray(input.state.attachmentIds) && input.state.attachmentIds.length > 0
          return { sessionId, input, draft, attachments, busy: inFlight.has(sessionId) }
        }

        /** Take the keystroke or click over from the composer and create the goal from its plain objective. */
        const claimGoalSubmission = event => {
          if (document.querySelector(OPEN_MENU) !== null || document.querySelector(OPEN_MODAL) !== null) return
          const candidate = goalSubmission()
          if (candidate === undefined) return
          event.preventDefault()
          event.stopPropagation()
          if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
          if (candidate.busy) return
          if (candidate.attachments) {
            toasts.push(t('goalAttachments'), 'error')
            return
          }
          submitGoalDraft(candidate)
        }

        const onGoalKeyDown = event => {
          if (event.key !== 'Enter' || event.defaultPrevented || event.repeat) return
          if (event.shiftKey || event.altKey || (event.ctrlKey && event.metaKey)) return
          if (event.isComposing || event.keyCode === 229) return
          if (typeof event.getModifierState === 'function' && event.getModifierState('AltGraph')) return
          const target = event.target
          if (!target || typeof target.closest !== 'function' || target.closest(SIDE_CONVERSATION)) return
          if (!target.closest(COMPOSER_INPUT)) return
          claimGoalSubmission(event)
        }

        const onGoalClick = event => {
          const target = event.target
          if (!target || typeof target.closest !== 'function' || target.closest(SIDE_CONVERSATION)) return
          if (target.closest(COMPOSER_CARD) === null) return
          const button = target.closest('button[aria-label]')
          if (button === null) return
          const conversationT = ctx.locale.bind('conversation')
          const sendLabels = ['input.send', 'input.send.queue', 'input.send.steer'].map(key => conversationT(key))
          if (!sendLabels.includes(button.getAttribute('aria-label'))) return
          claimGoalSubmission(event)
        }

        const resolve = context => {
          const session = mainSession()
          if (ownedElsewhere(context, session === undefined ? undefined : session.id)) return { status: 'pass' }
          if (session === undefined) return { status: 'blocked', reason: t('noSession') }
          return { status: 'handled', run: () => void cycle(session.id) }
        }

        /** Register one slot component and inject it into the host slot. */
        const registerSlot = (name, registration, component, label) =>
          ctx.effect(
            () => ctx.slots.inject(name, () => ctx.slots.register({ name, ...registration }, component)),
            label,
          )

        ctx.effect(() => {
          try {
            return ctx.shortcuts.register({
              id: commandId,
              label: () => cycleLabel(),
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

        ctx.effect(() => {
          if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
          document.addEventListener('keydown', onGoalKeyDown, true)
          document.addEventListener('click', onGoalClick, true)
          return () => {
            document.removeEventListener('keydown', onGoalKeyDown, true)
            document.removeEventListener('click', onGoalClick, true)
          }
        }, 'mode-cycle: goal submission')

        /**
         * Measure the main composer card so a floating overlay can center on it and sit just above it.
         * Re-measures on window resize and whenever the card changes height (draft lines, attachments).
         * Returns `{ centerX, top }` in viewport coordinates, or null when no main card is on screen.
         */
        const useComposerAnchor = active => {
          const [anchor, setAnchor] = React.useState(null)
          React.useEffect(() => {
            if (!active || typeof document === 'undefined') return undefined
            const findCard = () => firstMainElement(COMPOSER_CARD)
            const measure = () => {
              const card = findCard()
              if (!card || typeof card.getBoundingClientRect !== 'function') {
                setAnchor(null)
                return
              }
              const box = card.getBoundingClientRect()
              // A hidden or zero-sized card (e.g. a freshly opened window) gives no usable anchor.
              if (!(box.width > 0)) {
                setAnchor(null)
                return
              }
              const centerX = box.left + box.width / 2
              const top = box.top
              setAnchor(prev => (prev && prev.centerX === centerX && prev.top === top ? prev : { centerX, top }))
            }
            measure()
            window.addEventListener('resize', measure)
            const card = findCard()
            const observer = typeof ResizeObserver !== 'undefined' && card ? new ResizeObserver(measure) : null
            if (observer) observer.observe(card)
            return () => {
              window.removeEventListener('resize', measure)
              if (observer) observer.disconnect()
            }
          }, [active])
          return anchor
        }

        /** Re-render with the current value of one signal store whenever it changes. */
        const useStoreValue = store => {
          const [value, setValue] = React.useState(() => store.get())
          React.useEffect(() => store.subscribe(() => setValue(store.get())), [store])
          return value
        }

        /** The goal-confirmation card: the pending objective with the create and cancel choices. */
        const confirmCard = (confirmation, anchor, hovered, setHovered) =>
          React.createElement(
            'div',
            {
              role: 'alertdialog',
              'aria-label': t('confirmTitle'),
              'aria-describedby': OBJECTIVE_ID,
              style: confirmStyle(anchor),
            },
            React.createElement('div', { style: { fontWeight: 600 } }, t('confirmTitle')),
            React.createElement(
              'div',
              {
                id: OBJECTIVE_ID,
                title: confirmation.objective,
                style: {
                  color: 'var(--dsw-alias-label-secondary)',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  wordBreak: 'break-word',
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
                  style: confirmButtonStyle(true, hovered === 'create'),
                  onClick: () => confirmGoal(confirmation),
                  onMouseEnter: () => setHovered('create'),
                  onMouseLeave: () => setHovered(null),
                },
                t('confirmCreate'),
              ),
              React.createElement(
                'button',
                {
                  type: 'button',
                  autoFocus: true,
                  style: confirmButtonStyle(false, hovered === 'cancel'),
                  onClick: () => cancelGoal(confirmation),
                  onMouseEnter: () => setHovered('cancel'),
                  onMouseLeave: () => setHovered(null),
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

        /** One toast notice; `seq` remounts it so a repeated text still restarts the timer. */
        const toastNode = (notice, anchor) =>
          React.createElement(
            'div',
            { key: notice.seq, role: 'status', title: notice.text, style: toastStyle(notice.tone, anchor) },
            notice.text,
          )

        /** Floating overlay in shell.overlay: toast and goal confirmation, centered above the composer. */
        const ModeOverlay = () => {
          const notice = useStoreValue(toasts)
          const confirmation = useStoreValue(confirmations)
          const [, setSessionTick] = React.useState(0)
          const [hovered, setHovered] = React.useState(null)
          React.useEffect(() => ctx.sessions.list.subscribe(() => setSessionTick(tick => tick + 1)), [])
          React.useEffect(() => {
            if (notice === null || confirmation !== null) return undefined
            const timer = setTimeout(() => toasts.clear(), TOAST_MS)
            return () => clearTimeout(timer)
          }, [notice, confirmation])
          const session = mainSession()
          const anchor = useComposerAnchor(session !== undefined && (notice !== null || confirmation !== null))
          // The floating layer is frame-wide; show the overlay only for the main conversation.
          if (session === undefined) return null
          if (confirmation !== null) {
            return confirmation.sessionId === session.id ? confirmCard(confirmation, anchor, hovered, setHovered) : null
          }
          return notice === null ? null : toastNode(notice, anchor)
        }

        registerSlot('shell.overlay', { id: overlayId, order: 200 }, ModeOverlay, 'mode-cycle: floating overlay')

        /** Composer toolbar chip: visible only while the ask projection reports Ask mode. */
        const AskChip = props => {
          const ask = props.useProjection('ask')
          const leave = () => {
            void runCommand(props.sessionId, '/ask off').then(result => report(result, t('modeAction')))
          }
          const chip = useModeChip({
            tone: 'ask',
            glyph: 'question',
            label: t('askChip'),
            title: t('askChipTitle'),
            ariaLabel: t('askChipAria'),
            onClick: leave,
          })
          if (!ask || ask.active !== true) return null
          return chip
        }

        registerSlot(
          'conversation.input.left',
          { id: 'konata9-mode-cycle.ask', order: 50 },
          AskChip,
          'mode-cycle: ask chip',
        )

        /**
         * Live activation of one active goal. Activation is process-local and absent from the
         * projection, so it is read through the goal Remote and refreshed on activation events and
         * connection resets.
         * @param sessionId - session whose goal is read.
         * @param goal - current goal snapshot, if any.
         */
        const useGoalActivation = (sessionId, goal) => {
          const [activation, setActivation] = React.useState(undefined)
          React.useEffect(() => {
            let alive = true
            if (!goal || goal.phase !== 'active') {
              setActivation(undefined)
              return undefined
            }
            const refresh = () => {
              void readGoal(sessionId).then(live => {
                if (!alive) return
                setActivation(
                  live && live.id === goal.id && live.revision === goal.revision ? live.activation : undefined,
                )
              })
            }
            refresh()
            let offActivation
            let offReset
            try {
              offActivation =
                typeof ctx.remote.$on === 'function'
                  ? ctx.remote.$on('goal/activation-changed', event => {
                      if (event.sessionId === sessionId) refresh()
                    })
                  : undefined
              offReset = typeof ctx.on === 'function' ? ctx.on('connection/reset', refresh) : undefined
            } catch (error) {
              console.warn('[mode-cycle] goal activation subscription failed:', error)
            }
            return () => {
              alive = false
              if (typeof offActivation === 'function') offActivation()
              if (typeof offReset === 'function') offReset()
            }
          }, [sessionId, goal && goal.id, goal && goal.revision, goal && goal.phase])
          return activation
        }

        /** Composer toolbar chip: visible while the session is in goal mode. */
        const GoalChip = props => {
          const planView = props.useProjection('plan')
          const askView = props.useProjection('ask')
          const goalView = props.useProjection('goal')
          const goal = goalView && goalView.goal ? goalView.goal : undefined
          const [promptPending, setPromptPending] = React.useState(() => goalPrompts.has(props.sessionId))

          React.useEffect(
            () => goalPrompts.subscribe(() => setPromptPending(goalPrompts.has(props.sessionId))),
            [props.sessionId],
          )

          const activation = useGoalActivation(props.sessionId, goal)

          const planActive = effectivePlan(planView) === true
          const askActive = Boolean(askView && askView.active === true)
          const goalArmed = Boolean(goal && goal.phase === 'active' && activation === 'armed')
          const promptMode = Boolean(promptPending && (goal === undefined || goal.phase === 'complete'))
          const chip = useModeChip({
            tone: 'goal',
            glyph: 'goal',
            label: t('goalChip'),
            title: t('goalChipTitle'),
            ariaLabel: t('goalChipAria'),
            onClick: () => void cycle(props.sessionId),
          })
          if (planActive || askActive || (!goalArmed && !promptMode)) return null
          return chip
        }

        registerSlot(
          'conversation.input.left',
          { id: 'konata9-mode-cycle.goal', order: 60 },
          GoalChip,
          'mode-cycle: goal chip',
        )

        registerSlot(
          'plugins.row.config',
          {
            key: rowKey,
            locale: namespace,
            inject: () => ({ translate: t, hooks: { locale: ctx.locale } }),
          },
          ConfigPage,
          'mode-cycle: config page',
        )
      },
    }
  },
})
