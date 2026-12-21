# Pi Quota HUD

Ubuntu GNOME 顶栏上的只读订阅额度面板。界面参考用户提供的 `Quota HUD.html`。

**首版支持 GNOME Shell 42。** 已接入真实的 pi Codex 和 AGY 多账号池，以及 `pi-claude-code` 使用的 Claude Code 登录。不是网页套壳，也不会用演示数据填补查询失败。

## v0.2.0 · 本地源码标签

- 统一来源注册：新增同类面板只需读取模块和一条登记，详见 [来源接入说明](docs/source-interface.md)。
- Claude 查询失败后自动退避，显示最早重试时间，不改写登录凭据。
- 包含可用 / 不可用 / 未知状态、五小时窗口绝对重置时间、HUD 字体和验证工具更新。
- 源码包版本为 **0.2.0**，GNOME 扩展整数版本为 **2**，支持范围仍为 GNOME 42。

`v0.2.0` 仅标记本地 Git 源码，没有公开发布、推送或自动更新。
本次打标签不重新部署；现有安装仍为扩展版本 1。要更新安装文件，按下文安装步骤操作，
扩展 JavaScript 更新还需相应 Shell 重载。验证证据及未验证边界见 [验证记录](docs/verification.md)。

## 安装与启用

需要 Node.js **22.19+**、GNOME Shell 42、systemd 用户会话、已安装并登录的 pi / Claude Code。
AGY 面板还需要已在 pi 全局安装 `@maxiaochao/pi-agy-account-pool`，以及可用的 AGY 登录。
桌面通知使用 `notify-send`。

```sh
npm install --ignore-scripts --legacy-peer-deps
npm run install:gnome
npm start
```

扩展安装到：

```text
~/.local/share/gnome-shell/extensions/pi-quota-hud@local
```

首次安装后，GNOME 42 可能尚未发现扩展。可以重新登录；在 X11 下，也可以保存工作后按 **Alt+F2 → 输入 `r` → 回车**，然后再运行 `npm start`。安装脚本不会重启桌面。

安装包包含后端和固定版本的 Codex 账号池读取依赖，不依赖本仓库目录继续存在。
Node、Claude 可执行文件和 pi 中全局安装的 AGY 账号池插件仍需保留。更新扩展代码后，需要重新安装并重启 Shell / 重新登录。

更新可直接运行 `npm run install:gnome`：它会部署文件并重启后台服务，不重启桌面。
仅后端更新可以直接恢复顶栏；仅 CSS 更新可停用/启用扩展。
扩展 JavaScript 更新不能依赖停用/启用来“热加载”，GNOME 42 可能继续使用缓存代码。
此时仍需保存工作后重载 Shell（X11）或重新登录；安装成功不等于顶栏新版已加载。

只停用顶栏（后台继续采集）：

```sh
gnome-extensions disable pi-quota-hud@local
```

## systemd 自启动与后台

安装命令会创建并启用 **用户级** `pi-quota-hud.service`。不需要 sudo。
服务随图形会话启动、退出图形会话时停止；没有启用开机未登录运行或 linger。
GNOME 扩展仍由 GNOME 在登录时加载，不由 systemd 绘制。

```sh
systemctl --user status pi-quota-hud.service
systemctl --user restart pi-quota-hud.service
journalctl --user -u pi-quota-hud.service -n 30 --no-pager

# 停止后台，并取消后续登录自启动
systemctl --user disable --now pi-quota-hud.service

# 恢复后台及登录自启动
systemctl --user enable --now pi-quota-hud.service
```

关闭下拉、停用顶栏或锁屏，不会终止额度采集。后台异常退出时由 systemd 重启。
顶栏断开后每 5 秒尝试重连；不启动备用采集进程，也不降级为演示数据。
通知由后台发送，即使顶栏关闭也可提醒。服务重启会重置内存中的提醒去重。

通信只走 `$XDG_RUNTIME_DIR/pi-quota-hud/status.sock`。目录权限 0700，socket 权限 0600，
不监听 TCP 或局域网端口。服务单元位于 `~/.config/systemd/user/pi-quota-hud.service`。
更改安装路径变量后重新安装，单元会更新为实际的 Node / Claude 路径。

## 使用

- 顶栏分别显示 **Claude / Codex / AGY** 芯片。
- HUD 单独使用较大字体：顶栏约 14px，下拉正文 14px、额度数字 18px。无需放大全局字体。
- 悬停 **120 ms** 展开；移开 **280 ms** 收起。
- 点击芯片或图钉固定；`Esc` 关闭。
- 固定后临时悬停另一服务，移开时返回原固定下拉。
- 键盘聚焦芯片展开后，`Enter` 可以直接固定。
- 下拉显示该服务的全部真实账户，以及各账户实际返回的额度窗口。
- Codex、Claude Code 和 AGY 的顶栏、账户卡片及状态圆点区分：绿色“可用”、红色“不可用”、灰色“未知”。
  仅以最新观测判定；任一已返回窗口耗尽或服务商明确限额时标为不可用。旧数据、查询失败、
  已过重置时间，或无额度数据且未明确限额时标为未知，不假定可用。百分比的 70% / 90% 风险配色不变。
