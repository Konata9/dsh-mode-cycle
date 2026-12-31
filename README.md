# @konata9/dsh-mode-cycle

[![npm version](https://img.shields.io/npm/v/@konata9/dsh-mode-cycle)](https://www.npmjs.com/package/@konata9/dsh-mode-cycle)
[![npm downloads](https://img.shields.io/npm/dm/@konata9/dsh-mode-cycle)](https://www.npmjs.com/package/@konata9/dsh-mode-cycle)
[![license](https://img.shields.io/npm/l/@konata9/dsh-mode-cycle)](./LICENSE)

Switch the current DeepSeek Harness session between **Action**, **Plan**, **Ask**, and **Goal** with **Shift+Tab**, like the mode switch in Cursor or OpenCode. Plan uses DSH's native `/plan`, Goal runs DSH's native goal (`/goal`), and **Ask is a read-only Q&A mode added by this plugin** (`/ask`). The cycle is not fixed to four modes: turn Ask or Goal off in Configuration to cycle through three modes, or turn both off to switch only between Action and Plan. There is no command to remember: press the key to move to the next mode, or click the Ask or Goal chip in the composer toolbar to leave that mode.

> [!IMPORTANT]
> **PTC presets: Ask mode has no reading tools.** In a PTC preset the model can only call `run_code`, and Ask mode blocks `run_code`. So while Ask is active, `read`, `grep`, `web_search`, `web_fetch` and the other read-only tools are unavailable too — the model can only answer from what it already knows. Use a non-PTC preset for Ask mode, or use Action / Plan mode in a PTC preset.

[中文](README.zh.md) · [npm](https://www.npmjs.com/package/@konata9/dsh-mode-cycle) · [GitHub](https://github.com/Konata9/dsh-mode-cycle) · MIT · DSH `0.4.x`

**Category:** UI & Experience (interface)

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to index this repository and show its plugin information on that site.

The Desktop app is the primary target: the default `Shift+Tab` binding only applies there.

## Demo

![Cycling a session through Action, Plan, Ask, Goal and back to Action with Shift+Tab](docs/screenshots/demo.gif)

The recording presses **Shift+Tab** to move from Action to Plan, to Ask, to Goal, and back to Action. Each switch shows the mode notice above the composer and the matching mode chip in the composer toolbar.

![The composer in Goal mode with the pale-yellow Goal chip and the notice "Type the goal, then press Enter"](docs/screenshots/mode-goal-light.png)

_Goal mode: the composer stays empty; type the objective and press Enter._

## What it does

The plugin registers one command, **Cycle action / plan / ask / goal mode** (`Shift+Tab` by default). Each press affects only the session on screen and moves one step:

| Current mode | After `Shift+Tab` | What happens                                                                                                  |
| ------------ | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| Action       | Plan              | Enter DSH's Plan mode.                                                                                        |
| Plan         | Ask               | Leave Plan and enter read-only Q&A.                                                                           |
| Ask          | Goal              | Leave Ask. Resume an unfinished goal, or ask for a new objective.                                             |
| Goal         | Action            | Pause a goal with an objective (keeping its progress); clear an empty goal. Keep the composer draft as it is. |

Which modes the cycle visits is configurable: Action and Plan are always included, while Ask and Goal can each be turned off (see [Configuration](#configuration)). **The cycle is not fixed to four modes**: turn off Ask or Goal to cycle through three modes, or turn both off to switch only between Action and Plan. The table above shows the default cycle with all four modes enabled.

The current mode follows DSH's own state rather than a record kept by the plugin:

- Plan mode is in effect (including a `/plan` selection that has not landed yet) → **Plan**.
- Otherwise, Ask mode is in effect → **Ask**.
- Otherwise a goal exists and is continuing on its own (active and armed), or one is waiting for its objective to be entered → **Goal**.
- Otherwise → **Action**.

While Ask or Goal is active, the composer toolbar shows a pale-green **Ask** chip or a pale-yellow **Goal** chip. On hover or focus the icon turns into a close mark; click the chip to leave that mode. The Plan badge and goal bar stay DSH's native UI. After each switch a short notice (such as "Mode: plan") appears above the composer.

## Modes

### Action and Plan

Action is DSH's ordinary conversation. Press `Shift+Tab` to enter Plan, which switches DSH to its native `/plan`; press it again to reach Ask. Entering Plan pauses a goal that is already continuing.

![Action mode: an ordinary DSH conversation](docs/screenshots/mode-action-light.png)

_Action mode: an ordinary conversation._

![Plan mode: the composer toolbar shows DSH's native Plan chip](docs/screenshots/mode-plan-light.png)

_Plan mode: the composer toolbar shows DSH's native Plan chip._

### Ask (read-only)

From Plan, press `Shift+Tab`, or type `/ask`, to enter Ask. `/ask <question>` enters and asks the question at once. Leave with `/ask off`, by clicking the pale-green **Ask** chip, or by pressing `Shift+Tab` again. Ask stays on until you switch away; it does not end after one answer.

- **What it can do (in presets that expose those tools):** read files, search the codebase, inspect the session, search the web, and answer with references to what it found.
- **What it does not do:** edit files, run shell commands, change goals, schedules or session settings, or delegate to sub-agents or workflows. Write-type tools are refused before they run. Read-only tools such as `read`, `glob`, `grep`, `web_search`, and `web_fetch` remain available — **except in a PTC preset** (see the note at the top).
- **With the other modes:** only one mode is active at a time. Plan → Ask leaves Plan first, and pauses a continuing goal if there is one.

![Ask mode: the pale-green Ask chip appears in the composer toolbar](docs/screenshots/mode-ask-light.png)

_Ask mode: the pale-green Ask chip appears in the composer toolbar._

### Goal

- An unfinished goal already exists (active, paused, or blocked): `Shift+Tab` resumes it and its automatic rounds continue.
- There is no goal, or the last one is complete:
  - With an empty composer: it stays empty and gets focus. Type the objective and press Enter to create the goal and start its automatic rounds; **no `/goal ` prefix is inserted**.
  - With a draft in the composer: **nothing is created or run yet**. Press Enter to create the goal from that text.
- **Leaving Goal never costs you your text.** Pressing `Shift+Tab` (or clicking the Goal chip) while a goal objective is pending simply leaves Goal and returns to Action with the composer draft untouched — no confirmation card, no clearing. The only exception is a `/goal` command line that names no objective (a bare `/goal`, `/goal clear`, `/goal edit …`): leaving it behind would put the session straight back in Goal mode, so it is cleared.
- A draft with attachments cannot be turned into a goal directly from the composer; remove the attachments or use `/goal <objective>`.
- Once created, a goal starts continuing immediately, as DSH goals do.

A draft that is only a slash command (such as a bare `/goal`) is not an objective, and a slash-command draft such as `/goal <objective>` is left to DSH's own command line: the plugin never claims Enter for it. Control commands such as `/goal clear` are never created as a goal. If a goal exists but its objective is blank or just a placeholder such as `/goal`, entering Goal clears it first and then asks for a new objective instead of resuming it with `/goal resume`.

## Keyboard shortcuts

| Action                           | macOS  | Windows     | Linux / Web        |
| -------------------------------- | ------ | ----------- | ------------------ |
| Cycle action / plan / ask / goal | `⇧Tab` | `Shift+Tab` | unbound by default |

DSH's shortcut framework accepts a Shift-only default only on Desktop for macOS and Windows. Linux Desktop and every Web profile reject it, so the command still exists there but starts unbound. Bind any combination DSH allows in the settings; see [Rebind the shortcut](#rebind-the-shortcut).

## Install

This plugin is built for the Desktop app first. In a browser (`dsh web`) it installs and works, but DSH rejects a Shift-only default there, so the command starts unbound; bind it in **Settings → General → Edit shortcuts**.

From npm (Desktop app, recommended):

```sh
dsh plugin --profile desktop add @konata9/dsh-mode-cycle
```

See the [npm package page](https://www.npmjs.com/package/@konata9/dsh-mode-cycle) for version information.

From GitHub (no build steps and no build approval needed):

```sh
dsh plugin --profile desktop add github:Konata9/dsh-mode-cycle
```

From npm for a browser (`dsh web`):

```sh
dsh plugin --profile web add @konata9/dsh-mode-cycle
```

You can also open **Plugins → Add plugin** in Desktop and paste the package name or Git URL.

## Configuration

Open **Plugins → dsh-mode-cycle → Configure** and turn on or off:

- **Include Ask mode** — add the read-only Q&A mode to the cycle.
- **Include Goal mode** — add the goal mode to the cycle.

Click **Save** to apply changes immediately, without a restart. **Restore defaults** turns both back on. Action and Plan are always in the cycle, in the fixed order Action → Plan → Ask → Goal → Action.

A mode you remove from the cycle can still be entered with its `/ask` or `/goal` command, and its toolbar chip still appears and leaves as usual. From there, `Shift+Tab` moves to the next enabled mode.

## Rebind the shortcut

Open **Settings → General → Edit shortcuts** (or `⌘/Ctrl+/`), find **Cycle action / plan / ask / goal mode**, and record a new combination. When you disable modes, the command name lists only the modes still in the cycle.

## Permissions and data

- No network access, no telemetry, and no external services of its own: the plugin works through DSH's own session, prompt, and tool services.
- The Host half registers the `/ask` command, two prompt sections, and a tool guard that refuses state-changing tools while Ask mode is active. Entering Ask leaves Plan mode and pauses a continuing goal through DSH's own services.
- Ask mode still allows DSH's read-only tools, including `web_search` and `web_fetch`, when the preset offers them directly; any network traffic comes from those DSH tools, not from this plugin. A PTC preset offers only `run_code`, which Ask mode blocks.
- The per-session "waiting for a goal objective" marker is kept in the browser's local storage, and the `ask` and `goal` preferences are stored in your profile configuration.
- Requires DeepSeek Harness 0.4.x (`engines.dsh: ^0.4.0-rc.1`).

## Limitations

- **PTC presets:** Ask mode blocks `run_code`, the only tool a PTC preset exposes, so a PTC preset has no reading tools in Ask mode and can only answer from what it already knows. Use a non-PTC preset for Ask mode.
- Goal is not a DSH "mode" but a persisted objective with automatic continuation. Goal mode means a goal is active and armed, or a goal objective is waiting to be entered. Leaving pauses a goal with an objective and keeps its progress; a goal with no real objective (blank or just `/goal`) is cleared. Leaving while an objective is pending keeps the composer draft, except for a `/goal` command line that names no objective.
- When a goal's round budget is exhausted, DSH refuses `/goal resume`. The plugin shows the reason and leaves everything as it was.
- Whether a goal is continuing is process-local state. A session that has not loaded yet may not answer, and is treated as not continuing.
- The per-session "waiting for a goal objective" marker is saved in browser localStorage, so it survives a page reload. If storage is unavailable, it lasts only for the current page.
- A composer draft with attachments cannot be turned into a goal directly; the plugin asks you to remove them or use `/goal <objective>`.
- Where the plugin has to fall back to the `/goal` command, a draft that is exactly `clear`, `pause`, or `resume`, or starts with `edit `, would be read as a goal control command. The plugin refuses it and asks you to rephrase it.
- Ask mode's read-only rule is a tool-level constraint, not a sandbox: `read` can still open any file the normal file sandbox and permissions allow. The guard's deny list is fixed, so unknown third-party or MCP write tools are not blocked by default.

## License

MIT © Konata9
