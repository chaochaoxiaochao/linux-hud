# Pi Quota HUD

Ubuntu GNOME 顶栏上的只读订阅额度面板。界面参考用户提供的 `Quota HUD.html`。

**首版支持 GNOME Shell 42。** 已接入真实的 pi Codex 多账号池，以及 `pi-claude-code` 使用的 Claude Code 登录。不是网页套壳，也不会用演示数据填补查询失败。

## 安装与启用

需要 Node.js **22.19+**、GNOME Shell 42、systemd 用户会话、已安装并登录的 pi / Claude Code。桌面通知使用 `notify-send`。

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

安装包包含后端和固定版本的账号池读取依赖，不依赖本仓库目录继续存在。Node 和 Claude 可执行文件仍需保留。更新扩展代码后，需要重新安装并重启 Shell / 重新登录。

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

- 顶栏分别显示 **Claude / Codex** 芯片。
- HUD 单独使用较大字体：顶栏约 14px，下拉正文 14px、额度数字 18px。无需放大全局字体。
- 悬停 **120 ms** 展开；移开 **280 ms** 收起。
- 点击芯片或图钉固定；`Esc` 关闭。
- 固定后临时悬停另一服务，移开时返回原固定下拉。
- 键盘聚焦芯片展开后，`Enter` 可以直接固定。
- 下拉显示该服务的全部真实账户，以及各账户实际返回的额度窗口。
- 默认显示**已用百分比**，与设计稿一致。70% 黄色，90% 红色。
- 在“设置”中修改已用 / 剩余、最近使用 / 最空闲、状态圆点、倒计时、悬停方式和刷新间隔。
- 默认每 **2 分钟**读取一次。手动刷新有 10 秒最小间隔。
- 已用 90% 时提醒；旧数据、演示数据不触发通知。同一额度窗口的提醒在进程内去重。

### 真实账户与“使用中”的边界

Codex 只显示 `auth.json` 中**当前账号池引用的账户**。不会把已删除的账户、孤立凭据或历史冷却记录当成现有账户。每次刷新重新读取池成员。

“最近使用”是账号池记录的**整台机器最近成功请求的账户**，不是某个 pi 会话的实时活动账户。“首选”来自账号池偏好。不同 pi 会话可以使用不同账户，因此不显示不可靠的“使用中”标签。

Claude 显示 `pi-claude-code` 实际使用的一个登录。不会生成设计稿里的“个人 / 工作 / 备用”示例账号。

**本版不实现 `/codex_pool use` 或任何添加、删除、切换登录。**
仍在 pi 中使用 `/codex_pool`、`/codex_pool use`；HUD 刷新后反映变化。`use` 修改后续新会话的首选，不强切已运行的会话。

## 数据来源与安全

| 来源 | 读取方式 |
|---|---|
| Codex | 复用 `@maxiaochao/pi-openai-account-pool@0.1.7` 的账户解析和 `wham/usage` 读取函数 |
| Claude | 官方 CLI 的 `get_usage` 控制请求；前后检查登录身份，防止查询期间换号造成误归属 |

- Codex 只使用尚未过期的 access token。HUD 不兑换 refresh token，不写 `auth.json` 或账号池状态。
- Codex token 过期时，提示在 pi 中执行 `/codex_pool status`。已有历史观测会标成旧数据。
- Claude 不向 HUD 暴露 token。CLI 仍可能按自身规则刷新其令牌；HUD 不复制凭据、不切换身份。
- Claude 查询不发送用户提示词，不产生模型生成；禁用 hooks、MCP 和会话持久化。
- HTTP 查询禁止重定向。非法百分比会拒绝更新，不会钳制成 0%。
- 同一账户更新凭据后仍保留已有观测；查询失败时明确标旧。
- 原始响应、请求头和错误详情不进入桌面 UI。
- UI 只接收脱敏账户标签、套餐、百分比、重置时间和状态。
- 旧数据、未返回的窗口、过了重置时间的数据都不会被当成“0% 已用”。
- 后端停止时明确提示并自动重连；旧数据标旧。停止 systemd 服务时取消在途查询并清理 CLI 子进程。

两种读取接口都可能随服务商或 CLI 版本变化。已验证 Claude Code **2.1.301**。接口不兼容时显示不可用，而不是猜测额度。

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

`npm test` 还需要 Python 3，用于纯合成的原生测试安全检查；不连接桌面。

`scripts/native-check.py` 验证真正的 GNOME 控件。输入操作前，它检查会话总线所属 Shell 的显示与配置目录、AT-SPI 总线及其进程归属、dconf 写入进程的配置目录。仅设置 `DISPLAY=:99` 不足以通过检查。需要 Xephyr、独立 D-Bus、python3-pyatspi 和 ImageMagick。创建隔离 D-Bus **之前**就应设置隔离的 `DISPLAY`、`XAUTHORITY`、`XDG_CONFIG_HOME` 和 `XDG_CACHE_HOME`，避免 D-Bus 激活服务继承主桌面设置。原生检查连接已运行的用户服务，停用顶栏时验证后台仍可读取，不停止服务。

结构：

```text
extension/            GNOME 顶栏、原生设置、GSettings、共享展示规则
src/                  真实额度读取与后台监控
ui/                   浏览器交互预览（明确使用演示数据）
scripts/              安装、启动、预览、浏览器与原生检查
tests/                Node 内置测试
```

首版不提供 GNOME 45+、KDE 或其他 Linux 桌面的兼容保证。需要新版 GNOME 时，应先迁移扩展模块格式并做原生验证，而不是直接扩大 `shell-version`。