- 两侧的“五小时”窗口显示本地 24 小时制重置时刻，例如 `16:30 重置`，不再显示剩余时长。
  “七天”窗口保持原来的相对时间显示。时间来自来源返回的重置时间；未知或已过期仍明确提示。
- 默认显示**已用百分比**，与设计稿一致。70% 黄色，90% 红色。
- 在“设置”中修改已用 / 剩余、最近使用 / 最空闲、状态圆点、重置时间、悬停方式和刷新间隔。
- 默认每 **2 分钟**读取一次。手动刷新有 10 秒最小间隔。
- Claude 额度查询失败后，后台按 **5 → 10 → 20 → 30 分钟**退避，后续失败保持 30 分钟。
  冷却期间手动刷新也不会再次查询 Claude 额度；Codex 仍正常刷新。到期后的下一轮刷新自动重试，
  成功后恢复正常间隔。面板显示最早重试时刻，旧观测仍标旧。
  冷却期间仍检查 Claude 登录；换号后不复用前一账户的观测或冷却。
- 已用 90% 时提醒；旧数据、演示数据不触发通知。同一额度窗口的提醒在进程内去重。

### 真实账户与“使用中”的边界

Codex 只显示 `auth.json` 中**当前账号池引用的账户**。不会把已删除的账户、孤立凭据或历史冷却记录当成现有账户。每次刷新重新读取池成员。

“最近使用”是账号池记录的**整台机器最近成功请求的账户**，不是某个 pi 会话的实时活动账户。“首选”来自账号池偏好。不同 pi 会话可以使用不同账户，因此不显示不可靠的“使用中”标签。

Claude 显示 `pi-claude-code` 实际使用的一个登录。不会生成设计稿里的“个人 / 工作 / 备用”示例账号。

AGY 显示 `pi-agy-account-pool` 中全部已保存账户。`agy usage --json` 只能读取当前登录，
因此只有当前账户有实时额度；其他账户显示切换前由本后台观测到的旧额度，或明确显示未知。
顶栏使用一个 AGY 芯片，展开后显示全部账户；下拉显示当前账户返回的全部额度窗口，顶栏最多显示前两个。

**本版不实现 `/codex_pool use`、`/agy_pool use` 或任何添加、删除、切换登录。**
仍在 pi 中使用 `/codex_pool`、`/codex_pool use`、`/agy_pool` 和 `/agy_pool use`；HUD 刷新后反映变化。
Codex 的 `use` 修改后续新会话的首选，不强切已运行的会话；AGY 切换对当前用户全局生效。

## 数据来源与安全

| 来源 | 读取方式 |
|---|---|
| Codex | 复用 `@maxiaochao/pi-openai-account-pool@0.1.7` 的账户解析和 `wham/usage` 读取函数 |
| Claude | 官方 CLI 的 `get_usage` 控制请求；前后检查登录身份，防止查询期间换号造成误归属 |
| AGY | 全局安装到 pi 的 `pi-agy-account-pool` 列出账号；它通过 `agy usage --json` 读取当前登录额度 |

- Codex 只使用尚未过期的 access token。HUD 不兑换 refresh token，不写 `auth.json` 或账号池状态。
- Codex token 过期时，提示在 pi 中执行 `/codex_pool status`。已有历史观测会标成旧数据。
- Claude 不向 HUD 暴露 token。CLI 仍可能按自身规则刷新其令牌；HUD 不复制凭据、不切换身份。
- AGY 通过已安装账号池的只读 `status` 命令列出钥匙串账户并查询当前额度；HUD 不读取、复制或切换其凭据。
- Claude 查询不发送用户提示词，不产生模型生成；禁用 hooks、MCP 和会话持久化。
- HTTP 查询禁止重定向。非法百分比会拒绝更新，不会钳制成 0%。
- 同一账户更新凭据后仍保留已有观测；查询失败时明确标旧。
- 原始响应、请求头和错误详情不进入桌面 UI。
- UI 只接收脱敏账户标签、套餐、百分比、重置时间和状态。
- 旧数据、未返回的窗口、过了重置时间的数据都不会被当成“0% 已用”。
- 后端停止时明确提示并自动重连；旧数据标旧。停止 systemd 服务时取消在途查询并清理 CLI 子进程。

三种读取接口都可能随服务商或 CLI 版本变化。已验证 Claude Code **2.1.301**。接口不兼容时显示不可用，而不是猜测额度。

