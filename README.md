# @konata9/dsh-mode-cycle

Press **Shift+Tab** to cycle the DeepSeek Harness session on screen between **action**, **plan**,
**ask** and **goal**, like the mode switch in Cursor or OpenCode. Plan mode is `/plan`, ask mode is
`/ask` and a goal is `/goal`. This plugin walks one step around them with a single key and adds the
read-only constraints for ask mode.

[中文](README.zh.md) · MIT · DSH `0.3.x`

## Features

The plugin registers one command, **Cycle action / plan / ask / goal mode** (`⇧Tab` by default).
Each press moves one step:

Which modes the cycle visits is configurable: action and plan are always included, ask and goal are
optional (see [Configuration](#configuration)). The table below shows the default, all-modes cycle.

| Current mode | After `⇧Tab` | What runs                                                                                                    |
| ------------ | ------------ | ------------------------------------------------------------------------------------------------------------ |
| action       | plan         | `/plan`                                                                                                      |
| plan         | ask          | `/plan off`, then `/ask`                                                                                     |
| ask          | goal         | `/ask off`, then "Entering goal" below                                                                       |
| goal         | action       | with an objective: `/goal pause` (the goal and its progress stay); without one: `/goal clear` (straight out) |

The current mode comes from DSH's own state, not from a record this plugin keeps:

- Plan mode in effect (including a `/plan` selection that has not landed yet) → **plan**.
- Otherwise, ask mode in effect → **ask**.
- Otherwise a goal exists and is continuing on its own (active and armed), or one is waiting for its
  objective to be entered / confirmed → **goal**.
- Otherwise → **action**.

DSH's plan badge above the composer and its goal bar keep showing the state. While ask mode is
active, a clickable **Ask** chip appears in the composer toolbar; while goal mode is active (an
armed goal or a pending objective prompt), a clickable **Goal** chip appears there too. Click a
chip to leave that mode. A short notice ("Mode: plan") appears centered above the composer on
every switch, as does the goal confirmation card. Both are floating overlays: they never change the
page layout and wrap long text instead of clipping it.

### Ask mode (read-only)

- **Enter**: press `⇧Tab` to reach **ask**, or type `/ask`; `/ask <question>` enters and asks the
  question at once; `/ask off` leaves; clicking the **Ask** chip in the composer toolbar also leaves.
  The mode stays until you switch away; it does not end after one turn.
- **What it does**: the agent reads files, searches the codebase, inspects the session and searches the
  web when useful, then answers in chat, citing paths and line numbers.
- **What it does not do**: no file edits, no shell, no goal/schedule/settings changes, no sub-agents
  or workflows. Besides the `ask:policy` system-prompt section, a tool guard refuses state-changing
  tools before dispatch — `write`, `edit`, `apply_patch`, `bash`, `pwsh`, `subagent`, `workflow`,
  `create_goal`, `schedule_create`, `generate_image`, `cua_run_code`, `run_code` and others — even
  when the model forgets, with an "Ask mode is read-only" denial. Read-only tools such as `read`,
  `glob`, `grep`, `web_search` and `web_fetch` stay available.
- **Other modes**: only one mode is active at a time. Plan → ask runs `/plan off` (and pauses an armed
  goal first); ask → goal runs `/ask off` first.
- Ask state is derived from the durable `/ask` command records (no new session event type), so it
  survives reload, resume and fork.

### Entering goal

- An unfinished goal exists (active / paused / blocked): `/goal resume` restarts its automatic rounds.
- No goal, or the previous one is complete:
  - The composer is left empty and focused; type the objective and press Enter. The goal is created
    directly — no `/goal ` prefix is inserted (this entry prompt itself does not count as a switch).
  - The composer already has a draft: **nothing is created or run yet**. The draft stays in the
    composer and a notice says Enter creates it as the goal or Shift+Tab leaves. Pressing `⇧Tab`
    instead shows a confirmation card, "Use this draft as the goal and start running it?":
    - **Create and run**: creates the goal from that text, clears the composer, and its automatic
      rounds start at once.
    - **Cancel and clear** / `Esc` / one more `⇧Tab`: clears the composer, leaves goal, and is in
      action.

A draft that is only a slash-command token (such as a bare `/goal`) is not an objective and is
never created as a goal.
A draft starting with `/goal ` or `/目标 ` uses only the text after it as the objective; a control
command such as `/goal clear` is never created as a goal. If a goal already exists but its objective
is blank or only a placeholder such as `/goal`, entering goal clears it with `/goal clear` first and
then asks for an objective, instead of resuming it with `/goal resume`.

An empty objective prompt returns straight to **action** on the next `⇧Tab` and is cleared without a
confirmation card. Switching sessions closes an open confirmation card without running anything or
clearing the draft; pressing `⇧Tab` in that session again brings the card back.

Once a goal is created or confirmed it starts continuing immediately, which is how DSH goals work.

## Shortcut

| Action                           | macOS  | Windows     | Linux / Web        |
| -------------------------------- | ------ | ----------- | ------------------ |
| Cycle action / plan / ask / goal | `⇧Tab` | `Shift+Tab` | unbound by default |

DSH's shortcut framework accepts a Shift-only default only on Desktop for macOS and Windows;
Linux Desktop and every Web profile reject it. The command still exists there, just without a
default key, and can be bound to any combination DSH allows.

## Configuration

Open the plugin's **Configure** page in Plugin Manager (the `dsh-mode-cycle` row) to choose which
modes the cycle visits:

- **Include Ask mode** — add the read-only Q&A mode to the cycle.
- **Include Goal mode** — add the goal mode to the cycle.

Action and plan are always in the cycle, and the order is fixed:
action → plan → ask → goal → action. Turning both off gives action → plan → action; turning only
goal off gives action → plan → ask → action. **Save** applies immediately (no restart); **Restore
defaults** turns both back on. The same values can be set in the profile's `cordis.patch.yml`:

```yaml
- insert:
    - id: mode-cycle
      name: '@konata9/dsh-mode-cycle'
      config:
        ask: false
        goal: true
```

Modes left out of the cycle can still be entered with their own slash commands (`/ask`, `/goal`);
their toolbar chips still appear and still leave the mode, and `⇧Tab` from such a mode advances to
the next enabled one.

## When it does not fire

`⇧Tab` keeps DSH's own behaviour (leave the menu, move focus backwards) and switches nothing when:

- A dialog is open (Settings, the shortcut editor, and so on).
- The terminal has focus.
- An input has focus that is not the main composer (rename box, sidebar search, a side conversation
  in the right sidebar).
- The composer's slash, completion or mention menu is open, or a command line is being adjudicated.
- The session has a pending approval, plan review or question.
- No session is selected (a notice says "Select a session first").

A claimed slash command in the composer (such as a manually typed `/goal ...`) does not take
`⇧Tab` away, so the key still leaves the objective prompt.

A press during a switch is ignored with a "Switching mode…" notice.

## Install

From npm:

```sh
dsh plugin --profile desktop add @konata9/dsh-mode-cycle
```

From GitHub (no build scripts, no build approval needed):

```sh
dsh plugin --profile desktop add github:Konata9/dsh-mode-cycle
```

After a release tag, pin it with `#v0.1.0`.

Or from a local directory:

```sh
dsh plugin --profile desktop add /path/to/dsh-mode-cycle
```

You can also paste the package name, Git URL or local directory into **Plugins → Add plugin** in Desktop.

## Rebinding

Open **Settings → General → Edit shortcuts** (or `⌘/Ctrl+/`), find
**Cycle action / plan / ask / goal mode**, and record a new combination.

## Limits

- A goal is not a DSH "mode" but a persisted objective with automatic continuation. Goal mode means
  a goal exists and continuation is armed. Leaving it runs `/goal pause` when the goal carries an
  objective, so the objective and its round progress stay; a goal without one (blank, or only a
  slash-command token) is cleared with `/goal clear` instead, because pausing it means nothing.
- Entering goal from plan fails when the round budget is exhausted: `/goal resume` is refused, the
  plugin shows the reason and leaves everything as it was.
- Whether a goal is continuing is process-local and absent from the session projection, so the
  plugin reads it from the Host on every press. A session that is not open yet (a blank session)
  cannot answer, and an unknown state counts as "not continuing".
- The "waiting for an objective" marker is kept per session in browser localStorage
  (`dsh.mode-cycle.goal-prompts.v1`) so it survives a page reload; when storage is unavailable it is
  in-memory only. A legacy bare `/goal` draft left in the composer is still recognized after a
  reload.
- A draft that is exactly `clear`, `pause` or `resume`, or starts with `edit `, would be read by
  `/goal` as a control verb. When the Host exposes no create endpoint, the plugin refuses such a
  draft and asks you to rephrase it.
- Ask mode's read-only rule is a tool-level constraint, not a sandbox: files `read` can reach stay
  readable (under the normal file sandbox and permissions). The guard's deny list is fixed; unknown
  third-party or MCP write tools are not blocked by default and have to be added to the list.
- `run_code` (the PTC program entry) is also denied in ask mode, because a program could bypass the
  guard with direct side effects. A PTC-only preset therefore has no read tools in ask mode.
- A direct `/ask` tries to leave plan mode and pause an armed goal (when those services exist) and
  skips the step when they are absent.
- The plugin uses DSH client services (`ctx.shortcuts`, `ctx.sessions`, `ctx.uiSession`,
  `ctx.remote.commands`, `ctx.remote.goals`, `ctx.remote.$on`, `ctx.on`, `ctx.locale`, `ctx.slots`)
  and the `shell.overlay` and `conversation.input.left` slots, and reads the `data-composer-input`, `data-composer-card`,
  Send button `aria-label`, `data-trigger-menu` / `role="listbox"` and `data-sidebar-right-session`
  markers. Creating a goal from plain composer text relies on DSH's Enter submit gesture; all of
  these are internal APIs. `engines.dsh` is pinned to `^0.3.0-rc.4`; if a DSH update changes these
  APIs or markers, the plugin needs the same change.
- The only permanent UI this plugin adds is the Ask and Goal chips; the plan badge and goal bar
  stay DSH's own.

## Compatibility

Built for DeepSeek Harness `0.3.x`. The API and DOM-marker usage was checked against the
DeepSeek Harness Desktop `0.3.0-rc.4` sources; the tests use stubs and do not drive a real
desktop window.

## Development

Plain JavaScript, no build step.

```sh
node --test          # unit tests
npm run lint         # ESLint (flat config)
npm run format:check # Prettier check
npm run format       # rewrite with Prettier
npm run check        # lint + format check + tests
npm run setup        # install the Husky hook (once, after npm install)
```

Prettier (`.prettierrc.json`) owns formatting and ESLint (`eslint.config.js`, with
`eslint-config-prettier`) owns correctness rules; `.editorconfig` keeps editors consistent.

The package ships no install scripts, so installing the plugin runs no project scripts and needs
no build approval. Run `npm run setup` once after `npm install` to install the Husky hook;
`.husky/pre-commit` runs `lint-staged` on the staged files only. GitHub Actions
(`.github/workflows/ci.yml`) runs `npm run check` on pushes to `main` and on every pull request
with Node 20 and 22.

### Releasing

Publishing runs in GitHub Actions through npm trusted publishing (OIDC); no npm token is stored in
the repository. Trusted publishing can only be configured for a package that already exists on
npm, so publish the first version from a local terminal logged in to npm (enter the 2FA code when
asked):

```sh
npm publish --access public
```

Then open the published package on npmjs.com and go to
**Settings → Trusted Publishing → Add GitHub Actions** with:

- Organization or user: `Konata9`
- Repository: `dsh-mode-cycle`
- Workflow filename: `publish.yml`
- Environment name: leave empty
- Allowed actions: tick **npm publish**

Publish the next version within two days of saving; an unused trusted publisher expires. Delete
and add it again if that happens.

To release, bump `version` in `package.json`, run `npm run check`, commit and push `main`, then
push the matching tag:

```sh
git tag v0.1.1
git push origin v0.1.1
```

A `v*` tag triggers `.github/workflows/publish.yml`: it checks that the tag is exactly `v` plus
the `package.json` version, runs the full check, and publishes with npm provenance. It authenticates
with GitHub's OIDC token (`id-token: write`), so it needs npm CLI 11.5.1 or newer and no repository
secret.

## License

MIT © Konata9
