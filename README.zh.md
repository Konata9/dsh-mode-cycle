# @konata9/dsh-mode-cycle

用 **Shift+Tab** 在 DeepSeek Harness 当前会话的 **行动 / 计划 / 问答 / 目标** 四种模式间循环切换，
类似 Cursor 或 OpenCode 的模式切换。模式本身由 DSH 原生能力提供：计划模式是 `/plan`，
问答模式是 `/ask`，目标是 `/goal`；本插件负责用一个键在它们之间走一圈，并为问答模式加上只读约束。

[English](README.md) · MIT · DSH `0.3.x`

## 功能

本插件注册一个命令 **切换 行动 / 计划 / 问答 / 目标 模式**（默认 `⇧Tab`）。每按一次走一步：

循环包含哪些模式可配置：行动与计划始终包含，问答与目标可选（见[配置](#配置)）。下表为默认的全模式循环。

| 当前模式 | 按下 `⇧Tab` 后 | 实际执行                                                                             |
| -------- | -------------- | ------------------------------------------------------------------------------------ |
| 行动     | 计划           | `/plan`                                                                              |
| 计划     | 问答           | `/plan off`，再执行 `/ask`                                                           |
| 问答     | 目标           | `/ask off`，再按下面「进入目标」处理                                                 |
| 目标     | 行动           | 有具体目标：`/goal pause`（目标与进度保留）；没有具体目标：`/goal clear`（直接退出） |

当前模式由 DSH 的状态决定，而不是插件自己的记录：

- 计划模式生效（含尚未落地的 `/plan` 选择）→ **计划**。
- 否则，问答模式生效 → **问答**。
- 否则，存在目标且处于自动续跑（active 且 armed），或正在等待输入 / 确认目标 → **目标**。
- 否则 → **行动**。

输入框上方的「计划」徽章和目标栏仍然显示当前状态。问答生效时输入框工具栏会显示一个可点击的
「问答」徽章；目标模式生效时（目标正在续跑，或正在等待输入目标）那里也会显示一个可点击的
「目标」徽章。点击徽章退出对应模式。切换时在输入框上方居中弹出一条提示（「模式：计划」等），目标确认框也在同一位置。两者均为浮动层，不影响页面布局，长文本换行而非裁切。

### 问答（只读）

- **进入**：按 `⇧Tab` 走到「问答」，或输入 `/ask`；`/ask <问题>` 进入并直接提问；`/ask off` 退出；
  也可以点击输入框工具栏的「问答」徽章退出。状态保持到切走，不会一轮就自动退出。
- **做什么**：agent 可以读文件、搜索代码、查会话、联网查资料，然后回答问题并在聊天里作答、引用路径与行号。
- **不做什么**：不改文件，不跑 shell，不改 goal / 定时任务 / 会话设置，不委派子 agent 或 workflow。
  除了系统提示词里的 `ask:policy` 约束，工具守卫会在分发前直接拒绝写类工具——
  `write`、`edit`、`apply_patch`、`bash`、`pwsh`、`subagent`、`workflow`、`create_goal`、
  `schedule_create`、`generate_image`、`cua_run_code`、`run_code` 等——模型忘记了也会被拦，
  并收到「Ask mode is read-only」的拒绝说明。只读的 `read`、`glob`、`grep`、`web_search`、
  `web_fetch` 等照常可用。
- **与其它模式**：同一时间只有一个模式。从计划进入问答会先 `/plan off`（如有已续跑的 goal 还会先
  `/goal pause`）；从问答进入目标会先 `/ask off`。
- 问答状态来自会话日志里的 `/ask` 命令记录（不新增事件类型），刷新、恢复、fork 后都保留。

### 进入目标

- 有未完成的目标（active / paused / blocked）：`/goal resume`，目标重新开始自动续跑。
- 没有目标，或上一个目标已完成：
  - 输入框留空并聚焦；直接输入目标后回车即可创建目标，**不会再填入 `/goal ` 前缀**（进入提示这一步不算切换成功）。
  - 输入框里有草稿：**不会立刻创建或执行目标**。草稿留在输入框里，提示按回车创建目标，或按 Shift+Tab 离开。
    按 `⇧Tab`（离开目标）时弹出确认条「把输入框里的内容作为目标并开始执行？」：
    - **创建并执行**：用这段文本创建目标，清空输入框，目标立即开始自动续跑。
    - **取消并清空** / `Esc` / 再按一次 `⇧Tab`：清空输入框，退出目标，进入行动。

草稿只是一个斜杠命令词（例如裸的 `/goal`）时不算目标，不会被创建成 goal。
草稿以 `/goal ` 或 `/目标 ` 开头时，只用后面的文字作为目标；`/goal clear` 这类控制命令不会被当作目标。
进入目标时若已有 goal，但它的目标文本为空或只是 `/goal` 这类占位，插件会先执行 `/goal clear`，
再按上面的流程让你输入目标，不会用 `/goal resume` 把它重新跑起来。

等待输入目标的提示下，草稿为空时再按 `⇧Tab` 会直接回到 **行动** 并清空输入框，不弹确认条。
确认条打开时切换会话会关闭确认条，不执行也不清空草稿；回到那个会话再按 `⇧Tab` 会重新弹出。

创建或确认目标后会立即开始自动续跑，这是 DSH goal 的语义。

## 快捷键

| 操作                                | macOS  | Windows     | Linux / Web |
| ----------------------------------- | ------ | ----------- | ----------- |
| 切换 行动 / 计划 / 问答 / 目标 模式 | `⇧Tab` | `Shift+Tab` | 默认不绑定  |

DSH 的快捷键框架只允许 Desktop 的 macOS 与 Windows 使用「仅 Shift」的默认键位；Linux Desktop 和
所有 Web 端会拒绝这种默认值，所以这两个平台上命令存在但默认无绑定，可以手动绑一个 DSH 允许的组合。

## 配置

在插件管理器中打开 `dsh-mode-cycle` 行的**配置**页，选择循环包含哪些模式：

- **包含问答模式** —— 把只读问答加入循环。
- **包含目标模式** —— 把目标模式加入循环。

行动与计划始终在循环中，顺序固定：行动 → 计划 → 问答 → 目标 → 行动。两个都关闭得到
行动 → 计划 → 行动；只关闭目标得到 行动 → 计划 → 问答 → 行动。**保存**即时生效（无需重启）；
**恢复默认**把两者重新打开。也可以在 profile 的 `cordis.patch.yml` 里直接设置：

```yaml
- insert:
    - id: mode-cycle
      name: '@konata9/dsh-mode-cycle'
      config:
        ask: false
        goal: true
```

被移出循环的模式仍可用各自的斜杠命令（`/ask`、`/goal`）进入；其工具栏徽章照常出现、照常退出，
从这些模式按 `⇧Tab` 会前进到下一个启用的模式。

## 什么时候不触发

`⇧Tab` 在这些情况下保持 DSH 原有行为（离开菜单、反向移动焦点等），不会切换模式：

- 打开了弹窗（设置、快捷键编辑等）。
- 焦点在终端里。
- 焦点在输入框里，但不是主对话的输入框（重命名框、侧栏搜索、右侧栏的子对话）。
- 输入框的斜杠 / 补全 / 引用菜单正在打开，或正在裁决一条命令。
- 当前会话有待处理的审批、计划评审或提问。
- 没有选中的会话（此时提示「请先选择一个会话」）。

输入框已经认领了一条斜杠命令（例如手动输入的 `/goal ...`）不会让出 `⇧Tab`，这样在等待输入目标时
仍能按键离开。

切换进行中再按会被忽略，并提示「正在切换模式…」。

## 安装

从 npm 安装：

```sh
dsh plugin --profile desktop add @konata9/dsh-mode-cycle
```

从 GitHub 安装（无构建脚本，无需授权构建）：

```sh
dsh plugin --profile desktop add github:Konata9/dsh-mode-cycle
```

发布 tag 后可以改用 `#v0.1.0` 固定版本。

或从本地目录安装：

```sh
dsh plugin --profile desktop add /path/to/dsh-mode-cycle
```

也可以在 Desktop 的 **插件 → 添加插件** 中粘贴包名、Git 地址或本地目录。

## 修改快捷键

**设置 → 通用 → 编辑快捷键**（或 `⌘/Ctrl+/`），找到 **切换 行动 / 计划 / 问答 / 目标 模式**，录制新的组合键。

## 限制

- 目标不是 DSH 的「模式」，而是一个持久目标加自动续跑。「目标」模式 = 存在目标且续跑已启用；
  离开时，有具体目标用 `/goal pause` 暂停，目标与轮次进度都保留；没有具体目标的 goal
  （目标文本为空，或只是一个斜杠命令词）直接用 `/goal clear` 清除，暂停它没有意义。
- 从计划进入目标时，如果轮次已经用尽，`/goal resume` 会被拒绝，插件显示原因并保持原状。
- 目标是否在续跑是进程本地状态，不在会话投影里；插件每次按键都会向 Host 读取一次。
  会话尚未打开（空白会话）时读不到，未知状态按「没有在续跑」处理。
- 「等待输入目标」的标记按会话存在浏览器 localStorage（`dsh.mode-cycle.goal-prompts.v1`）里，
  刷新页面后仍然保留；存储不可用时只在插件内存里。旧版留下的裸 `/goal` 草稿刷新后仍能识别。
- 用草稿创建目标时，草稿若整段是 `clear` / `pause` / `resume` 或以 `edit ` 开头，
  并且 Host 没有暴露创建接口，会被 `/goal` 解析成控制指令；插件此时拒绝执行并提示换个说法。
- 问答模式的「只读」是工具层约束，不是沙箱：`read` 能读到的文件仍照常读得到（受文件沙箱与正常权限约束）。
  守卫的拒绝名单是固定的，未知的第三方 / MCP 写类工具默认不会被拦，需要自己把它加进名单。
- `run_code`（PTC 的程序入口）在问答模式下也被拦，因为程序可以绕过工具守卫直接做副作用；
  所以在 PTC-only 的 preset 里，问答模式没有可用的读工具，只能回答已知信息。
- 直接 `/ask` 进入时会尽力退出计划模式并暂停已续跑的 goal（依赖相应的服务存在）；服务缺席时跳过。
- 插件使用 DSH 客户端服务（`ctx.shortcuts`、`ctx.sessions`、`ctx.uiSession`、`ctx.remote.commands`、
  `ctx.remote.goals`、`ctx.remote.$on`、`ctx.on`、`ctx.locale`、`ctx.slots`），使用 Host 的
  `ctx.commands`、`ctx.systemPrompt`、`ctx.tools.guard`、`ctx.sessionProjections`，并用
  `shell.overlay`、`conversation.input.left` 插槽，还读取输入框的 `data-composer-input`、
  输入框卡片的 `data-composer-card`、发送按钮的 `aria-label`、菜单的
  `data-trigger-menu` / `role="listbox"`、右侧栏的 `data-sidebar-right-session` 标记，均为内部 API。
  从输入框纯文本创建目标依赖 DSH 的回车提交手势。`engines.dsh` 锁定为 `^0.3.0-rc.4`；
  DSH 更新后若这些接口或标记变化，需要同步更新本插件。
- 常驻界面新增了问答与目标两个徽章；计划徽章与目标栏仍然沿用 DSH 原生界面。

## 兼容性

面向 DeepSeek Harness `0.3.x`。API 与 DOM 标记的用法已对照 DeepSeek Harness Desktop
`0.3.0-rc.4` 源码核对；测试使用桩替身，不驱动真实桌面窗口。

## 开发

纯 JavaScript，无构建步骤。

```sh
node --test          # 单元测试
npm run lint         # ESLint（flat config）
npm run format:check # Prettier 检查
npm run format       # 用 Prettier 重写
npm run check        # lint + 格式检查 + 测试
npm run setup        # 安装 Husky 钩子（npm install 后执行一次）
```

格式由 Prettier（`.prettierrc.json`）负责，正确性规则由 ESLint（`eslint.config.js`，配合
`eslint-config-prettier`）负责；`.editorconfig` 保持编辑器一致。

包内不含安装脚本，安装时不会执行项目脚本，也不需要构建授权。`npm install` 后执行一次
`npm run setup` 安装 Husky 钩子；`.husky/pre-commit` 通过 `lint-staged` 只对本次暂存的文件执行
格式化与自动修复。GitHub Actions（`.github/workflows/ci.yml`）在推送到 `main` 和每个 Pull Request 上，
用 Node 20 与 22 运行 `npm run check`。

### 发布

发布由 GitHub Actions 通过 npm trusted publishing（OIDC）执行，仓库中不保存 npm token。
Trusted publishing 只能为已经在 npm 上存在的包配置，因此首次发布请先在已登录 npm 的本地终端执行一次
（按提示输入 2FA 验证码）：

```sh
npm publish --access public
```

然后在 npmjs.com 打开发布后的包，进入 **Settings → Trusted Publishing → Add GitHub Actions**，填写：

- Organization or user：`Konata9`
- Repository：`dsh-mode-cycle`
- Workflow filename：`publish.yml`
- Environment name：留空
- Allowed actions：勾选 **npm publish**

保存后请在两天内发布下一个版本；未使用的 trusted publisher 配置会过期。过期后删除并重新添加即可。

发布新版本时，先更新 `package.json` 的 `version`，运行 `npm run check`，提交并推送 `main`，再推送对应的 tag：

```sh
git tag v0.1.1
git push origin v0.1.1
```

`v*` tag 会触发 `.github/workflows/publish.yml`：检查 tag 是否正好是 `v` 加 `package.json` 的版本号，
运行完整检查，并按 npm provenance 发布。它通过 GitHub 的 OIDC token（`id-token: write`）认证，
因此需要 npm CLI 11.5.1 或更高，不需要仓库 secret。

## 许可证

MIT © Konata9