Claude 的 `rate_limits_available` 表示登录适用订阅额度，不表示本次取数成功。
本机排查曾抓到额度 HTTP 接口返回 429，随后 CLI 返回空额度；并非模型额度已耗尽。
但 `get_usage` 的空结果不提供可靠的 HTTP 状态或 `Retry-After`，因此 HUD 不把每次空结果都称为限流，
也不猜测服务器的等待时间。当前使用上述本地失败退避，不增加直连 HTTP 或 token 读取。
退避和旧观测保存在后台内存中；重启后台会清空。不要用重启或反复点击来规避等待。

## 配置目录

安装时会捕获下列路径变量；修改后重新运行 `npm run install:gnome`：

```text
PI_CODING_AGENT_DIR          默认 ~/.pi/agent
PI_CLAUDE_CODE_COMMAND       默认 PATH 中的 claude
PI_CLAUDE_CODE_CONFIG_DIR    与 pi-claude-code 相同，优先于 CLAUDE_CONFIG_DIR
CLAUDE_CONFIG_DIR            Claude Code 自身配置目录
```

显示偏好使用 GSettings，schema 为 `org.gnome.shell.extensions.pi-quota-hud`。不存储凭据。
后台启动时只读加载已保存的刷新和通知设置；顶栏修改设置后同步到后台。

## 验证与开发

```sh
npm test              # 账户归属、异常、过期、窗口计算、通知、刷新并发
npm run probe         # 查询真实额度，输出脱敏 JSON
npm run preview       # 仅演示数据：http://127.0.0.1:4173/?demo=1
node scripts/browser-check.mjs
```

浏览器检查需要 Chrome CDP 在 `127.0.0.1:9222`，以及已启动的 preview。它通过真实指针 / 键盘事件验证交互并保存截图到 `artifacts/`。浏览器预览不会读取真实凭据。

`npm test` 还需要 Python 3 和 `glib-compile-schemas`。
原生安全检查使用合成数据；安装检查写入临时目录并模拟桌面/服务管理命令，不连接桌面或改动正式服务。

`scripts/native-check.py` 验证真正的 GNOME 控件。输入操作前，它检查会话总线所属 Shell 的显示与配置目录、AT-SPI 总线及其进程归属、dconf 写入进程的配置目录。仅设置 `DISPLAY=:99` 不足以通过检查。需要 Xephyr、独立 D-Bus、python3-pyatspi 和 ImageMagick。创建隔离 D-Bus **之前**就应设置隔离的 `DISPLAY`、`XAUTHORITY`、`XDG_CONFIG_HOME` 和 `XDG_CACHE_HOME`，避免 D-Bus 激活服务继承主桌面设置。原生检查连接已运行的用户服务，停用顶栏时验证后台仍可读取，不停止服务。

结构：

```text
extension/            GNOME 顶栏、原生设置、GSettings、共享展示规则
extension/sources.json 统一来源注册表：面板、后台、设置页共用
src/                  真实额度读取与后台监控
ui/                   浏览器交互预览（明确使用演示数据）
scripts/              安装、启动、预览、浏览器与原生检查
tests/                Node 内置测试
```

### 新增同类额度面板

完整字段、生命周期和验证契约见 [来源接入说明](docs/source-interface.md)。

新增来源不再修改采集入口、顶栏列表或显示函数中的 Claude / Codex 分支：

1. 在 `src/` 新增读取模块，导出 `createReader({ env })`。工厂返回 `async read(signal)`。
   读取器返回 `{ id, accounts, message }`；可用 `src/model.mjs` 的 `provider(id, accounts, message)` 构造。
   `accounts`、额度窗口、过期和身份校验沿用现有契约，取消信号必须传给在途查询。
2. 在 `extension/sources.json` 登记一次：`id`、`reader` 文件名、`position`、标题、
   `accountAlias` / `accountBadge`、账号管理提示。`reader` 必须是 `src/` 下的 `.mjs` 文件，
   模块需要的来源专用配置由它自行读取；注册表不能放凭据。
3. 补真实授权来源、账户归属、单位、失败与取消检查，然后重新安装。
   新来源会自动获得通用额度面板与设置行。浏览器预览默认显示空账户，不生成虚假额度；
   如需演示窗口，在 `ui/demo.mjs` 单独加入明确的合成数据。

工厂读取身份、凭据和额度；统一监控负责刷新，面板只读脱敏数据。
该接口适用于当前“账号 + 百分比额度窗口”面板，不是任意布局的插件系统。
新增完全不同的界面时，需另行设计展示接口。注册变更不是热插拔，扩展仍需部署及相应 Shell 重载。

首版不提供 GNOME 45+、KDE 或其他 Linux 桌面的兼容保证。需要新版 GNOME 时，应先迁移扩展模块格式并做原生验证，而不是直接扩大 `shell-version`。
