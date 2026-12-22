<div align="center">

# Linux HUD (`pi-quota-hud`)

**Ubuntu GNOME 原生顶栏 AI 订阅额度监控面板（Claude Code · Codex · Antigravity）**

[![GNOME Shell 42](https://img.shields.io/badge/GNOME%20Shell-42-4A86CF)](extension/metadata.json)
[![Node.js >= 22.19](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933)](package.json)
[![Read-Only Monitor](https://img.shields.io/badge/Mode-Read--Only%20HUD-blue)](#数据来源与安全)
[![IPC Unix Socket](https://img.shields.io/badge/IPC-Unix%20Socket%200600-informational)](#架构与后台服务)

[功能演示](#交互录屏) · [界面截图](#界面截图) · [快速安装](#安装与启用) · [后台服务](#架构与后台服务) · [数据与安全](#数据来源与安全) · [接入新来源](#新增同类额度面板)

</div>

---

Ubuntu GNOME 顶栏上的**只读**订阅额度 HUD，原生集成于 GNOME Shell，后台通过独立的 `systemd --user` 服务持续采集，通过用户私有 Unix socket 向顶栏推送脱敏快照。

已接入真实来源：**pi Codex 多账号池**、**`cage-shell` 选中的 Claude Code 登录**，以及 **Antigravity (AGY) 多账号池**。不是网页套壳，不修改任何登录凭据，也不会用演示数据填补查询失败。

> **支持范围**：当前支持 **GNOME Shell 42**（Ubuntu 22.04 LTS）。支持更高版本 GNOME 前需先完成模块/API 迁移与原生验证。

![Codex 多账号面板与三来源顶栏总览](docs/assets/overview-codex.png)

> *注：本页所有截图与录屏均在隔离 GNOME Shell 42 会话中由真实扩展控件渲染，使用完全脱敏的合成账号数据，不含真实账号或个人额度。*

---

## 交互录屏

完整演示：顶栏悬停展开 Claude → 切换并固定 Codex 多账号面板 → 固定状态下临时悬停查看 AGY 并自动恢复原固定面板 → 手动刷新实时反馈 → 打开原生 GTK4 设置即时切换项 → `Esc` 关闭。

![GNOME 42 原生交互录屏](docs/assets/demo.gif)

---

## 界面截图

<table>
  <tr>
    <td width="50%">
      <strong>Codex · pi 账号池（多账号与风险分级）</strong><br />
      展示多账号卡片、<code>最近使用</code> 标签、70% 黄色 / 90% 红色预警、100% <code>不可用</code> 状态与北京时间重置时刻。
      <br /><br />
      <img src="docs/assets/overview-codex.png" alt="Codex 多账号面板" />
    </td>
    <td width="50%">
      <strong>Claude Code · Cage</strong><br />
      展示 Cage 所选订阅的 <code>5 小时</code> 与 <code>7 天 · 全部模型</code> 额度窗口、可用状态与重置时间。
      <br /><br />
      <img src="docs/assets/panel-claude.png" alt="Claude Code 面板" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Antigravity · pi 账号池（4 窗口与紧凑顶栏）</strong><br />
      顶栏自动折叠为 <code>Gemini 周</code> / <code>Gemini 5h</code> 短标签，下拉展示全部 4 个窗口；非当前登录账号明确标示 <code>未知</code>，不假定为 0%。
      <br /><br />
      <img src="docs/assets/panel-agy.png" alt="Antigravity 面板" />
    </td>
    <td width="50%">
      <strong>原生 GTK4 偏好设置</strong><br />
      通过 GSettings 即时生效：切换芯片账号策略、已用 / 剩余口径、重置时间、状态圆点、悬停延迟、刷新间隔与 90% 提醒。
      <br /><br />
      <img src="docs/assets/settings-native.png" alt="原生 GTK4 设置页" />
    </td>
  </tr>
</table>

---

## 核心特性

- **三来源统一顶栏**：顶栏并排展示 **Claude / Codex / AGY** 芯片，统一呈现来源、账号别名、可用性、最多两个紧凑窗口、进度条与重置时刻。
- **清晰的状态语义**：
  - 绿色 **可用** / 红色 **不可用** / 灰色 **未知** 严格区分；任一已返回窗口耗尽或服务商限额标为不可用；旧数据、查询失败或已过重置时刻标为未知，绝不将未知当作 0%。
  - 进度条与数值按 **70% 黄色 / 90% 红色** 提示风险；达到 90% 时由后台发送桌面通知（进程内按窗口去重）。
  - 所有重置时间统一按**北京时间（UTC+8）**显示为 `MM-DD HH:mm 重置`，缺失时不编造时间。
- **顺滑的原生交互**：
  - 悬停 **120 ms** 展开，移开 **280 ms** 收起；点击芯片或图钉固定，`Esc` 关闭。
  - 固定某一来源后，悬停查看其他来源再移开，自动恢复原先固定的下拉面板。
  - 完整键盘操作：聚焦芯片后按 `Enter` 直接固定，`Esc` 收起。
  - HUD 独立字号（顶栏约 14px，下拉正文 14px、额度数字 18px），无需修改桌面全局缩放或字体。
- **后台与顶栏解耦**：
  - 采集逻辑运行在 `systemd --user` 服务 `pi-quota-hud.service` 中；停用顶栏或锁屏不中断后台监控与告警。
  - 顶栏与后台通过 `$XDG_RUNTIME_DIR/pi-quota-hud/status.sock` 通信，后台重启后顶栏每 5 秒自动重连。
- **统一来源注册**：新增同类“账号 + 百分比额度窗口”来源，只需新增一个读取模块并在 `extension/sources.json` 登记一条配置，详见 [来源接入说明](docs/source-interface.md)。

---

## 架构与后台服务

```mermaid
flowchart LR
  subgraph Sources["真实本地来源（只读）"]
    Codex["pi Codex 账号池\nwham/usage"]
    Claude["cage-shell PTY\nClaude /usage"]
    AGY["pi-agy-account-pool\nagy usage --json"]
  end

  subgraph Daemon["systemd --user: pi-quota-hud.service"]
    Collector["src/collector.mjs --serve\n定时轮询 · 失败退避 · 90% 桌面通知"]
  end

  subgraph UI["GNOME Shell 42: pi-quota-hud@local"]
    Topbar["顶栏芯片 + 下拉面板 + GTK4 设置\nGSettings 偏好持久化"]
  end

  Codex --> Collector
  Claude --> Collector
  AGY --> Collector
  Collector <-->|"Unix Socket (dir 0700 / sock 0600)\n脱敏 JSON 快照 + 白名单控制指令"| Topbar
```

安装脚本会创建并启用用户级 `pi-quota-hud.service`（`~/.config/systemd/user/pi-quota-hud.service`），随图形会话自启动、退出图形会话时停止，不需要 `sudo` 或 `linger`。

```sh
# 查看服务状态与日志
systemctl --user status pi-quota-hud.service
systemctl --user restart pi-quota-hud.service
journalctl --user -u pi-quota-hud.service -n 30 --no-pager

# 停止后台并取消登录自启动 / 重新恢复
systemctl --user disable --now pi-quota-hud.service
systemctl --user enable --now pi-quota-hud.service

# 仅停用顶栏（后台仍继续采集与告警）
gnome-extensions disable pi-quota-hud@local
```

---

## 安装与启用

### 环境依赖

- **Node.js 22.19+**
- **GNOME Shell 42** 与 `systemd --user` 图形会话
- **Python 3**（含 `pyte`，用于解析 Claude PTY 画面）与 `notify-send`（用于桌面通知）
- 对应来源工具：
  - Codex：已安装并登录的 pi（复用 `@maxiaochao/pi-openai-account-pool@0.1.7`）
  - Claude：可用 `cage-shell` 的 Claude Code 登录
  - AGY：在 pi 全局安装的 `@maxiaochao/pi-agy-account-pool` 及可用 AGY 登录

### 安装步骤

```sh
npm install --ignore-scripts --legacy-peer-deps
npm run install:gnome
npm start
```

扩展及打包后的后端安装到：

```text
~/.local/share/gnome-shell/extensions/pi-quota-hud@local
```

> **首次安装或更新扩展 JavaScript 后**：GNOME Shell 42 可能缓存旧扩展脚本，不会仅靠 `disable/enable` 热加载新版 JS。请先保存工作，在 X11 下按 **Alt+F2 → 输入 `r` → 回车** 重载 Shell（其他会话请重新登录），随后启用扩展：
>
> ```sh
> gnome-extensions enable pi-quota-hud@local
> ```
>
> 仅更新后端时，运行 `npm run install:gnome` 会自动重启后台服务，直接重新启用顶栏即可；仅更新 CSS 时停用/启用扩展即可生效。安装脚本不会自动重启桌面。

---

## 使用说明与边界

### 多账号与只读边界

- **Codex**：仅读取 `auth.json` 中当前账号池引用的账户，不把已删除账户或孤立凭据当作现有账户。`最近使用` 表示整台机器最近一次成功请求的账户（不是单个 pi 会话的实时活动账号），`首选` 来自账号池偏好。
- **Claude**：展示 `cage-shell` 当前选中的订阅登录。
- **AGY**：列出 `pi-agy-account-pool` 中所有已保存账户；因 `agy usage --json` 仅返回当前登录额度，其他账户显示本后台同进程中切换前观测到的旧额度，或明确标为未知。
- **只读原则**：HUD 不实现 `/codex_pool use`、`/agy_pool use` 或任何添加、删除、切换登录操作，账户管理继续在 pi / Claude Code / AGY 原工具中完成，HUD 刷新后自动同步。

### 刷新与 Claude 失败退避

- 默认每 **2 分钟** 轮询一次，手动刷新带 **10 秒** 最小间隔保护。
- Claude 额度查询失败后，后台按 **5 → 10 → 20 → 30 分钟** 指数退避（后续保持 30 分钟），冷却期间手动刷新也不会重复打开 `cage-shell`，面板直接提示最早重试时刻；Codex 与 AGY 仍正常刷新。

---

## 数据来源与安全

| 来源 | 读取方式 | 凭据边界 |
|---|---|---|
| **Codex** | 复用 `@maxiaochao/pi-openai-account-pool@0.1.7` 读取池成员与 `wham/usage` | 仅用未过期 access token，不兑换 refresh token，不写 `auth.json` |
| **Claude** | 私有 PTY 进入 `cage-shell`，哈希 `CAGE_CLAUDE_ACCOUNT_ID` 确认身份，识别 `/usage` 建议后解析画面 | 不向 HUD 暴露 token；禁用 hooks/MCP，不发送用户提示词，不产生模型生成 |
| **AGY** | 调用已安装账号池的只读 `status` 命令枚举账号并读取 `agy usage --json` | 不读取、复制或切换钥匙串凭据 |

- **通信隔离**：仅监听 `$XDG_RUNTIME_DIR/pi-quota-hud/status.sock`（目录 `0700`、socket `0600`），不开放任何 TCP/局域网端口，仅接受白名单控制指令。
- **数据脱敏**：原始响应、终端流、请求头、错误堆栈与凭据全部留在后端，UI 仅接收脱敏后的账户标签、套餐、百分比、重置时间与状态。
- **身份与过期防护**：同账户单次查询失败可保留旧观测并明确标旧；换号或无法确认身份时不复用旧观测与退避状态。HTTP 请求禁止重定向，非法百分比拒绝更新。
- **清理机制**：停止 `pi-quota-hud.service` 时自动取消在途请求并清理 PTY 与 CLI 子进程。

### 配置变量

安装时捕获以下环境变量，变更后重新运行 `npm run install:gnome` 即可刷新服务单元中的路径：

```text
PI_CODING_AGENT_DIR          默认 ~/.pi/agent
```

显示偏好保存在 GSettings schema `org.gnome.shell.extensions.pi-quota-hud`（不含任何凭据）。

---

## 验证与开发

```sh
npm test              # 账户归属、过期、退避、窗口计算、通知、并发与安装检查
npm run probe         # 单次真实只读探测，输出脱敏 JSON
npm run preview       # 浏览器演示预览（仅合成数据）：http://127.0.0.1:4173/?demo=1
node scripts/browser-check.mjs
```

- `npm test` 需要 Node.js 22.19+、Python 3 与 `glib-compile-schemas`。
- `scripts/browser-check.mjs` 通过 Chrome CDP 验证交互回归与布局（不接触真实凭据）。
- `scripts/native-check.py` 在隔离的 `Xephyr` + 独立 D-Bus + 独立 XDG 配置/缓存环境中测试真实 GNOME 42 控件，执行任何输入前通过 `scripts/native_guard.py` 的 `ensure_isolated_session()` 强制校验，拒绝操作主桌面。历史验证与边界记录见 [验证记录](docs/verification.md)。

### 目录结构

```text
extension/             GNOME 42 顶栏扩展、GTK4 设置页、GSettings schema、共享展示逻辑
extension/sources.json 统一来源注册表（前后端与设置页共用）
src/                   真实额度读取器、后台监控、桌面通知与 Unix socket 服务
ui/                    浏览器交互预览（明确标注演示数据）
scripts/               安装、systemd 单元生成、启动、浏览器与隔离原生检查
tests/                 Node 内置测试套件
docs/                  来源接入契约、验证记录与 README 媒体素材
```

### 新增同类额度面板

完整契约见 [来源接入说明](docs/source-interface.md)：

1. 在 `src/` 新增读取模块，导出 `createReader({ env })`，返回 `async read(signal)` 并输出 `{ id, accounts, message }`（需透传 `AbortSignal`）。
2. 在 `extension/sources.json` 登记一条配置（`id`、`reader`、`position`、标题与账号管理提示，禁止存放凭据）。
3. 补充真实授权来源、账户归属、失败与取消测试后重新安装并按需重载 Shell。
