# Paseo UI Plus

一个为 [Paseo](https://paseo.sh) 打造的界面增强插件，把三件日常最烦的小事一次修掉：看不清 agent 还剩多少上下文、粘进对话的截图消失、shell 代码块要手动复制粘贴才能运行。

- **插件 ID**：`agent-ui-plus`（注意与目录名 `paseo-ui-plus` 不同）
- **当前版本**：`0.1.0`
- **运行要求**：Paseo `>= 0.19.1`，且已开启插件功能
- **界面语言**：英文；适配浅色与暗色主题

---

## 核心功能

### 1. Agent Status：右侧 Explorer 侧栏面板

在 **Explorer（右侧）侧栏**新增一个 `Agent Status` 面板，分两段：

- **Context**：每个存活 agent 的模型、运行状态、上下文占用条形图与输入 / 缓存 / 输出 token 数，每 20 秒刷新。占用条按**缓存 / 系统提示 / 工具 / 剩余**四段分色；若本机 Magpie 网关可用，三段会按真实构成拆分，否则退化为单一已用段。
- **MCP**：从 agent 的真实时间线里统计 `mcp__<server>__<tool>` 调用，按 server 聚合出每个 agent 的调用次数、最近使用时间与失败信息。另附 **Probe** 区，可对已配置的 stdio MCP server 做一次性 `tools/list` 体检，直接看出「起得来吗、有几个工具」。

### 2. 用户消息里的图片

Paseo 宿主会把 `images` 从时间线行、乃至喂给 transformer 的 item 中一并丢弃，导致粘贴的截图在历史里彻底消失，任何插件都拿不到。本插件接管**确实携带图片**的用户消息，按 `messageId` 通过服务端 RPC 从 daemon 持久化时间线里取回图片，渲染成缩略图（带尺寸标注），点击可预览。纯文字消息保持宿主原样渲染。

### 3. 可运行的 shell 代码卡片 + 公式安全渲染

- **助手回复含已闭合的可执行 shell 代码块**：接管后用宿主 Markdown 组件渲染正文，代码块变成带 **Copy** 与 **Run** 按钮的卡片。Run 会在该 agent 所在工作区新建终端并执行（Windows 默认 PowerShell；unix 风格命令走 Git Bash），随后自动切换到该终端标签页。
- **助手回复含 LaTeX 公式**：同样接管，交给宿主 Markdown（带 KaTeX）渲染，避免 `$...$` 被不认识公式的解析器原样吐出。
- 带 `ui` / `app` 专用交互围栏的消息不接管，保留原渲染器。

---

## 安装

### 从 GitHub 安装

```bash
paseo plugin add github:<your-account>/paseo-ui-plus
```

升级：

```bash
paseo plugin update agent-ui-plus
```

> 私有仓库：clone 由 Paseo 后台 daemon 执行，不是你的终端。daemon 必须已具备访问该仓库的凭据，否则会在安装那一刻失败。`~/.paseo/plugins/` 下的托管副本会被 `update` 覆盖、`remove` 删除，**不要在那里改代码**。

### 从本地目录安装（开发用）

```powershell
# Windows (PowerShell)
git clone https://github.com/<your-account>/paseo-ui-plus.git
cd paseo-ui-plus
npm install
npm run typecheck
paseo plugin install (Get-Location).Path
```

```bash
# macOS / Linux
git clone https://github.com/<your-account>/paseo-ui-plus.git
cd paseo-ui-plus
npm install && npm run typecheck
paseo plugin install "$PWD"
```

### 确认安装

```bash
paseo plugin ls          # agent-ui-plus 应为 running 且无 error
paseo plugin logs agent-ui-plus
```

`Agent Status` 面板出现在 Explorer 侧栏；图片与代码卡片对**新消息和重新加载的历史消息**立即生效，无需额外设置。

---

## 工作原理

- 三个模块都通过**时间线 transformer 认领精确的消息形状**，其余消息一律返回 `undefined`，交还给宿主或其它插件（如 `better-paseo`、`beautiful-chat`）的原生渲染。
- 宿主按 `serverId/pluginId` 的字母序选择第一个认领者，因此 `agent-ui-plus` 会先于 `beautiful-chat` 认领。
- 携带图片的消息 id 集合在启动时从 daemon 拉取，之后每 10 秒刷新一次；只有命中该集合的消息才会被认领。
- 除只读地读取 MCP Switchboard 的设置目录（用于提供 Probe 目标）外，不读取其它插件的任何状态。

---

## 数据访问、执行能力与限制

所有 RPC 都在本机 daemon 与客户端之间完成，**不向任何外部服务发送数据**。

| RPC | 作用 | 读取对象 |
| --- | --- | --- |
| `uip.agent.images` | 取某条用户消息携带的图片 | daemon 持久化时间线 |
| `uip.image.read` | 把图片文件转成 data URI 返回客户端 | daemon 主机上的图片文件 |
| `uip.image.messageids` | 列出所有含图片的用户消息 id | 全部 agent 的时间线 |
| `uip.context.list` | 存活 agent 的模型、状态、token 与上下文窗口 | agent 运行时快照 |
| `uip.context.breakdown` | 单个会话的上下文构成（system / tools / input / cacheRead） | **可选**：本机 `127.0.0.1:15002` 的 Magpie 网关请求日志；未运行则不显示 |
| `uip.mcp.scan` | 按 MCP server 聚合调用次数与失败 | 存活 agent 的时间线（默认扫 100 条，上限 500） |
| `uip.mcp.targets` | 可做 Probe 的 stdio 目标 | MCP Switchboard 设置目录（只读）、Plannotator |
| `uip.mcp.probe` | 一次性体检某个 stdio MCP server | **会 spawn 子进程**：发送 `initialize` + `tools/list`，随后结束 |
| `uip.terminal.run` | 在指定工作区执行命令 | **会创建终端并执行命令** |

**需要你信任的两点**：`uip.mcp.probe` 会启动你指定的 stdio 命令，`uip.terminal.run` 会在工作区里真的执行命令。两者都由你手动点击触发，插件不会自动调用。

**硬性限制**：

- 图片只接受 `png` / `jpeg` / `gif` / `webp`，单文件上限 **10 MB**，并校验文件头魔数后才回传。
- Probe 目标必须已在 MCP Switchboard 或 Plannotator 中配置，不能任意输入命令。

---

## 已知限制

- `Agent Status` 只能看到**存活** agent 的快照，已归档会话不在列表内。
- 上下文构成明细依赖本机 Magpie 网关（`127.0.0.1:15002`）；没装或没启动时该行不显示，不影响其它功能。
- 图片只从 daemon 持久化时间线取回，如果某条消息的图片未落盘，会明确显示取回失败而不是空白缩略图。
- 代码卡片的 Run 依赖 daemon 主机上存在 PowerShell（Windows）或 `bash`（unix），两者都缺失时只保留 Copy。
- 界面文案目前为英文，未提供多语言。

---

## 开发

```bash
npm install
npm run typecheck      # 提交或 reload 前必须通过
npm test               # 消息认领判定的单元测试
```

本地预览 `.showcase/` 下有一套独立的渲染样例，可直接用浏览器打开 `.showcase/index.html` 查看三个模块的 DOM 效果，不必启动 daemon。

改动后加载：

```bash
paseo plugin reload agent-ui-plus
```
